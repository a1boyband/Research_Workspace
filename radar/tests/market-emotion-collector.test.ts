import assert from "node:assert/strict";
import test from "node:test";
import { clock, eligible } from "../scripts/collect-market-emotion.mjs";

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
