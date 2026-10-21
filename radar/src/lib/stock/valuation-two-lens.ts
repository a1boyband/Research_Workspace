import type { StockQuote } from "./stock-market";
import type {
  InvestmentValueAssumptions,
  InvestmentValueResult,
} from "./investment-value";
import type { Bounds } from "./early-valuation";

export type TwoLensValue = {
  established: Bounds;
  full: Bounds;
  impliedOpportunityCny100m: Bounds;
  /** Two alternative research ceilings, not a guaranteed floor or an order. */
  protectionPriceCny: number | null;
  opportunityPriceCny: number | null;
  payoffRatio: number | null;
  subjectiveLossProbabilityPct: number;
  downsidePct: number;
  expectedReturnPct: number;
};

const round = (v: number) => Math.round(v * 100) / 100;

export function calculateTwoLens(
  model: InvestmentValueAssumptions,
  quote: StockQuote,
  result: InvestmentValueResult,
  marginPct: number,
  allowOpportunityPrice: boolean,
): TwoLensValue {
  if (
    !Number.isFinite(marginPct) ||
    marginPct < 0 ||
    marginPct > 70 ||
    !quote.priceCny ||
    !quote.marketCapCny100m
  )
    throw new Error("安全折让或行情无效");
  const established = model.early?.baseEquityCny100m ||
    model.milestone?.establishedEquityCny100m || {
      low: model.baseEquityValueCny100m,
      high: model.baseEquityValueCny100m,
    };
  const full = result.early?.fair ||
    result.milestone?.fair || {
      low: result.fairEquityValueCny100m,
      high: result.fairEquityValueCny100m,
    };
  const scenario =
    result.early?.scenarioPoints ||
    (result.milestone
      ? (Object.fromEntries(
          (["bear", "base", "bull"] as const).map((key) => [
            key,
            result.milestone!.scenarioValues[key].point,
          ]),
        ) as Record<"bear" | "base" | "bull", number>)
      : result.scenarioPresentEquityValuesCny100m);
  const cap = quote.marketCapCny100m;
  const gain = Math.max(0, scenario.bull - cap);
  const loss = Math.max(0, cap - scenario.bear);
  const lossProbability = (["bear", "base", "bull"] as const).reduce(
    (sum, key) =>
      sum + (scenario[key] < cap ? model.scenarios[key].probabilityPct : 0),
    0,
  );
  const sharePrice = (v: number) => round((quote.priceCny! * v) / cap);
  return {
    established,
    full,
    impliedOpportunityCny100m: {
      low: cap - established.high,
      high: cap - established.low,
    },
    protectionPriceCny:
      established.low > 0 &&
      (model.method !== "milestone-scenario-v5" ||
        model.milestone?.evidence.established.kind !== "assumption")
        ? sharePrice(established.low * (1 - marginPct / 100))
        : null,
    opportunityPriceCny:
      allowOpportunityPrice && full.low > 0
        ? sharePrice(full.low * (1 - marginPct / 100))
        : null,
    payoffRatio: loss > 0 ? round(gain / loss) : null,
    subjectiveLossProbabilityPct: round(lossProbability),
    downsidePct: round((scenario.bear / cap - 1) * 100),
    expectedReturnPct: round((result.fairEquityValueCny100m / cap - 1) * 100),
  };
}
