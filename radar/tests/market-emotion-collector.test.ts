import assert from "node:assert/strict";
import test from "node:test";
import { clock, eligible } from "../scripts/collect-market-emotion.mjs";
import { fetchHithinkEmotionPool } from "../src/lib/server/hithink-emotion.mjs";

test("东财股池过滤 ST 和北交所，保留沪深 A 股", () => {
  assert.equal(eligible({ c: "600771", n: "广誉远" }), true);
  assert.equal(eligible({ c: "000001", n: "ST某股" }), false);
  assert.equal(eligible({ c: "430001", n: "北交所" }), false);
  assert.equal(eligible({ c: "920001", n: "北交所" }), false);
});

test("封板时间按六位数字转为时分秒", () => {
  assert.equal(clock(92500), "09:25:00");
  assert.equal(clock(150000), "15:00:00");
  assert.equal(clock(0), null);
});

test("同花顺股池使用北京时间查询并保留连板、时间和原因", async () => {
  const rows = await fetchHithinkEmotionPool("limit_up", "2026-12-10", {
    apiKey: "test-only",
    fetchImpl: async (url, options) => {
      assert.equal(new URL(String(url)).searchParams.get("date_ms"), String(Date.parse("2026-12-10T00:00:00+08:00")));
      assert.equal(new Headers(options?.headers).get("X-api-key"), "test-only");
      return Response.json({ code: 0, data: { pagination: { total: 1, pages: 1, page: 1, size: 200 }, item: [{ ticker: "600001", name: "示例", is_st: false, continue_day_cnt: 2, limit_up_time: "09:34", limit_up_reason: "芯片" }] } });
    },
  });
  assert.equal(rows[0].lbc, 2);
  assert.equal(rows[0].lastLimitAt, "09:34:00");
  assert.equal(rows[0].reason, "芯片");
  assert.equal(eligible({ ...rows[0], isSt: true }), false);
});

test("同花顺股池缺失分页时拒绝写入不完整结果", async () => {
  await assert.rejects(fetchHithinkEmotionPool("failed_limit", "2026-12-10", {
    apiKey: "test-only",
    fetchImpl: async () => Response.json({ code: 0, data: { pagination: { total: 2, pages: 1, page: 1, size: 200 }, item: [{ ticker: "600001", name: "示例" }] } }),
  }), /不完整/);
});
