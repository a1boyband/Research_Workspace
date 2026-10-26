import test from "node:test";
import assert from "node:assert/strict";
import { openStore, createDomain, createTechnology } from "../src/lib/v2/store";
import { stockSnapshot } from "../src/lib/stock/store";
import { assessFactor, defaultOpportunitySettings, factorPriceScenario, opportunityPointX, FACTOR_VERSION, neutralStage, priceComparison, relativeReturn, stageReference, StartDateBeforeIndustryError, validateOpportunitySettings, type DailyPrice, type FactorRecord } from "../src/lib/stock/opportunity-factor";
import { factorHistory, factorSnapshot, getFactorSettings, getFactorStartDate, saveFactorRecord, saveFactorSettings, saveFactorStartDate } from "../src/lib/stock/opportunity-factor-store";
import { latestStagedDirection, type CompanyChainDirection } from "../src/lib/stock/chain-company-directions";
import { opportunityInputs } from "../src/lib/stock/opportunity-factor-context";
import { analyzeFactorOpportunity, verifiedAssociation } from "../src/lib/stock/opportunity-factor-research";
import { existingIndustryBenchmark, historyUrl, parseHistory } from "../src/lib/stock/opportunity-factor-market";
import { loadOpportunitySkill } from "../src/lib/stock/opportunity-skill";
import { retireFinancialValuation } from "../src/lib/stock/retire-financial-valuation";
import { validateStockOpportunityBatch } from "../src/lib/stock/research";

const today=new Date("2026-10-24T08:00:00Z");
const days=Array.from({length:20},(_,i)=>`2026-09-${String(i+1).padStart(2,"0")}`);
const bars=(base:number,last:number):DailyPrice[]=>[...days.map(date=>({date,close:base})),{date:"2026-10-23",close:last}];
const pricing=()=>priceComparison(bars(10,18),bars(100,115),bars(100,160),"2026-09-21",20,{id:"90.BK0001",name:"测试产业"},[],today);
const record=(overrides:Partial<FactorRecord>={}):FactorRecord=>({version:FACTOR_VERSION,profileId:"p",technologyId:"t",ticker:"603773",companyName:"测试股份",product:"测试产品",stage:"E",importance:"L1",breadth:80,criticality:75,chainExplanation:"直接解决瓶颈",chainNodes:["工艺"],association:{date:"2026-09-21",description:"研发",sourceUrl:"https://example.com/source",quote:"公司启动测试产品研发"},pricing:pricing(),stageReference:{...neutralStage},gaps:[],sourceUrls:[],updatedAt:today.toISOString(),inputFingerprint:"f",windowDays:20,model:"test",...overrides});
const settings={...defaultOpportunitySettings("t"),windowDays:20,expectation:80};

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
test("baseline excludes association day and rejects incomplete or stale daily histories",()=>{
  const p=priceComparison([...bars(10,18),{date:"2026-09-21",close:500}],bars(100,115),[],"2026-09-21",20,null,[],today);
  assert.equal(p.basePrice,10);assert.equal(p.industryExcess,null);
  assert.throws(()=>priceComparison(bars(10,18).slice(15),bars(100,115),[],"2026-09-21",20,null,[],today),/共同交易日/);
  assert.throws(()=>priceComparison(bars(10,18),bars(100,115).slice(15),[],"2026-09-21",20,null,[],today),/共同交易日/);
  assert.throws(()=>priceComparison(bars(10,18),bars(100,115),[],"2026-09-21",20,null,[],new Date("2026-11-20")),/最近/);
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
  assert.equal(manual.baselineStart,"2024-05-23");
  assert.equal(manual.startDateMode,"manual");
});
test("known index start rejects an earlier saved date before paid AI research",async()=>{
  const {db,technologyId}=fixture();
  try {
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
test("evidence verification rejects snippets, invented dates and unsupported CAGR numbers",()=>{
  const url="https://example.com/source",quote="2026年9月21日，公司启动测试产品研发。";
  const source={url,title:"公司进展",date:"2026-09-21",publisher:"公司",content:quote,summary:quote};
  const item={date:"2026-09-21",description:"启动研发",sourceUrls:[url],sourceQuotes:[{url,quote}]};
  assert.ok(verifiedAssociation(item,[source],"2026-10-24"));
  assert.equal(verifiedAssociation({...item,date:"2026-01-01"},[source],"2026-10-24"),null);
  assert.equal(verifiedAssociation(item,[{...source,content:""}],"2026-10-24"),null);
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
      skillHash:"64c157f820aac0b9afa19fc5aa369fb85cf2f4a9713c79f4bf55462fab00fb13"}));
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
    saveFactorSettings(db,technologyId,80,20);
    let prompt="";
    const actualToday=new Date();const asOf=actualToday.toISOString().slice(0,10);
    const makeBars=(base:number,last:number)=>[...bars(base,last).slice(0,20),{date:asOf,close:last}];
    const success=await analyzeFactorOpportunity(db,"test-job","p",false,[],{
      loadProfile:()=>({id:"test",name:"test",baseUrl:"https://example.com",model:"test",taskModel:"test",apiKey:"test"}),
      collect:async()=>[source],benchmarkCandidates:async()=>[{id:"90.BK0001",name:"测试产业",reason:"匹配"}],
      askModel:async(_db,_p,_kind,input)=>{prompt=input;return {association:{date:source.date,description:"产品研发",...proof},benchmark:{id:"90.BK0001",name:"测试产业",reason:"产业一致"},products:[{name:"场景 · 核心产品",nodeIds:["node"],criticality:75,explanation:"直接解决核心瓶颈",forecasts:[],...proof}]};},
      fetchFactorHistory:async(_db,secid)=>({bars:secid==="1.603773"?makeBars(10,18):secid==="1.000300"?makeBars(100,115):makeBars(100,160),name:secid==="90.BK0001"?"测试产业":"行情",url:`https://example.com/history/${secid}`}),
    });
    assert.equal(success,true);
    assert.match(prompt,/不需要财报/);
    const result=stockSnapshot(db).opportunityResults[0];
    assert.equal(result.importance,"L1");assert.equal(result.criticality,75);assert.equal(result.stageReference.factor,1.2);
    assert.equal(result.association?.date,source.date);assert.equal(result.contextChanged,false);
    assert.equal(result.skillHash,loadOpportunitySkill().hash);
    assert.match(prompt,/AI提取JSON契约/);
    assert.ok(Math.abs(result.pricing!.industryExcess!-.125)<1e-10);
    assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='stock_valuation_models'").get()?.n,0);
  }finally{db.close();}
});
test("a second stock in the same industry reuses its first verified index without another catalog lookup",async()=>{
  const {db,technologyId,url}=fixture();
  try {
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
    let catalogCalled=false;
    const saved=await analyzeFactorOpportunity(db,"test-job","p2",false,[],{
      loadProfile:()=>({id:"test",name:"test",baseUrl:"https://example.com",model:"test",taskModel:"test",apiKey:"test"}),
      collect:async()=>[source],benchmarkCandidates:async()=>{catalogCalled=true;return [];},
      askModel:async()=>({association:{date:source.date,description:"产品研发",...proof},benchmark:null,
        products:[{name:"场景 · 核心产品",nodeIds:["node"],criticality:75,explanation:"解决瓶颈",...proof}]}),
      fetchFactorHistory:async(_db,secid)=>({bars:secid==="1.603774"?makeBars(10,18):secid==="1.000300"?makeBars(100,115):makeBars(100,160),
        name:secid==="90.BK0001"?"测试产业":"行情",url:`https://example.com/history/${secid}`}),
    });
    assert.equal(saved,true);
    assert.equal(catalogCalled,false);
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
      collect:async()=>[],benchmarkCandidates:async()=>[],askModel:async()=>{called=true;return {};},
    });
    assert.equal(success,false);
    assert.equal(called,false);
    assert.equal(stockSnapshot(db).opportunityResults.length,0);
    assert.equal(factorHistory(db).length,1);
  }finally{db.close();}
});

