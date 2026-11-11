import test from "node:test";
import assert from "node:assert/strict";
import { createDomain, createTechnology, openStore, saveIndustryMapEdit, snapshot } from "../src/lib/v2/store";
import { confirmedMapPrompt, defaultDemandLayout, defaultParticipantLayout, hydrateParticipantLayout, mergeConfirmedChain, mergeConfirmedDemand, participantAdditionKey, participantAdditions, unplacedChainCompanies, validatedChainPlacements, validateChainLayout, validateDemandLayout, validateParticipantLayout } from "../src/lib/v2/industry-map-edits";
import { coalesceChainScenes, type ChainScene } from "../src/lib/v2/industry-chain";
import { buildDemandMapView } from "../src/lib/v2/demand-map";
import { buildParticipantTiers, type ParticipantTier } from "../src/lib/v2/industry-participants";

test("empty research starts with three editable demand layers and L1–L3 participant layers", () => {
  const demand = defaultDemandLayout(buildDemandMapView("新产业", {}));
  const participants = defaultParticipantLayout(buildParticipantTiers("新产业", [], [], []));
  assert.deepEqual(demand.layers.map((layer) => layer.title), ["需求", "瓶颈", "落地场景"]);
  assert.deepEqual(participants.tiers.map((tier) => tier.level), ["L1", "L2", "L3"]);
});

test("manual fourth layer and participant assignments persist independently of AI portrait", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "AI");
  const technologyId = createTechnology(db, { domainId, name: "物理AI" });
  db.prepare("UPDATE technologies SET watch_state='watched' WHERE id=?").run(technologyId);
  const demand = defaultDemandLayout(buildDemandMapView("物理AI", {}));
  demand.layers.splice(2, 0, { id: "solutions", title: "解决方案", nodes: [{ id: "s1", title: "任务规划模型", note: "", detail: "", sourceUrls: [] }] });
  const participants = defaultParticipantLayout(buildParticipantTiers("物理AI", [], [], []));
  participants.tiers[1].title = "产业化企业";
  participants.tiers[1].companies.push({ name: "测试企业", role: "人工定位", scope: "产品", sourceUrls: [], status: "manual" });
  saveIndustryMapEdit(db, technologyId, "demand", demand, true);
  saveIndustryMapEdit(db, technologyId, "participants", participants, false);
  const saved = snapshot(db).industryMapEdits;
  assert.equal(saved.length, 2);
  assert.equal(saved.find((row) => row.panel === "demand")?.confirmed, 1);
  assert.equal(saved.find((row) => row.panel === "participants")?.confirmed, 0);
  assert.match(confirmedMapPrompt(demand, participants), /任务规划模型/);
  assert.match(confirmedMapPrompt(demand, participants), /测试企业/);
  assert.throws(() => saveIndustryMapEdit(db, technologyId, "demand", demand, true), /关闭人工已确认/);
  saveIndustryMapEdit(db, technologyId, "demand", demand, false);
  assert.equal(snapshot(db).industryMapEdits.find((row) => row.panel === "demand")?.confirmed, 0);
  db.close();
});

test("invalid and duplicate layout nodes are rejected before storage", () => {
  const layout = defaultDemandLayout(buildDemandMapView("新产业", {}));
  layout.layers[1].nodes.push({ id: layout.layers[0].nodes[0].id, title: "重复", detail: "", sourceUrls: [] });
  assert.throws(() => validateDemandLayout(layout), /节点名称或 ID 无效/);
});

