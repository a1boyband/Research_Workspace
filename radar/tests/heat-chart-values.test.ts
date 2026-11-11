import test from "node:test";
import assert from "node:assert/strict";
import { formatHeatValue, flowDisplayTotals } from "../src/lib/v2/heat-chart-values";
import { aggregateHistory } from "../src/lib/v2/market-treemap";
test("blank upstream flow fields remain missing rather than becoming zero", () => {
  assert.equal(aggregateHistory([], ["2026-05-01,"], "2026-05-01", "2026-05-31").netFlow, null);
});
test("tooltip survives missing samples and formats the following valid point", () => {
  for (const missing of [null, undefined, "-", NaN, Infinity]) assert.equal(formatHeatValue(missing, "%"), "暂无数据");
  assert.equal(formatHeatValue(-6.36, "%"), "-6.36%");
  assert.equal(formatHeatValue(0, " 亿元"), "0.00 亿元");
});
test("flow totals preserve missing versus zero and work without price data", () => {
  const totals = flowDisplayTotals([
    { date: "2026-04-01", netFlow: null },
    { date: "2026-05-01", netFlow: 0 },
    { date: "2026-06-01", netFlow: -10 },
    { date: "2026-06-02", netFlow: 3 },
  ], date => date.slice(0, 7));
  assert.equal(totals.has("2026-04"), false);
  assert.equal(totals.get("2026-05"), 0);
  assert.equal(totals.get("2026-06"), -7);
});
