import assert from "node:assert/strict";
import test from "node:test";
import { portraitCitations } from "../src/lib/v2/research";
import { parseJsonResponse } from "../src/lib/v2/ai";
import { researchExcerpt } from "../src/lib/v2/research-excerpt";
import { TaskQueue } from "../src/lib/v2/task-queue";
import { searchWithResponses, askModel } from "../src/lib/v2/ai";
import { openStore } from "../src/lib/v2/store";
import { recoverInterruptedJobs } from "../src/lib/v2/job-recovery";

test("search snippets and titles do not pass body evidence validation", () => {
  const quote = "公司已经完成客户送样验证";
  const url = "https://example.com/report";
  const claim = { sourceUrls: [url], sourceQuotes: [{ url, quote }] };
  const source = { title: quote, url, content: "", summary: quote, publisher: "", date: "" };
  assert.deepEqual(portraitCitations(claim, [source]), []);
  assert.deepEqual(portraitCitations(claim, [{ ...source, content: quote }]), [url]);
});
test("incomplete responses cannot pass even when their text is valid JSON", () => {
  assert.throws(() => parseJsonResponse({ status: "incomplete", output_text: '{"ok":true}' }), /未完成/);
});
test("extract relevant evidence late in a long document without paraphrasing", () => {
  const quote = "玻璃基板 客户验证完成，产品订单增长。";
  const excerpt = researchExcerpt("公司声明。".repeat(3000) + quote + "附录。".repeat(2000), "玻璃基板 客户验证");
  assert.ok(excerpt.includes(quote));
  assert.ok(excerpt.length <= 6000);
});
test("queue allows independent work but serializes the same target", async () => {
  const queue = new TaskQueue(2);
  const events: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let done!: () => void;
  const finished = new Promise<void>((resolve) => { done = resolve; });
  queue.add("a", async () => { events.push("a1"); await gate; events.push("a1-end"); });
  queue.add("a", async () => { events.push("a2"); done(); });
  queue.add("b", async () => { events.push("b"); release(); });
  await finished;
  assert.ok(events.indexOf("b") < events.indexOf("a2"));
  assert.ok(events.indexOf("a1-end") < events.indexOf("a2"));
});

test("search requests explicit sources and retries a temporary HTTP failure", async () => {
  const db = openStore(":memory:");
  const original = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = async (_url, init) => {
    const request = JSON.parse(String(init?.body));
    assert.deepEqual(request.include, ["web_search_call.action.sources"]);
    attempts++;
    if (attempts === 1) return new Response("busy", { status: 503, headers: { "retry-after": "0" } });
    return Response.json({ output: [{ type: "web_search_call", status: "completed", action: { sources: [{ url: "https://example.com/report" }] } }],
      output_text: JSON.stringify({ results: [{ url: "https://example.com/report", title: "报告", summary: "线索" }] }) });
  };
  try {
    const results = await searchWithResponses(db, { id: "test", name: "test", baseUrl: "https://example.com/v1", model: "test", taskModel: "test", apiKey: "test" }, "test", "test-job");
    assert.equal(attempts, 2);
    assert.equal(results.length, 1);
  } finally { globalThis.fetch = original; db.close(); }
});

test("ambiguous connection failure is not automatically resubmitted", async () => {
  const db = openStore(":memory:");
  const original = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = async () => { attempts++; throw new Error("fetch failed", { cause: { code: "ECONNRESET" } }); };
  try {
    await assert.rejects(searchWithResponses(db, { id: "test", name: "test", baseUrl: "https://example.com/v1", model: "test", taskModel: "test", apiKey: "test" }, "test", "test-job"), /ECONNRESET/);
    assert.equal(attempts, 1);
  } finally { globalThis.fetch = original; db.close(); }
});

test("all successful request checkpoints survive a new job, and changed inputs rerun", async () => {
  const db = openStore(":memory:");
  for (const id of ["first", "resumed"])
    db.prepare("INSERT INTO ai_jobs VALUES(?,?,?,?,?,?,?,?)").run(id,"industry-portrait","industry","running","",null,"2026-10-24","2026-10-24");
  const original = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = async () => { attempts++; return Response.json({ status: "completed", output_text: '{"value":1}' }); };
  const profile = { id: "test", name: "test", baseUrl: "https://example.com/v1", model: "test", taskModel: "test", apiKey: "test" };
  try {
    await askModel(db,profile,"company","company A","first",false,(value)=>value.value===1);
    await askModel(db,profile,"company","company B","first",false,(value)=>value.value===1);
    await askModel(db,profile,"company","company A","resumed",false,(value)=>value.value===1);
    await askModel(db,profile,"company","company B","resumed",false,(value)=>value.value===1);
    assert.equal(attempts,2);
    await askModel(db,profile,"company","company A updated evidence","resumed",false,(value)=>value.value===1);
    assert.equal(attempts,3);
  } finally { globalThis.fetch = original; db.close(); }
});

test("interrupted task resumes its exact operation once, legacy tasks are not guessed", async () => {
  const db = openStore(":memory:");
  db.exec("CREATE TABLE ai_job_resume(job_id TEXT PRIMARY KEY,payload TEXT,resumed_job_id TEXT)");
  for (const id of ["saved", "legacy"])
    db.prepare("INSERT INTO ai_jobs VALUES(?,?,?,?,?,?,?,?)").run(id,"technology","missing-industry","interrupted","",null,"2026-10-24","2026-10-24");
  db.prepare("INSERT INTO ai_job_resume VALUES(?,?,NULL)").run("saved",JSON.stringify({kind:"technology",subjectId:"missing-industry",operation:"core"}));
  recoverInterruptedJobs(db);
  recoverInterruptedJobs(db);
  const { resumed_job_id: id } = db.prepare("SELECT resumed_job_id FROM ai_job_resume WHERE job_id='saved'").get() as { resumed_job_id: string };
  assert.ok(id);
  try {
    for (let i=0;i<30;i++) {
      const row = db.prepare("SELECT status,error FROM ai_jobs WHERE id=?").get(id) as {status:string;error:string};
      if (row.status === "error") { assert.match(row.error,/产业方向不存在/); break; }
      await new Promise((resolve)=>setTimeout(resolve,10));
    }
    assert.equal((db.prepare("SELECT count(*) AS n FROM ai_jobs").get() as {n:number}).n,3);
    assert.equal((db.prepare("SELECT status FROM ai_jobs WHERE id=?").get(id) as {status:string}).status,"error");
  } finally { db.close(); }
});
