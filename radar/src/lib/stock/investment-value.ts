/** Investment value radar V2. All monetary amounts are CNY 100 million equity values. */
import type { StockQuote } from "./stock-market";
import { CONSERVATIVE_BASE_VERSION, validateConservativeBaseModel, type ConservativeBaseModel } from "./conservative-base-value";
import {
  assessEarlyValue,
  earlyCredibility,
  validateEarlyModel,
  midpoint,
  EARLY_VALUE_VERSION,
  type EarlyModel,
  type EarlyAssessment,
} from "./early-valuation";
import {
  assessMilestoneValue,
  milestoneCredibility,
  validateMilestoneModel,
  MILESTONE_VALUE_VERSION,
  type MilestoneModel,
} from "./milestone-value";
export const INVESTMENT_VALUE_RULE_VERSION = "investment-value-v3";
export const OPPORTUNITY_VALUE_RULE_VERSION = "opportunity-v4";
export type ValuationSourceType = "observed" | "derived" | "inferred" | "assumed" | "unknown";
export type ValuationInputBasis = {
  sourceType: ValuationSourceType;
  sourceUrls: string[];
  explanation: string;
};
export type OpportunityInputKey = "existingBusiness" | "companyAnchor" | "serviceableMarket" | "profitability" | "multiple" | "scenarioWeights";

export type ScenarioKey = "bear" | "base" | "bull";
export type InvestmentValueScenario = {
  revenueCny100m?: number | null;
  profitCny100m: number;
  pe: number;
  probabilityPct: number;
};
export type ValuationEvidenceKey =
  "baseFinancials" | "orders" | "margin" | "capacity" | "balanceSheet";
export type ValuationEvidenceRefs = Record<ValuationEvidenceKey, string[]>;
export type InvestmentValueAssumptions = {
  method?:
    "earnings-v3" | typeof OPPORTUNITY_VALUE_RULE_VERSION | typeof EARLY_VALUE_VERSION | typeof MILESTONE_VALUE_VERSION | typeof CONSERVATIVE_BASE_VERSION;
  inputBasis?: Record<OpportunityInputKey, ValuationInputBasis>;
  valueTransmission?: { role: string; revenueDriver: string; marketScope: string; excludes: string };
  early?: EarlyModel;
  milestone?: MilestoneModel;
  baseOnly?: ConservativeBaseModel;
  profileId: string;
  origin?: "ai" | "user";
  generatedByModel?: string;
  baseEquityValueCny100m: number;
  horizonYears: number;
  discountRatePct: number;
  /** Expected loss of existing-business equity in the bear case, at today's value. */
  failureLossCny100m?: number | null;
  /** Future dilution of current holders' claim on the new business. */
  dilutionPct?: number | null;
  netMarginPct: number | null;
  addressableMarketCny100m: number | null;
  scenarios: Record<ScenarioKey, InvestmentValueScenario>;
  rationale: string;
  goldenTrigger?: string;
  invalidation?: string;
  nextVerification?: string;
  sourceUrls: string[];
  evidenceRefs?: ValuationEvidenceRefs;
  updatedAt: string;
};
export type ValuationCredibility = {
  level: "低" | "中" | "较高";
  covered: number;
  missing: ValuationEvidenceKey[];
  hasRiskInputs: boolean;
};
export const valuationEvidenceLabels: Record<ValuationEvidenceKey, string> = {
  baseFinancials: "现有业务财务",
  orders: "新技术订单",
  margin: "利润率",
  capacity: "产能",
  balanceSheet: "净债务与融资",
};
const evidenceKeys = Object.keys(
  valuationEvidenceLabels,
) as ValuationEvidenceKey[];
export function valuationCredibility(
  input: InvestmentValueAssumptions | undefined,
): ValuationCredibility {
  if (input?.method === "opportunity-v4") {
    const basis = input.inputBasis;
    const keys: OpportunityInputKey[] = ["existingBusiness", "companyAnchor", "serviceableMarket", "profitability", "multiple", "scenarioWeights"];
    const missing = evidenceKeys.filter((key) => !input.evidenceRefs?.[key]?.length);
    const covered = keys.filter((key) => basis?.[key]?.sourceType !== "unknown" && basis?.[key]?.sourceType !== "assumed" && basis?.[key]?.sourceUrls.length).length;
    const independentHosts = new Set(keys.flatMap((key) => basis?.[key]?.sourceUrls || []).flatMap((url) => { try { return [new URL(url).hostname]; } catch { return []; } }));
    const level = covered >= 5 && independentHosts.size >= 2 && basis?.companyAnchor.sourceType === "observed" ? "较高" : covered >= 3 ? "中" : "低";
    return { level, covered, missing, hasRiskInputs: input.dilutionPct != null && input.failureLossCny100m != null };
  }
  if (input?.method === EARLY_VALUE_VERSION && input.early) {
    const quality = earlyCredibility(input.early);
    return {
      level: quality.level,
      covered: 5 - Math.min(5, quality.gaps.length),
      missing: [],
      hasRiskInputs: true,
    };
  }
  if (input?.method === MILESTONE_VALUE_VERSION && input.milestone) {
    const quality = milestoneCredibility(input.milestone);
    return {
      level: quality.level,
      covered: 5 - quality.gaps.length,
      missing: [],
      hasRiskInputs: true,
    };
  }
  if (input?.method === CONSERVATIVE_BASE_VERSION && input.baseOnly)
    return { level: input.baseOnly.conservativeEquityCny100m ? "中" : "低", covered: input.baseOnly.conservativeEquityCny100m ? 2 : 1, missing: [], hasRiskInputs: false };
  const missing = evidenceKeys.filter(
    (key) => !input?.evidenceRefs?.[key]?.length,
  );
  const covered = evidenceKeys.length - missing.length;
  const hasRiskInputs =
    input?.dilutionPct != null && input?.failureLossCny100m != null;
  const sourceHosts = new Set(
    (input?.sourceUrls || []).flatMap((url) => {
      try {
        return [new URL(url).hostname];
      } catch {
        return [];
      }
    }),
  );
  const high =
    covered === evidenceKeys.length && hasRiskInputs && sourceHosts.size >= 2;
  return {
    level: high ? "较高" : covered >= 3 ? "中" : "低",
    covered,
    missing,
    hasRiskInputs,
  };
}
export type InvestmentValueHistoryPoint = {
  profileId: string;
  recordedAt: string;
  marketCapCny100m: number | null;
  assumptions: InvestmentValueAssumptions;
};
export type InvestmentValueZone =
  "黄金机会区" | "赢家/等待区" | "潜伏观察区" | "预期透支区";
