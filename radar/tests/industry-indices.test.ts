import assert from "node:assert/strict";
import test from "node:test";
import { openStore, createDomain, createTechnology } from "../src/lib/v2/store";
import { fetchIndustryIndexCatalog, industryIndexLinks, isExcludedIndustryIndex, linkedIndustryIndices, listIndustryIndices, pruneExcludedIndustryIndices, refreshIndustryIndices, setIndustryIndexLink } from "../src/lib/v2/industry-indices";
import type { directFetch } from "../src/lib/server/direct-fetch";

test("full index catalog fetches concept and industry pages",async()=>{
  const seen:string[]=[];
  const fetcher=(async(input:string)=>{
    const url=new URL(input);seen.push(url.searchParams.get("fs")||"");
    const diff=seen.length===1
      ?[{f12:"BK1001",f14:"机器人执行器"},{f12:"BK1682",f14:"2026一季报扭亏"},
        {f12:"BK0705",f14:"上证380"},{f12:"BK0643",f14:"上海自贸"}]
      :[{f12:"BK1002",f14:"自动化设备"},{f12:"BK1505",f14:"其他农产品加工"}];
    return Response.json({rc:0,data:{total:diff.length,diff}});
  }) as typeof directFetch;
  const items=await fetchIndustryIndexCatalog(fetcher);
  assert.deepEqual(seen,["m:90+t:3","m:90+t:2"]);
  assert.deepEqual(items.map(item=>item.kind),["concept","industry"]);
  assert.equal(items.some(item=>isExcludedIndustryIndex(item.name,item.kind)),false);
});

test("report, broad-market, geographic and catch-all indices are pruned and cannot be linked",()=>{
  const db=openStore(":memory:");
  try {
    const domain=createDomain(db,{name:"测试领域"});
    const industry=createTechnology(db,{domainId:domain,name:"测试产业"});
    const insert=db.prepare("INSERT INTO industry_index_catalog VALUES(?,?,?,?)");
    for(const [id,name,kind] of [["90.BK1682","2026一季报扭亏","concept"],["90.BK0705","上证380","concept"],
      ["90.BK0643","上海自贸","concept"],["90.BK1505","其他农产品加工","industry"]]) insert.run(id,name,kind,new Date().toISOString());
    assert.throws(()=>setIndustryIndexLink(db,industry,"90.BK1682",true),/已过滤分类/);
    assert.equal(pruneExcludedIndustryIndices(db),4);
    assert.equal(listIndustryIndices(db).total,0);
  } finally {db.close();}
});

test("index links belong to secondary industries and can be removed",()=>{
  const db=openStore(":memory:");
  try {
    const domain=createDomain(db,{name:"测试领域"});
    const industry=createTechnology(db,{domainId:domain,name:"测试产业"});
    db.prepare("INSERT INTO industry_index_catalog VALUES('90.BK1001','机器人执行器','concept',?)").run(new Date().toISOString());
    setIndustryIndexLink(db,industry,"90.BK1001",true);
    assert.equal(linkedIndustryIndices(db,industry)[0].name,"机器人执行器");
    assert.equal(industryIndexLinks(db).length,1);
    assert.equal(listIndustryIndices(db,"执行器").total,1);
    assert.equal(listIndustryIndices(db).linkedTotal,1);
    setIndustryIndexLink(db,industry,"90.BK1001",false);
    assert.equal(linkedIndustryIndices(db,industry).length,0);
  } finally {db.close();}
});

test("refresh records fetched and new counts while preserving first-seen order",async()=>{
  const db=openStore(":memory:");
  try {
    const fetcher=(async(input:string)=>{
      const kind=new URL(input).searchParams.get("fs");
      return Response.json({rc:0,data:{total:kind==="m:90+t:3"?2:0,diff:kind==="m:90+t:3"?
        [{f12:"BK1001",f14:"机器人执行器"},{f12:"BK1002",f14:"具身智能"}]:[]}});
    }) as typeof directFetch;
    const first=await refreshIndustryIndices(db,fetcher);
    assert.deepEqual({count:first.count,added:first.added},{count:2,added:2});
    const initial=listIndustryIndices(db,"",1,"all","all");
    assert.equal(initial.allTotal,2);
    assert.equal(initial.linkedTotal,0);
    assert.equal(initial.total,2);
    const second=await refreshIndustryIndices(db,fetcher);
    assert.deepEqual({count:second.count,added:second.added},{count:2,added:0});
    const later=listIndustryIndices(db,"",1,"all","all");
    assert.equal(later.items[0].firstSeenAt,initial.items[0].firstSeenAt);
    assert.equal(later.lastRun?.added,0);
    assert.equal(listIndustryIndices(db).total,0);
  }finally{db.close();}
});
