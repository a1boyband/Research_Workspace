import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { loadRotationDays, mergeRotationDays, saveRotationDays } from "../src/lib/v2/market-rotation-history";

test("industry fund-flow days survive refreshes and incomplete responses", () => {
  const db = new DatabaseSync(":memory:");
  const old = { date: "2026-05-12", close: 100, netFlow: -20, turnover: 1000 };
  const recent = { date: "2026-11-04", close: 120, netFlow: 30, turnover: 1100 };
  saveRotationDays(db, "BK1201", [old, recent]);
  saveRotationDays(db, "BK1201", [{ ...recent, netFlow: null, turnover: null }]);
  assert.deepEqual(loadRotationDays(db, "BK1201").map(row => ({ ...row })), [old, recent]);
  const revised = { ...recent, netFlow: 35 };
  saveRotationDays(db, "BK1201", [revised]);
  assert.deepEqual(loadRotationDays(db, "BK1201").map(row => ({ ...row })), [old, revised]);
  assert.deepEqual(mergeRotationDays([{ ...old, netFlow: null }, revised], loadRotationDays(db, "BK1201")).map(row => ({ ...row })), [old, revised]);
  db.close();
});
