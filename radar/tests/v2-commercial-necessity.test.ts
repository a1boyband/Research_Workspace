import test from "node:test";
import assert from "node:assert/strict";
import { buildCommercialNecessity } from "../src/lib/v2/commercial-necessity";
import { buildParticipantTiers } from "../src/lib/v2/industry-participants";

test("commercial necessity keeps missing economics as a hard gate", () => {
  const view = buildCommercialNecessity({
    driver: { text: "AI封装需求", sourceUrls: ["https://example.com/demand"] },
    bottlenecks: [{ name: "互连约束", sourceUrls: ["https://example.com/bottleneck"] }],
    routes: [{ name: "玻璃芯", sourceUrls: ["https://example.com/route"] }],
    actors: [{ company: "DNP", sourceUrls: ["https://example.com/dnp"] }, { company: "AGC", sourceUrls: ["https://example.com/agc"] }],
  }, [{ name: "Intel", sourceUrls: ["https://example.com/intel"] }]);
  assert.equal(view.verdict, "商业逻辑验证中");
  assert.equal(view.dimensions.length, 6);
  assert.ok(view.missingGates.includes("量产经济性"));
  assert.equal(view.dimensions.find((item) => item.id === "economics")?.state, "missing");
  assert.equal(view.dimensions.find((item) => item.id === "demand")?.state, "supported");
});

test("historical company positions do not pass current ecosystem validation", () => {
  const view = buildCommercialNecessity({ actors: [
    { company: "京东方", reviewState: "carried_forward", sourceUrls: ["https://example.com/boe"] },
    { company: "帝尔激光", reviewState: "carried_forward", sourceUrls: ["https://example.com/laser"] },
  ] }, []);
  assert.equal(view.dimensions.find((item) => item.id === "ecosystem")?.state, "missing");
});

test("glass participants separate sourced roles from document-suggested candidates", () => {
  const tiers = buildParticipantTiers("玻璃基板/TGV", [
    { name: "英特尔", influence: "architecture", scope: "先进封装", basis: "路线披露", sourceUrls: ["https://example.com/intel"] },
    { name: "TSMC", influence: "manual", scope: "人工观察", basis: "人工指定", sourceUrls: [] },
  ], [], [
    { company: "DNP", segment: "玻璃芯基板（材料与封装架构）", sourceUrls: ["https://example.com/dnp"] },
    { company: "帝尔激光", segment: "成孔工艺", sourceUrls: ["https://example.com/laser"] },
  ]);
  assert.deepEqual(tiers.map((tier) => tier.level), ["L1", "L2", "L3"]);
  assert.equal(tiers[0].companies.find((item) => item.name === "TSMC")?.status, "manual");
  assert.equal(tiers[1].companies.find((item) => item.name === "DNP")?.status, "sourced");
  assert.equal(tiers[1].companies.find((item) => item.name === "蓝思科技")?.status, "candidate");
  assert.equal(tiers[2].companies.find((item) => item.name === "帝尔激光")?.status, "sourced");
});

test("one company can occupy two participant tiers and a sourced move changes its tier", () => {
  const tiers = buildParticipantTiers("其他产业", [], [], [
    { company: "示例企业", segment: "芯基板", role: "产品制造", participantLevel: "L2", sourceUrls: ["https://example.com/product"] },
    { company: "示例企业", segment: "成孔设备", role: "设备提供", participantLevel: "L3", sourceUrls: ["https://example.com/equipment"] },
  ]);
  assert.equal(tiers[1].companies.find((item) => item.name === "示例企业")?.scope, "芯基板");
  assert.equal(tiers[2].companies.find((item) => item.name === "示例企业")?.scope, "成孔设备");
  const moved = buildParticipantTiers("其他产业", [], [], [
    { company: "示例企业", segment: "量产设备", participantLevel: "L3", sourceUrls: ["https://example.com/move"] },
  ]);
  assert.equal(moved[1].companies.some((item) => item.name === "示例企业"), false);
  assert.equal(moved[2].companies.some((item) => item.name === "示例企业"), true);
});
