import test from "node:test";
import assert from "node:assert/strict";
import { layoutChainColumns } from "../src/lib/v2/chain-flow-layout";

test("long company lists leave room for following nodes and keep shorter columns centered", () => {
  const groups = [[{ id: "long" }, { id: "next" }], [{ id: "single" }]];
  const layout = layoutChainColumns(groups, { long: 205, next: 95, single: 84 });
  const first = layout.positions.get("long")!;
  const next = layout.positions.get("next")!;
  const single = layout.positions.get("single")!;
  assert.ok(next.y >= first.y + 205 + 24);
  assert.equal(single.y + 84 / 2, (first.y + (next.y + 95)) / 2);
  assert.ok(layout.height >= next.y + 95 + 36);
});
