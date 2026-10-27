import assert from "node:assert/strict";
import test from "node:test";
import { openStore } from "../src/lib/v2/store";
import { cachedAnalysis, analysisFingerprint } from "../src/lib/v2/incremental-cache";
import { withJobBudget, withJobBudgetSegment, assertJobActive, requestSignal, metric } from "../src/lib/v2/ai-runtime";
import { researchExcerpt } from "../src/lib/v2/research-excerpt";
import { portraitCompanyBatches } from "../src/lib/v2/portrait-incremental";
import { collectLocalResearchSources } from "../src/lib/v2/local-sources";
const profile={id:"test",name:"test",baseUrl:"https://example.com",model:"test",taskModel:"test",apiKey:"test"};

test("business-invalid JSON never becomes a reusable checkpoint", async()=>{
 const db=openStore(":memory:");let calls=0;
 const call=async()=>{calls++;return {valid:calls>1};};
 const run=()=>cachedAnalysis(db,profile,"test","target","prompt",call,1,(value)=>value.valid);
 try { assert.equal((await run()).valid,false);assert.equal((await run()).valid,true);await run();assert.equal(calls,2); }
 finally {db.close();}
});
test("layer definitions and historical positioning invalidate complete prompt fingerprints",()=>{
 assert.notEqual(analysisFingerprint(profile,"company","L1需求 L2技术；历史位置A"),analysisFingerprint(profile,"company","L1技术 L2需求；历史位置A"));
 assert.notEqual(analysisFingerprint(profile,"company","L1需求；历史位置A"),analysisFingerprint(profile,"company","L1需求；历史位置B"));
});
test("document windows do not overlap",()=>{
 const text=Array.from({length:100},(_,i)=>`产品第${i}段。`+"内容".repeat(350)).join("");
 const excerpt=researchExcerpt(text,"产品");
 const starts=[...excerpt.matchAll(/原文字符位置 (\d+)/g)].map((m)=>Number(m[1]));
 for(let i=1;i<starts.length;i++) assert.ok(starts[i]-starts[i-1]>=1000);
 assert.ok(excerpt.length<=6000);
});
test("requests have no fixed job cap and reported token metrics are tracked",async()=>{
 const db=openStore(":memory:");
 try {await withJobBudget(db,"job",async()=>{
  for(let i=0;i<121;i++) assert.equal(requestSignal(1000).aborted,false);
  metric("test",{attempt:1,duration:20,usage:{input_tokens:100,output_tokens:20,input_tokens_details:{cached_tokens:50}}});
  metric("test",{cacheHit:true});
  const row=db.prepare("SELECT sum(input_tokens) AS input,sum(output_tokens) AS output,sum(cached_tokens) AS cached,sum(cache_hit) AS hits FROM ai_request_metrics").get();
  assert.deepEqual({...row},{input:100,output:20,cached:50,hits:1});
 });} finally{db.close();}
});
test("whole-job usage above 300000 tokens stays metered without stopping subsequent requests", async()=>{
 const db=openStore(":memory:");
 try {await withJobBudget(db,"job",async()=>{
  metric("search",{usage:{input_tokens:290000,output_tokens:20000}});
  assert.doesNotThrow(assertJobActive);
  assert.doesNotThrow(()=>requestSignal(1000));
  metric("company",{usage:{input_tokens:400000,output_tokens:10000}});
  assert.doesNotThrow(assertJobActive);
  assert.equal((db.prepare("SELECT SUM(input_tokens+output_tokens) AS tokens FROM ai_request_metrics").get() as {tokens:number}).tokens,720000);
 });} finally {db.close();}
});
test("a job may continue after the former 45 minute deadline", async()=>{
 const db=openStore(":memory:");
 try {await withJobBudget(db,"job",async()=>{
  const signal=requestSignal(1000);
  assert.equal(signal.aborted,false);
  assert.doesNotThrow(assertJobActive);
 });} finally {db.close();}
});

test("company research isolates each firm and resets the token budget for each call", async()=>{
 const groups=portraitCompanyBatches(Array.from({length:12},(_,index)=>`公司${index+1}`));
 assert.deepEqual(groups.map((group)=>group.length),Array(12).fill(1));
 const db=openStore(":memory:");
 try {await withJobBudget(db,"job",async()=>{
  for(const group of groups) await withJobBudgetSegment(async()=>{
   assert.equal(group.length,1);
   metric("company-batch",{usage:{input_tokens:50000,output_tokens:10000}});
   assert.doesNotThrow(assertJobActive);
  });
  assert.doesNotThrow(assertJobActive);
 });
 assert.equal((db.prepare("SELECT SUM(input_tokens+output_tokens) AS tokens FROM ai_request_metrics").get() as {tokens:number}).tokens,720000);
 } finally {db.close();}
});
test("recently failed RSS originals remain leads without repeated URL searches", async()=>{
 const db=openStore(":memory:");
 try {
  db.prepare("INSERT INTO domains(id,name,created_at) VALUES('d','领域','now')").run();
  db.prepare("INSERT INTO technologies(id,domain_id,name,created_at,updated_at) VALUES('t','d','产业','now','now')").run();
  db.prepare("INSERT INTO rsshub_articles(id,technology_id,technology_name,title,url,summary,last_checked_at,last_error,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
   .run("a","t","产业","文章","https://example.com/article","这是一条足够长的 RSSHub 文章摘要，用来保留为检索线索",new Date().toISOString(),"URL 未返回网页、文本或 PDF","now");
  const sources=await collectLocalResearchSources(db,profile,"t","产业","job",3);
  assert.equal(sources.length,1);
  assert.equal(sources[0].content,"");
  assert.match(sources[0].summary,/RSSHub/);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM ai_runs").get() as {n:number}).n,0);
 } finally {db.close();}
});