test("demand accepts five layers; participant map accepts ten independent position layers", () => {
  const demand = defaultDemandLayout(buildDemandMapView("新产业", {}));
  demand.layers.splice(2, 0, { id: "method", title: "方法", nodes: [] }, { id: "gate", title: "门禁", nodes: [] });
  assert.equal(validateDemandLayout(demand).layers.length, 5);
  demand.layers.push({ id: "sixth", title: "额外层", nodes: [] });
  assert.throws(() => validateDemandLayout(demand), /2 至 5 层/);

  const participants = defaultParticipantLayout(buildParticipantTiers("新产业", [], [], []));
  participants.tiers.push({ level: "L4", title: "渠道", focus: "", companies: [] }, { level: "L5", title: "应用", focus: "", companies: [] });
  participants.tiers[4].companies.push({ name: "核心企业", role: "人工定位", scope: "应用", sourceUrls: [], status: "manual", importance: "L1" });
  assert.equal(validateParticipantLayout(participants).tiers.length, 5);
  assert.equal(validateParticipantLayout(participants).tiers[4].companies[0].importance, "L1");
  assert.match(confirmedMapPrompt(demand, participants), /核心企业（重要性L1/);
  const legacy = defaultParticipantLayout(buildParticipantTiers("新产业", [], [], []));
  legacy.tiers[0].companies.push({ name: "旧核心企业", role: "", scope: "", sourceUrls: [], status: "manual" });
  const hydrated = hydrateParticipantLayout(legacy);
  participants.tiers[4].companies.push(hydrated.tiers[0].companies[0]);
  assert.equal(validateParticipantLayout(participants).tiers[4].companies[1].importance, "L1");
  for (let level = 6; level <= 10; level++) participants.tiers.push({ level: `L${level}` as ParticipantTier["level"], title: `第${level}层`, focus: "", companies: [] });
  assert.equal(validateParticipantLayout(participants).tiers.length, 10);
  participants.tiers[9].companies.push({ name: "第十层核心企业", role: "人工定位", scope: "技术", sourceUrls: [], status: "manual", importance: "L1" });
  assert.equal(validateParticipantLayout(participants).tiers[9].companies[0].importance, "L1");
  participants.tiers.push({ level: "L11" as ParticipantTier["level"], title: "额外层", focus: "", companies: [] });
  assert.throws(() => validateParticipantLayout(participants), /3 至 10 层/);
});

test("sourced discoveries preserve confirmed companies and keep importance independent from placement", () => {
  const layout = defaultParticipantLayout(buildParticipantTiers("人形机器人", [], [], []));
  layout.tiers.push({ level: "L4", title: "模型与软件", focus: "训练与规划", companies: [] });
  layout.tiers[0].companies.push({ name: "Figure AI", role: "人工定位", scope: "需求", sourceUrls: [], status: "manual", importance: "L2" });
  const additions = participantAdditions(layout, [
    { company: "Figure", segment: "机器人产品", participantLevel: "L1", displayTier: 3, sourceUrls: ["https://example.com/figure"] },
    { company: "新模型公司", segment: "人形机器人模型", role: "模型软件商", participantLevel: "L1", displayTier: 4, sourceUrls: ["https://example.com/model"] },
    { company: "无来源公司", segment: "模型", participantLevel: "L2", displayTier: 4, sourceUrls: [] },
    { company: "旧版企业", segment: "模型", participantLevel: "L2", sourceUrls: ["https://example.com/legacy"] },
  ]);
  assert.equal(additions.length, 3);
  assert.equal(additions.find((item) => item.company.name === "新模型公司")?.company.importance, "L1");
  assert.equal(additions.find((item) => item.company.name === "新模型公司")?.tierIndex, 3);
  assert.equal(additions.find((item) => item.company.name === "Figure AI")?.tierIndex, 2);
  assert.equal(additions.find((item) => item.company.name === "Figure AI")?.company.importance, "L2");
  assert.equal(additions.find((item) => item.company.name === "旧版企业")?.tierIndex, null);
  assert.equal(additions.find((item) => item.company.name === "旧版企业")?.company.importance, "L2");
  assert.equal(layout.tiers[0].companies[0].importance, "L2");
  assert.equal(layout.tiers[3].companies.length, 0);
});

test("a chain-only company remains visible for placement until its importance is reviewed", () => {
  const layout = defaultParticipantLayout(buildParticipantTiers("具身智能", [], [], []));
  const scenes: ChainScene[] = [{ id: "robot", title: "机器人", note: "", items: [{ id: "sensor", stage: "equipment", title: "传感器与感知模组", detail: "", companies: ["奥比中光"], sourceUrls: [], routeIds: [], status: "manual" }] }];
  assert.deepEqual(unplacedChainCompanies(layout, [], scenes), ["奥比中光"]);
  assert.deepEqual(unplacedChainCompanies(layout, [{ company: "奥比中光", participantLevel: "L2", displayTier: null, sourceUrls: ["https://example.com/actor"] }], scenes), []);
  layout.dismissedAdditions = [participantAdditionKey("奥比中光", null)];
  assert.deepEqual(unplacedChainCompanies(layout, [], scenes), []);
});

