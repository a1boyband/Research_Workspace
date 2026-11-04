import test from "node:test";
import assert from "node:assert/strict";
import { aggregateHistory, periodStart } from "../src/lib/v2/market-treemap";

test("周期从交易日归属的自然周、月、季、年起点计算",()=>{
  assert.equal(periodStart("week","2026-11-04"),"2026-11-02");
  assert.equal(periodStart("month","2026-11-04"),"2026-11-01");
  assert.equal(periodStart("quarter","2026-11-04"),"2026-10-01");
  assert.equal(periodStart("year","2026-11-04"),"2026-01-01");
});
test("历史价格与资金分开汇总，负资金流不被误认作上涨",()=>{
  const value=aggregateHistory(["2026-10-30,100,100","2026-11-02,101,105","2026-11-03,105,110"],["2026-11-02,-100000000","2026-11-03,30000000"],"2026-11-02","2026-11-03");
  assert.ok(Math.abs(value.change!-10)<0.001);
  assert.equal(value.netFlow,-70000000);
});
