import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { forecastEstimateUsable } from "../src/lib/v2/forecast";
import { displayCoreLeaders } from "../src/lib/v2/candidate-summary";
import { openStore, createDomain, renameDomain, saveDomain, addMediaTags, addCoreCompanyTags, deleteCoreCompanyTag, saveForecastInstitutionRule, deleteForecastInstitutionRule, applyForecastInstitutionResults, deleteDomain, createTechnology, deleteTechnology, recordDiscoveredTechnology, saveTechnology, applyTechnologyAiAssessment, applyCandidateL1Assessment, applyCandidateOutlook, addEvidence, evidenceStance, setEvidenceScope, addGate, review, verifyAllEvidence, snapshot } from "../src/lib/v2/store";

test("mature industry keeps its introduction and core companies without a technology stage or market forecast", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "金融业");
  const id = createTechnology(db, { domainId, name: "银行", researchMode: "mature" });
  saveTechnology(db, { id, definition: "银行提供存贷款、支付结算与金融服务。", leaders: ["工商银行"] });
  const row = db.prepare("SELECT research_mode,stage,definition,market_estimate_json,manual_core_leaders_json FROM technologies WHERE id=?").get(id) as Record<string, unknown>;
  assert.equal(row.research_mode, "mature");
  assert.equal(row.stage, null);
  assert.equal(row.definition, "银行提供存贷款、支付结算与金融服务。");
  assert.deepEqual(JSON.parse(String(row.manual_core_leaders_json)), ["工商银行"]);
  assert.equal(row.market_estimate_json, "{}");
  db.close();
});

test("renaming a domain preserves its technologies, media tags and core-company associations", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "AI");
  const technologyId = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
  addMediaTags(db, domainId, "OFC");
  addCoreCompanyTags(db, domainId, "NVIDIA");
  renameDomain(db, domainId, "芯片半导体");
  assert.equal((db.prepare("SELECT name FROM domains WHERE id=?").get(domainId) as { name: string }).name, "芯片半导体");
  assert.equal((db.prepare("SELECT domain_id FROM technologies WHERE id=?").get(technologyId) as { domain_id: string }).domain_id, domainId);
  assert.equal((db.prepare("SELECT count(*) AS n FROM research_tags WHERE domain_id=?").get(domainId) as { n: number }).n, 1);
  assert.equal((db.prepare("SELECT count(*) AS n FROM domain_leaders WHERE domain_id=?").get(domainId) as { n: number }).n, 1);
  assert.throws(() => renameDomain(db, domainId, ""), /不能为空/);
  db.close();
});

test("positive evidence enters automatically while reverse evidence alerts and awaits review", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "AI");
  const first = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
  const second = createTechnology(db, { domainId, name: "CoPoS" });
  const positive = addEvidence(db, { technologyId: first, title: "客户认证通过", url: "https://example.com/positive" });
  const pending = addEvidence(db, { technologyId: first, title: "客户认证未通过", url: "https://example.com/new" });
  const other = addEvidence(db, { technologyId: second, title: "产线投资延期", url: "https://example.com/ai" });
  const rejected = addEvidence(db, { technologyId: second, title: "项目终止", url: "https://example.com/rejected" });
  assert.equal((db.prepare("SELECT review_state FROM evidence WHERE id=?").get(positive) as { review_state: string }).review_state, "auto_accepted");
  assert.throws(() => review(db, "evidence", positive, "verified", "不需要"), /无需人工核验/);
  assert.equal((db.prepare("SELECT count(*) AS n FROM events WHERE kind='reverse-evidence' AND read_at IS NULL").get() as { n: number }).n, 3);
  review(db, "evidence", rejected, "rejected", "原文不支持");
  assert.equal(verifyAllEvidence(db), 2);
  assert.equal(verifyAllEvidence(db), 0);
  const states = db.prepare("SELECT id,review_state FROM evidence").all() as { id: string; review_state: string }[];
  assert.equal(states.find((item) => item.id === pending)?.review_state, "verified");
  assert.equal(states.find((item) => item.id === other)?.review_state, "verified");
  assert.equal(states.find((item) => item.id === rejected)?.review_state, "rejected");
  assert.equal(states.find((item) => item.id === positive)?.review_state, "auto_accepted");
  assert.equal(evidenceStance({title: "客户认证未通过"}), "contradicts");
  db.close();
});

