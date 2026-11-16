import test from "node:test";
import assert from "node:assert/strict";
import { openStore, createDomain, createTechnology } from "../src/lib/v2/store";
import { stockSnapshot } from "../src/lib/stock/store";
import { assessFactor, defaultOpportunitySettings, factorBaselineDate, factorPriceScenario, opportunityPointX, FACTOR_VERSION, neutralStage, priceComparison, relativeReturn, stageReference, StartDateBeforeIndustryError, validateOpportunitySettings, type DailyPrice, type FactorRecord } from "../src/lib/stock/opportunity-factor";
import { factorHistory, factorSnapshot, getFactorSettings, getFactorStartDate, saveFactorRecord, saveFactorSettings, saveFactorStartDate } from "../src/lib/stock/opportunity-factor-store";
import { latestStagedDirection, opportunityDirection, type CompanyChainDirection } from "../src/lib/stock/chain-company-directions";
import { opportunityInputs } from "../src/lib/stock/opportunity-factor-context";
import { analyzeFactorOpportunity, verifiedAssociation } from "../src/lib/stock/opportunity-factor-research";
import { existingIndustryBenchmark, factorPointUrls, fetchFactorHistory, historyUrl, parseHistory, MarketConnectionError } from "../src/lib/stock/opportunity-factor-market";
import { loadOpportunitySkill } from "../src/lib/stock/opportunity-skill";
import { validateStockOpportunityBatch } from "../src/lib/stock/research";
import { setIndustryIndexLink, industryIndexSchema } from "../src/lib/v2/industry-indices";
import { chooseIndustryBenchmarks } from "../src/lib/stock/industry-benchmark-selection";
import { akshareEastmoneyUrl } from "../src/lib/server/direct-fetch";

const linkTestIndex=(db:ReturnType<typeof openStore>,technologyId:string)=>{
  industryIndexSchema(db);
  db.prepare("INSERT OR IGNORE INTO industry_index_catalog VALUES('90.BK0001','测试产业','concept',?)").run(new Date().toISOString());
  setIndustryIndexLink(db,technologyId,"90.BK0001",true);
};

const today=new Date("2026-10-24T08:00:00Z");
const days=Array.from({length:20},(_,i)=>`2026-09-${String(i+1).padStart(2,"0")}`);
const bars=(base:number,last:number):DailyPrice[]=>[...days.map(date=>({date,close:base})),{date:"2026-10-23",close:last}];
const pricing=()=>priceComparison(bars(10,18),bars(100,115),bars(100,160),"2026-09-21",20,{id:"90.BK0001",name:"测试产业"},[],today);
const record=(overrides:Partial<FactorRecord>={}):FactorRecord=>({version:FACTOR_VERSION,profileId:"p",technologyId:"t",ticker:"603773",companyName:"测试股份",product:"测试产品",stage:"E",importance:"L1",breadth:80,criticality:75,chainExplanation:"直接解决瓶颈",chainNodes:["工艺"],association:{date:"2026-09-21",description:"研发",sourceUrl:"https://example.com/source",quote:"公司启动测试产品研发"},pricing:pricing(),stageReference:{...neutralStage},gaps:[],sourceUrls:[],updatedAt:today.toISOString(),inputFingerprint:"f",windowDays:20,model:"test",...overrides});
const settings={...defaultOpportunitySettings("t"),windowDays:20,expectation:80};

test("mature industry uses a and b only and starts from the same date two years ago",()=>{
  const mature=defaultOpportunitySettings("bank","mature");
  assert.equal(mature.expectation,30);
  assert.equal(mature.windowDays,730);
  assert.equal(factorBaselineDate("2026-11-10",mature.windowDays,[],null,"mature").startDate,"2024-11-10");
  assert.equal(factorBaselineDate("2026-02-28",mature.windowDays,[],null,"mature").startDate,"2024-02-28");
  assert.equal(factorBaselineDate("2024-02-29",mature.windowDays,[],null,"mature").startDate,"2022-02-28");
  const outcome=assessFactor(record({researchMode:"mature",stage:null,stageAssumption:"A",breadth:null,criticality:null,importance:"L1"}),mature,today);
  assert.equal(outcome.score,54);
  assert.ok(!outcome.gaps.some(gap=>gap.includes("产业链能力")));
});

test("linked indices choose a unique product match or average ambiguous benchmarks",()=>{
  const indices=[{id:"90.BK1001",name:"人形机器人",kind:"concept" as const,fetchedAt:"",technologyId:"t"},
    {id:"90.BK1002",name:"机器人执行器",kind:"concept" as const,fetchedAt:"",technologyId:"t"}];
  assert.equal(chooseIndustryBenchmarks(indices,"执行器/电机/驱动器")?.indices[0].id,"90.BK1002");
  assert.equal(chooseIndustryBenchmarks(indices,"灵巧手")?.mode,"average");
  const compared=priceComparison(bars(10,18),bars(100,115),[bars(100,160),bars(100,120)],"2026-09-21",20,
    indices.map(index=>({id:index.id,name:index.name})),[],today);
  assert.ok(Math.abs(compared.industryReturn!-.4)<1e-10);
  assert.equal(compared.benchmarkMode,"average");
  assert.deepEqual(compared.benchmarkIds,["90.BK1001","90.BK1002"]);
});

test("unclassified L4 importance receives a fixed score and remains placeable",()=>{
  const result=assessFactor(record({importance:"L4"}),settings,today);
  assert.equal(result.b,25);
  assert.ok(result.zone);
  assert.ok(result.gaps.some(gap=>gap.includes("L4")));
});

