import test from "node:test";
import assert from "node:assert/strict";
import { canConfirmStage } from "../src/lib/v2/domain";

test("stage change requires evidence and a passed gate", () => {
  assert.equal(canConfirmStage("E","F",[],true),false);
  assert.equal(canConfirmStage("E","F",["source"],false),false);
  assert.equal(canConfirmStage("E","F",["source"],true),true);
});