test("a newly identified reverse claim reopens a previously accepted source", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "AI");
  const technologyId = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
  const id = addEvidence(db, { technologyId, title: "客户验证公告", url: "https://example.com/source", contentExcerpt: "同一原文内容" });
  db.prepare("UPDATE evidence SET review_state='verified' WHERE id=?").run(id);
  assert.equal(addEvidence(db, { technologyId, title: "客户验证公告", url: "https://example.com/source", contentExcerpt: "同一原文内容", stance: "contradicts" }), id);
  const row = db.prepare("SELECT stance,review_state FROM evidence WHERE id=?").get(id) as { stance: string; review_state: string };
  assert.equal(row.stance, "contradicts");
  assert.equal(row.review_state, "unreviewed");
  assert.equal((db.prepare("SELECT count(*) AS n FROM events WHERE evidence_id=? AND kind='reverse-evidence'").get(id) as { n: number }).n, 1);
  db.close();
});

test("catalyst events and evidence accumulate independently of portrait membership", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "AI");
  const technologyId = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
  const firstUrl = "https://example.com/first";
  const secondUrl = "https://example.com/second";
  addEvidence(db, { technologyId, title: "客户送样", url: firstUrl });
  applyCandidateOutlook(db, technologyId, { catalysts: [{ title: "客户认证结果", sourceUrls: [firstUrl] }],
    nextGate: { criterion: "首批商业订单", sourceUrls: [firstUrl] } });
  addEvidence(db, { technologyId, title: "试产进展", url: secondUrl });
  applyCandidateOutlook(db, technologyId, { catalysts: [{ title: "中试良率披露", sourceUrls: [secondUrl] }] });
  applyCandidateOutlook(db, technologyId, { catalysts: [{ title: "客户认证结果", sourceUrls: [firstUrl] }] });
  db.prepare("INSERT INTO industry_portraits VALUES(?,?,?,?,?)").run("portrait-v1", technologyId, 1,
    JSON.stringify({ actors: [{ company: "旧企业" }] }), new Date().toISOString());
  db.prepare("INSERT INTO industry_portraits VALUES(?,?,?,?,?)").run("portrait-v2", technologyId, 2,
    JSON.stringify({ actors: [] }), new Date().toISOString());
  const state = snapshot(db);
  assert.equal(state.evidence.filter((item) => item.technology_id === technologyId).length, 2);
  assert.deepEqual(state.events.map((item) => item.kind).sort(), ["catalyst", "catalyst", "reassessment-gate"]);
  assert.ok(state.events.every((item) => item.evidence_url));
  db.close();
});
import { activeDomainScanJobs, candidateL1SourceUrls, discoveryCandidateProfile, isSystemicTechnologyCandidate, matchingForecastInstitutions, portraitCitations, startIndustryPortrait } from "../src/lib/v2/research";

test("forecast institution tags seed all six topic groups and match the configured three", () => {
  const db = openStore(":memory:");
  const rules = snapshot(db).forecastInstitutionRules;
  assert.equal(rules.length, 6);
  assert.deepEqual(matchingForecastInstitutions("玻璃基板/TGV", rules), ["Yole Group", "TechInsights", "TrendForce"]);
  assert.deepEqual(matchingForecastInstitutions("CPO 光互连", rules), ["LightCounting", "TrendForce", "Dell'Oro Group"]);
  assert.deepEqual(matchingForecastInstitutions("HBM3E", rules), ["TrendForce", "Omdia", "WSTS"]);
  const id = saveForecastInstitutionRule(db, { topics: "灵巧手、机器人", institutions: "IDC、Gartner、Forrester" });
  assert.deepEqual(matchingForecastInstitutions("灵巧手", snapshot(db).forecastInstitutionRules), ["IDC", "Gartner", "Forrester"]);
  deleteForecastInstitutionRule(db, id);
  assert.deepEqual(matchingForecastInstitutions("灵巧手", snapshot(db).forecastInstitutionRules), []);
  db.close();
});

