export type CycleQuote = {
  symbol: string;
  name: string;
  change: number | null;
  marketCap: number | null;
  turnover: number | null;
  date: string;
  price: number;
};
export type CycleLead = CycleQuote & {
  ratio: number | null;
  representative: boolean;
};
export type CycleSector = {
  code: string;
  name: string;
  kind: "industry" | "concept";
  change: number | null;
  netFlow: number | null;
  turnover: number | null;
};
export type CycleScan = {
  date: string;
  fetchedAt: string;
  universe: number;
  coverage: number;
  quotes: CycleQuote[];
  leads: CycleLead[];
  sectors: CycleSector[];
  warnings: string[];
};
export type CycleBar = {
  volume?: number | null;
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
};
export type CycleMember = CycleQuote & {
  limitUp: boolean;
  ratio?: number | null;
};
export type CycleDrill = {
  date: string;
  scanAt: string;
  sector: CycleSector;
  lead: string;
  followers: CycleMember[];
  members?: CycleQuote[];
  bars: CycleBar[];
  warnings: string[];
};
export type CycleSource = {
  title: string;
  url: string;
  date: string;
  publisher: string;
  content: string;
};
export type CycleAnalysis = {
  summary: string;
  catalysts: { text: string; sourceIds: number[] }[];
  uncertainty: string;
  sources: CycleSource[];
  start: string;
  end: string;
};
export type CycleBinding = {
  id: string;
  name: string;
  parent: string | null;
  parentId: string | null;
  definition: string;
};
export type CycleRecord = {
  id: string;
  name: string;
  date: string;
  sector: CycleSector;
  binding: CycleBinding;
  lead: CycleLead;
  followers: CycleMember[];
  reason: string;
  analysis: CycleAnalysis | null;
  journalId: string;
  createdAt: string;
};
export type CycleQuadrant = {
  ticker: string;
  technologyId: string;
  industry: string;
  technical: string;
  opportunity: string;
  updatedAt: string;
};
export type CycleChain = {
  industry: string;
  logic: string;
  stage: string;
  title: string;
  companies: string[];
}[];
export const qualifiesPrice = (q: CycleQuote) =>
  q.marketCap !== null &&
  q.marketCap > 50e9 &&
  q.change !== null &&
  q.change > 5;
export const qualifiesVolume = (ratio: number | null) =>
  ratio !== null && ratio >= 2;
export function volumeRatio(
  rows: string[],
  date: string,
  expectedPrevious?: string,
): number | null {
  const sorted = rows
    .map((row) => row.split(","))
    .filter((row) => row[0] <= date)
    .sort((a, b) => a[0].localeCompare(b[0]));
  const current = sorted.at(-1),
    previous = sorted.at(-2);
  if (
    !current ||
    current[0] !== date ||
    !previous ||
    previous[0] === date ||
    (expectedPrevious && previous[0] !== expectedPrevious) ||
    !current[5] ||
    !previous[5]
  )
    return null;
  const a = Number(current[5]),
    b = Number(previous[5]);
  return Number.isFinite(a) && Number.isFinite(b) && a >= 0 && b > 0
    ? a / b
    : null;
}
export function cycleBars(rows: string[]): CycleBar[] {
  return rows
    .flatMap((row) => {
      const [date, o, c, h, l, v] = row.split(",");
      const [open, close, high, low] = [o, c, h, l].map(Number);
      return /^\d{4}-\d{2}-\d{2}$/.test(date) &&
        [open, close, high, low].every((n) => Number.isFinite(n) && n > 0) &&
        high >= Math.max(open, close) &&
        low <= Math.min(open, close)
        ? [
            {
              date,
              open,
              close,
              high,
              low,
              ...(v ? { volume: Number(v) } : {}),
            },
          ]
        : [];
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}
