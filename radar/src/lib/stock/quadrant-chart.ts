import type { StockProfile } from "./store";
import type { StockQuote } from "./stock-market";

export const QUADRANT_WIDTH = 920;
export const QUADRANT_HEIGHT = 680;
export const QUADRANT_PLOT = { x: 54, y: 44, width: 812, height: 564 } as const;
export const QUADRANT_CENTER = {
  x: QUADRANT_PLOT.x + QUADRANT_PLOT.width / 2,
  y: QUADRANT_PLOT.y + QUADRANT_PLOT.height / 2,
};
export const QUADRANT_POINT_RADIUS = 8;

/** A quote supplies the exchange's short name; never substitute a ticker for a label. */
export function quadrantStockName(
  profile: Pick<StockProfile, "companyName" | "ticker">,
  quotes: StockQuote[],
) {
  const quoteName = quotes.find(
    (quote) => quote.ticker === profile.ticker,
  )?.name;
  if (quoteName?.trim()) return quoteName.trim();
  const query = profile.companyName.trim();
  if (query && !/^\d{6}$/.test(query) && query.length <= 10) return query;
  return profile.companyName.trim();
}
