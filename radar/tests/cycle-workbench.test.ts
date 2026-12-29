import assert from "node:assert/strict";
import test from "node:test";
import {
  defaultCycleFilter,
  matchesCycleFilter,
  normalizeCycleFilter,
} from "../src/lib/v2/cycle-filter";
import { demoDrill, demoLeads, demoThemes } from "../src/app/cycle-demo";

test("cycle rules can tighten the scan threshold and keep uncertain representation separate", () => {
  assert.equal(
    demoLeads.filter((item) => matchesCycleFilter(item, defaultCycleFilter))
      .length,
    6,
  );
  const strict = normalizeCycleFilter({
    minCapYi: 1000,
    minChange: 7,
    minVolume: 2.2,
  });
  assert.deepEqual(
    demoLeads
      .filter((item) => matchesCycleFilter(item, strict))
      .map((item) => item.name),
    ["中际旭创"],
  );
  assert.equal(
    normalizeCycleFilter({ minCapYi: 100, minChange: 1, minVolume: 1 })
      .minCapYi,
    500,
  );
  assert.equal(
    matchesCycleFilter(
      { ...demoLeads[0], representative: false },
      defaultCycleFilter,
    ),
    false,
  );
  assert.equal(
    matchesCycleFilter(
      { ...demoLeads[0], representative: false },
      { ...defaultCycleFilter, representative: false },
    ),
    true,
  );
});

test("demo drill follows the selected stock and one of its linked themes", () => {
  const lead = demoLeads[0];
  assert.equal(demoThemes[lead.symbol].length, 2);
  const first = demoDrill(lead.symbol, demoThemes[lead.symbol][0]);
  const second = demoDrill(lead.symbol, demoThemes[lead.symbol][1]);
  assert.ok(first?.followers.length);
  assert.ok(first?.bars.length);
  assert.notEqual(first?.sector.name, second?.sector.name);
  assert.equal(demoDrill(lead.symbol, "demo-cpo"), null);
});
