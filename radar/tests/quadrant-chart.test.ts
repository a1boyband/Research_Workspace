import assert from "node:assert/strict";
import test from "node:test";
import { quadrantStockName } from "../src/lib/stock/quadrant-chart";
import type { StockQuote } from "../src/lib/stock/stock-market";

test("quadrant labels prefer the exchange stock name", () => {
  const profile = { companyName: "京东方科技集团股份有限公司", ticker: "000725" };
  const quotes = [{ ticker: "000725", name: "京东方Ａ" }] as StockQuote[];
  assert.equal(quadrantStockName(profile, quotes, ["京东方"]), "京东方Ａ");
});

test("quadrant labels use the current portrait short name when a quote is missing", () => {
  const profile = { companyName: "上海飞凯材料科技股份有限公司", ticker: "300398" };
  assert.equal(quadrantStockName(profile, [], ["飞凯材料", "飞凯材料"]), "飞凯材料");
  assert.equal(quadrantStockName(profile, [], ["其他企业"]), profile.companyName);
});

test("ambiguous portrait names do not invent a stock short name", () => {
  const profile = { companyName: "上海飞凯材料科技股份有限公司", ticker: "300398" };
  assert.equal(quadrantStockName(profile, [], ["飞凯材料", "上海飞凯"]), profile.companyName);
});
