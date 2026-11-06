import test from "node:test";
import assert from "node:assert/strict";
import { dedupeEquivalentSectors } from "../src/lib/v2/market-treemap";

test("identical level-II and level-III sectors appear once, differing data stays distinct", () => {
  const base = { change: 2.1, netFlow: 300, turnover: 1000, marketCap: 5000, floatCap: 4000 };
  const rows = [
    { code: "a", name: "IT服务Ⅲ", ...base },
    { code: "b", name: "IT服务Ⅱ", ...base },
    { code: "c", name: "电子化学品Ⅱ", ...base },
    { code: "d", name: "电子化学品Ⅲ", ...base, netFlow: 301 },
  ];
  assert.deepEqual(dedupeEquivalentSectors(rows).map(row => row.code), ["b", "c", "d"]);
});
