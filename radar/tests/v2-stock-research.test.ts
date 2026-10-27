import test from "node:test";
import assert from "node:assert/strict";
import { openStore, createDomain, createTechnology } from "../src/lib/v2/store";
import { everWatchedTickers, reviewStockRevision, setStockWatch, stockSnapshot, upsertStockProfile, type StockProfile } from "../src/lib/stock/store";
import { scoreWinnerFactors, type WinnerFactors } from "../src/lib/stock/winner-scoring";
import { ensureOpportunityQuote, refreshOpportunityQuote } from "../src/lib/stock/research";
import type { StockQuote } from "../src/lib/stock/stock-market";

const factors = (technical = 75, theme = 75): WinnerFactors => ({
  technicalReadiness: { value: technical, reason: "技术来源", sourceUrls: ["https://example.com/source"] },
  customerValidation: { value: 75, reason: "客户来源", sourceUrls: ["https://example.com/source"] },
  deliveryCapability: { value: 75, reason: "交付来源", sourceUrls: ["https://example.com/source"] },
  themeRelevance: { value: theme, reason: "业务来源", sourceUrls: ["https://example.com/source"] },
  committedCapacity: { value: 75, reason: "投入来源", sourceUrls: ["https://example.com/source"] },
  signedDemand: { value: 75, reason: "订单来源", sourceUrls: ["https://example.com/source"] },
});
const profile = (technologyId: string, values: WinnerFactors): StockProfile => {
  const score = scoreWinnerFactors(values);
  return { id: crypto.randomUUID(), technologyId, ticker: "600000", companyName: "测试股份", ...score,
    summary: "测试", rationale: "有来源", factors: values, sourceUrls: ["https://example.com/source"],
    model: "test-model", updatedAt: new Date().toISOString() };
};

test("stock research starts empty and former observations stay in the quote update universe", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "AI");
  const technologyId = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
  db.prepare("UPDATE technologies SET watch_state='watched' WHERE id=?").run(technologyId);
  assert.deepEqual(stockSnapshot(db).profiles, []);
  assert.equal(upsertStockProfile(db, profile(technologyId, factors())), "applied");
  setStockWatch(db, technologyId, "600000", true);
  setStockWatch(db, technologyId, "600000", false);
  assert.deepEqual(everWatchedTickers(db), ["600000"]);
  assert.equal(stockSnapshot(db).watches[0].watched, false);
  db.close();
});

test("same-quadrant changes apply directly; cross-quadrant moves wait for review", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "AI");
  const technologyId = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
  assert.equal(upsertStockProfile(db, profile(technologyId, factors())), "applied");
  assert.equal(upsertStockProfile(db, profile(technologyId, factors(70))), "applied");
  const before = stockSnapshot(db).profiles[0];
  assert.equal(before.quadrant, "核心赢家");
  assert.equal(upsertStockProfile(db, profile(technologyId, factors(10, 10))), "pending");
  assert.equal(stockSnapshot(db).profiles[0].quadrant, "核心赢家");
  const revision = stockSnapshot(db).revisions[0];
  reviewStockRevision(db, revision.id, "accept");
  assert.equal(stockSnapshot(db).profiles[0].quadrant, "低相关");
  assert.equal(stockSnapshot(db).revisions.length, 0);
  db.close();
});

test("valuation refresh stores the selected stock quote before analysis and reports failures", async () => {
  const db = openStore(":memory:");
  const quote: StockQuote = { ticker: "600000", name: "测试股份", board: "上证主板", priceCny: 10,
    previousCloseCny: 9, changePercent: 1, marketCapCny100m: 100, peTtm: 12, pb: 1.5,
    return6mPct: 5, pricePosition1y: 60, asOf: "2026-10-23", fetchedAt: "2026-10-23T08:00:00Z",
    quoteUrl: "https://example.com/quote", historyUrl: "https://example.com/history", error: null };
  await refreshOpportunityQuote(db, "600000", async () => quote);
  assert.equal(stockSnapshot(db).quotes[0].marketCapCny100m, 100);
  let loaded=false;
  const reused=await ensureOpportunityQuote(db,"600000",async()=>{loaded=true;throw new Error("不应重新抓取");},new Date("2026-10-23T12:00:00Z"));
  assert.equal(reused.priceCny,10);
  assert.equal(loaded,false);
  await assert.rejects(refreshOpportunityQuote(db, "600000", async () => { throw new Error("行情源断开"); }), /行情更新失败/);
  assert.match(String(stockSnapshot(db).quotes[0].error), /行情源断开/);
  db.close();
});
