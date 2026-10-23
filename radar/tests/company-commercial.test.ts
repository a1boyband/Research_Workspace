import test from "node:test";
import assert from "node:assert/strict";
import { companyCommercialScore } from "../src/lib/stock/company-commercial";
import type { WinnerFactors } from "../src/lib/stock/winner-scoring";

test("company commercial evidence score is capped until demand and economics gates pass", () => {
  const factor = { value: 90, reason: "已核查", sourceUrls: ["https://example.com/proof"] };
  const factors: WinnerFactors = { technicalReadiness: factor, customerValidation: factor,
    deliveryCapability: factor, themeRelevance: factor, committedCapacity: factor,
    signedDemand: { value: 0, reason: "暂无订单", sourceUrls: [] } };
  const score = companyCommercialScore(factors);
  assert.equal(score?.score, 59);
  assert.deepEqual(score?.missingGates, ["客户需求", "经济性"]);
  assert.equal(companyCommercialScore(undefined), null);
});