test("three institution results retain attribution and reject unrelated URLs", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "AI");
  const technologyId = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
  const url = "https://example.com/yole";
  addEvidence(db, { technologyId, title: "Yole 预测", url, contentExcerpt: "目标市场预测" });
  applyForecastInstitutionResults(db, technologyId, [
    { institution: "Yole Group", summary: "目标市场增长", estimate: "100亿元", scope: "目标市场", period: "2030", sourceUrls: [url] },
    { institution: "TechInsights", summary: "无资料", sourceUrls: [] },
    { institution: "TrendForce", summary: "不能引用别人的地址", sourceUrls: ["https://invalid.example"] },
  ]);
  const rows = JSON.parse(snapshot(db).technologies[0].forecast_institution_results_json);
  assert.deepEqual(rows.map((row:{institution:string;status:string})=>[row.institution,row.status]), [["Yole Group","found"],["TechInsights","no_result"],["TrendForce","no_result"]]);
  assert.equal(rows[0].estimate, "100亿元");
  db.close();
});

test("conflicting institution estimates remain visible but are not promoted as the market headline", () => {
  assert.equal(forecastEstimateUsable({ estimate: "4.6亿美元", scope: "玻璃芯基板", period: "2030年", caveat: "另一来源为2.75亿美元，口径不一致" }), false);
  assert.equal(forecastEstimateUsable({ estimate: "4.6亿美元", scope: "玻璃芯基板", period: "2030年", caveat: "乐观情景" }), true);
});

test("L1 screening accepts a cited search result without a verbatim page quote", () => {
  const result = { title: "架构路线图", url: "https://example.com/roadmap", summary: "企业公布目标技术架构", content: "", publisher: "企业", date: "2026-10-20" };
  assert.deepEqual(candidateL1SourceUrls({ sourceUrls: [result.url], sourceQuotes: [] }, [result]), [result.url]);
  assert.deepEqual(candidateL1SourceUrls({ sourceUrls: ["https://other.example/hallucinated"] }, [result]), []);
});

test("industry portrait accepts only exact excerpts from this search and keeps prior versions", () => {
  const source = { title: "企业公告", url: "https://example.com/fact", summary: "", content: "公司披露玻璃通孔加工方案完成了客户送样验证。", publisher: "公司", date: "2026-10-19" };
  const proof = { sourceUrls: [source.url], sourceQuotes: [{ url: source.url, quote: "玻璃通孔加工方案完成了客户送样验证" }] };
  assert.deepEqual(portraitCitations(proof, [source]), [source.url]);
  assert.deepEqual(portraitCitations({ ...proof, sourceQuotes: [{ url: source.url, quote: "已获得大规模订单" }] }, [source]), []);
  assert.deepEqual(portraitCitations({ ...proof, sourceUrls: ["https://elsewhere.example/fact"] }, [source]), []);
  const db = openStore(":memory:");
  const domainId = createDomain(db, "AI");
  const technologyId = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
  assert.throws(() => startIndustryPortrait(db, technologyId), /只有已观察/);
  db.prepare("INSERT INTO industry_portraits VALUES(?,?,?,?,?)").run("v1", technologyId, 1, JSON.stringify({ routes: [] }), "2026-10-19T00:00:00Z");
  db.prepare("INSERT INTO industry_portraits VALUES(?,?,?,?,?)").run("v2", technologyId, 2, JSON.stringify({ routes: [{ name: "玻璃核心基板" }] }), "2026-10-19T01:00:00Z");
  assert.equal(snapshot(db).industryPortraits[0].version, 2);
  assert.equal((db.prepare("SELECT count(*) AS n FROM industry_portraits WHERE technology_id=?").get(technologyId) as {n:number}).n, 2);
  db.close();
});

