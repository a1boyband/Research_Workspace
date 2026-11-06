import { test } from "node:test";
import { strict as assert } from "node:assert";
import { rankHeatmapSides } from "../src/lib/v2/market-treemap";

test("Top N includes N strongest gains and N deepest losses independently", () => {
  const rows = [9,8,7,6,5,-1,-2,-3,-4,-5].map((value,index) => ({id:index,value}));
  assert.deepEqual(rankHeatmapSides(rows,row => row.value,3).map(row => row.value), [9,8,7,-5,-4,-3]);
});
