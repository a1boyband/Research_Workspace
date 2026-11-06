import test from "node:test";
import assert from "node:assert/strict";
import { chooseProfile, investmentCandidates } from "../src/lib/stock/profile-selection";

const profiles = [
  { ticker: "000725", name: "京东方" },
  { ticker: "603773", name: "沃格光电" },
  { ticker: "300776", name: "帝尔激光" },
];
test("stock detail restores the last clicked profile", () => {
  assert.equal(chooseProfile(profiles, "000725", () => 0)?.ticker, "000725");
});

test("stock detail falls back to any researched profile", () => {
  assert.equal(chooseProfile(profiles, "600000", () => 0.99)?.ticker, "300776");
  assert.equal(chooseProfile([], null), undefined);
});

test("only technical core winners enter the investment opportunity candidate list", () => {
  const rows = [
    { ticker: "000725", quadrant: "核心赢家" },
    { ticker: "603773", quadrant: "低相关" },
    { ticker: "300776", quadrant: "能力储备" },
    { ticker: "301188", quadrant: "题材映射" },
  ];
  assert.deepEqual(investmentCandidates(rows).map((item) => item.ticker), ["000725"]);
  assert.deepEqual(investmentCandidates(rows.slice(1)), []);
});
