import assert from "node:assert/strict";
import test from "node:test";
import { technicalBuyLevels, technicalBuyPoints, rsi14 } from "../src/lib/stock/opportunity-technical";
import { defaultOpportunitySettings, FACTOR_VERSION, neutralStage, type DailyPrice, type FactorRecord } from "../src/lib/stock/opportunity-factor";

const asOf="2026-10-23";
const today=new Date("2026-10-24T00:00:00Z");
const closes:DailyPrice[]=Array.from({length:60},(_,index)=>({
  date:new Date(Date.UTC(2026,7,25+index)).toISOString().slice(0,10),
  close:30-index*.15+Math.sin(index/3),
}));
const record:FactorRecord={version:FACTOR_VERSION,profileId:"p",technologyId:"t",ticker:"603773",
  companyName:"测试股份",product:"测试产品",stage:"G",importance:"L1",breadth:80,criticality:80,
  chainExplanation:"",chainNodes:[],association:null,
  pricing:{baselineStart:"2026-08-25",baselineEnd:"2026-08-25",asOf,sampleCount:1,basePrice:10,
    latestPrice:18,stockReturn:.8,marketReturn:.1,industryReturn:.6,marketExcess:1.8/1.1-1,
    industryExcess:1.8/1.6-1,benchmarkName:"测试指数",benchmarkId:"90.BK0001",sourceUrls:[],eventAgeDays:10},
  stageReference:neutralStage,gaps:[],sourceUrls:[],updatedAt:today.toISOString(),inputFingerprint:"f",windowDays:365,model:"test"};
const settings={...defaultOpportunitySettings("t"),expectation:80};

test("real daily closes yield three timeframe levels and a bounded RSI",()=>{
  const technical=technicalBuyLevels(closes,"https://example.com/quotes",today.toISOString());
  assert.ok(technical);
  assert.equal(technical.asOf,asOf);
  assert.deepEqual(technical.levels.map(level=>level.horizon),["周","月","季"]);
  assert.ok(technical.levels.every(level=>level.price>0&&level.price<=technical.latestClose));
  assert.ok(technical.rsi14>=0&&technical.rsi14<=100);
  assert.equal(rsi14(Array.from({length:15},(_,index)=>({date:String(index),close:10}))),50);
  assert.equal(technicalBuyLevels(closes.slice(-59),"",today.toISOString()),null);
});

test("buy points use the real quote, known price dates, K-line ranges and RSI",()=>{
  const technical=technicalBuyLevels(closes,"https://example.com/quotes",today.toISOString())!;
  const points=technicalBuyPoints(technical,record,settings,36,asOf,today);
  assert.equal(points.length,3);
  assert.equal(points[0].price,technical.levels[0].price*36/technical.latestClose);
  assert.match(points[0].reason,/RSI\(14\)/);
  const olderBenchmark=technicalBuyPoints(technical,{...record,pricing:{...record.pricing!,asOf:"2026-10-22"}},settings,36,asOf,today);
  assert.equal(olderBenchmark.length,3);
  assert.ok(olderBenchmark[0].q!=null);
  assert.match(olderBenchmark[0].reason,/最新产业基准/);
  assert.equal(technicalBuyPoints(technical,record,settings,36,"2026-10-22",today).length,3);
  assert.deepEqual(technicalBuyPoints(technical,record,{...settings,expectation:0},36,asOf,today),[]);
  assert.deepEqual(technicalBuyPoints(technical,{...record,pricing:{...record.pricing!,industryExcess:null}},settings,36,asOf,today),[]);
});
