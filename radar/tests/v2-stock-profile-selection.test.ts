import test from "node:test";
import assert from "node:assert/strict";
import { chooseProfile } from "../src/lib/stock/profile-selection";

const profiles = [
  { ticker: "000725", name: "京东方" },
  { ticker: "603773", name: "沃格光电" },
  { ticker: "300776", name: "帝尔激光" },
];
const watches = [
  { technologyId: "glass", ticker: "603773", watched: true },
  { technologyId: "other", ticker: "000725", watched: true },
];

test("stock detail restores the last clicked profile even if it is no longer watched", () => {
  assert.equal(chooseProfile(profiles, watches, "glass", "000725", () => 0)?.ticker, "000725");
});

test("stock detail prefers current-industry watched stocks and falls back when a saved stock disappears", () => {
  assert.equal(chooseProfile(profiles, watches, "glass", "600000", () => 0.99)?.ticker, "603773");
  assert.equal(chooseProfile(profiles, watches, "missing", null, () => 0.99)?.ticker, "300776");
  assert.equal(chooseProfile([], watches, "glass", null), undefined);
});
