import test from "node:test";
import assert from "node:assert/strict";
import { westockCode, westockFlowRows, westockPriceRows } from "../src/lib/server/westock";

test("腾讯资金快照与历史日期统一，保留真实零值并拒绝其他证券", () => {
  assert.equal(westockCode("1.600519"), "sh600519");
  assert.equal(westockCode("90.pt02251338"), "pt02251338");
  assert.equal(westockCode("90.BK1175"), null);
  assert.deepEqual(westockFlowRows([{ code: "sh600519", EndDate: "2026-12-23", MainNetFlow: "0" }], "sh600519", "2026-12-23", "2026-12-23"), ["2026-12-23,0"]);
  assert.throws(() => westockFlowRows([{ code: "sz000001", date: "2026-12-23", MainNetFlow: 1 }], "sh600519", "2026-12-23", "2026-12-23"));
  assert.deepEqual(westockFlowRows([{ code: "sh600519", date: "2026-12-23", MainNetFlow: "" }], "sh600519", "2026-12-23", "2026-12-23"),["2026-12-23,"]);
});

test("腾讯价格日线保留成交额元值，拒绝超出请求的日期", () => {
  assert.deepEqual(westockPriceRows([{ date: "2026-12-23", open: 10, last: 11, high: 12, low: 9, volume: 200, amount: 220000 }], "2026-12-23", "2026-12-23"), ["2026-12-23,10,11,12,9,200,220000"]);
  assert.throws(() => westockPriceRows([{ date: "2026-12-22", last: 11 }], "2026-12-23", "2026-12-23"));
});

test("未上市日期的空资金不丢弃同批有效交易日",()=>{
 assert.deepEqual(westockFlowRows([{code:"sz301639",date:"2026-12-21",MainNetFlow:null},{code:"sz301639",date:"2026-12-22",MainNetFlow:"0.00"}],"sz301639","2026-12-21","2026-12-23"),["2026-12-21,","2026-12-22,0"]);
});
