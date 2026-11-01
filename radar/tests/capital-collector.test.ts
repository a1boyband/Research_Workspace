import { test } from "node:test";
import { strict as assert } from "node:assert";
import { DatabaseSync } from "node:sqlite";
import { capitalSources, extractCapitalObservations, fetchOfficialSource, listCapitalCollector, syncCapitalSources } from "../src/lib/v2/capital-collector";

test("从官方披露句子分别提取资金拨入、投资和回收",()=>{
  const ssf=extractCapitalObservations("ssf","2025年，财政性净拨入全国社会保障基金资金618.22亿元，其中预算拨款200亿元。") as {amount:number;flowClass:string}[];
  assert.equal(ssf[0]?.amount,618.22);assert.equal(ssf[0]?.flowClass,"基金外部净拨入");
  const temasek=extractCapitalObservations("temasek","During the financial year ended 31 March 2026, we invested S$51 billion and divested S$31 billion, resulting in a net investment of S$20 billion.");
  assert.deepEqual(temasek.map(x=>x.amount),[51,31]);
  const mubadala=extractCapitalObservations("mubadala","Capital deployment up 20% year-on-year to AED 143 billion and proceeds increase 27% to AED 138 billion");
  assert.deepEqual(mubadala.map(x=>x.amount),[143,138]);
  const nbim=extractCapitalObservations("nbim","TABLE 1 Key figures in billions of kroner 2025 2024 2023 Inflow of capital 327 409 711 1,090 80 Withdrawal of capital 0 0 0");
  assert.equal(nbim[0]?.amount,327);
  assert.equal(nbim[0]?.flowClass,"基金外部拨入");
});
test("同步保存可解析数据，并拒绝跨站重定向",async()=>{
  const db=new DatabaseSync(":memory:");
  const fetcher=(async(url:string)=>new Response(url.includes("temasek")?"<html>During the financial year ended 31 March 2026, we invested S$51 billion and divested S$31 billion.</html>":"<html>official page</html>",{headers:{"content-type":"text/html"}})) as typeof fetch;
  const outcomes=await syncCapitalSources(db,fetcher);
  assert.equal(outcomes.length,capitalSources.length);
  assert.equal(listCapitalCollector(db).observations.length,2);
  const redirect=(async()=>new Response(null,{status:302,headers:{location:"http://127.0.0.1/private"}})) as typeof fetch;
  await assert.rejects(fetchOfficialSource(capitalSources[0].url,redirect),/非预期域名/);
  db.close();
});
