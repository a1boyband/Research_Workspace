import type { StockProfile } from "./store";
import type { StockQuote } from "./stock-market";

export const QUADRANT_WIDTH = 920;
export const QUADRANT_HEIGHT = 680;
export const QUADRANT_PLOT = { x: 54, y: 44, width: 812, height: 564 } as const;
export const QUADRANT_CENTER = {
  x: QUADRANT_PLOT.x + QUADRANT_PLOT.width / 2,
  y: QUADRANT_PLOT.y + QUADRANT_PLOT.height / 2,
};
export const QUADRANT_POINT_RADIUS = 9;

/** A quote supplies the exchange's short name; never substitute a ticker for a label. */
export function quadrantStockName(
  profile: Pick<StockProfile, "companyName" | "ticker">,
  quotes: StockQuote[],
  industryNames: string[] = [],
) {
  const quoteName = quotes.find(
    (quote) => quote.ticker === profile.ticker,
  )?.name;
  if (quoteName?.trim()) return quoteName.trim();
  const query = profile.companyName.trim();
  if (query && !/^\d{6}$/.test(query) && query.length <= 10) return query;
  const normalized = query.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
  const matches = [...new Set(industryNames.map((name) => name.trim()))].filter((name) => {
    const candidate = name.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
    return candidate.length >= 3 && candidate.length < normalized.length && normalized.includes(candidate)
      && !/(股份|有限|集团|公司)$/.test(candidate);
  });
  if (matches.length === 1) return matches[0];
  return profile.companyName.trim();
}