test("relative price comparison removes industry co-movement without double subtracting the market",()=>{
  const p=pricing();
  assert.ok(Math.abs(p.stockReturn-.8)<1e-10);
  assert.ok(Math.abs(p.industryExcess!-.125)<1e-10);
  assert.ok(Math.abs(p.marketExcess-(1.8/1.15-1))<1e-10);
  assert.equal(p.latestPrice,18);
  const r=assessFactor(record({stageReference:{factor:1.1,count:5,calibrated:true,sampleIds:[]}}),settings,today);
  assert.ok(Math.abs(r.q!-(1.125/1.2-1))<1e-10);
  assert.equal(r.zone,"黄金机会区");
});

test("industry comparison uses each index's latest available close even when quote dates differ",()=>{
  const comparison=priceComparison(bars(10,18),bars(100,115),[bars(100,160),bars(100,120).map(r=>
    r.date==="2026-10-23"?{...r,date:"2026-10-22"}:r)],"2026-09-21",20,
    [{id:"90.BK0001",name:"指数一"},{id:"90.BK0002",name:"指数二"}],[],today);
  assert.ok(Math.abs(comparison.industryReturn!-.4)<1e-10);
  assert.deepEqual(comparison.benchmarkAsOfDates,["2026-10-23","2026-10-22"]);
});
test("simulated price changes Q and chart position without changing recorded prices",()=>{
  const r=record();
  const real=factorPriceScenario(r,settings,36,null,today);
  const simulated=factorPriceScenario(r,settings,36,50,today);
  assert.equal(real.assessment.zone,"黄金机会区");
  assert.equal(simulated.assessment.zone,"赢家/等待区");
  assert.equal(simulated.comparablePrice,25);
  assert.ok(Math.abs(simulated.assessment.q!-(2.5/1.6/1.2-1))<1e-10);
  assert.equal(r.pricing?.latestPrice,18);
  assert.ok(opportunityPointX(simulated.assessment.q!)>opportunityPointX(real.assessment.q!));
});
test("baseline selects the nearest available dates and rejects stale daily histories",()=>{
  const p=priceComparison([...bars(10,18),{date:"2026-09-21",close:500}],bars(100,115),[],"2026-09-21",20,null,[],today);
  assert.equal(p.basePrice,10);assert.equal(p.industryExcess,null);
  assert.equal(priceComparison(bars(10,18).slice(15),bars(100,115),[],"2026-09-21",20,null,[],today).baselineDates?.stock,"2026-09-16");
  assert.equal(priceComparison(bars(10,18),bars(100,115).slice(15),[],"2026-09-21",20,null,[],today).baselineDates?.market,"2026-09-16");
  assert.throws(()=>priceComparison(bars(10,18),bars(100,115),[],"2026-09-21",20,null,[],new Date("2026-11-20")),/最近/);
});
test("a linked index beginning months after the nominal window moves the default baseline to its first price",()=>{
  const stock=[{date:"2024-04-30",close:10},{date:"2024-12-02",close:20},{date:"2026-10-27",close:40}];
  const market=[{date:"2024-04-30",close:100},{date:"2024-12-02",close:110},{date:"2026-10-27",close:121}];
  const industry=[{date:"2024-12-02",close:1000},{date:"2026-10-26",close:1500}];
  const result=priceComparison(stock,market,industry,"2025-04-30",365,{id:"90.BK1184",name:"人形机器人"},[],new Date("2026-10-27T12:00:00Z"));
  assert.equal(result.requestedStartDate,"2024-12-02");
  assert.deepEqual(result.baselineDates,{stock:"2024-12-02",market:"2024-12-02",industry:["2024-12-02"]});
  assert.equal(result.industryReturn,.5);
});
test("index beginning after association becomes the default start; an earlier manual date errors",()=>{
  const stock=[{date:"2021-11-15",close:10},{date:"2024-05-21",close:20},{date:"2024-05-23",close:21},{date:"2026-10-23",close:40}];
  const market=stock.map(r=>({...r,close:r.date==="2026-10-23"?110:100}));
  const industry=[{date:"2024-05-21",close:100},{date:"2024-05-23",close:101},{date:"2026-10-23",close:150}];
  const benchmark={id:"90.BK1175",name:"玻璃基板"};
  const defaultResult=priceComparison(stock,market,industry,"2022-11-15",365,benchmark,[],today);
  assert.equal(defaultResult.requestedStartDate,"2024-05-21");
  assert.equal(defaultResult.baselineStart,"2024-05-21");
  assert.equal(defaultResult.startDateMode,"index-first");
  assert.equal(defaultResult.industryReturn,.5);
  assert.throws(()=>priceComparison(stock,market,industry,"2022-11-15",365,benchmark,[],today,"2024-05-20"),StartDateBeforeIndustryError);
  const manual=priceComparison(stock,market,industry,"2022-11-15",365,benchmark,[],today,"2024-05-22");
  assert.equal(manual.baselineStart,"2024-05-21");
  assert.equal(manual.startDateMode,"manual");
});
test("opportunity stock and broad-index requests only cover the baseline and latest price windows",()=>{
  assert.equal(factorBaselineDate("2022-11-15",365,["2024-05-21"]).startDate,"2024-05-21");
  assert.equal(factorBaselineDate("2022-11-15",365,[]).startDate,"2021-11-15");
  const urls=factorPointUrls("0.300776","2024-05-21","2026-10-28");
  const baseline=new URL(urls.baselineUrl),latest=new URL(urls.latestUrl);
  assert.equal(baseline.searchParams.get("beg"),"20240507");
  assert.equal(baseline.searchParams.get("end"),"20240604");
  assert.equal(latest.searchParams.get("beg"),"20261014");
  assert.equal(latest.searchParams.get("end"),"20261028");
  assert.equal(baseline.searchParams.get("lmt"),"40");
  assert.ok(!urls.baselineUrl.includes("19900101"));
});
test("known index start rejects an earlier saved date before paid AI research",async()=>{
  const {db,technologyId}=fixture();
  try {
    linkTestIndex(db,technologyId);
    saveFactorRecord(db,record({technologyId}));
    saveFactorStartDate(db,"p","2026-09-01");
    db.prepare("INSERT INTO stock_opportunity_market_cache VALUES(?,?,?)")
      .run("qfq-price-v1:90.BK0001",JSON.stringify({name:"测试产业",bars:[{date:"2026-09-10",close:100}]}),today.toISOString());
    let searched=false;
    await assert.rejects(analyzeFactorOpportunity(db,"job","p",false,[],{collect:async()=>{searched=true;return []}}),
      /自定义起始日 2026-09-01 早于产业指数首日 2026-09-10/);
    assert.equal(searched,false);
  }finally{db.close();}
});
test("broker forecasts do not affect scoring while unknown critical inputs prevent placement",()=>{
  const r=assessFactor(record(),settings,today);
  assert.equal(r.score,(.3*80+.2*90+.35*(.3*80+.7*75))/.85);
  assert.equal(r.confidence,"有限");assert.ok(r.zone);
  assert.ok(!r.gaps.some(g=>/机构增长预测|5 家/.test(g)));
  assert.equal(assessFactor(record({pricing:null}),settings,today).zone,null);
  assert.equal(assessFactor(record({importance:null}),settings,today).zone,null);
  assert.equal(assessFactor(record({contextChanged:true}),settings,today).zone,null);
  assert.equal(assessFactor(record(),{...settings,windowDays:60},today).zone,null);
  assert.equal(assessFactor(record(),settings,new Date("2026-11-10")).zone,null);
});
test("default one-year window uses the target trading close rather than a year-long average",()=>{
  assert.equal(defaultOpportunitySettings("t").windowDays,365);
  const daily=Array.from({length:365},(_,index)=>new Date(Date.UTC(2025,8,21+index)))
    .filter(day=>day.getUTCDay()!==0&&day.getUTCDay()!==6)
    .map(day=>({date:day.toISOString().slice(0,10),close:10}));
  const latest={date:"2026-10-23",close:18};
  const comparison=priceComparison([...daily,latest],[...daily.map(r=>({...r,close:100})),{...latest,close:115}],[],
    "2026-09-22",365,null,[],today);
  assert.equal(comparison.baselineStart,"2025-09-22");
  assert.equal(comparison.baselineEnd,"2025-09-22");
  assert.equal(comparison.sampleCount,1);
  assert.equal(comparison.basePrice,10);
  assert.equal(comparison.latestPrice,18);
});
test("all four original names are retained under one model",()=>{
  for(const [a,z,zone] of [[100,-.2,"黄金机会区"],[100,.3,"赢家/等待区"],[0,-.2,"潜伏观察区"],[0,.3,"预期透支区"]] as const) {
    const r=record({importance:"L2",breadth:60,criticality:50,pricing:{...pricing(),industryExcess:z}});
    assert.equal(assessFactor(r,{...settings,expectation:a},today).zone,zone);
  }
  assert.equal(relativeReturn(.8,.6),.125);
});
test("stage reference uses the same linear rule without comparable companies",()=>{
  assert.equal(stageReference("A").factor,1);
  assert.equal(stageReference("G").factor,1.3);
  assert.equal(stageReference("K").factor,1.5);
  assert.equal(stageReference(null).factor,1);
  const g=assessFactor(record({stage:"G",stageReference:{...neutralStage}}),settings,today);
  assert.equal(g.stageReference.factor,1.3);
  assert.ok(Math.abs(g.q!-(1.125/1.3-1))<1e-10);
  assert.ok(!g.gaps.some(gap=>/样本不足/.test(gap)));
});
test("unknown company stage uses a provisional A factor without claiming an observed A stage",()=>{
  const r=record({stage:null,stageAssumption:"A"});
  const result=assessFactor(r,settings,today);
  assert.equal(result.stageReference.factor,1);
  assert.equal(result.confidence,"低");
  assert.equal(result.zone,"赢家/等待区");
  assert.ok(result.gaps.some(gap=>gap.includes("不代表已达到 A 阶段")));
  assert.equal(assessFactor(record({stage:null,stageAssumption:null}),settings,today).zone,null);
});
test("evidence verification rejects snippets, invented dates and unsupported CAGR numbers",()=>{
  const url="https://example.com/source",quote="2026年9月21日，公司启动测试产品研发。";
  const source={url,title:"公司进展",date:"2026-09-21",publisher:"公司",content:quote,summary:quote};
  const item={date:"2026-09-21",description:"启动研发",sourceUrls:[url],sourceQuotes:[{url,quote}]};
  assert.ok(verifiedAssociation(item,[source],"2026-10-24"));
  assert.equal(verifiedAssociation({...item,date:"2026-01-01"},[source],"2026-10-24"),null);
  assert.equal(verifiedAssociation(item,[{...source,content:""}],"2026-10-24"),null);
});
test("association accepts substantive and spaced-date quotes from the same verified source",()=>{
  const url="https://example.com/report.pdf";
  const content="开发人形机器人关节力矩传感器和多维力传感器。宁波柯力传感科技股份有限公司 2024 年 5 月 22 日";
  const source={url,title:"会议资料",date:"2024-05-14",publisher:"公司",content,summary:""};
  const association={date:"2024-05-22",description:"开发人形机器人传感器",sourceUrls:[url],sourceQuotes:[
    {url,quote:"开发人形机器人关节力矩传感器和多维力传感器"},
    {url,quote:"宁波柯力传感科技股份有限公司 2024 年 5 月 22 日"},
  ]};
  assert.equal(verifiedAssociation(association,[source],"2026-11-04")?.date,"2024-05-22");
  assert.equal(verifiedAssociation({...association,sourceQuotes:[association.sourceQuotes[0]]},[source],"2026-11-04"),null);
});
test("market requests reject arbitrary URLs and validate returned security identity",()=>{
  assert.throws(()=>historyUrl("https://localhost"));
  assert.throws(()=>parseHistory({rc:0,data:{code:"600001",klines:["2026-01-01,1,1"]}},"1.600000"));
  assert.equal(parseHistory({rc:0,data:{code:"600000",klines:["2026-01-01,1,1","bad"]}},"1.600000").bars.length,1);
});