test("industry portrait cannot restart while the same industry's article-stage task is pending", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "机器人");
  const technologyId = createTechnology(db, { domainId, name: "具身智能" });
  db.prepare("UPDATE technologies SET watch_state='watched' WHERE id=?").run(technologyId);
  for (const status of ["queued", "running"]) {
    db.prepare("DELETE FROM ai_jobs WHERE id='stage-test'").run();
    db.prepare("INSERT INTO ai_jobs VALUES(?,?,?,?,?,?,?,?)")
      .run("stage-test", "company-stage", technologyId, status, "逐篇研判", null, "2026-10-26", "2026-10-26");
    assert.throws(() => startIndustryPortrait(db, technologyId), /逐篇研判尚未完成/);
    assert.equal((db.prepare("SELECT count(*) n FROM ai_jobs WHERE kind='industry-portrait'").get() as {n:number}).n, 0);
  }
  db.close();
});

test("media and core-company tags support batches without replacing existing discovery keywords", () => {
  const db = openStore(":memory:");
  const ai = createDomain(db, "AI");
  const other = createDomain(db, "机器人");
  saveDomain(db, { id: ai, name: "AI", coreCompanies: "NVIDIA\nMicrosoft" });
  const nvidia = snapshot(db).leaders.find((leader) => leader.domain_id === ai && leader.name === "NVIDIA")!;
  assert.equal(addMediaTags(db, ai, "OFC、WAIC, OFC\nC114"), 3);
  assert.equal(addMediaTags(db, ai, "WAIC"), 0);
  assert.equal(addCoreCompanyTags(db, ai, "NVIDIA、AMD，Google"), 2);
  assert.equal(addCoreCompanyTags(db, other, "NVIDIA"), 1);
  assert.deepEqual(snapshot(db).tags.filter((tag) => tag.domain_id === ai).map((tag) => tag.label).sort(), ["C114", "OFC", "WAIC"]);
  assert.deepEqual(snapshot(db).leaders.filter((leader) => leader.domain_id === ai).map((leader) => leader.name).sort(), ["AMD", "Google", "Microsoft", "NVIDIA"]);
  assert.equal(snapshot(db).leaders.find((leader) => leader.domain_id === ai && leader.name === "NVIDIA")!.id, nvidia.id);
  deleteCoreCompanyTag(db, ai, nvidia.id);
  assert.equal(snapshot(db).leaders.some((leader) => leader.domain_id === ai && leader.name === "NVIDIA"), false);
  assert.equal(snapshot(db).leaders.some((leader) => leader.domain_id === other && leader.name === "NVIDIA"), true);
  db.close();
});

test("an active company scan keeps its domain locked until all jobs finish", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "AI");
  saveDomain(db, { id: domainId, name: "AI", coreCompanies: "NVIDIA\nMicrosoft" });
  const leaders = db.prepare("SELECT leader_id FROM domain_leaders WHERE domain_id=? ORDER BY leader_id").all(domainId) as { leader_id: string }[];
  const stamp = new Date().toISOString();
  db.prepare("INSERT INTO ai_jobs VALUES(?,?,?,?,?,?,?,?)").run("job-a", "leader-discovery", leaders[0].leader_id, "running", "检索中", null, stamp, stamp);
  db.prepare("INSERT INTO ai_jobs VALUES(?,?,?,?,?,?,?,?)").run("job-b", "leader-discovery", leaders[1].leader_id, "queued", "排队中", null, stamp, stamp);
  assert.deepEqual(activeDomainScanJobs(db, domainId).sort(), ["job-a", "job-b"]);
  assert.equal((snapshot(db).activeJobs as { id: string }[]).length, 2);
  db.prepare("UPDATE ai_jobs SET status='success' WHERE id=?").run("job-a");
  assert.deepEqual(activeDomainScanJobs(db, domainId), ["job-b"]);
  db.prepare("UPDATE ai_jobs SET status='error' WHERE id=?").run("job-b");
  assert.deepEqual(activeDomainScanJobs(db, domainId), []);
  db.close();
});