export type InvestmentValueResult = {
  ruleVersion:
    | typeof INVESTMENT_VALUE_RULE_VERSION
    | typeof OPPORTUNITY_VALUE_RULE_VERSION
    | typeof EARLY_VALUE_VERSION
    | typeof MILESTONE_VALUE_VERSION;
  early?: EarlyAssessment;
  milestone?: ReturnType<typeof assessMilestoneValue>;
  marketCapCny100m: number;
  baseEquityValueCny100m: number;
  impliedNewBusinessValueCny100m: number;
  scenarioFutureValuesCny100m: Record<ScenarioKey, number>;
  scenarioPresentEquityValuesCny100m: Record<ScenarioKey, number>;
  expectedFutureValueCny100m: number;
  newBusinessPresentValueCny100m: number;
  fairEquityValueCny100m: number;
  safetyMarginPct: number;
  bearDownsidePct: number;
  impliedFutureProfitCny100m: number;
  impliedFutureRevenueCny100m: number | null;
  impliedMarketSharePct: number | null;
  x: number;
  y: number;
  zone: InvestmentValueZone;
};

const round = (value: number) => Math.round(value * 10) / 10;
const clamp = (value: number) => Math.min(100, Math.max(0, value));
const finite = (value: number, name: string, min: number, max: number) => {
  if (!Number.isFinite(value) || value < min || value > max)
    throw new Error(`${name}超出允许范围`);
};

