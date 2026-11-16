import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("Eastmoney GET tries direct first, then the configured proxy", async () => {
  const originalFetch = globalThis.fetch;
  const originalProxy = process.env.RADAR_EASTMONEY_PROXY_URL;
  const gate = mkdtempSync(join(tmpdir(), "radar-eastmoney-test-"));
  process.env.RADAR_EASTMONEY_GATE_DIR = gate;
  process.env.RADAR_EASTMONEY_INTERVAL_MS = "0";
  const { directFetch, akshareEastmoneyUrl } = await import("../src/lib/server/direct-fetch");
  const calls: unknown[] = [];
  process.env.RADAR_EASTMONEY_PROXY_URL = "http://127.0.0.1:58591";
  globalThis.fetch = (async (_url, init) => {
    calls.push((init as RequestInit & { dispatcher?: unknown }).dispatcher);
    return new Response("{}", { status: calls.length === 1 ? 503 : 200 });
  }) as typeof fetch;
  try {
    const flow = akshareEastmoneyUrl("https://push2his.eastmoney.com/api/qt/stock/fflow/kline/get?secid=90.BK1000");
    assert.match(flow, /fflow\/daykline\/get/);
    assert.match(flow, /ut=b2884a393a59ad64002292a3e90d46a5/);
    assert.match(akshareEastmoneyUrl("https://82.push2.eastmoney.com/api/qt/clist/get"), /ut=bd1d9ddb04089700cf9c27f6f7426281/);
    const response = await directFetch("https://push2.eastmoney.com/api/qt/clist/get");
    assert.equal(response.status, 200);
    assert.equal(calls.length, 2);
    assert.notEqual(calls[0], calls[1]);
    const before = calls.length;
    const pair = await Promise.all([
      directFetch("https://push2.eastmoney.com/api/qt/stock/get?secid=1.600000"),
      directFetch("https://push2.eastmoney.com/api/qt/stock/get?secid=1.600000"),
    ]);
    assert.deepEqual(pair.map((value) => value.status), [200, 200]);
    assert.equal(calls.length, before + 1, "concurrent identical URLs share one upstream request");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalProxy === undefined) delete process.env.RADAR_EASTMONEY_PROXY_URL;
    else process.env.RADAR_EASTMONEY_PROXY_URL = originalProxy;
    rmSync(gate, { recursive: true, force: true });
  }
});
