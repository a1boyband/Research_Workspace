import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore, createDomain, saveDomain, addMediaTags, addCoreCompanyTags, deleteCoreCompanyTag, deleteDomain, createTechnology, deleteTechnology, recordDiscoveredTechnology, saveTechnology, applyTechnologyAiAssessment, saveProject, proposeProjectChange, reviewProjectChange, saveThesis, addEvidence, evidenceStance, setEvidenceScope, addGate, review, verifyAllEvidence, addMilestone, snapshot } from "../src/lib/v2/store";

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
import { activeDomainScanJobs, commercialEvidenceRows, discoveryCandidateProfile, isSystemicTechnologyCandidate, portraitCitations, sourcedCommercialScores, startIndustryPortrait, validatedCommercialGrade } from "../src/lib/v2/research";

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

test("evidence review gates a stage transition and preserves history", () => {
  const db=openStore(":memory:");
  const domainId=createDomain(db,"半导体");
  const technologyId=createTechnology(db,{domainId,name:"玻璃基板/TGV"});
  const thesisId=saveThesis(db,{technologyId,bottleneck:"封装布线",scores:{demand:70},evidenceUrls:["https://example.com/a"]});
  assert.throws(()=>review(db,"thesis",thesisId,"confirmed","已核查"),/逐条核验/);
  const evidenceId=addEvidence(db,{technologyId,title:"试验线公告",url:"https://example.com/a",contentExcerpt:"试验线完成",sourceKind:"manual"});
  assert.equal(addEvidence(db,{technologyId,title:"试验线公告",url:"https://example.com/a",contentExcerpt:"试验线完成",sourceKind:"manual"}),evidenceId);
  assert.equal((db.prepare("SELECT review_state FROM evidence WHERE id=?").get(evidenceId) as {review_state:string}).review_state,"auto_accepted");
  const gateId=addGate(db,{technologyId,toStage:"E",criterion:"客户送样",evidenceUrls:["https://example.com/a"]});
  review(db,"thesis",thesisId,"confirmed","需求有原文支持");
  review(db,"gate",gateId,"confirmed","客户送样证据充分");
  assert.equal(snapshot(db).technologies[0].stage,"E");
  assert.equal(snapshot(db).gates[0].state,"confirmed");
  saveTechnology(db,{id:technologyId,stage:"K",name:"玻璃基板/TGV"});
  assert.equal(snapshot(db).technologies[0].stage,"E");
  assert.throws(()=>review(db,"gate",gateId,"confirmed","重复确认"),/已完成复核/);
  assert.equal(snapshot(db).theses[0].review_state,"confirmed");
  db.close();
});

test("new evidence raises an event only when it matches a monitored milestone", () => {
  const db=openStore(":memory:");
  const domainId=createDomain(db,"机器人");
  const technologyId=createTechnology(db,{domainId,name:"灵巧手"});
  addMilestone(db,{technologyId,title:"第二客户认证通过",expectedImpact:"降低客户集中风险",triggerAction:"复核商业逻辑"});
  addEvidence(db,{technologyId,title:"公司宣布第二客户认证通过",url:"https://example.com/confirm",contentExcerpt:"第二客户认证通过"});
  addEvidence(db,{technologyId,title:"股价涨停",url:"https://example.com/quote",contentExcerpt:"行情"});
  const events=snapshot(db).events;
  assert.equal(events.length,1);
  assert.match(String(events[0].title),/第二客户认证/);
  db.close();
});

