import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { parseResponsesSearch, parseWebSearchResearch } from "../src/lib/v2/ai";
import { enqueue } from "../src/lib/v2/research";

const answer = (url: string) => ({
  type: "message",
  content: [{
    type: "output_text",
    text: JSON.stringify({ results: [{ title: "Source", url, summary: "Relevant finding", date: "" }] }),
  }],
});

test("Responses search accepts only URLs confirmed by a completed search call", () => {
  const body = {
    output: [
      { type: "web_search_call", status: "completed", action: { sources: [{ type: "url", url: "https://example.com/report" }] } },
      answer("https://example.com/report"),
    ],
  };
  assert.deepEqual(parseResponsesSearch(body).map((row) => row.url), ["https://example.com/report"]);
  assert.throws(() => parseResponsesSearch({ output: [answer("https://example.com/report")] }), /未执行 web_search/);
  assert.throws(() => parseResponsesSearch({ ...body, output: [body.output[0], answer("https://example.com/invented")] }), /URL 与搜索来源不一致/);
});

test("research web search distinguishes opened pages from search snippets and rejects invented proof", () => {
  const report = "https://example.com/annual-report";
  const snippet = "https://example.com/search-result";
  const body = { output: [
    { type: "web_search_call", status: "completed", action: { type: "search", sources: [{ type: "url", url: report }, { type: "url", url: snippet }] } },
    { type: "web_search_call", status: "completed", action: { type: "open_page", url: report } },
    { type: "message", content: [{ type: "output_text", text: JSON.stringify({ products: [] }), annotations: [{ type: "url_citation", url: report }] }] },
  ] };
  const parsed = parseWebSearchResearch(body);
  assert.deepEqual(parsed.openedUrls, [report]);
  assert.deepEqual(parsed.searchedUrls, [report, snippet]);
  assert.deepEqual(parsed.citedUrls, [report]);
  assert.throws(() => parseWebSearchResearch({ output: [answer(report)] }), /未执行 web_search/);
});

test("completed evidence search without a model is not reported as a successful opportunity analysis", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE ai_jobs(id TEXT PRIMARY KEY,kind TEXT,subject_id TEXT,status TEXT,progress TEXT,error TEXT,created_at TEXT,updated_at TEXT)");
  const id = enqueue(db, "stock-opportunity", "company-1", async () => "insufficient");
  try {
    let status = "queued";
    for (let attempt = 0; attempt < 30 && ["queued", "running"].includes(status); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      status = String((db.prepare("SELECT status FROM ai_jobs WHERE id=?").get(id) as { status: string }).status);
    }
    assert.equal(status, "insufficient");
    assert.match(String((db.prepare("SELECT progress FROM ai_jobs WHERE id=?").get(id) as { progress: string }).progress), /证据不足/);
  } finally { db.close(); }
});