test("an already placed company is not repeated in the unplaced list", () => {
  const layout = defaultParticipantLayout(buildParticipantTiers("具身智能", [], [], []));
  layout.tiers[1].companies.push({ name: "ABB Robotics", role: "集成", scope: "", sourceUrls: [], status: "manual", importance: "L2" });
  layout.tiers[2].companies.push({ name: "BMW Group", role: "应用", scope: "", sourceUrls: [], status: "manual", importance: "L1" });
  const actors = [
    { company: "ABB Robotics", participantLevel: "L4", displayTier: null, sourceUrls: ["https://example.com/abb"] },
    { company: "BMW", participantLevel: "L4", displayTier: null, sourceUrls: ["https://example.com/bmw"] },
  ];
  assert.deepEqual(participantAdditions(layout, actors), []);
});

test("a company with both positioned and unpositioned historical actors is not pending", () => {
  const layout = defaultParticipantLayout(buildParticipantTiers("具身智能", [], [], []));
  layout.tiers.push({ level: "L4", title: "模型", focus: "", companies: [] });
  const additions = participantAdditions(layout, [
    { company: "乐聚", participantLevel: "L1", displayTier: null, sourceUrls: ["https://example.com/old"] },
    { company: "乐聚", participantLevel: "L1", displayTier: 3, sourceUrls: ["https://example.com/current"] },
  ]);
  assert.deepEqual(additions.map((item) => item.tierIndex), [2]);
});

test("dismissed AI participant suggestions stay hidden after saving an unlocked layout", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "制造");
  const technologyId = createTechnology(db, { domainId, name: "新产业" });
  db.prepare("UPDATE technologies SET watch_state='watched' WHERE id=?").run(technologyId);
  const layout = defaultParticipantLayout(buildParticipantTiers("新产业", [], [], []));
  const actors = [{ company: "测试企业", participantLevel: "L2", displayTier: 2, sourceUrls: ["https://example.com/source"] }];
  saveIndustryMapEdit(db, technologyId, "participants", layout, true);
  saveIndustryMapEdit(db, technologyId, "participants", layout, false);
  saveIndustryMapEdit(db, technologyId, "participants", { ...layout, dismissedAdditions: [participantAdditionKey("测试企业", 1)] }, false);
  const saved = JSON.parse(snapshot(db).industryMapEdits.find((row) => row.panel === "participants")!.data_json);
  assert.equal(participantAdditions(saved, actors).length, 0);
  assert.equal(saved.tiers[1].companies.length, 0);
  db.close();
});

test("humanoid company aliases inherit one confirmed importance and display name across positions", () => {
  const layout = defaultParticipantLayout(buildParticipantTiers("人形机器人", [], [], []));
  layout.tiers[1].companies.push({ name: "Boston Dynamics", role: "整机", scope: "产品", sourceUrls: [], status: "manual", importance: "L2" });
  layout.tiers[1].companies.push({ name: "智元", role: "整机", scope: "产品", sourceUrls: [], status: "manual", importance: "L2" });
  const additions = participantAdditions(layout, [
    { company: "波士顿动力", participantLevel: "L1", displayTier: 2, sourceUrls: ["https://example.com/one"] },
    { company: "波士顿动力", participantLevel: "L1", displayTier: 3, sourceUrls: ["https://example.com/two"] },
    { company: "智元机器人", participantLevel: "L1", displayTier: 2, sourceUrls: ["https://example.com/three"] },
  ]);
  assert.deepEqual(additions.map((item) => [item.company.name, item.company.importance, item.tierIndex]), [["Boston Dynamics", "L2", 2]]);
});

test("confirmed chain keeps manual scenes and nodes while adding companies to existing nodes", () => {
  const item = (id: string, title: string) => ({ id, stage: "material" as const, title, detail: "", companies: [], sourceUrls: [], routeIds: [], status: "manual" as const });
  const generated: ChainScene[] = [{ id: "scene", title: "AI 场景", note: "", items: [{ ...item("kept", "AI 原名"), companies: ["沃格光电"] }, item("deleted", "旧环节"), item("new", "新发现")] },
    { id: "new-scene", title: "新场景", note: "", items: [item("other", "另一节点")] }];
  const layout = validateChainLayout({ scenes: [{ id: "scene", title: "人工场景", note: "", items: [item("kept", "人工改名")] }], removedItemIds: ["deleted"] });
  const merged = mergeConfirmedChain(layout, generated);
  assert.equal(merged[0].title, "人工场景");
  assert.deepEqual(merged[0].items.map((entry) => entry.title), ["人工改名"]);
  assert.deepEqual(merged[0].items[0].companies, ["沃格光电"]);
  assert.equal(merged.length, 1);
});