test("existing core-company records survive removal of the unused monitoring role", () => {
  const directory = mkdtempSync(join(tmpdir(), "radar-v2-role-"));
  const file = join(directory, "legacy.db");
  try {
    const old = new DatabaseSync(file);
    old.exec("CREATE TABLE leader_watch(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,region TEXT NOT NULL DEFAULT '',role TEXT NOT NULL DEFAULT 'demand',enabled INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL)");
    old.prepare("INSERT INTO leader_watch VALUES(?,?,?,?,?,?)").run("company-1", "NVIDIA", "US", "discovery", 1, "2026-10-18T00:00:00.000Z");
    old.close();
    const db = openStore(file);
    assert.equal((db.prepare("SELECT name FROM leader_watch WHERE id=?").get("company-1") as {name:string}).name, "NVIDIA");
    assert.equal(db.prepare("PRAGMA table_info(leader_watch)").all().some((column) => column.name === "role"), false);
    db.close();
  } finally {
    for (const suffix of ["", "-wal", "-shm"]) rmSync(file + suffix, { force: true });
    rmdirSync(directory);
  }
});

test("legacy fact summaries do not become technology introductions", () => {
  const directory = mkdtempSync(join(tmpdir(), "radar-v2-intro-"));
  const file = join(directory, "legacy.db");
  try {
    const db = openStore(file);
    const domainId = createDomain(db, "AI");
    const legacyId = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
    db.prepare("UPDATE technologies SET definition=? WHERE id=?").run("截至2026年，公司订单进展及证据摘要", legacyId);
    const manualId = createTechnology(db, { domainId, name: "CPO" });
    saveTechnology(db, { id: manualId, definition: "将光学器件与交换芯片共同封装的互连技术" });
    db.close();
    const reopened = openStore(file);
    assert.equal(reopened.prepare("SELECT definition FROM technologies WHERE id=?").get(legacyId)?.definition, "");
    assert.equal(reopened.prepare("SELECT definition FROM technologies WHERE id=?").get(manualId)?.definition, "将光学器件与交换芯片共同封装的互连技术");
    reopened.close();
  } finally {
    for (const suffix of ["", "-wal", "-shm"]) rmSync(file + suffix, { force: true });
    rmdirSync(directory);
  }
});

test("retired workspace results are removed while shared portrait facts and evidence remain", () => {
  const directory = mkdtempSync(join(tmpdir(), "radar-retired-research-"));
  const file = join(directory, "radar.db");
  try {
    let db = openStore(file);
    const domainId = createDomain(db, "AI");
    const technologyId = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
    const evidenceId = addEvidence(db, { technologyId, title: "来源", url: "https://example.com/source" });
    db.prepare("INSERT INTO industry_portraits VALUES(?,?,?,?,?)")
      .run("portrait", technologyId, 1, JSON.stringify({ driver: { text: "需求", sourceUrls: ["https://example.com/source"] }, routes: [], actors: [{ company: "A", sourceUrls: ["https://example.com/source"] }], paths: [{ buyer: "旧买方" }], coverage: { companiesLocated: 1 } }), new Date().toISOString());
    db.prepare("INSERT INTO theses(id,technology_id,created_at,updated_at) VALUES(?,?,?,?)")
      .run("thesis", technologyId, new Date().toISOString(), new Date().toISOString());
    db.prepare("INSERT INTO projects(id,technology_id,company,created_at,updated_at) VALUES(?,?,?,?,?)")
      .run("project", technologyId, "旧公司", new Date().toISOString(), new Date().toISOString());
    db.prepare("INSERT INTO milestones(id,technology_id,title,created_at,updated_at) VALUES(?,?,?,?,?)")
      .run("milestone", technologyId, "旧节点", new Date().toISOString(), new Date().toISOString());
    db.prepare("INSERT INTO gates(id,technology_id,to_stage,criterion,created_at) VALUES(?,?,?,?,?)")
      .run("technical-gate", technologyId, "E", "技术阶段历史", new Date().toISOString());
    db.prepare("INSERT INTO gates(id,technology_id,project_id,to_stage,criterion,created_at) VALUES(?,?,?,?,?,?)")
      .run("project-gate", technologyId, "project", "F", "项目阶段历史", new Date().toISOString());
    db.prepare("DELETE FROM settings WHERE key='legacy_workspace_research_removed'").run();
    db.close();
    db = openStore(file);
    const portrait = JSON.parse(String(db.prepare("SELECT portrait_json FROM industry_portraits WHERE id='portrait'").get()?.portrait_json));
    assert.equal(portrait.paths, undefined);
    assert.equal(portrait.coverage, undefined);
    assert.equal(portrait.actors[0].company, "A");
    for (const table of ["theses", "projects", "project_proposals", "milestones"])
      assert.equal(Number(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n), 0);
    assert.equal(Number(db.prepare("SELECT count(*) AS n FROM gates").get()?.n), 1);
    assert.equal(Number(db.prepare("SELECT count(*) AS n FROM evidence WHERE id=?").get(evidenceId)?.n), 1);
    db.close();
  } finally {
    for (const suffix of ["", "-wal", "-shm"]) rmSync(file + suffix, { force: true });
    rmdirSync(directory);
  }
});