test("retired valuations and their private logs are removed without deleting current opportunity results or company research",()=>{
  const {db,technologyId}=fixture();
  try {
    db.prepare("DELETE FROM settings WHERE key='financial_valuation_v4_v5_retired'").run();
    db.exec("CREATE TABLE stock_valuation_models(profile_id TEXT,payload_json TEXT); CREATE TABLE stock_valuation_history(payload_json TEXT); CREATE TABLE stock_valuation_gaps(profile_id TEXT);");
    db.prepare("INSERT INTO stock_valuation_models VALUES('p',?)").run('{"method":"opportunity-v5"}');
    db.prepare("INSERT INTO stock_valuation_history VALUES(?)").run('{"method":"opportunity-v4"}');
    for(const [id,kind] of [["old","stock-valuation"],["new","stock-opportunity"],["portrait","industry-portrait"]])
      db.prepare("INSERT INTO ai_jobs VALUES(?,?,?,?,?,?,?,?)").run(id,kind,"p","success","",null,"now","now");
    db.prepare("INSERT INTO ai_runs VALUES(?,?,?,?,?,?,?,?,?,?)").run("old-run","old","stock-valuation","model","{}","{}","success",null,"now","now");
    saveFactorRecord(db,record({technologyId}));
    retireFinancialValuation(db);
    assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name='stock_valuation_models'").get(),undefined);
    assert.equal(db.prepare("SELECT 1 FROM ai_jobs WHERE id='old'").get(),undefined);
    assert.ok(db.prepare("SELECT 1 FROM ai_jobs WHERE id='new'").get());
    assert.ok(db.prepare("SELECT 1 FROM industry_portraits").get());
    assert.ok(db.prepare("SELECT 1 FROM stock_profiles").get());
    assert.equal(factorSnapshot(db).opportunityResults.length,1);
    retireFinancialValuation(db);
    assert.equal(factorSnapshot(db).opportunityResults.length,1);
  }finally{db.close();}
});
