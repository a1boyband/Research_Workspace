import test from "node:test";
import assert from "node:assert/strict";
import { createDomain, createTechnology, openStore, saveIndustryMapEdit, snapshot } from "../src/lib/v2/store";
import { confirmedMapPrompt, defaultDemandLayout, defaultParticipantLayout, validateDemandLayout } from "../src/lib/v2/industry-map-edits";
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
