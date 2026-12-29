import type { CycleLead } from "./cycle-types";

export type CycleFilter = {
  minCapYi: number;
  minChange: number;
  minVolume: number;
  representative: boolean;
};
export const defaultCycleFilter: CycleFilter = {
  minCapYi: 500,
  minChange: 5,
  minVolume: 2,
  representative: true,
};

export function normalizeCycleFilter(value: Partial<CycleFilter>): CycleFilter {
  const number = (
    input: unknown,
    minimum: number,
    maximum: number,
    fallback: number,
  ) =>
    typeof input === "number" && Number.isFinite(input)
      ? Math.max(minimum, Math.min(maximum, input))
      : fallback;
  return {
    minCapYi: number(value.minCapYi, 500, 100000, 500),
    minChange: number(value.minChange, 5, 20, 5),
    minVolume: number(value.minVolume, 2, 100, 2),
    representative: value.representative !== false,
  };
}

export function matchesCycleFilter(
  lead: CycleLead,
  filter: CycleFilter,
): boolean {
  return (
    lead.marketCap !== null &&
    lead.marketCap > filter.minCapYi * 1e8 &&
    lead.change !== null &&
    lead.change > filter.minChange &&
    lead.ratio !== null &&
    lead.ratio >= filter.minVolume &&
    (!filter.representative || lead.representative)
  );
}
