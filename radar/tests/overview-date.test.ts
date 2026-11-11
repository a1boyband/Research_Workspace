import { strict as assert } from "node:assert";
import { test } from "node:test";
import { overviewAsOf } from "../src/lib/v2/overview-date";

test("总览在北京时间 13:00 切换行情日期", () => {
  assert.equal(overviewAsOf(new Date("2026-11-11T04:59:00Z")), "2026-11-10");
  assert.equal(overviewAsOf(new Date("2026-11-11T05:00:00Z")), "2026-11-11");
});

test("跨周的上午以此前日期作为收盘快照上限", () => {
  assert.equal(overviewAsOf(new Date("2026-11-16T01:00:00Z")), "2026-11-15");
});