function fixture() {
  const db=openStore(":memory:");
  const technologyId=createTechnology(db,{domainId:createDomain(db,"测试领域"),name:"测试产业"});
  db.prepare("UPDATE technologies SET watch_state='watched' WHERE id=?").run(technologyId);
  db.prepare(`INSERT INTO stock_profiles(id,technology_id,ticker,company_name,quadrant,x,y,factors_json,updated_at)
    VALUES('p',?,'603773','测试股份','核心赢家',75,75,'{}',?)`).run(technologyId,today.toISOString());
  const url="https://example.com/source";
  const actor={company:"测试股份",product:"测试产品",stage:"E",participantLevel:"L3",displayTier:5,sourceUrls:[url],chainStages:["product"],chainPlacements:[{sceneId:"s",nodeId:"node"}],claim:"客户认证"};
  db.prepare("INSERT INTO industry_portraits VALUES('portrait',?,1,?,?)").run(technologyId,JSON.stringify({actors:[actor]}),today.toISOString());
  db.prepare("INSERT INTO industry_map_edits VALUES(?,'participants',?,1,?)").run(technologyId,JSON.stringify({tiers:[{level:"L5",title:"第五层",focus:"",companies:[{name:"测试股份",importance:"L1"}]}]}),today.toISOString());
  db.prepare("INSERT INTO industry_chain_edits VALUES(?,'chain',?,1,?)").run(technologyId,JSON.stringify({scenes:[{id:"s",title:"场景",note:"",items:[{id:"node",stage:"product",title:"核心产品",detail:"关键瓶颈",companies:["测试股份"],sourceUrls:[url],routeIds:[],status:"manual"}]}]}),today.toISOString());
  return {db,technologyId,url};
}
test("batch opportunity analysis validates one industry's stocks in selected order",()=>{
  const {db,technologyId}=fixture();
  try {
    db.prepare(`INSERT INTO stock_profiles(id,technology_id,ticker,company_name,quadrant,x,y,factors_json,updated_at)
      VALUES('p2',?,'603774','测试企业二','核心赢家',70,70,'{}',?)`).run(technologyId,today.toISOString());
    assert.deepEqual(validateStockOpportunityBatch(db,technologyId,["p2","p"]),["p2","p"]);
    assert.throws(()=>validateStockOpportunityBatch(db,technologyId,["p","p"]),/重复/);
    assert.throws(()=>validateStockOpportunityBatch(db,technologyId,["missing"]),/当前产业/);
  }finally{db.close();}
});
test("fifth-position company reads L1 importance, confirmed edits affect fingerprints, settings persist",()=>{
  const {db,technologyId}=fixture();
  try {
    const input=opportunityInputs(db,"p");assert.equal(input.importance,"L1");assert.equal(input.nodes.length,1);
    assert.deepEqual(input.products.map(p=>p.name),["场景 · 核心产品"]);
    saveFactorSettings(db,technologyId,85,30);
    assert.equal(getFactorSettings(db,technologyId).expectation,85);
    assert.throws(()=>saveFactorSettings(db,technologyId,200,30));
    assert.throws(()=>validateOpportunitySettings("80",60));
    saveFactorRecord(db,record({technologyId,inputFingerprint:input.inputFingerprint}));
    assert.equal(stockSnapshot(db).opportunityResults[0].contextChanged,false);
    assert.equal(getFactorStartDate(db,"p"),null);
    saveFactorStartDate(db,"p","2026-09-01");
    assert.equal(getFactorStartDate(db,"p"),"2026-09-01");
    assert.equal(stockSnapshot(db).opportunityResults[0].contextChanged,true);
    assert.throws(()=>saveFactorStartDate(db,"p","2026-02-30"));
    saveFactorStartDate(db,"p",null);
    assert.equal(stockSnapshot(db).opportunityResults[0].contextChanged,false);
    db.prepare("UPDATE industry_chain_edits SET data_json=? WHERE technology_id=?").run('{"scenes":[]}',technologyId);
    assert.equal(stockSnapshot(db).opportunityResults[0].contextChanged,true);
  }finally{db.close();}
});
test("a rule or skill update keeps another company's saved quadrant visible as an older analysis",()=>{
  const {db,technologyId}=fixture();
  try {
    const input=opportunityInputs(db,"p");
    saveFactorRecord(db,record({technologyId,inputFingerprint:input.inputFingerprint,
      version:"opportunity-factor-v6.2" as typeof FACTOR_VERSION,skillHash:"previous-skill"}));
    const saved=stockSnapshot(db).opportunityResults[0];
    assert.equal(saved.contextChanged,false);
    assert.equal(saved.ruleChanged,true);
    assert.equal(assessFactor(saved,settings,today).zone,"黄金机会区");
    assert.match(assessFactor(saved,settings,today).gaps.join("；"),/历史判断/);
  }finally{db.close();}
});
test("the mature-industry version bump does not mark V6.5 technology results as old",()=>{
  const {db,technologyId}=fixture();
  try {
    const input=opportunityInputs(db,"p");
    saveFactorRecord(db,record({technologyId,inputFingerprint:input.inputFingerprint,
      version:"opportunity-factor-v6.5" as typeof FACTOR_VERSION}));
    assert.equal(stockSnapshot(db).opportunityResults[0].ruleChanged,false);
    assert.equal(existingIndustryBenchmark(db,technologyId)?.id,"90.BK0001");
    db.prepare("UPDATE technologies SET research_mode='mature' WHERE id=?").run(technologyId);
    assert.equal(stockSnapshot(db).opportunityResults[0].ruleChanged,true);
    assert.equal(existingIndustryBenchmark(db,technologyId),null);
  }finally{db.close();}
});
test("A-share display suffix and a shared product alias retain the company's cited stage",()=>{
  const {db,technologyId}=fixture();
  try {
    db.prepare("UPDATE stock_profiles SET company_name='京东方A' WHERE id='p'").run();
    db.prepare("UPDATE industry_portraits SET portrait_json=? WHERE technology_id=?").run(JSON.stringify({actors:[{
      company:"京东方",product:"玻璃基载板（Glass Core Substrate）",claim:"已送样",sourceUrls:["https://example.com/source"]
    }]}),technologyId);
    db.prepare("UPDATE industry_map_edits SET data_json=? WHERE technology_id=? AND panel='participants'").run(
      JSON.stringify({tiers:[{level:"L2",title:"产业化",focus:"",companies:[{name:"京东方",importance:"L1"}]}]}),technologyId);
    db.prepare("UPDATE industry_chain_edits SET data_json=? WHERE technology_id=?").run(JSON.stringify({scenes:[{
      id:"s",title:"场景",note:"",items:[{id:"node",stage:"product",title:"玻璃核心基板（glass core substrate）",
        detail:"",companies:["京东方"],sourceUrls:[],routeIds:[],status:"manual"}]
    }]}),technologyId);
    const input=opportunityInputs(db,"p");
    assert.equal(input.importance,"L1");
    assert.equal(input.nodes.length,1);
    assert.equal(latestStagedDirection(input.products)?.currentStage,"E");
    db.prepare("UPDATE stock_profiles SET company_name='京东方科技集团股份有限公司' WHERE id='p'").run();
    const legalNameInput=opportunityInputs(db,"p");
    assert.equal(legalNameInput.nodes.length,1);
    assert.equal(legalNameInput.importance,"L1");
  }finally{db.close();}
});
test("mixed L2/L3 roles use the participant map's L2 importance and repair old opportunity display",()=>{
  const {db,technologyId}=fixture();
  try {
    db.prepare("UPDATE industry_map_edits SET data_json=? WHERE technology_id=? AND panel='participants'")
      .run(JSON.stringify({tiers:[{level:"L2",title:"产业化",focus:"",companies:[]},{level:"L3",title:"生态",focus:"",companies:[]}]}),technologyId);
    const row=db.prepare("SELECT portrait_json FROM industry_portraits WHERE technology_id=?").get(technologyId) as {portrait_json:string};
    const portrait=JSON.parse(row.portrait_json);
    portrait.actors=[{...portrait.actors[0],participantLevel:"L2",displayTier:1},
      {...portrait.actors[0],participantLevel:"L3",displayTier:2}];
    db.prepare("UPDATE industry_portraits SET portrait_json=? WHERE technology_id=?").run(JSON.stringify(portrait),technologyId);
    const input=opportunityInputs(db,"p");
    assert.equal(input.importance,"L2");
    saveFactorRecord(db,record({technologyId,importance:null,inputFingerprint:input.fingerprintForImportance(null),
      skillHash:loadOpportunitySkill().hash}));
    const current=stockSnapshot(db).opportunityResults[0];
    assert.equal(current.importance,"L2");
    assert.equal(current.stageReference.factor,1.2);
    assert.equal(current.contextChanged,false);
    assert.equal(assessFactor(current,settings,today).b,65);
  }finally{db.close();}
});
test("legacy multi-product results show only the latest staged node while retaining history",()=>{
  const {db,technologyId}=fixture();
  try {
    saveFactorRecord(db,record({technologyId,product:"旧产品",updatedAt:"2026-10-01"}));
    saveFactorRecord(db,record({technologyId,product:"产品A",stage:"F"}));saveFactorRecord(db,record({technologyId,product:"产品B",stage:"E"}));
    assert.deepEqual(factorSnapshot(db).opportunityResults.map(r=>r.product),["产品A"]);
    assert.equal(factorHistory(db).length,3);
  }finally{db.close();}
});
test("latest staged company node excludes unknown stages and picks the furthest A–K stage",()=>{
  const make=(id:string,stage:string|null):CompanyChainDirection=>({id,name:id,label:id,sceneTitle:"场景",stage:"product",
    item:{id,stage:"product",title:id,detail:"",companies:["测试股份"],sourceUrls:[],routeIds:[],status:"manual"},
    actors:[{company:"测试股份",product:id,stage,sourceUrls:["https://example.com/source"]}]});
  assert.equal(latestStagedDirection([make("A","D"),make("B",null),make("C","G")])?.direction.id,"C");
  assert.equal(latestStagedDirection([make("B",null)]),null);
  const fallback=opportunityDirection([make("B",null)]);
  assert.equal(fallback?.direction.id,"B");
  assert.equal(fallback?.currentStage,null);
  assert.equal(fallback?.stageAssumed,true);
  assert.equal(opportunityDirection([{...make("B",null),actors:[]}])?.stageAssumed,true);
  assert.equal(opportunityDirection([]),null);
  assert.equal(opportunityDirection([make("A","D"),make("B",null)])?.stageAssumed,false);
});
test("a sourced display of a named interposer reaches only the product prototype stage",()=>{
  const item={id:"interposer",stage:"product" as const,title:"玻璃中介层",detail:"",companies:["沃格光电"],
    sourceUrls:[],routeIds:[],status:"manual" as const};
  const product:CompanyChainDirection={id:"s:interposer",name:item.title,label:item.title,sceneTitle:"场景",stage:"product",item,
    actors:[{company:"沃格光电",product:"四层线路interposer玻璃基板",claim:"展示四层线路interposer玻璃基板。",
      sourceUrls:["https://example.com/company"]}]};
  const application:CompanyChainDirection={...product,id:"s:application",stage:"application",
    item:{...item,id:"application",stage:"application"}};
  assert.equal(latestStagedDirection([product,application])?.currentStage,"C");
  assert.equal(latestStagedDirection([product,application])?.stageFromDisplay,true);
  assert.equal(latestStagedDirection([application]),null);
  assert.equal(latestStagedDirection([{...product,actors:[{...product.actors[0],claim:"部分产品小批量供货"}]}]),null);
});
test("end-to-end opportunity research saves and displays results without any financial report or valuation inputs",async()=>{
  const {db,technologyId,url}=fixture();
  const source={url,title:"产品进展",date:"2026-09-21",publisher:"公司",content:"2026年9月21日，测试股份启动测试产品研发，产品已实现核心瓶颈突破并开展客户认证。",summary:""};
  const proof={sourceUrls:[url],sourceQuotes:[{url,quote:source.content}]};
  try {
    linkTestIndex(db,technologyId);
    saveFactorSettings(db,technologyId,80,20);
    let prompt="";
    const actualToday=new Date();const asOf=actualToday.toISOString().slice(0,10);
    const makeBars=(base:number,last:number)=>[...bars(base,last).slice(0,20),{date:asOf,close:last}];
    const success=await analyzeFactorOpportunity(db,"test-job","p",false,[],{
      loadProfile:()=>({id:"test",name:"test",baseUrl:"https://example.com",model:"test",taskModel:"test",apiKey:"test"}),
      collect:async()=>[source],
      askModel:async(_db,_p,_kind,input)=>{prompt=input;return {association:{date:source.date,description:"产品研发",...proof},benchmark:{id:"90.BK0001",name:"测试产业",reason:"产业一致"},products:[{name:"场景 · 核心产品",criticality:null,explanation:"证据不足"}]};},
      fetchFactorHistory:async(_db,secid,forceRefresh)=>({bars:(assert.equal(forceRefresh,secid!=="1.603773"),secid)==="1.603773"?makeBars(10,18):secid==="1.000300"?makeBars(100,115):makeBars(100,160),name:secid==="90.BK0001"?"测试产业":"行情",url:`https://example.com/history/${secid}`}),
    });
    assert.equal(success,true);
    assert.match(prompt,/不需要财报/);
    const result=stockSnapshot(db).opportunityResults[0];
    assert.equal(result.importance,"L1");assert.equal(result.criticality,50);assert.equal(result.criticalitySource,"default");
    assert.match(result.gaps.join("；"),/中性 50 分/);
    assert.equal(assessFactor(result,{...settings,windowDays:20},new Date()).confidence,"低");
    assert.equal(result.stageReference.factor,1.2);
    assert.equal(result.association?.date,source.date);assert.equal(result.contextChanged,false);
    assert.equal(result.skillHash,loadOpportunitySkill().hash);
    assert.match(prompt,/AI提取JSON契约/);
    assert.match(prompt,/criticality 数值 0\/25\/50\/75\/100/);
    assert.match(prompt,/不得由 L1\/L2\/L3 企业角色换算/);
    assert.ok(Math.abs(result.pricing!.industryExcess!-.125)<1e-10);
    assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='stock_valuation_models'").get()?.n,0);
  }finally{db.close();}
});
test("mature industry opportunity skips capability AI and uses a two-year price baseline",async()=>{
  const {db,technologyId}=fixture();
  try {
    db.prepare("UPDATE technologies SET research_mode='mature' WHERE id=?").run(technologyId);
    linkTestIndex(db,technologyId);
    const asOf=new Date().toISOString().slice(0,10);
    const baseline=factorBaselineDate(asOf,730,[],null,"mature").startDate;
    const requested:string[]=[];
    const success=await analyzeFactorOpportunity(db,"test-job","p",false,[],{
      loadProfile:()=>({id:"test",name:"test",baseUrl:"https://example.com",model:"test",taskModel:"test",apiKey:"test"}),
      collect:async()=>[],askModel:async()=>{throw new Error("mature industries must not request capability scores");},
      fetchFactorHistory:async(_db,secid,_force,_asOf,startDate)=>{
        if(startDate)requested.push(startDate);
        return {bars:[{date:baseline,close:secid==="1.603773"?10:100},{date:asOf,close:secid==="1.603773"?18:secid==="1.000300"?115:160}],
          name:secid==="90.BK0001"?"测试产业":"行情",url:`https://example.com/${secid}`};
      },
    });
    assert.equal(success,true);
    assert.ok(requested.includes(baseline));
    const result=stockSnapshot(db).opportunityResults[0];
    assert.equal(result.researchMode,"mature");
    assert.equal(result.stageReference.factor,1);
    assert.equal(result.criticality,null);
    assert.equal(result.pricing?.requestedStartDate,baseline);
    assert.equal(assessFactor(result,getFactorSettings(db,technologyId)).score,54);
  }finally{db.close();}
});
test("a temporary market disconnect leaves the prior opportunity result intact",async()=>{
  const {db,technologyId}=fixture();
  try {
    linkTestIndex(db,technologyId);
    const prior=record({technologyId});
    saveFactorRecord(db,prior);
    await assert.rejects(analyzeFactorOpportunity(db,"test-job","p",false,[],{
      loadProfile:()=>({id:"test",name:"test",baseUrl:"https://example.com",model:"test",taskModel:"test",apiKey:"test"}),
      collect:async()=>[],askModel:async()=>({association:null,products:[]}),
      fetchFactorHistory:async()=>{throw new MarketConnectionError("历史日线",new TypeError("fetch failed"));},
    }),MarketConnectionError);
    assert.equal(factorSnapshot(db).opportunityResults[0].updatedAt,prior.updatedAt);
    assert.equal(factorSnapshot(db).opportunityResults[0].pricing?.asOf,prior.pricing?.asOf);
  }finally{db.close();}
});
test("a cached stock series covering the saved quote date is reused without another request",async()=>{
  const {db}=fixture();
  try {
    factorSnapshot(db);
    db.prepare("INSERT INTO stock_opportunity_market_cache(cache_key,payload_json,fetched_at) VALUES(?,?,?)")
      .run("qfq-price-v1:1.603773",JSON.stringify({name:"测试股份",bars:[{date:"2026-10-27",close:10}]}),"2026-10-20T00:00:00Z");
    const history=await fetchFactorHistory(db,"1.603773",false,"2026-10-27");
    assert.equal(history.bars.at(-1)?.close,10);
  }finally{db.close();}
});
test("opportunity point history fetches only two bounded ranges and reuses the current cache",async()=>{
  const {db}=fixture();
  const originalFetch=globalThis.fetch;
  const requests:string[]=[];
  const asOf=new Date().toISOString().slice(0,10);
  try {
    globalThis.fetch=(async(input:RequestInfo|URL)=>{
      const url=String(input);requests.push(url);
      const latest=new URL(url).searchParams.get("end")===asOf.replaceAll("-","");
      const bar=latest?`${asOf},1,20`:`2026-09-15,1,10`;
      return new Response(JSON.stringify({rc:0,data:{code:"603773",name:"测试股份",klines:[bar]}}));
    }) as typeof fetch;
    const first=await fetchFactorHistory(db,"1.603773",false,asOf,"2026-09-15");
    assert.equal(requests.length,2);
    assert.deepEqual(first.bars.map(bar=>bar.close),[10,20]);
    assert.equal(akshareEastmoneyUrl(first.latestUrl!),requests[1]);
    await fetchFactorHistory(db,"1.603773",false,asOf,"2026-09-15");
    assert.equal(requests.length,2);
    assert.equal(db.prepare("SELECT count(*) AS n FROM stock_opportunity_market_cache WHERE cache_key='qfq-price-v1:1.603773'").get()?.n,0);
  }finally{globalThis.fetch=originalFetch;db.close();}
});
test("opportunity research continues on a confirmed company node with no sourced A-K stage",async()=>{
  const {db,technologyId,url}=fixture();
  try {
    linkTestIndex(db,technologyId);
    const saved=db.prepare("SELECT portrait_json FROM industry_portraits WHERE technology_id=?").get(technologyId) as {portrait_json:string};
    const portrait=JSON.parse(saved.portrait_json);
    portrait.actors[0].stage=null;
    portrait.actors[0].claim="公司正在研发测试产品，产业化阶段待核验。";
    db.prepare("UPDATE industry_portraits SET portrait_json=? WHERE technology_id=?").run(JSON.stringify(portrait),technologyId);
    saveFactorSettings(db,technologyId,80,20);
    const source={url,title:"产品研发",date:"2026-09-21",publisher:"公司",content:"2026年9月21日，测试股份启动测试产品研发。",summary:""};
    const proof={sourceUrls:[url],sourceQuotes:[{url,quote:source.content}]};
    const asOf=new Date().toISOString().slice(0,10);
    const makeBars=(base:number,last:number)=>[...bars(base,last).slice(0,20),{date:asOf,close:last}];
    const success=await analyzeFactorOpportunity(db,"test-job","p",false,[],{
      loadProfile:()=>({id:"test",name:"test",baseUrl:"https://example.com",model:"test",taskModel:"test",apiKey:"test"}),
      collect:async()=>[source],
      askModel:async()=>({association:{date:source.date,description:"产品研发",...proof},
        benchmark:{id:"90.BK0001",name:"测试产业",reason:"产业一致"},
        products:[{name:"核心产品",nodeIds:["node"],criticality:75,explanation:"与核心瓶颈有关",...proof}]}),
      fetchFactorHistory:async(_db,secid)=>({bars:secid==="1.603773"?makeBars(10,18):secid==="1.000300"?makeBars(100,115):makeBars(100,160),
        name:secid==="90.BK0001"?"测试产业":"行情",url:`https://example.com/history/${secid}`}),
    });
    assert.equal(success,true);
    const result=stockSnapshot(db).opportunityResults[0];
    assert.equal(result.stage,null);
    assert.equal(result.stageAssumption,"A");
    assert.equal(result.criticality,75);
    assert.equal(result.criticalitySource,"model");
    assert.equal(result.stageReference.factor,1);
    assert.equal(assessFactor(result,{...settings,windowDays:20},new Date()).confidence,"低");
  }finally{db.close();}
});
test("a second stock in the same industry uses the linked index",async()=>{
  const {db,technologyId,url}=fixture();
  try {
    linkTestIndex(db,technologyId);
    saveFactorRecord(db,record({technologyId}));
    assert.equal(existingIndustryBenchmark(db,technologyId)?.id,"90.BK0001");
    db.prepare(`INSERT INTO stock_profiles(id,technology_id,ticker,company_name,quadrant,x,y,factors_json,updated_at)
      VALUES('p2',?,'603774','测试股份二','核心赢家',75,75,'{}',?)`).run(technologyId,today.toISOString());
    const portraitRow=db.prepare("SELECT portrait_json FROM industry_portraits WHERE technology_id=?").get(technologyId) as {portrait_json:string};
    const portrait=JSON.parse(portraitRow.portrait_json);
    portrait.actors.push({...portrait.actors[0],company:"测试股份二"});
    db.prepare("UPDATE industry_portraits SET portrait_json=? WHERE technology_id=?").run(JSON.stringify(portrait),technologyId);
    const chainRow=db.prepare("SELECT data_json FROM industry_chain_edits WHERE technology_id=?").get(technologyId) as {data_json:string};
    const chain=JSON.parse(chainRow.data_json);
    chain.scenes[0].items[0].companies.push("测试股份二");
    db.prepare("UPDATE industry_chain_edits SET data_json=? WHERE technology_id=?").run(JSON.stringify(chain),technologyId);
    saveFactorSettings(db,technologyId,80,20);
    const source={url,title:"公司产品进展",date:"2026-09-21",publisher:"公司",
      content:"2026年9月21日，测试股份二启动测试产品研发并开展客户认证。",summary:""};
    const proof={sourceUrls:[url],sourceQuotes:[{url,quote:source.content}]};
    const asOf=new Date().toISOString().slice(0,10);
    const makeBars=(base:number,last:number)=>[...bars(base,last).slice(0,20),{date:asOf,close:last}];
    const saved=await analyzeFactorOpportunity(db,"test-job","p2",false,[],{
      loadProfile:()=>({id:"test",name:"test",baseUrl:"https://example.com",model:"test",taskModel:"test",apiKey:"test"}),
      collect:async()=>[source],
      askModel:async()=>({association:{date:source.date,description:"产品研发",...proof},benchmark:null,
        products:[{name:"场景 · 核心产品",nodeIds:["node"],criticality:75,explanation:"解决瓶颈",...proof}]}),
      fetchFactorHistory:async(_db,secid)=>({bars:secid==="1.603774"?makeBars(10,18):secid==="1.000300"?makeBars(100,115):makeBars(100,160),
        name:secid==="90.BK0001"?"测试产业":"行情",url:`https://example.com/history/${secid}`}),
    });
    assert.equal(saved,true);
    const result=factorSnapshot(db).opportunityResults.find(item=>item.profileId==="p2");
    assert.equal(result?.pricing?.benchmarkId,"90.BK0001");
    assert.ok(result?.pricing?.industryExcess!=null);
  }finally{db.close();}
});