test("sourced AI leader and introduction are applied directly while unsourced stage is ignored", () => {
  const db=openStore(":memory:");
  const domainId=createDomain(db,"半导体");
  const technologyId=createTechnology(db,{domainId,name:"先进封装"});
  addEvidence(db,{technologyId,title:"技术原文",url:"https://example.com/leader",contentExcerpt:"龙头参与技术研发"});
  applyTechnologyAiAssessment(db,{technologyId,definition:"面向高性能计算的多芯片先进封装互连架构",definitionSourceUrls:["https://example.com/leader"],stage:"E",stageSourceUrls:[],leaderHints:[{name:"示例龙头",sourceUrls:["https://example.com/leader"]},{name:"无来源公司",sourceUrls:[]} ]});
  assert.equal(snapshot(db).technologies[0].definition,"面向高性能计算的多芯片先进封装互连架构");
  assert.equal(snapshot(db).technologies[0].stage,null);
  assert.deepEqual(JSON.parse(snapshot(db).technologies[0].leaders_json),["示例龙头"]);
  assert.equal(snapshot(db).evidence[0].review_state,"auto_accepted");
  const followup=addEvidence(db,{technologyId,title:"新技术说明",url:"https://example.com/followup",contentExcerpt:"同一技术介绍的新来源"});
  applyTechnologyAiAssessment(db,{technologyId,definition:"面向高性能计算的多芯片先进封装互连架构",definitionSourceUrls:["https://example.com/followup"]});
  assert.equal((db.prepare("SELECT review_state FROM evidence WHERE id=?").get(followup) as {review_state:string}).review_state,"auto_accepted");
  db.close();
});

test("L1 core companies require scoped demand or architecture influence and retain search leads", () => {
  const db=openStore(":memory:");
  const domainId=createDomain(db,"AI");
  const technologyId=createTechnology(db,{domainId,name:"玻璃基板/TGV"});
  saveTechnology(db,{id:technologyId,leaders:["设备企业","架构企业"]});
  const url="https://example.com/architecture";
  addEvidence(db,{technologyId,title:"架构路线图",url,contentExcerpt:"架构企业确定封装架构规格"});
  assert.equal(applyCandidateL1Assessment(db,technologyId,[
    {name:"设备企业",influence:"manufacturing",scope:"AI封装",basis:"建设产线",sourceUrls:[url]},
    {name:"架构企业",influence:"architecture",scope:"AI封装玻璃基板",basis:"确定封装架构规格",sourceUrls:[url]},
    {name:"无来源企业",influence:"demand",scope:"AI封装",basis:"决定需求",sourceUrls:["https://invalid.example"]},
  ]),1);
  const first=snapshot(db).technologies[0];
  assert.deepEqual(JSON.parse(first.leaders_json),["设备企业","架构企业"]);
  assert.deepEqual(JSON.parse(first.manual_core_leaders_json),["设备企业","架构企业"]);
  assert.deepEqual(displayCoreLeaders(first).map((leader) => leader.name),["设备企业","架构企业"]);
  assert.deepEqual(JSON.parse(first.core_leaders_json).map((leader:{name:string})=>leader.name),["架构企业"]);
  assert.equal(applyCandidateL1Assessment(db,technologyId,[]),0);
  assert.deepEqual(JSON.parse(snapshot(db).technologies[0].core_leaders_json).map((leader:{name:string})=>leader.name),["架构企业"]);
  saveTechnology(db,{id:technologyId,leaders:["设备企业"]});
  assert.deepEqual(displayCoreLeaders(snapshot(db).technologies[0]).map((leader) => leader.name),["设备企业"]);
  applyCandidateOutlook(db,technologyId,{market:{scope:"目标市场",period:"2030",estimate:"100亿元",sourceUrls:[url]},nextGate:{criterion:"客户认证",sourceUrls:[url]}});
  assert.equal(JSON.parse(snapshot(db).technologies[0].market_estimate_json).estimate,"100亿元");
  db.close();
});