test("a manually removed company stays absent from its confirmed node across AI merges",()=>{
  const node={id:"synthetic",stage:"material" as const,title:"合成数据与仿真",detail:"",
    companies:["Unity","NVIDIA"],dismissedCompanies:["英伟达"],sourceUrls:[],routeIds:[],status:"manual" as const};
  const layout=validateChainLayout({scenes:[{id:"scene",title:"场景",note:"",items:[node]}]});
  const generated=[{id:"scene",title:"场景",note:"",items:[{...node,companies:["英伟达","NVIDIA","Unity","新公司"]}]}];
  const actors=[{company:"英伟达",chainPlacements:[{sceneId:"scene",nodeId:"synthetic"}],sourceUrls:["https://example.com/nvidia"]}];
  const merged=mergeConfirmedChain(layout,generated,actors);
  assert.deepEqual(merged[0].items[0].companies,["Unity","NVIDIA","新公司"]);
  assert.deepEqual(merged[0].items[0].dismissedCompanies,["英伟达"]);
});

test("a newly researched company enters only its cited confirmed chain nodes", () => {
  const node = (id: string, title: string) => ({ id, stage: "product" as const, title, detail: "", companies: [], sourceUrls: [], routeIds: [], status: "manual" as const });
  const layout = validateChainLayout({ scenes: [{ id: "custom-scene", title: "人工场景", note: "", items: [node("glass-core", "自定义玻璃芯板"), node("optical", "自定义光模块")] }] });
  const generated: ChainScene[] = [{ id: "custom-scene", title: "AI 场景", note: "", items: [{ ...node("optical", "AI 光模块"), companies: ["新企业"] }, node("extra", "AI 新节点")] }];
  const actors = [{ company: "新企业", sourceUrls: ["https://example.com/report"], reviewState: "current",
    chainPlacements: [{ sceneId: "custom-scene", nodeId: "glass-core" }] }];
  const merged = mergeConfirmedChain(layout, generated, actors);
  assert.deepEqual(merged.map((scene) => scene.title), ["人工场景"]);
  assert.deepEqual(merged[0].items.map((item) => item.title), ["自定义玻璃芯板", "自定义光模块"]);
  assert.deepEqual(merged[0].items.map((item) => item.companies), [["新企业"], []]);
  assert.equal(merged[0].links, undefined);
});

test("confirmed chain placement rejects missing nodes and wrong stages", () => {
  const layout = validateChainLayout({ scenes: [{ id: "scene", title: "应用", note: "", items: [
    { id: "material", stage: "material", title: "玻璃", detail: "", companies: [], sourceUrls: [], routeIds: [], status: "manual" },
    { id: "product", stage: "product", title: "基板", detail: "", companies: [], sourceUrls: [], routeIds: [], status: "manual" },
  ] }] });
  assert.deepEqual(validatedChainPlacements(layout, { chainStages: ["product"], chainPlacements: [
    { sceneId: "scene", nodeId: "product" }, { sceneId: "scene", nodeId: "material" },
    { sceneId: "scene", nodeId: "missing" }, { sceneId: "scene", nodeId: "product" },
  ] }), [{ sceneId: "scene", nodeId: "product" }]);
});

