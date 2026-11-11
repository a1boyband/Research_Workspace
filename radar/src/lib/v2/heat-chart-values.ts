/** ECharts passes null, '-' and occasionally undefined for missing samples. */
export function formatHeatValue(value: unknown, suffix: string): string {
  return typeof value === "number" && Number.isFinite(value) ? `${value.toFixed(2)}${suffix}` : "暂无数据";
}

/** Price or turnover gaps must not erase an available flow value, nor create zero flow. */
export function flowDisplayTotals<T extends { date: string; netFlow: number | null }>(points: T[], bucket: (date: string) => string): Map<string, number> {
  const totals = new Map<string, number>();
  for (const point of points) {
    if (typeof point.netFlow !== "number" || !Number.isFinite(point.netFlow)) continue;
    const key = bucket(point.date);
    totals.set(key, (totals.get(key) || 0) + point.netFlow);
  }
  return totals;
}