export function validateInvestmentValueAssumptions(
  input: InvestmentValueAssumptions,
) {
  if (!input.profileId?.trim()) throw new Error("公司画像不能为空");
  if (
    input.method != null &&
    !["earnings-v3", "opportunity-v4", EARLY_VALUE_VERSION, MILESTONE_VALUE_VERSION, CONSERVATIVE_BASE_VERSION].includes(
      input.method,
    )
  )
    throw new Error("估值方法无效");
  if (input.method === CONSERVATIVE_BASE_VERSION) {
    if (!input.baseOnly || !input.rationale?.trim() || !Array.isArray(input.sourceUrls) || !input.sourceUrls.length ||
        input.sourceUrls.some((url) => { try { return new URL(url).protocol !== "https:"; } catch { return true; } }))
      throw new Error("现有业务局部估值须有可追溯原文");
    validateConservativeBaseModel(input.baseOnly, input.sourceUrls);
    return;
  }
  if (input.method === EARLY_VALUE_VERSION) {
    finite(input.horizonYears, "兑现年数", 1, 15);
    if (!Number.isInteger(input.horizonYears))
      throw new Error("兑现年数须为整数");
    finite(input.discountRatePct, "折现率", 0, 50);
    if (!input.early) throw new Error("早期模型缺少产业参数");
    if (
      !input.rationale?.trim() ||
      input.rationale.length > 2000 ||
      !Array.isArray(input.sourceUrls) ||
      !input.sourceUrls.length ||
      input.sourceUrls.length > 20 ||
      input.sourceUrls.some((url) => {
        try {
          return new URL(url).protocol !== "https:";
        } catch {
          return true;
        }
      })
    )
      throw new Error("早期模型须提供研究解释和HTTPS原文");
    validateEarlyModel(
      input.early,
      input.horizonYears,
      input.sourceUrls,
      Object.fromEntries(
        (["bear", "base", "bull"] as const).map((k) => [
          k,
          input.scenarios?.[k]?.probabilityPct,
        ]),
      ) as Record<ScenarioKey, number>,
    );
    assessEarlyValue(
      input.early,
      Object.fromEntries(
        (["bear", "base", "bull"] as const).map((k) => [
          k,
          input.scenarios[k].probabilityPct,
        ]),
      ) as Record<ScenarioKey, number>,
      input.discountRatePct,
      1,
    );
    return;
  }
  if (input.method === MILESTONE_VALUE_VERSION) {
    finite(input.horizonYears, "兑现年数", 1, 15);
    finite(input.discountRatePct, "折现率", 0, 50);
    if (!Number.isInteger(input.horizonYears) || !input.milestone)
      throw new Error("里程碑估值须提供完整模型与兑现年数");
    if (
      !input.rationale?.trim() ||
      input.rationale.length > 2000 ||
      !Array.isArray(input.sourceUrls) ||
      !input.sourceUrls.length ||
      input.sourceUrls.length > 20 ||
      input.sourceUrls.some((url) => {
        try {
          return new URL(url).protocol !== "https:";
        } catch {
          return true;
        }
      })
    )
      throw new Error("里程碑估值须有研究解释和HTTPS原文");
    const probs = Object.fromEntries(
      (["bear", "base", "bull"] as const).map((key) => [
        key,
        input.scenarios?.[key]?.probabilityPct,
      ]),
    ) as Record<ScenarioKey, number>;
    validateMilestoneModel(
      input.milestone,
      input.sourceUrls,
      probs,
      input.horizonYears,
    );
    assessMilestoneValue(
      input.milestone,
      probs,
      input.discountRatePct,
      input.horizonYears,
      1,
    );
    return;
  }
  finite(input.baseEquityValueCny100m, "现有业务权益价值", 0, 10_000_000);
  finite(input.horizonYears, "兑现年数", 1, 15);
  if (!Number.isInteger(input.horizonYears))
    throw new Error("兑现年数应为整数");
  finite(input.discountRatePct, "折现率", 0, 50);
  if (input.dilutionPct != null) finite(input.dilutionPct, "融资稀释", 0, 95);
  if (input.failureLossCny100m != null)
    finite(
      input.failureLossCny100m,
      "失败情景损失",
      0,
      input.baseEquityValueCny100m,
    );
  if (input.netMarginPct != null)
    finite(input.netMarginPct, "净利率", 0.01, 100);
  if (input.addressableMarketCny100m != null)
    finite(input.addressableMarketCny100m, "目标市场规模", 0.01, 10_000_000);
  let probability = 0;
  for (const key of ["bear", "base", "bull"] as const) {
    const scenario = input.scenarios?.[key];
    if (!scenario) throw new Error(`${key}情景缺失`);
    finite(scenario.profitCny100m, `${key}情景利润`, 0, 10_000_000);
    if (scenario.revenueCny100m != null) {
      finite(scenario.revenueCny100m, `${key}情景收入`, 0, 10_000_000);
      if (scenario.revenueCny100m < scenario.profitCny100m)
        throw new Error(`${key}情景收入不能低于利润`);
    }
    finite(scenario.pe, `${key}情景估值倍数`, 0.01, 500);
    finite(scenario.probabilityPct, `${key}情景概率`, 0, 100);
    probability += scenario.probabilityPct;
  }
  if (Math.abs(probability - 100) > 0.01)
    throw new Error("三种情景概率之和必须为100%");
  const values = (["bear", "base", "bull"] as const).map(
    (key) => input.scenarios[key].profitCny100m * input.scenarios[key].pe,
  );
  if (!(values[0] <= values[1] && values[1] <= values[2]))
    throw new Error("情景估值须按悲观≤中性≤乐观排列");
  if (!input.rationale?.trim() || input.rationale.length > 2000)
    throw new Error("请说明估值假设与风险，最多2000字");
  if (
    !Array.isArray(input.sourceUrls) ||
    input.sourceUrls.length > 20 ||
    input.sourceUrls.some((url) => {
      try {
        return new URL(url).protocol !== "https:";
      } catch {
        return true;
      }
    })
  )
    throw new Error("参考链接须为 HTTPS，最多20条");
  if (input.evidenceRefs) {
    const allowed = new Set(input.sourceUrls);
    for (const key of evidenceKeys) {
      const urls = input.evidenceRefs[key];
      if (!Array.isArray(urls) || urls.some((url) => !allowed.has(url)))
        throw new Error(
          `${valuationEvidenceLabels[key]}的引用必须属于估值参考来源`,
        );
    }
  }
  if (input.method === "opportunity-v4") {
    const path = input.valueTransmission;
    if (!path?.role?.trim() || !path.revenueDriver?.trim() || !path.marketScope?.trim() || !path.excludes?.trim())
      throw new Error("需要写明公司在产业链中的价值捕获路径、可服务口径和排除项");
    const keys: OpportunityInputKey[] = ["existingBusiness", "companyAnchor", "serviceableMarket", "profitability", "multiple", "scenarioWeights"];
    const allowed = new Set(input.sourceUrls);
    for (const key of keys) {
      const basis = input.inputBasis?.[key];
      if (!basis || !["observed", "derived", "inferred", "assumed", "unknown"].includes(basis.sourceType) ||
          !Array.isArray(basis.sourceUrls) || basis.sourceUrls.some((url) => !allowed.has(url)) || !basis.explanation?.trim())
        throw new Error(`${key}缺少有效的来源类型或假设说明`);
    }
    for (const key of ["existingBusiness", "companyAnchor"] as const) {
      const basis = input.inputBasis![key];
      if (!["observed", "derived"].includes(basis.sourceType) || !basis.sourceUrls.length)
        throw new Error("暂定落位至少需要可追溯的现有业务依据和公司产品关联");
    }
  }
}

