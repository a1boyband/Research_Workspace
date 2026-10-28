import assert from "node:assert/strict";
import test from "node:test";
import { sortStockQuotes } from "../src/lib/stock/quote-sort";
import type { StockQuote } from "../src/lib/stock/stock-market";

const quote = (ticker: string, values: Partial<StockQuote>): StockQuote => ({
  ticker, name: ticker, board: "主板", priceCny: 0, previousCloseCny: null,
  changePercent: null, marketCapCny100m: null, peTtm: null, pb: null,
  return6mPct: null, pricePosition1y: null, asOf: "", fetchedAt: "",
  quoteUrl: "", historyUrl: "", error: null, ...values,
});

test("股票信息按选定指标排序，缺失值在升降序中均排最后", () => {
  const rows = [
    quote("000001", { priceCny: 10, peTtm: null, pb: 2 }),
    quote("000002", { priceCny: 30, peTtm: 5, pb: 4 }),
    quote("000003", { priceCny: 20, peTtm: -3, pb: null }),
  ];
  assert.deepEqual(sortStockQuotes(rows, "priceCny").map((row) => row.ticker), ["000002", "000003", "000001"]);
  assert.deepEqual(sortStockQuotes(rows, "peTtm").map((row) => row.ticker), ["000002", "000003", "000001"]);
  assert.deepEqual(sortStockQuotes(rows, "peTtm", false).map((row) => row.ticker), ["000003", "000002", "000001"]);
  assert.deepEqual(sortStockQuotes(rows, "pb").map((row) => row.ticker), ["000002", "000001", "000003"]);
  assert.equal(rows[0].ticker, "000001");
});
