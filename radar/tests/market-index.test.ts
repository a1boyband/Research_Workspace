import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeIndexBars, parseIndexCsv, parseTencentIndex } from "../src/lib/v2/market-index";

test("上证指数 CSV 按交易日解析，不填补周末", () => {
  const bars=parseIndexCsv("日期,开盘,收盘,最高,最低\n2026-10-23,3900,3910,3920,3890\n2026-10-26,3912,3925,3930,3905");
  assert.equal(bars.length,2);
  assert.equal(bars[0].date,"2026-10-23");
  assert.equal(bars[1].high,3930);
  assert.equal(normalizeIndexBars([{date:"2026-10-24",close:""}]).length,0);
});
test("腾讯日K备用数据解析价格与成交量",()=>{
  const bars=parseTencentIndex({code:0,data:{sh000001:{day:[["2026-10-28","3680","3690","3700","3670","1000"]]}}});
  assert.deepEqual(bars,[{date:"2026-10-28",open:3680,close:3690,high:3700,low:3670,volume:1000}]);
  const growth=parseTencentIndex({code:0,data:{sz399006:{day:[["2026-10-28","2600","2610","2620","2590","2000"]]}}},"sz399006");
  assert.equal(growth[0].volume,2000);
});
