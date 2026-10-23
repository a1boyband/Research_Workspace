import test from "node:test";
import assert from "node:assert/strict";
import { productCommercialAssessment } from "../src/lib/stock/product-commercial";

const url = "https://example.com/company-product-disclosure";
const direction = (claims: string[]) => ({ name: "光模块/CPO玻璃基封装载板", actors: claims.map((claim) => ({
  product: "CPO玻璃基封装载板", claim, sourceUrls: [url],
})) });

test("a product is not scored with sampling alone or with another product's delivery", () => {
  const assessment = productCommercialAssessment(direction([
    "CPO玻璃基封装载板已完成客户送样验证。",
    "显示用玻璃基线路板已实现批量交付。",
    "CPO玻璃基封装载板尚未实现批量交付。",
  ]));
  assert.equal(assessment.score, null);
  assert.equal(assessment.status, "商业逻辑验证中");
  assert.deepEqual(assessment.missingGates, ["客户需求", "方案优势", "量产经济性"]);
  assert.equal(assessment.dimensions.find((item) => item.key === "delivery")?.state, "missing");
});

test("a product receives a score only when its own demand, advantage, economics and other dimensions have sources", () => {
  const claims = [
    "CPO玻璃基封装载板已获客户订单。",
    "CPO玻璃基封装载板相比传统方案功耗降低20%。",
    "CPO玻璃基封装载板客户认证通过。",
    "CPO玻璃基封装载板已建成专用产线。",
    "CPO玻璃基封装载板批量交付。",
    "CPO玻璃基封装载板单位成本下降15%。",
  ];
  const complete = productCommercialAssessment(direction(claims));
  assert.equal(complete.score, 100);
  assert.deepEqual(complete.missingGates, []);
  assert.equal(complete.covered, 6);
  assert.equal(productCommercialAssessment(direction(claims.slice(0, -1))).score, null);
  assert.equal(productCommercialAssessment({ name: "光模块/CPO玻璃基封装载板", actors: claims.map((claim) => ({ claim, sourceUrls: [] })) }).score, null);
});