test("a company absent from all chain nodes gets no placeholder product or stale current result",async()=>{
  const {db,technologyId}=fixture();
  try {
    saveFactorRecord(db,record({technologyId,product:"旧产品"}));
    db.prepare("UPDATE industry_chain_edits SET data_json=? WHERE technology_id=?").run(JSON.stringify({scenes:[{id:"s",title:"场景",note:"",items:[{id:"node",stage:"product",title:"核心产品",detail:"",companies:["其他公司"],sourceUrls:[],routeIds:[],status:"manual"}]}]}),technologyId);
    db.prepare("UPDATE industry_portraits SET portrait_json=? WHERE technology_id=?").run('{"actors":[]}',technologyId);
    let called=false;
    const success=await analyzeFactorOpportunity(db,"test-job","p",false,[],{
      loadProfile:()=>({id:"test",name:"test",baseUrl:"https://example.com",model:"test",taskModel:"test",apiKey:"test"}),
      collect:async()=>[],askModel:async()=>{called=true;return {};},
    });
    assert.equal(success,false);
    assert.equal(called,false);
    assert.equal(stockSnapshot(db).opportunityResults.length,0);
    assert.equal(factorHistory(db).length,1);
  }finally{db.close();}
});


test("newly listed stock shifts the default comparison baseline to its first trading day", () => {
  const stock=[{date:"2026-08-19",close:845},{date:"2026-10-23",close:900}];
  const market=[{date:"2024-05-21",close:100},{date:"2026-08-19",close:120},{date:"2026-10-23",close:125}];
  const industry=[{date:"2024-05-21",close:100},{date:"2026-08-19",close:150},{date:"2026-10-23",close:160}];
  const result=priceComparison(stock,market,industry,"2023-07-12",365,{id:"90.BK1175",name:"具身智能"},[],today);
  assert.equal(result.requestedStartDate,"2026-08-19");
  assert.equal(result.startDateMode,"stock-first");
  assert.deepEqual(result.baselineDates,{stock:"2026-08-19",market:"2026-08-19",industry:["2026-08-19"]});
  assert.throws(()=>priceComparison(stock,market,industry,"2023-07-12",365,{id:"90.BK1175",name:"具身智能"},[],today,"2026-08-18"),/早于股票首个交易日/);
});
