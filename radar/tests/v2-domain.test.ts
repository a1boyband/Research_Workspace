import test from "node:test";
import assert from "node:assert/strict";
import { commercialScore, scoreCommercialLevels, commercialState, canConfirmStage } from "../src/lib/v2/domain";

test("unknown commercial dimensions remain unknown, not zero", () => {
  assert.deepEqual(commercialScore({}), { score: null, floor: null, coverage: 0, complete: false });
  assert.deepEqual(commercialScore({ demand: 80 }), { score: 80, floor: 16, coverage: 20, complete: false });
  assert.deepEqual(scoreCommercialLevels({ demand: "L2", bottleneck: "L1" }), {
    score: 41, floor: 14.5, coverage: 35, complete: false,
    scores: { demand: 50, bottleneck: 30, solution: null, leader: null, ecosystem: null, economics: null },
  });
  assert.throws(() => scoreCommercialLevels({ demand: "L9" as never }), /等级无效/);
});

test("commercial status uses explicit gates rather than score or technology stage", () => {
  const levels = { demand: "L3", bottleneck: "L2", solution: "L2", leader: "L3", ecosystem: "L2", economics: "L3" } as const;
  assert.equal(commercialState(levels).state, "S2");
  assert.equal(commercialState(levels, { paidCustomer: true, delivery: true }).state, "S2");
  assert.equal(commercialState(levels, { paidCustomer: true, delivery: true, unitEconomics: true }).state, "S3");
  assert.equal(commercialState(levels, { paidCustomer: true, delivery: true, unitEconomics: true, repeatOrders: true, stableYield: true, sustainableProfit: true, scalableDemand: true }, true).risk, "contradiction_review");
});

test("stage change requires evidence and a passed gate", () => {
  assert.equal(canConfirmStage("E","F",[],true),false);
  assert.equal(canConfirmStage("E","F",["source"],false),false);
  assert.equal(canConfirmStage("E","F",["source"],true),true);
});
