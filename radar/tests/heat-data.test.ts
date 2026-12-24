import assert from "node:assert/strict";
import test from "node:test";
import { loadHeatTrend } from "../src/app/heat-data";

test("关注板块矩阵请求实时腾讯历史，动态发现只读取本地历史", async (t) => {
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    urls.push(String(input));
    return Response.json({ points: [], priceAvailable: false, flowAvailable: false });
  });
  await loadHeatTrend("industry", "pt02GN2166", 0, true);
  await loadHeatTrend("industry", "pt02GN2305", 0, false);
  assert.match(urls[0], /matrix=1/);
  assert.doesNotMatch(urls[0], /local=1/);
  assert.match(urls[1], /local=1/);
});
