import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { openStore, createDomain, createTechnology, snapshot } from "../src/lib/v2/store";
import { researchContext } from "../src/lib/v2/research-context";
import { startStockOpportunityBatch, startStockOpportunity } from "../src/lib/stock/research";
import { completedJobs } from "../src/lib/v2/job-completion";
import { ResearchTotalProgress } from "../src/app/research-total-progress";
import type { StockQuote } from "../src/lib/stock/stock-market";

const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
async function until(check:()=>boolean){for(let i=0;i<100&&!check();i++)await tick();assert.ok(check());}
function gate(){let resolve!:()=>void;const promise=new Promise<void>(done=>{resolve=done;});return {promise,resolve};}
function fixture(){
  const db=openStore(":memory:");
  const technologyId=createTechnology(db,{domainId:createDomain(db,"测试领域"),name:"测试产业"});
  for(let i=0;i<3;i++)db.prepare(`INSERT INTO stock_profiles(id,technology_id,ticker,company_name,quadrant,x,y,factors_json,updated_at)
    VALUES(?,?,?,?, '核心赢家',75,75,'{}',?)`).run(`p${i}`,technologyId,`60377${i}`,`公司${i}`,new Date().toISOString());
  return {db,technologyId};
}

test("one batch persists total progress, survives out-of-order companies, and completes only once",async()=>{
  const {db,technologyId}=fixture(),gates=[gate(),gate(),gate()];
  const started:string[]=[];let rss=0;
  const overrides={
    refreshRss:async()=>{rss++;return {...researchContext(db,technologyId),pull:{routes:0,added:0,failed:0,errors:[]}};},
    ensureQuote:async()=>({} as StockQuote),
    analyze:async(_db:typeof db,_job:string,id:string,refresh?:boolean)=>{
      assert.equal(refresh,false);started.push(id);await gates[Number(id.slice(1))].promise;
      if(id==="p1")throw Error("missing evidence");return true;
    },
  };
  const ids=startStockOpportunityBatch(db,technologyId,["p0","p1","p2"],overrides);
  const id=ids[0];const initial=new Map([[id,"queued"]]);
  const current=()=>snapshot(db).jobs.find(job=>job.id===id)!;
  try {
    assert.equal(ids.length,1);
    assert.deepEqual(startStockOpportunityBatch(db,technologyId,["p0","p1","p2"],overrides),ids);
    assert.throws(()=>startStockOpportunity(db,"p0"),/批量分析/);
    await until(()=>started.length===2);
    assert.equal(current().steps_total,3);assert.equal(current().steps_completed,0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM ai_jobs").get()?.n,1);
    const descriptor=JSON.parse(String(db.prepare("SELECT payload FROM ai_job_resume WHERE job_id=?").get(id)?.payload));
    assert.deepEqual(JSON.parse(descriptor.profileIds),["p0","p1","p2"]);
    gates[1].resolve();await until(()=>started.length===3);
    assert.equal(current().steps_completed,1);
    assert.deepEqual(completedJobs(initial,[{id,status:String(current().status)}],0),[]);
    gates[2].resolve();await until(()=>current().steps_completed===2);
    assert.equal(current().status,"running");
    gates[0].resolve();await until(()=>current().status==="partial");
    const done=current();
    assert.equal(done.steps_completed,3);assert.equal(done.steps_total,3);assert.equal(rss,1);
    assert.match(String(done.error),/公司1.*missing evidence/);
    assert.equal(completedJobs(initial,[{id,status:String(done.status)}],0).length,1);
    assert.equal(completedJobs(new Map([[id,String(done.status)]]),[{id,status:String(done.status)}],0).length,0);
  } finally {gates.forEach(item=>item.resolve());await until(()=>!["running","queued"].includes(String(current().status)));db.close();}
});

test("progress renders one persisted total and no per-company model substeps",()=>{
  const markup=renderToStaticMarkup(React.createElement(ResearchTotalProgress,{
    job:{status:"running",steps_total:12,steps_completed:5},
  }));
  assert.equal((markup.match(/<progress\b/g)||[]).length,1);
  assert.match(markup,/已完成 5\/12 家 · 41%/);
  assert.match(markup,/value="5" max="12"/);
  assert.match(markup,/aria-label="投资机会分析总进度"/);
  assert.doesNotMatch(markup,/机会研究 3\/5/);
  const queued=renderToStaticMarkup(React.createElement(ResearchTotalProgress,{job:{status:"queued"}}));
  assert.match(queued,/排队中/);assert.doesNotMatch(queued,/<progress[^>]*value=/);
});
