import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { InFlightRequests, mapConcurrent } from "../src/lib/v2/concurrency";
import { latestStockResearchJob, showLatestResearchError } from "../src/lib/stock/research-job-status";

test("并行公司任务不超上限，结果仍按输入顺序返回", async () => {
  let active = 0, peak = 0;
  const completed: number[] = [];
  const result = await mapConcurrent([0, 1, 2, 3, 4], 2, async (item) => {
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, item === 0 ? 10 : 1));
    active--;
    return item * 2;
  }, (_value, index) => { completed.push(index); });
  assert.deepEqual(result, [0, 2, 4, 6, 8]);
  assert.equal(peak, 2);
  assert.equal(completed.length, 5);
});

test("相同请求合并，失败后允许重新请求", async () => {
  const db = new DatabaseSync(":memory:");
  const requests = new InFlightRequests();
  try {
    let count = 0, joins = 0;
    const work = async () => { count++; await new Promise((resolve) => setTimeout(resolve, 5)); return 3; };
    assert.deepEqual(await Promise.all([
      requests.run(db, "same", work), requests.run(db, "same", work, () => joins++),
    ]), [3, 3]);
    assert.equal(count, 1);
    assert.equal(joins, 1);
    await assert.rejects(requests.run(db, "retry", async () => { throw Error("temporary"); }));
    assert.equal(await requests.run(db, "retry", work), 3);
  } finally { db.close(); }
});

test("只显示当前股票研究任务的最新失败", () => {
  const jobs = [
    { kind: "stock-portrait", subject_id: "industry", status: "error", created_at: "2026-01-01", error: "old" },
    { kind: "stock-opportunity", subject_id: "profile", status: "success", created_at: "2026-01-02" },
  ];
  const latest = latestStockResearchJob(jobs, "industry", "profile", ["profile"]);
  assert.equal(latest?.kind, "stock-opportunity");
  assert.equal(showLatestResearchError(latest, "stock-portrait"), false);
});