test("historical user-edited core-company names are restored from the latest audit entry", () => {
  const directory = mkdtempSync(join(tmpdir(), "radar-core-leaders-"));
  const file = join(directory, "radar.db");
  try {
    let db = openStore(file);
    const domainId = createDomain(db, "AI");
    const technologyId = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
    saveTechnology(db, { id: technologyId, leaders: ["Intel", "Menlo Micro", "TSMC", "NVIDIA"] });
    db.prepare("UPDATE technologies SET manual_core_leaders_json=NULL WHERE id=?").run(technologyId);
    db.prepare("DELETE FROM settings WHERE key='manual_core_leaders_migrated'").run();
    db.close();
    db = openStore(file);
    assert.deepEqual(displayCoreLeaders(snapshot(db).technologies[0]).map((leader) => leader.name),
      ["Intel", "Menlo Micro", "TSMC", "NVIDIA"]);
    db.close();
  } finally {
    for (const suffix of ["", "-wal", "-shm"]) rmSync(file + suffix, { force: true });
    rmdirSync(directory);
  }
});

test("domain companies are manually maintained and technologies can move before domain deletion", () => {
  const db=openStore(":memory:");
  const aiId=createDomain(db,"半导体");
  const robotId=createDomain(db,"机器人");
  saveDomain(db,{id:aiId,name:"AI",coreCompanies:"NVIDIA\n华为\nNVIDIA"});
  assert.equal(snapshot(db).domains.find(row=>row.id===aiId)?.name,"AI");
  assert.deepEqual(snapshot(db).leaders.map(row=>row.name).sort(),["NVIDIA","华为"].sort());
  const technologyId=createTechnology(db,{domainId:aiId,name:"玻璃基板/TGV"});
  assert.throws(()=>deleteDomain(db,aiId),/先删除或移走/);
  saveTechnology(db,{id:technologyId,domainId:robotId,name:"玻璃基板/TGV"});
  deleteDomain(db,aiId);
  assert.equal(snapshot(db).technologies[0].domain_id,robotId);
  assert.equal(snapshot(db).leaders.length,0);
  db.close();
});

test("systemic discovery enters the candidate pool without review; deletion suppresses automatic return for 30 days", () => {
  const db=openStore(":memory:");
  const domainId=createDomain(db,"AI");
  saveDomain(db,{id:domainId,name:"AI",coreCompanies:"NVIDIA"});
  const leaderId=snapshot(db).leaders[0].id;
  const source={title:"系统架构公告",url:"https://example.com/cpo",content:"多环节光电互连升级"};
  const input={domainId,leaderId,name:"CPO",definition:"共封装光学",impactRationale:"网络架构与封装产业链同步升级",sources:[source]};
  assert.equal(snapshot(db).technologies.length,0);
  const technologyId=recordDiscoveredTechnology(db,input);
  assert.equal(snapshot(db).technologies.find(row=>row.id===technologyId)?.name,"CPO");
  assert.equal(snapshot(db).technologies[0].watch_state,"candidate");
  assert.equal(snapshot(db).evidence[0].review_state,"auto_accepted");
  saveTechnology(db,{id:technologyId,domainId,name:"CPO",aliases:["共封装光学"]});
  assert.equal(recordDiscoveredTechnology(db,{...input,name:"共封装光学"}),technologyId);
  assert.equal(snapshot(db).technologies.length,1);
  deleteTechnology(db,String(technologyId));
  assert.equal(recordDiscoveredTechnology(db,input),null);
  assert.equal(recordDiscoveredTechnology(db,{...input,name:"共封装光学"}),null);
  assert.equal(snapshot(db).technologies.length,0);
  db.prepare("UPDATE deleted_technologies SET expires_at=? WHERE name_key=?").run("2000-01-01T00:00:00.000Z","cpo");
  assert.ok(recordDiscoveredTechnology(db,input));
  deleteTechnology(db,String(snapshot(db).technologies[0].id));
  assert.ok(createTechnology(db,{domainId,name:"CPO"}));
  db.close();
});

