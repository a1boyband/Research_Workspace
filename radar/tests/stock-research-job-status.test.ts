import test from "node:test";
import assert from "node:assert/strict";
import { latestStockResearchJob, showLatestResearchError } from "../src/lib/stock/research-job-status";

const job = (kind: string, subject_id: string, status: string, created_at: string, error?: string) =>
  ({ kind, subject_id, status, created_at, error });

test("a newer batch hides stale opportunity and portrait errors while queued, running and completed", () => {
  const oldOpportunity = job("stock-opportunity", "p1", "error", "2026-12-24T01:00:00Z", "timeout");
  const oldPortrait = job("stock-portrait", "industry", "partial", "2026-12-24T02:00:00Z", "timeout");
  for (const status of ["queued", "running", "success"]) {
    const latest = latestStockResearchJob([
      oldOpportunity, oldPortrait, job("stock-opportunity-batch", "industry", status, "2026-12-24T03:00:00Z"),
    ], "industry", "p1", ["p1", "p2"]);
    assert.equal(showLatestResearchError(latest, "stock-opportunity"), false);
    assert.equal(showLatestResearchError(latest, "stock-portrait"), false);
    assert.equal(showLatestResearchError(latest, "stock-opportunity-batch"), false);
  }
});

test("a new failure is shown while older failures and other industries stay hidden", () => {
  const latest = latestStockResearchJob([
    job("stock-opportunity", "p1", "error", "2026-12-24T01:00:00Z", "old timeout"),
    job("stock-portrait", "industry", "partial", "2026-12-24T02:00:00Z", "old timeout"),
    job("stock-opportunity-batch", "other", "error", "2026-12-24T05:00:00Z", "other error"),
    job("stock-opportunity-batch", "industry", "partial", "2026-12-24T03:00:00Z", "new missing source"),
  ], "industry", "p1", ["p1"]);
  assert.equal(latest?.error, "new missing source");
  assert.equal(showLatestResearchError(latest, "stock-opportunity-batch"), true);
  assert.equal(showLatestResearchError(latest, "stock-portrait"), false);
});
