import test from "node:test";
import assert from "node:assert/strict";
import { openStore, createDomain, createTechnology } from "../src/lib/v2/store";
import { everWatchedTickers, reviewStockRevision, saveStockValuation, setStockWatch, stockSnapshot, upsertStockProfile, type StockProfile } from "../src/lib/stock/store";
import { scoreWinnerFactors, type WinnerFactors } from "../src/lib/stock/winner-scoring";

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

test("saving a valuation preserves its historical version without inventing a quote", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "AI");
  const technologyId = createTechnology(db, { domainId, name: "先进封装" });
  upsertStockProfile(db, profile(technologyId, factors()));
  const profileId = stockSnapshot(db).profiles[0].id;
  saveStockValuation(db, { method: "earnings-v3", profileId, origin: "user",
    baseEquityValueCny100m: 10, horizonYears: 3, discountRatePct: 12,
    failureLossCny100m: 2, dilutionPct: 5, netMarginPct: null, addressableMarketCny100m: null,
    scenarios: { bear: { profitCny100m: 0, pe: 10, probabilityPct: 25 },
      base: { profitCny100m: 2, pe: 15, probabilityPct: 50 },
      bull: { profitCny100m: 4, pe: 20, probabilityPct: 25 } },
    rationale: "人工情景假设", sourceUrls: ["https://example.com/source"], updatedAt: new Date().toISOString() });
  const snapshot = stockSnapshot(db);
  assert.equal(snapshot.valuations.length, 1);
  assert.equal(snapshot.valuationHistory.length, 1);
  assert.equal(snapshot.valuationHistory[0].marketCapCny100m, null);
  assert.deepEqual(snapshot.quotes, []);
  db.close();
});