test("ordinary point improvements do not qualify as systemic technology discovery", () => {
  assert.equal(isSystemicTechnologyCandidate({isSystemic:true,isRoutineIteration:true,impactScope:"value_chain",affectedSegments:["芯片","封装"],impactRationale:"只是参数提升并未改变产业链"}),false);
  assert.equal(isSystemicTechnologyCandidate({isSystemic:true,isRoutineIteration:false,impactScope:"value_chain",affectedSegments:["单一工艺"],impactRationale:"某个工艺点提高良率"}),false);
  assert.equal(isSystemicTechnologyCandidate({isSystemic:true,isRoutineIteration:false,impactScope:"value_chain",affectedSegments:["光通信","封装"],impactRationale:"带动光通信系统和封装环节的架构升级"}),true);
});

test("discovery writes sourced stage, introduction and leaders directly", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "AI");
  saveDomain(db, { id: domainId, name: "AI", coreCompanies: "NVIDIA" });
  const leaderId = snapshot(db).leaders[0].id;
  const url = "https://example.com/architecture";
  const candidate = {
    definition: "把光学器件与交换芯片共同封装，以缩短电互连距离的系统架构",
    stageProposal: "E",
    stageReason: "公开资料显示客户正在送样验证",
    stageSourceUrls: [url],
    leaderHints: [{ name: "示例公司", sourceUrls: [url] }],
  };
  assert.equal(discoveryCandidateProfile({ ...candidate, stageSourceUrls: ["https://other.example/no"] }, new Set([url])), null);
  assert.equal(discoveryCandidateProfile({ ...candidate, leaderHints: [{ name: "示例公司", sourceUrls: [] }] }, new Set([url])), null);
  const deploymentOnly = { ...candidate,
    stageReason: "某个客户的集群已商业运营，但不能据此确认整个技术进入商业订单阶段" };
  assert.equal(discoveryCandidateProfile(deploymentOnly, new Set([url])), null);
  assert.equal(discoveryCandidateProfile(deploymentOnly, new Set([url]), true)?.stage, null);
  assert.equal(discoveryCandidateProfile({ ...candidate, stageProposal: "D",
    stageReason: "已有产业链多个环节跟进，但不足以证明进入客户认证阶段" }, new Set([url]))?.stage, "D");
  const preview = discoveryCandidateProfile(candidate, new Set([url]));
  assert.ok(preview);
  const technologyId = recordDiscoveredTechnology(db, {
    domainId, leaderId, name: "共封装光学", definition: preview.definition,
    stageProposal: preview.stage, stageReason: preview.stageReason,
    stageSourceUrls: preview.stageSourceUrls, leaders: preview.leaders,
    leaderHints: preview.leaderHints,
    impactRationale: "网络架构与封装产业链同步升级",
    sources: [{ title: "系统架构公告", url, content: "送样验证及联合研发" }],
  });
  const result = snapshot(db);
  assert.equal(result.discoveryProfiles[0].stage, "E");
  assert.deepEqual(JSON.parse(result.discoveryProfiles[0].leaders_json), ["示例公司"]);
  assert.equal(result.technologies.find((row) => row.id === technologyId)?.stage, "E");
  assert.equal(result.technologies.find((row) => row.id === technologyId)?.definition, candidate.definition);
  assert.deepEqual(JSON.parse(result.technologies[0].leaders_json), ["示例公司"]);
  assert.equal(result.evidence.find((row) => row.technology_id === technologyId)?.review_state, "auto_accepted");
  db.close();
});
