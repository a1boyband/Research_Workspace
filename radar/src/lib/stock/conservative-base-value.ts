import type { Bounds } from "./early-valuation";
import type { StockQuote } from "./stock-market";

/** A partial company valuation. Future technology value is deliberately absent. */
export const CONSERVATIVE_BASE_VERSION = "conservative-base-v6" as const;
export type ConservativeBaseModel = {
  scope: string;
  asOf: string;
  groupAttributableBookCny100m: number | null;
  platformNetAssetsCny100m: number | null;
  parentOwnershipPct: number | null;
  /** Independently reasoned range, not the book proxy or a market-cap residual. */
  conservativeEquityCny100m: Bounds | null;
  method: "adjusted-assets" | "earnings" | "cashflow" | "book-proxy-only";
  explanation: string;
  limitations: string;
  missingFutureEvidence: string[];
  sourceUrls: string[];
};

const validNumber = (n: number | null, max = 1e7) => n == null || (Number.isFinite(n) && n >= 0 && n <= max);
export function validateConservativeBaseModel(model: ConservativeBaseModel, allowedUrls: string[]) {
  if (!model || !model.scope?.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(model.asOf) || !Number.isFinite(Date.parse(model.asOf)) ||
      !model.explanation?.trim() || !model.limitations?.trim() || !["adjusted-assets", "earnings", "cashflow", "book-proxy-only"].includes(model.method))
    throw new Error("现有业务估值口径、日期或局限不完整");
  if (!validNumber(model.groupAttributableBookCny100m) || !validNumber(model.platformNetAssetsCny100m) ||
      !validNumber(model.parentOwnershipPct, 100)) throw new Error("账面权益或持股比例无效");
  const hasBook = model.groupAttributableBookCny100m != null && model.platformNetAssetsCny100m != null && model.parentOwnershipPct != null;
  const hasAnyBook = model.groupAttributableBookCny100m != null || model.platformNetAssetsCny100m != null || model.parentOwnershipPct != null;
  if (hasAnyBook && !hasBook) throw new Error("账面代理三项数据必须属于同一完整口径");
  if (model.method === "book-proxy-only" && model.conservativeEquityCny100m != null)
    throw new Error("账面代理不能冒充保守权益估值");
  const fair = model.conservativeEquityCny100m;
  if (model.method !== "book-proxy-only" && !fair)
    throw new Error("独立保守权益估值必须给出有依据的区间");
  if (fair && (!Number.isFinite(fair.low) || !Number.isFinite(fair.high) || fair.low < 0 || fair.high > 1e7 || fair.low > fair.high))
    throw new Error("保守估值范围无效");
  if (!hasBook && !fair) throw new Error("缺少可计算的现有业务财务依据");
  if (!Array.isArray(model.missingFutureEvidence) || !model.missingFutureEvidence.length ||
      model.missingFutureEvidence.some((item) => typeof item !== "string" || !item.trim()))
    throw new Error("须列明未来业务估值缺口");
  const allowed = new Set(allowedUrls);
  if (!Array.isArray(model.sourceUrls) || !model.sourceUrls.length || model.sourceUrls.some((url) => !allowed.has(url)))
    throw new Error("现有业务估值须引用本轮原文");
}

export function assessConservativeBase(model: ConservativeBaseModel, quote?: StockQuote, marginPct = 20) {
  const bookProxy = model.groupAttributableBookCny100m != null && model.platformNetAssetsCny100m != null && model.parentOwnershipPct != null
    ? Math.max(0, model.groupAttributableBookCny100m - model.platformNetAssetsCny100m * model.parentOwnershipPct / 100)
    : null;
  const age = quote?.asOf ? (Date.now() - Date.parse(`${quote.asOf}T00:00:00Z`)) / 86400000 : Infinity;
  const cap = age >= -2 && age <= 7 && quote?.marketCapCny100m && quote.marketCapCny100m > 0 ? quote.marketCapCny100m : null;
  const fair = model.conservativeEquityCny100m;
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    bookProxyCny100m: bookProxy == null ? null : round(bookProxy),
    conservativeEquityCny100m: fair,
    currentMarketCapCny100m: cap,
    /** Unallocated market residual, not verified new-technology value. */
    unallocatedPremiumCny100m: cap != null && fair ? {low: round(cap - fair.high), high: round(cap - fair.low)} : null,
    bookGapCny100m: cap != null && bookProxy != null ? round(cap - bookProxy) : null,
    priceReferenceCny: cap != null && fair && quote?.priceCny && Number.isFinite(marginPct) && marginPct >= 0 && marginPct <= 70 && model.method !== "book-proxy-only"
      ? round(quote.priceCny * fair.low * (1 - marginPct / 100) / cap) : null,
    futureValueKnown: false as const,
  };
}
