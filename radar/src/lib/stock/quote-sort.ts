import type { StockQuote } from "./stock-market";

export type QuoteSortKey = "priceCny" | "changePercent" | "marketCapCny100m" | "peTtm" | "pb" | "return6mPct";

export function sortStockQuotes(quotes: StockQuote[], key: QuoteSortKey, descending = true): StockQuote[] {
  return [...quotes].sort((left, right) => {
    const a = left[key];
    const b = right[key];
    const aMissing = a == null || !Number.isFinite(a);
    const bMissing = b == null || !Number.isFinite(b);
    if (aMissing !== bMissing) return aMissing ? 1 : -1;
    if (a != null && b != null && Number.isFinite(a) && Number.isFinite(b) && a !== b)
      return descending ? b - a : a - b;
    return left.ticker.localeCompare(right.ticker);
  });
}
