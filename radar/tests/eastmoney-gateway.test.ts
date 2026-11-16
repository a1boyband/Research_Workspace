import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("AKShare 1.20.65 retry statuses, fail-fast disconnect, and no stale cooldown", async () => {
  const dir = mkdtempSync(join(tmpdir(), "radar-market-gate-"));
  process.env.RADAR_EASTMONEY_GATE_DIR = dir;
  process.env.RADAR_EASTMONEY_INTERVAL_MS = "0";
  try {
    const { withEastmoneyBudget, Push2RateLimitError } = await import("../src/lib/server/eastmoney-gateway.mjs");
    let calls = 0;
    const unavailable = () => { calls++; return Promise.resolve(new Response("", { status: 502 })); };
    assert.equal((await withEastmoneyBudget(unavailable)).status, 502);
    assert.equal(calls, 3);
    assert.equal((await withEastmoneyBudget(() => { calls++; return Promise.resolve(new Response("ok")); })).status, 200);
    assert.equal(calls, 4);
    let resetCalls = 0;
    await assert.rejects(() => withEastmoneyBudget(() => {
      resetCalls++;
      throw Object.assign(new Error("other side closed"), { code: "ECONNRESET" });
    }), Push2RateLimitError);
    assert.equal(resetCalls, 1);
    let invalidCalls = 0;
    await assert.rejects(() => withEastmoneyBudget(() => {
      invalidCalls++;
      throw new Error("invalid proxy URL");
    }), /invalid proxy URL/);
    assert.equal(invalidCalls, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
