import test from "node:test";
import assert from "node:assert/strict";
import { resolveStockIdentity, selectParticipantStocks, stockParticipantNames, stockPortraitCompanyNames } from "../src/lib/stock/participant-selection";
import type { ChainScene } from "../src/lib/v2/industry-chain";

test("confirmed participant layers, including layer four, feed winner research", () => {
  const names = stockParticipantNames(["已从人工图删除的旧企业"], { tiers: [
    { companies: [{ name: "具身智能整机" }] },
    { companies: [{ name: "天娱数科" }] },
  ] }, ["有来源的新参与者", "天娱数科"]);
  assert.deepEqual(names, ["具身智能整机", "天娱数科", "有来源的新参与者"]);
  assert.deepEqual(selectParticipantStocks(names, [{ name: "天娱数科", ticker: "002354" }], []),
    [{ name: "天娱数科", ticker: "002354" }]);
});

test("winner universe joins participant, current and historical chain companies but excludes dismissed names", () => {
  const scenes: ChainScene[] = [{ id: "glass", title: "玻璃基板", note: "", items: [{
    id: "laser", stage: "equipment", title: "激光加工设备", detail: "",
    companies: ["德龙激光", "沃格光电"], historicalCompanies: ["帝尔激光", "已移除企业"],
    dismissedCompanies: ["已移除企业"], sourceUrls: [], routeIds: [], status: "manual",
  }] }];
  const names = stockPortraitCompanyNames(["旧画像企业"], { tiers: [{ companies: [{ name: "京东方" }] }] }, [], scenes);
  assert.deepEqual(names, ["京东方", "德龙激光", "沃格光电", "帝尔激光"]);
  assert.deepEqual(selectParticipantStocks(names, [{ name: "帝尔激光", ticker: "300776" }], []),
    [{ name: "帝尔激光", ticker: "300776" }]);
});

test("automatic winner research stays inside industry participants and A-share codes", () => {
  const selected = selectParticipantStocks(
    ["京东方", "沃格光电", "Intel"],
    [{ name: "沃格光电", ticker: "603773" }, { name: "名单外公司", ticker: "600000" },
      { name: "Intel", ticker: "INTC" }],
    [{ name: "京东方科技集团股份有限公司", ticker: "000725" }, { name: "旧画像公司", ticker: "600001" }],
  );
  assert.deepEqual(selected, [{ name: "京东方", ticker: "000725" }, { name: "沃格光电", ticker: "603773" }]);
});

test("participant selection never exceeds the 20-company research budget", () => {
  const names = Array.from({ length: 25 }, (_, index) => `企业${index}`);
  const rows = names.map((name, index) => ({ name, ticker: String(600000 + index) }));
  const selected = selectParticipantStocks(names, rows, []);
  assert.equal(selected.length, 20);
  assert.equal(selected[0].ticker, "600000");
});

test("a screened ticker remains valid when the later scoring response omits code evidence", () => {
  assert.deepEqual(resolveStockIdentity("", "000725", [], ["https://example.com/exchange/000725"]),
    { ticker: "000725", sourceUrls: ["https://example.com/exchange/000725"] });
  assert.equal(resolveStockIdentity("300776", "000725", [], ["https://example.com/exchange/000725"]), null);
  assert.equal(resolveStockIdentity("", "000725", [], []), null);
});