test("repeated chain content merges companies, sources and relationships across generations", () => {
  const node = (id: string, title: string, company: string, url: string) => ({
    id, stage: "equipment" as const, title, detail: "", companies: [company], sourceUrls: [url], routeIds: [id], status: "sourced" as const,
  });
  const first: ChainScene = { id: "scene", title: "应用", note: "", items: [node("old", "TGV 加工设备", "帝尔激光", "https://example.com/old")] };
  const next: ChainScene = { id: "scene", title: "应用", note: "", items: [
    node("new", "TGV加工设备", "汇成真空", "https://example.com/new"),
    { id: "product", stage: "product", title: "玻璃基板", detail: "", companies: [], sourceUrls: [], routeIds: [], status: "to_verify" },
  ], links: [{ source: "new", target: "product", sourceUrls: ["https://example.com/new"] }] };
  const generated = coalesceChainScenes([{ ...next, items: [first.items[0], ...next.items] }]);
  assert.equal(generated[0].items.filter((item) => item.stage === "equipment").length, 1);
  assert.deepEqual(generated[0].links?.[0], { source: "old", target: "product", sourceUrls: ["https://example.com/new"] });
  const layout = validateChainLayout({ scenes: [{ ...first, items: [{ ...first.items[0], title: "TGV 加工设备", detail: "人工说明", status: "manual" }] }] });
  const merged = mergeConfirmedChain(layout, [next]);
  assert.equal(merged[0].items.length, 1);
  assert.equal(merged[0].items[0].detail, "人工说明");
  assert.equal(merged[0].items[0].status, "manual");
  assert.deepEqual(merged[0].items[0].companies, ["帝尔激光", "汇成真空"]);
  assert.deepEqual(merged[0].items[0].sourceUrls, ["https://example.com/old"]);
  assert.equal(merged[0].links, undefined);
});

test("confirmed industry logic fills evidence within existing nodes", () => {
  const manual = validateDemandLayout({ layers: [{ id: "demand", title: "需求", nodes: [{ id: "need", title: "人工节点", note: "人工解释", sourceUrls: [], routeIds: [] }] }, { id: "scenes", title: "场景", nodes: [] }] });
  const ai = validateDemandLayout({ layers: [{ id: "demand", title: "需求", nodes: [{ id: "need", title: "AI改名", note: "", sourceUrls: ["https://example.com/new"], routeIds: ["r"] }, { id: "extra", title: "新增", note: "", sourceUrls: [], routeIds: [] }] }, { id: "scenes", title: "场景", nodes: [] }] });
  const merged = mergeConfirmedDemand(manual, ai);
  assert.deepEqual(merged.layers[0].nodes.map(node => node.title), ["人工节点"]);
  assert.deepEqual(merged.layers[0].nodes[0].sourceUrls, ["https://example.com/new"]);
});

test("old automatic company-name nodes disappear without removing manually named nodes", () => {
  const item = (id: string, status: "manual" | "to_verify") => ({ id, stage: "material" as const,
    title: "康宁 / NSG 等 2 家", detail: "", companies: ["康宁", "NSG"], sourceUrls: [], routeIds: [], status });
  const generated = coalesceChainScenes([{ id: "scene", title: "场景", note: "", items: [item("scene:material:unlinked", "to_verify")] }]);
  assert.equal(generated[0].items.length, 0);
  const confirmed = coalesceChainScenes([{ id: "scene", title: "场景", note: "", items: [item("scene:material:unlinked", "manual")] }]);
  assert.equal(confirmed[0].items.length, 1);
});

test("confirmed chain accepts company additions but rejects structural changes", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "制造");
  const technologyId = createTechnology(db, { domainId, name: "新产业" });
  db.prepare("UPDATE technologies SET watch_state='watched' WHERE id=?").run(technologyId);
  const layout = { scenes: [{ id: "scene", title: "应用场景", note: "", items: [{ id: "n", title: "现有节点", stage: "product", detail: "", companies: ["原企业"], sourceUrls: [], routeIds: [], status: "manual" }] }] };
  saveIndustryMapEdit(db, technologyId, "chain", layout, true);
  const saved = snapshot(db).industryMapEdits.find((row) => row.panel === "chain");
  assert.equal(saved?.confirmed, 1);
  saveIndustryMapEdit(db, technologyId, "chain", { scenes: [{ ...layout.scenes[0], items: [{ ...layout.scenes[0].items[0], companies: ["原企业", "新企业"] }] }] }, true);
  assert.deepEqual(JSON.parse(snapshot(db).industryMapEdits.find((row) => row.panel === "chain")!.data_json).scenes[0].items[0].companies, ["原企业", "新企业"]);
  assert.throws(() => saveIndustryMapEdit(db, technologyId, "chain", { scenes: [{ ...layout.scenes[0], items: [] }] }, true), /只能在现有节点添加企业/);
  assert.throws(() => saveIndustryMapEdit(db, technologyId, "chain", layout, true), /不能删除已有企业/);
  saveIndustryMapEdit(db, technologyId, "chain", layout, false);
  assert.equal(snapshot(db).industryMapEdits.find((row) => row.panel === "chain")?.confirmed, 0);
  db.close();
});
