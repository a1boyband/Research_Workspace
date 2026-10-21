import type { WinnerFactors } from "./winner-scoring";

export const INVESTMENT_RULE_VERSION = "investment-v1";

export type InvestmentMetric = {
  value: number | null;
  asOf: string | null;
  reason: string;
  sourceUrls: string[];
};

export type InvestmentFactors = {
  priceReturn6mPct: InvestmentMetric;
  relativeIndustry6mPct: InvestmentMetric;
  valuationPercentile: InvestmentMetric;
  attentionPercentile: InvestmentMetric;
  marketCapCny100m: InvestmentMetric;
};

export type InvestmentZone =
  "黄金机会区" | "赢家/等待区" | "潜伏观察区" | "预期透支区";

export type InvestmentAssessment = {
  factors: InvestmentFactors;
  commercializationScore: number;
  expectationScore: number;
  expectationCoverage: number;
  opportunityScore: number;
  marketCapCny100m: number | null;
  zone: InvestmentZone;
  asOf: string;
  ruleVersion: typeof INVESTMENT_RULE_VERSION;
};

const round = (value: number) => Math.round(value * 10) / 10;
const clamp = (value: number) => Math.max(0, Math.min(100, value));
const linear = (value: number, low: number, high: number) =>
  clamp(((value - low) / (high - low)) * 100);

export function investmentZone(
  expectation: number,
  commercialization: number,
): InvestmentZone {
  if (commercialization >= 50)
    return expectation < 50 ? "黄金机会区" : "赢家/等待区";
  return expectation < 50 ? "潜伏观察区" : "预期透支区";
}

export function commercializationScore(factors: WinnerFactors) {
  return round(
    factors.technicalReadiness.value * 0.1 +
      factors.customerValidation.value * 0.35 +
      factors.deliveryCapability.value * 0.35 +
      factors.signedDemand.value * 0.2,
  );
}

function parseMetric(
  value: unknown,
  allowedUrls: Set<string>,
  canonicalUrl: (url: string) => string,
  maximum: number,
  minimum = 0,
): InvestmentMetric | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  const metric = item.value;
  const reason = String(item.reason || "")
    .trim()
    .slice(0, 600);
  if (metric == null)
    return {
      value: null,
      asOf: null,
      reason: reason || "缺少可核对数据",
      sourceUrls: [],
    };
  if (
    typeof metric !== "number" ||
    !Number.isFinite(metric) ||
    metric < minimum ||
    metric > maximum ||
    !reason ||
    !Array.isArray(item.sourceUrls) ||
    !item.sourceUrls.length ||
    item.sourceUrls.some(
      (url) => typeof url !== "string" || !allowedUrls.has(canonicalUrl(url)),
    )
  )
    return null;
  const asOf = String(item.asOf || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf) || Number.isNaN(Date.parse(asOf)))
    return null;
  const daysOld = (Date.now() - Date.parse(`${asOf}T00:00:00Z`)) / 86400000;
  if (daysOld < -2 || daysOld > 45) return null;
  return {
    value: metric,
    asOf,
    reason,
    sourceUrls: [...new Set(item.sourceUrls as string[])],
  };
}

/** No market-price inference is plotted unless dated price and valuation evidence exist. */
export function parseInvestmentAssessment(
  value: unknown,
  winnerFactors: WinnerFactors,
  allowedUrls: Set<string>,
  canonicalUrl: (url: string) => string,
): InvestmentAssessment | null {
  if (!value || typeof value !== "object") return null;
  const input = value as Record<string, unknown>;
  const factors: InvestmentFactors = {
    priceReturn6mPct: parseMetric(
      input.priceReturn6mPct,
      allowedUrls,
      canonicalUrl,
      1000,
      -100,
    )!,
    relativeIndustry6mPct: parseMetric(
      input.relativeIndustry6mPct,
      allowedUrls,
      canonicalUrl,
      1000,
      -100,
    )!,
    valuationPercentile: parseMetric(
      input.valuationPercentile,
      allowedUrls,
      canonicalUrl,
      100,
    )!,
    attentionPercentile: parseMetric(
      input.attentionPercentile,
      allowedUrls,
      canonicalUrl,
      100,
    )!,
    marketCapCny100m: parseMetric(
      input.marketCapCny100m,
      allowedUrls,
      canonicalUrl,
      10_000_000,
    )!,
  };
  if (Object.values(factors).some((factor) => factor == null)) return null;
  if (
    factors.priceReturn6mPct.value == null ||
    factors.valuationPercentile.value == null
  )
    return null;
  const values: Array<[number, number | null]> = [
    [0.3, linear(factors.priceReturn6mPct.value, -30, 120)],
    [
      0.2,
      factors.relativeIndustry6mPct.value == null
        ? null
        : linear(factors.relativeIndustry6mPct.value, -20, 60),
    ],
    [0.35, factors.valuationPercentile.value],
    [0.15, factors.attentionPercentile.value],
  ];
  const coverage = values.reduce(
    (sum, [weight, score]) => sum + (score == null ? 0 : weight),
    0,
  );
  if (coverage < 0.65) return null;
  const expectation = round(
    values.reduce((sum, [weight, score]) => sum + weight * (score ?? 0), 0) /
      coverage,
  );
  const commercialization = commercializationScore(winnerFactors);
  const asOf = Object.values(factors)
    .filter((factor) => factor.value != null)
    .map((factor) => factor.asOf!)
    .sort()[0];
  return {
    factors,
    commercializationScore: commercialization,
    expectationScore: expectation,
    expectationCoverage: round(coverage * 100),
    opportunityScore: round((commercialization * (100 - expectation)) / 100),
    marketCapCny100m: factors.marketCapCny100m.value,
    zone: investmentZone(expectation, commercialization),
    asOf,
    ruleVersion: INVESTMENT_RULE_VERSION,
  };
}

export function isInvestmentCurrent(value: InvestmentAssessment | null) {
  if (!value) return false;
  const daysOld =
    (Date.now() - Date.parse(`${value.asOf}T00:00:00Z`)) / 86400000;
  return daysOld >= -2 && daysOld <= 45;
}