export function investmentValueZone(x: number, y: number): InvestmentValueZone {
  if (y >= 50) return x < 50 ? "黄金机会区" : "赢家/等待区";
  return x < 50 ? "潜伏观察区" : "预期透支区";
}

export function calculateInvestmentValue(
  assumptions: InvestmentValueAssumptions,
  marketCapCny100m: number,
): InvestmentValueResult {
  validateInvestmentValueAssumptions(assumptions);
  if (assumptions.method === CONSERVATIVE_BASE_VERSION)
    throw new Error("仅有现有业务估值时，不能推算完整情景估值或四象限坐标");
  finite(marketCapCny100m, "当前市值", 0.01, 10_000_000);
  if (assumptions.method === EARLY_VALUE_VERSION && assumptions.early) {
    const early = assessEarlyValue(
      assumptions.early,
      Object.fromEntries(
        (["bear", "base", "bull"] as const).map((k) => [
          k,
          assumptions.scenarios[k].probabilityPct,
        ]),
      ) as Record<ScenarioKey, number>,
      assumptions.discountRatePct,
      marketCapCny100m,
    );
    const base = midpoint(assumptions.early.baseEquityCny100m);
    return {
      ruleVersion: EARLY_VALUE_VERSION,
      early,
      marketCapCny100m,
      baseEquityValueCny100m: base,
      impliedNewBusinessValueCny100m: marketCapCny100m - base,
      scenarioFutureValuesCny100m: early.scenarioPoints,
      scenarioPresentEquityValuesCny100m: early.scenarioPoints,
      expectedFutureValueCny100m: early.pointValue,
      newBusinessPresentValueCny100m: early.pointValue - base,
      fairEquityValueCny100m: early.pointValue,
      safetyMarginPct: (early.pointValue / marketCapCny100m - 1) * 100,
      bearDownsidePct:
        (early.scenarioValues.bear.low / marketCapCny100m - 1) * 100,
      impliedFutureProfitCny100m:
        early.requiredRevenueCny100m == null
          ? 0
          : (early.requiredRevenueCny100m *
              midpoint(
                assumptions.early.scenarios.base.years.at(-1)!.netMarginPct,
              )) /
            100,
      impliedFutureRevenueCny100m: early.requiredRevenueCny100m,
      impliedMarketSharePct: null,
      x: early.pointX,
      y: early.pointY,
      zone: investmentValueZone(early.pointX, early.pointY),
    };
  }
  if (assumptions.method === MILESTONE_VALUE_VERSION && assumptions.milestone) {
    const assessed = assessMilestoneValue(
      assumptions.milestone,
      Object.fromEntries(
        (["bear", "base", "bull"] as const).map((key) => [
          key,
          assumptions.scenarios[key].probabilityPct,
        ]),
      ) as Record<ScenarioKey, number>,
      assumptions.discountRatePct,
      assumptions.horizonYears,
      marketCapCny100m,
    );
    const established = midpoint(
      assumptions.milestone.establishedEquityCny100m,
    );
    return {
      ruleVersion: MILESTONE_VALUE_VERSION,
      milestone: assessed,
      marketCapCny100m,
      baseEquityValueCny100m: established,
      impliedNewBusinessValueCny100m: marketCapCny100m - established,
      scenarioFutureValuesCny100m: Object.fromEntries(
        (["bear", "base", "bull"] as const).map((key) => [
          key,
          midpoint(
            assumptions.milestone!.scenarios[key].platformExitEquityCny100m,
          ),
        ]),
      ) as Record<ScenarioKey, number>,
      scenarioPresentEquityValuesCny100m: Object.fromEntries(
        (["bear", "base", "bull"] as const).map((key) => [
          key,
          assessed.scenarioValues[key].point,
        ]),
      ) as Record<ScenarioKey, number>,
      expectedFutureValueCny100m: assessed.pointValue,
      newBusinessPresentValueCny100m: assessed.pointValue - established,
      fairEquityValueCny100m: assessed.pointValue,
      safetyMarginPct: (assessed.pointValue / marketCapCny100m - 1) * 100,
      bearDownsidePct:
        (assessed.scenarioValues.bear.low / marketCapCny100m - 1) * 100,
      impliedFutureProfitCny100m: 0,
      impliedFutureRevenueCny100m: null,
      impliedMarketSharePct: null,
      x: assessed.pointX,
      y: assessed.pointY,
      zone: assessed.zone as InvestmentValueZone,
    };
  }
  const discount =
    (1 + assumptions.discountRatePct / 100) ** assumptions.horizonYears;
  const currentHolderShare = 1 - (assumptions.dilutionPct ?? 0) / 100;
  const failureLoss = assumptions.failureLossCny100m ?? 0;
  const values = {
    bear:
      assumptions.scenarios.bear.profitCny100m *
      assumptions.scenarios.bear.pe *
      currentHolderShare,
    base:
      assumptions.scenarios.base.profitCny100m *
      assumptions.scenarios.base.pe *
      currentHolderShare,
    bull:
      assumptions.scenarios.bull.profitCny100m *
      assumptions.scenarios.bull.pe *
      currentHolderShare,
  };
  const expectedFuture = (["bear", "base", "bull"] as const).reduce(
    (sum, key) =>
      sum + (values[key] * assumptions.scenarios[key].probabilityPct) / 100,
    0,
  );
  const newBusinessPresentValue = expectedFuture / discount;
  const weightedFailureLoss =
    (failureLoss * assumptions.scenarios.bear.probabilityPct) / 100;
  const fairEquity =
    assumptions.baseEquityValueCny100m -
    weightedFailureLoss +
    newBusinessPresentValue;
  const impliedNewBusiness =
    marketCapCny100m - assumptions.baseEquityValueCny100m;
  const impliedProfit =
    (Math.max(0, impliedNewBusiness) * discount) /
    (assumptions.scenarios.base.pe * currentHolderShare);
  const impliedRevenue =
    assumptions.netMarginPct == null
      ? null
      : impliedProfit / (assumptions.netMarginPct / 100);
  const impliedShare =
    impliedRevenue == null || assumptions.addressableMarketCny100m == null
      ? null
      : (impliedRevenue / assumptions.addressableMarketCny100m) * 100;
  // X=50 when price equals risk-adjusted fair value; doubling/halving spans 100/0.
  const x =
    fairEquity > 0
      ? clamp(50 + 50 * Math.log2(marketCapCny100m / fairEquity))
      : 100;
  // Y=50 when new-business risk-adjusted PV reaches 30% of current market cap.
  const y = clamp((newBusinessPresentValue / marketCapCny100m / 0.6) * 100);
  return {
    ruleVersion: assumptions.method === OPPORTUNITY_VALUE_RULE_VERSION ? OPPORTUNITY_VALUE_RULE_VERSION : INVESTMENT_VALUE_RULE_VERSION,
    marketCapCny100m: round(marketCapCny100m),
    baseEquityValueCny100m: round(assumptions.baseEquityValueCny100m),
    impliedNewBusinessValueCny100m: round(impliedNewBusiness),
    scenarioFutureValuesCny100m: {
      bear: round(values.bear),
      base: round(values.base),
      bull: round(values.bull),
    },
    scenarioPresentEquityValuesCny100m: {
      bear: round(
        assumptions.baseEquityValueCny100m -
          failureLoss +
          values.bear / discount,
      ),
      base: round(assumptions.baseEquityValueCny100m + values.base / discount),
      bull: round(assumptions.baseEquityValueCny100m + values.bull / discount),
    },
    expectedFutureValueCny100m: round(expectedFuture),
    newBusinessPresentValueCny100m: round(newBusinessPresentValue),
    fairEquityValueCny100m: round(fairEquity),
    safetyMarginPct: round((fairEquity / marketCapCny100m - 1) * 100),
    bearDownsidePct: round(
      ((assumptions.baseEquityValueCny100m -
        failureLoss +
        values.bear / discount) /
        marketCapCny100m -
        1) *
        100,
    ),
    impliedFutureProfitCny100m: round(impliedProfit),
    impliedFutureRevenueCny100m:
      impliedRevenue == null ? null : round(impliedRevenue),
    impliedMarketSharePct: impliedShare == null ? null : round(impliedShare),
    x: round(x),
    y: round(y),
    zone: investmentValueZone(x, y),
  };
}

export function currentInvestmentValue(
  assumptions: InvestmentValueAssumptions | undefined,
  quote: StockQuote | undefined,
  today = new Date(),
): InvestmentValueResult | null {
  if (
    !assumptions ||
    assumptions.method === CONSERVATIVE_BASE_VERSION ||
    !quote?.marketCapCny100m ||
    (assumptions.method === "opportunity-v4"
      ? false
      : assumptions.method === EARLY_VALUE_VERSION
      ? valuationCredibility(assumptions).level === "低"
      : valuationCredibility(assumptions).level !== "较高")
  )
    return null;
  const age =
    (today.getTime() - Date.parse(`${quote.asOf}T00:00:00Z`)) / 86400000;
  if (!Number.isFinite(age) || age < -2 || age > 7) return null;
  try {
    return calculateInvestmentValue(assumptions, quote.marketCapCny100m);
  } catch {
    return null;
  }
}
