import test from "node:test";
import assert from "node:assert/strict";
import { createDomain, createTechnology, openStore, saveIndustryMapEdit, snapshot } from "../src/lib/v2/store";
import { confirmedMapPrompt, defaultDemandLayout, defaultParticipantLayout, hydrateParticipantLayout, participantAdditions, validateDemandLayout, validateParticipantLayout } from "../src/lib/v2/industry-map-edits";
import { buildDemandMapView } from "../src/lib/v2/demand-map";
import { buildParticipantTiers } from "../src/lib/v2/industry-participants";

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

test("both manual maps accept five layers but reject a sixth", () => {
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
  participants.tiers.push({ level: "L5", title: "重复", focus: "", companies: [] });
  assert.throws(() => validateParticipantLayout(participants), /3 至 5 层/);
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
  assert.equal(additions.length, 2);
  assert.equal(additions.find((item) => item.company.name === "新模型公司")?.company.importance, "L1");
  assert.equal(additions.find((item) => item.company.name === "新模型公司")?.tierIndex, 3);
  assert.equal(additions.find((item) => item.company.name === "Figure AI")?.tierIndex, 2);
  assert.equal(additions.find((item) => item.company.name === "Figure AI")?.company.importance, "L2");
  assert.equal(layout.tiers[0].companies[0].importance, "L2");
  assert.equal(layout.tiers[3].companies.length, 0);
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
