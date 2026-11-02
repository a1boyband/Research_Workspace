import { test } from "node:test";
import { strict as assert } from "node:assert";
import { DatabaseSync } from "node:sqlite";
import { enrichUsdObservations, reportRange, unitToBillions } from "../src/lib/v2/capital-fx";
import type { CapitalObservation } from "../src/lib/v2/capital-collector";

test("报告期间和原币单位转换明确且可追溯",async()=>{
  assert.deepEqual(reportRange("FY2026-03"),{from:"2025-04-01",to:"2026-03-31"});
  assert.equal(unitToBillions(618.22,"亿元"),61.822);
  const db=new DatabaseSync(":memory:");
  const item:CapitalObservation={id:"1",sourceId:"temasek",fund:"Temasek",country:"新加坡",metric:"投资部署",flowClass:"实际投资",amount:51,currency:"SGD",unit:"十亿",period:"FY2026-03",sourceUrl:"https://example.org/report",excerpt:"",collectedAt:"2026-04-01"};
  let calls=0;
  const fetcher=(async(url:string)=>{calls++;assert.match(url,/from=2025-04-01&to=2026-03-31&base=SGD&quotes=USD/);const rows=Array.from({length:365},(_,i)=>({date:new Date(Date.UTC(2025,3,1+i)).toISOString().slice(0,10),base:"SGD",quote:"USD",rate:0.75}));return Response.json(rows);}) as typeof fetch;
  const result=await enrichUsdObservations(db,[item],fetcher);
  assert.equal(result[0].usdBillions,38.25);
  assert.equal(result[0].usdRate,0.75);
  await enrichUsdObservations(db,[item],fetcher);
  assert.equal(calls,1);
  db.close();
});
