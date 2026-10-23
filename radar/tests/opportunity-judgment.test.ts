import assert from "node:assert/strict";
import test from "node:test";
import { assessOpportunity } from "../src/lib/stock/opportunity-judgment";
import { validateInvestmentValueAssumptions, type InvestmentValueAssumptions } from "../src/lib/stock/investment-value";
import type { StockQuote } from "../src/lib/stock/stock-market";

const url = "https://example.com/report";
const basis = (sourceType: "observed" | "derived" | "assumed", sourceUrls: string[]) => ({ sourceType, sourceUrls, explanation: "测试来源与适用边界" });
const model: InvestmentValueAssumptions = {
  method: "opportunity-v4", profileId: "profile-1", baseEquityValueCny100m: 60,
  horizonYears: 5, discountRatePct: 12, failureLossCny100m: 0, dilutionPct: 0,
  netMarginPct: null, addressableMarketCny100m: null,
  scenarios: { bear: { profitCny100m: 0, pe: 10, probabilityPct: 20 }, base: { profitCny100m: 3, pe: 20, probabilityPct: 50 }, bull: { profitCny100m: 8, pe: 25, probabilityPct: 30 } },
  rationale: "公司产品具有直接关联；其余参数是有边界的情景推演。", sourceUrls: [url],
  valueTransmission: { role: "工艺材料", revenueDriver: "加工量 × 单位耗材价值 × 有效供货份额", marketScope: "相关工艺耗材", excludes: "不计入玻璃基板成品销售额" },
  inputBasis: { existingBusiness: basis("derived", [url]), companyAnchor: basis("observed", [url]),
    serviceableMarket: basis("assumed", []), profitability: basis("assumed", []),
    multiple: basis("assumed", []), scenarioWeights: basis("assumed", []) },
  updatedAt: "2026-10-23T00:00:00Z",
};
const quote: StockQuote = { ticker: "688603", name: "示例公司", board: "科创板", priceCny: 10,
  previousCloseCny: null, changePercent: null, marketCapCny100m: 100, peTtm: null, pb: null,
  return6mPct: null, pricePosition1y: null, asOf: "2026-10-23", fetchedAt: "2026-10-23T00:00:00Z",
  quoteUrl: url, historyUrl: url, error: null };

test("有公司关联和独立现有业务依据即可形成暂定情景，不把权重冒充校准概率", () => {
  validateInvestmentValueAssumptions(model);
  const judgment = assessOpportunity(model, quote, new Date("2026-10-23T06:00:00Z"));
  assert.ok(judgment);
  assert.equal(judgment.status, "暂定落位");
  assert.equal(Object.values(judgment.weights).reduce((sum, value) => sum + value, 0), 100);
  assert.equal(judgment.result.impliedNewBusinessValueCny100m, 40);
  assert.ok(judgment.range.x.high >= judgment.range.x.low);
});

test("缺少真实公司产品锚点时拒绝落位，行情过期时不落位", () => {
  assert.throws(() => validateInvestmentValueAssumptions({ ...model, inputBasis: { ...model.inputBasis!, companyAnchor: basis("assumed", []) } }), /公司产品关联/);
  assert.equal(assessOpportunity(model, { ...quote, asOf: "2026-09-01" }, new Date("2026-10-23T06:00:00Z")), null);
});