test("AI project facts remain proposals until cited positive evidence is ingested and accepted", () => {
  const db=openStore(":memory:");
  const domainId=createDomain(db,"半导体");
  const technologyId=createTechnology(db,{domainId,name:"先进封装"});
  assert.throws(()=>saveProject(db,{technologyId,company:"无证据客户",customer:"声称客户"}),/已核验原文/);
  const projectId=saveProject(db,{technologyId,company:"示例公司",role:"potential"});
  const proposalId=proposeProjectChange(db,{projectId,role:"supplier",customer:"示例客户",evidenceUrls:["https://example.com/project"]});
  assert.equal(snapshot(db).projects[0].customer,"");
  assert.throws(()=>reviewProjectChange(db,proposalId,true,"检查原文"),/逐条核验/);
  const evidenceId=addEvidence(db,{technologyId,title:"项目公告",url:"https://example.com/project",contentExcerpt:"披露项目事实"});
  assert.equal((db.prepare("SELECT review_state FROM evidence WHERE id=?").get(evidenceId) as {review_state:string}).review_state,"auto_accepted");
  reviewProjectChange(db,proposalId,true,"确认项目事实");
  assert.equal(snapshot(db).projects[0].customer,"示例客户");
  assert.equal(snapshot(db).projectProposals[0].state,"confirmed");
  db.close();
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

test("commercial scores require a separate citation for each known dimension", () => {
  const url="https://example.com/demand";
  const result=sourcedCommercialScores({scores:{demand:78,solution:60,leader:50,economics:0},scoreEvidence:{demand:[url],solution:[],leader:["https://other.example"],economics:[]}},new Set([url]));
  assert.deepEqual(result.scores,{demand:78,solution:null,leader:null,ecosystem:null,economics:null});
  assert.deepEqual(result.cited,[url]);
});

test("new commercial scoring uses scoped auto-accepted evidence but excludes unreviewed reversals", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "AI");
  const technologyId = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
  const excerpt = "客户对先进封装材料完成了具体工程验证，并公开了相关的测试结果。";
  const target = addEvidence(db, { technologyId, title: "原文", url: "https://example.com/target", contentExcerpt: excerpt, scopeRoute: "Glass Core", scopeApplication: "AI先进封装", scopeBottleneck: "封装翘曲" });
  const other = addEvidence(db, { technologyId, title: "另一个应用", url: "https://example.com/other", contentExcerpt: excerpt, scopeRoute: "TGV", scopeApplication: "光通信", scopeBottleneck: "信号损耗" });
  addEvidence(db, { technologyId, title: "客户认证未通过", url: "https://example.com/unreviewed", contentExcerpt: excerpt, scopeRoute: "Glass Core", scopeApplication: "AI先进封装", scopeBottleneck: "封装翘曲" });
  const rows = commercialEvidenceRows(db, technologyId, "Glass Core", "AI先进封装", "封装翘曲");
  assert.deepEqual(rows.map((row) => row.url), ["https://example.com/target"]);
  assert.equal(validatedCommercialGrade({ level: "L2", fact: "完成工程验证", reason: "支撑当前应用", quote: "完成了具体工程验证", sourceUrls: ["https://example.com/target"] }, rows, "solution").level, "L2");
  assert.equal(validatedCommercialGrade({ level: "L2", fact: "完成工程验证", reason: "支撑当前应用", quote: "完成了具体工程验证", sourceUrls: ["https://example.com/other"] }, rows, "solution").level, "U");
  setEvidenceScope(db, target, { route: "TGV", application: "光通信", bottleneck: "信号损耗", factGroup: "同一发布会" });
  assert.equal((db.prepare("SELECT review_state FROM evidence WHERE id=?").get(target) as { review_state: string }).review_state, "auto_accepted");
  assert.equal(commercialEvidenceRows(db, technologyId, "Glass Core", "AI先进封装", "封装翘曲").length, 0);
  db.close();
});

test("new commercial score versions preserve old scores and require independent facts for L4", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "AI");
  const technologyId = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
  const oldId = saveThesis(db, { technologyId, scores: { demand: 41, solution: 41, leader: 41, ecosystem: 21, economics: null } });
  const nextId = saveThesis(db, { technologyId, levels: { demand: "L2", bottleneck: "L1" }, scopeRoute: "Glass Core", scopeApplication: "AI先进封装", scopeBottleneck: "封装翘曲" });
  const old = db.prepare("SELECT score,score_model_version,scored_weight_coverage FROM theses WHERE id=?").get(oldId) as Record<string, number>;
  const next = db.prepare("SELECT score,floor_score,verified_coverage,score_model_version FROM theses WHERE id=?").get(nextId) as Record<string, number>;
  assert.equal(old.score_model_version, 1);
  assert.equal(old.scored_weight_coverage, 75);
  assert.deepEqual({ ...next }, { score: 41, floor_score: 14.5, verified_coverage: 35, score_model_version: 2 });
  const quote = "第二客户完成了正式采购并交付了100件样品";
  const rows = [
    { url: "https://a.example/1", content_excerpt: quote, publisher: "A", fact_group: "A公告", stance: "supports" },
    { url: "https://b.example/2", content_excerpt: quote, publisher: "B", fact_group: "A公告", stance: "supports" },
  ];
  const proposal = { level: "L4", fact: "重复采购", reason: "多源支持", quote, sourceUrls: rows.map((row) => row.url) };
  assert.equal(validatedCommercialGrade(proposal, rows, "demand").level, "U");
  rows[1].fact_group = "B独立客户";
  assert.equal(validatedCommercialGrade(proposal, rows, "demand").level, "U");
  rows[1].content_excerpt = "第二客户再次采购并交付了200件产品";
  const independentProposal = { ...proposal, sourceQuotes: [{ url: rows[0].url, quote }, { url: rows[1].url, quote: rows[1].content_excerpt }] };
  assert.equal(validatedCommercialGrade(independentProposal, rows, "demand").level, "L4");
  db.close();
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
