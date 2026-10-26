import test from "node:test";
import assert from "node:assert/strict";
import { actorStage, directionStage, groupProductDirections, nextProductGate, productTimeline, sourcePublishedDate, timelineSourceDates } from "../src/lib/stock/product-timeline";

const url = "https://static.cninfo.com.cn/finalpage/2026-08-26/report.PDF";

test("winner timeline groups sourced glass products instead of counting processes and application routes as products", () => {
  const actors = [
    { product: "TGV通孔加工能力；玻璃基线路板（GCP）", application: "CPO、大算力芯片先进封装", routeNames: ["TGV通孔形成与精密加工", "TGV成孔工艺"], sourceUrls: [url] },
    { product: "三维集成封装载板；玻璃基线路板", routeNames: ["TGV金属化互连"], sourceUrls: [url] },
    { product: "玻璃基产品（CPO/光模块用，具体型号未明确）", routeNames: ["CPO封装", "共封装光学"], claim: "产品批量送样验证", sourceUrls: [url] },
    { product: "多层TGV玻璃基线路板", application: "Micro LED直显", claim: "MNT产品批量生产和商用", sourceUrls: [url] },
    { product: "TGV成孔工艺", sourceUrls: [url] },
    { product: "未明确具体CPO产品", sourceUrls: [url] },
    { product: "光模块/CPO玻璃基封装载板", sourceUrls: [] },
  ];
  const directions = groupProductDirections(actors);
  assert.deepEqual(directions.map((item) => item.name), [
    "玻璃基线路板（GCP/TGV）", "先进封装用玻璃基载板", "光模块/CPO玻璃基封装载板", "显示用玻璃基线路板/灯板",
  ]);
  assert.deepEqual(directionStage(directions[2].actors), { letter: "E", inferred: true });
  assert.deepEqual(directionStage(directions[3].actors), { letter: "G", inferred: true });
});

test("company stage only uses sourced product evidence and distinguishes inference from a recorded stage", () => {
  assert.equal(actorStage({ claim: "已量产", sourceUrls: [] }), null);
  assert.equal(actorStage({ claim: "大算力应用空间广阔", sourceUrls: [url] }), null);
  assert.deepEqual(actorStage({ claim: "已批量送样验证，尚未规模销售", sourceUrls: [url] }), { letter: "E", inferred: true });
  assert.equal(actorStage({ product: "四层线路interposer玻璃基板", claim: "TGV产线实现部分产品小批量供货", sourceUrls: [url] }), null);
  assert.deepEqual(actorStage({ stage: "F", claim: "客户送样", sourceUrls: [url] }), { letter: "F", inferred: false });
  assert.equal(sourcePublishedDate([url]), "2026-08-26");
  assert.equal(sourcePublishedDate(["https://finance.eastmoney.com/a/202605253748410427.html"]), "2026-05-25");
});

test("timeline uses a publication date from the information library when URLs contain no date", () => {
  const micro="https://wgtechjx.com/news/484.html";
  const mini="https://static.sse.com.cn/stock/disclosure/announcement/c/202512/603773_20251229_4E8J.pdf";
  const dates=timelineSourceDates([
    {url:"https://www.wgtechjx.com/news/484.html",disclosed_at:"2026-03-28"},
    {url:mini,disclosed_at:"2025-12-29"},
    {url:mini,disclosed_at:"2026-13-99"},
  ]);
  assert.equal(sourcePublishedDate([micro],dates),"2026-03-28");
  assert.equal(sourcePublishedDate([mini],dates),"2025-12-29");
  assert.deepEqual(productTimeline([{product:"Mini LED",sourceUrls:[mini]},{product:"Micro LED",sourceUrls:[micro]}],dates)
    .map(item=>item.product),["Micro LED","Mini LED"]);
  assert.equal(sourcePublishedDate(["https://example.com/report/484.html"],dates),null);
});

test("next-stage gates follow both the selected product and its A–K stage", () => {
  const cpo = nextProductGate("光模块/CPO玻璃基封装载板", "E");
  const display = nextProductGate("显示用玻璃基线路板/灯板", "G");
  assert.equal(cpo.target, "F");
  assert.match(cpo.checks[0], /光模块或 CPO 系统/);
  assert.match(cpo.checks[1], /首批商业订单或出货/);
  assert.equal(display.target, "H");
  assert.match(display.checks[0], /第二家及以上独立客户/);
  assert.match(display.checks[1], /终端显示产品/);
  assert.equal(nextProductGate("其他产品", null).target, null);
  assert.deepEqual(nextProductGate("成熟产品", "K").checks, []);
});
