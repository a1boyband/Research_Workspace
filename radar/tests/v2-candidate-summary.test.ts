import test from "node:test";
import assert from "node:assert/strict";
import { candidateDecisionSummary, displayCoreLeaders, leaderRole, stageName } from "../src/lib/v2/candidate-summary";

test("candidate summary uses sourced pool data without inventing an industry-wide stage or a three-year trend", () => {
  const summary = candidateDecisionSummary({
    stage: "E",
    core_leaders_json: JSON.stringify([
      { name: "Intel", influence: "architecture", scope: "封装架构", basis: "提出路线", sourceUrls: ["https://example.com/intel"] },
      { name: "未证实企业", influence: "demand", scope: "", basis: "", sourceUrls: [] },
    ]),
    forecast_institution_results_json: JSON.stringify([
      { institution: "Yole", status: "found", estimate: "4.6亿美元", scope: "玻璃芯基板", period: "2030", caveat: "数字冲突，无法核实", sourceUrls: ["https://example.com/yole"] },
      { institution: "TrendForce", status: "found", estimate: "", scope: "", period: "", sourceUrls: ["https://example.com/trendforce"] },
    ]),
    market_estimate_json: JSON.stringify({ estimate: "4.6亿美元", scope: "玻璃芯基板", period: "2030", sourceUrls: ["https://example.com/yole"] }),
    candidate_outlook_json: JSON.stringify({ catalysts: [{ title: "客户验证结果", sourceUrls: ["https://example.com/news"] }], nextGate: { criterion: "披露验证结果", sourceUrls: ["https://example.com/news"] } }),
  });
  assert.equal(summary.market.headline, "机构预测口径待核验");
  assert.deepEqual(summary.market.institutions, ["Yole", "TrendForce"]);
  assert.equal(summary.stage, "E");
  assert.deepEqual(summary.leaders.map((leader) => leader.name), ["Intel"]);
  assert.equal(summary.nextGate?.criterion, "披露验证结果");
  assert.equal(stageName("E"), "客户送样/认证");
  assert.equal(leaderRole("architecture"), "架构牵头");
});

test("candidate summary shows a single usable institution estimate and keeps missing fields empty", () => {
  const summary = candidateDecisionSummary({
    stage: "",
    forecast_institution_results_json: JSON.stringify([
      { institution: "Yole", status: "found", estimate: "10亿美元", scope: "目标市场", period: "2030", sourceUrls: ["https://example.com/yole"] },
    ]),
  });
  assert.equal(summary.market.headline, "10亿美元");
  assert.equal(summary.market.scope, "目标市场");
  assert.equal(summary.stage, "");
  assert.deepEqual(summary.leaders, []);
  assert.equal(summary.nextGate, null);
});

test("manual core-company edits determine displayed names while sourced AI findings retain their evidence", () => {
  const ai = JSON.stringify([
    { name: "Intel", influence: "architecture", scope: "封装架构", basis: "提出路线", sourceUrls: ["https://example.com/intel"] },
    { name: "Menlo Micro", influence: "architecture", scope: "射频器件", basis: "披露产品", sourceUrls: ["https://example.com/menlo"] },
    { name: "NVIDIA", influence: "route_choice", scope: "算力系统", basis: "决定路线", sourceUrls: ["https://example.com/nvidia"] },
  ]);
  const four = displayCoreLeaders({ core_leaders_json: ai,
    manual_core_leaders_json: JSON.stringify(["Intel", "Menlo Micro", "TSMC", "NVIDIA"]) });
  assert.deepEqual(four.map((item) => item.name), ["Intel", "Menlo Micro", "TSMC", "NVIDIA"]);
  assert.equal(four[2].origin, "manual");
  assert.deepEqual(four[2].sourceUrls, []);
  assert.equal(four[0].origin, "ai");
  assert.equal(four[0].basis, "提出路线");
  const edited = displayCoreLeaders({ core_leaders_json: ai,
    manual_core_leaders_json: JSON.stringify(["Intel", "TSMC"]) });
  assert.deepEqual(edited.map((item) => item.name), ["Intel", "TSMC"]);
});
