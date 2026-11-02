import test from "node:test";
import assert from "node:assert/strict";
import { companyIdentityKey, distinctCompanyNames } from "../src/lib/v2/company-identity";
import { coalesceChainScenes, dedupeChainCompanies, type ChainScene } from "../src/lib/v2/industry-chain";
import { chainCompanyLabelKey, mergeConfirmedChain, validateChainLayout } from "../src/lib/v2/industry-map-edits";
import { chainCompanyKey } from "../src/lib/stock/chain-company-directions";

test("company identity merges case and known bilingual aliases without merging unrelated names", () => {
  const pairs = [
    ["Physical Intelligence", "physical intelligence"],
    ["google deepmind", "Google DeepMind"],
    ["agility robotics", "Agility Robotics"],
    ["Mech-Mind Robotics", "梅卡曼德机器人"],
    ["ABB", "ABB Robotics"],
  ];
  for (const [left, right] of pairs) {
    assert.equal(companyIdentityKey(left), companyIdentityKey(right));
    assert.equal(chainCompanyKey(left), chainCompanyKey(right));
  }
  assert.notEqual(companyIdentityKey("ABB"), companyIdentityKey("ABC"));
  assert.notEqual(chainCompanyLabelKey("英伟达"), chainCompanyLabelKey("NVIDIA"));
  assert.deepEqual(distinctCompanyNames(["梅卡曼德机器人", "Mech-Mind Robotics"]), ["梅卡曼德机器人"]);
});

test("existing and newly generated chain companies retain the confirmed name once", () => {
  const item: ChainScene["items"][number] = { id: "node", stage: "process", title: "仿真", detail: "", companies: ["Physical Intelligence", "梅卡曼德机器人", "ABB"], sourceUrls: [], routeIds: [], status: "manual" };
  const layout = validateChainLayout({ scenes: [{ id: "scene", title: "场景", note: "", items: [item] }] });
  const generated: ChainScene[] = [{ id: "scene", title: "场景", note: "", items: [{ ...item, companies: ["physical intelligence", "Mech-Mind Robotics", "ABB Robotics"], status: "sourced", sourceUrls: ["https://example.com/source"] }] }];
  assert.deepEqual(mergeConfirmedChain(layout, generated)[0].items[0].companies, item.companies);
  const repeated = [{ ...generated[0], items: [{ ...generated[0].items[0], companies: [...item.companies, ...generated[0].items[0].companies] }] }];
  assert.deepEqual(coalesceChainScenes(repeated)[0].items[0].companies, item.companies);
  const draft = dedupeChainCompanies(repeated);
  assert.deepEqual(draft[0].items[0].companies, item.companies);
  assert.deepEqual(draft[0].items.map((node) => node.id), repeated[0].items.map((node) => node.id));
});
