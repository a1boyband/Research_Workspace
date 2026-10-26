import test from "node:test";
import assert from "node:assert/strict";
import { buildDemandMapView } from "../src/lib/v2/demand-map";
import { buildIndustryChainScenes } from "../src/lib/v2/industry-chain";

test("scene graph uses sourced routes and leaves an unproven CPO chain empty", () => {
  const portrait = {
    routes: [
      { id: "core", name: "玻璃芯基板", description: "大尺寸封装", application: "先进封装", sourceUrls: ["https://example.com/core"] },
      { id: "hole", name: "激光 TGV 成孔工艺", description: "通孔加工", application: "玻璃基板", sourceUrls: ["https://example.com/hole"] },
    ],
    actors: [{ id: "actor", company: "示例企业", role: "封装架构", segment: "材料与封装架构", routeIds: ["core"], application: "AI 高性能计算封装", claim: "披露芯基板应用", sourceUrls: ["https://example.com/actor"] }],
  };
  const map = buildDemandMapView("玻璃基板/TGV", portrait);
  const scenes = buildIndustryChainScenes("玻璃基板/TGV", portrait, map);
  assert.equal(scenes.length, 3);
  assert.ok(scenes[0].items.some((item) => item.stage === "product" && item.title === "玻璃芯基板"));
  assert.ok(scenes[0].items.some((item) => item.stage === "process" && item.title.includes("成孔")));
  assert.ok(scenes[0].items.some((item) => item.stage === "application" && item.companies.includes("示例企业")));
  assert.equal(scenes[1].items.some((item) => item.companies.length > 0), false);
  assert.equal(scenes[1].items[0].status, "to_verify");
  assert.ok(scenes[2].items.every((item) => item.status === "to_verify" && item.sourceUrls.length === 0));
});

test("a company may occupy multiple chain stages and historical placement stays labeled", () => {
  const portrait = {
    routes: [{ id: "core", name: "玻璃芯基板", category: "方案级路径", description: "先进封装", sourceUrls: ["https://example.com/core"] }],
    actors: [
      { id: "fresh", company: "多环节企业", segment: "设备与成孔工艺", chainStages: ["equipment", "process"], routeIds: ["core"], sourceUrls: ["https://example.com/fresh"] },
      { id: "old", company: "历史企业", segment: "芯基板", chainStages: ["product"], routeIds: ["core"], reviewState: "carried_forward", sourceUrls: ["https://example.com/old"] },
    ],
  };
  const scene = buildIndustryChainScenes("玻璃基板/TGV", portrait, buildDemandMapView("玻璃基板/TGV", portrait))[0];
  assert.ok(scene.items.some((item) => item.stage === "equipment" && item.companies.includes("多环节企业")));
  assert.ok(scene.items.some((item) => item.stage === "process" && item.companies.includes("多环节企业")));
  assert.ok(scene.items.some((item) => item.stage === "product" && item.historicalCompanies?.includes("历史企业")));
});

test("sourced historical material company without a current route stays visible without a supplier edge", () => {
  const portrait = {
    routes: [{ id: "glass", name: "玻璃芯基板", category: "方案级路径", description: "先进封装", sourceUrls: ["https://example.com/glass"] }],
    actors: [{ id: "corning", company: "康宁", segment: "载板玻璃", routeIds: [],
      reviewState: "carried_forward", sourceUrls: ["https://example.com/corning"] }],
  };
  const scene = buildIndustryChainScenes("玻璃基板/TGV", portrait, buildDemandMapView("玻璃基板/TGV", portrait))[0];
  const material = scene.items.find((item) => item.stage === "material" && item.companies.includes("康宁"));
  assert.ok(material);
  assert.deepEqual(material.routeIds, []);
  assert.equal(material.status, "to_verify");
  assert.ok(material.historicalCompanies?.includes("康宁"));
});

test("company-name-only positions never become standalone chain nodes", () => {
  const portrait = {
    routes: [{ id: "glass", name: "玻璃芯基板", category: "方案级路径", description: "先进封装", sourceUrls: ["https://example.com/glass"] }],
    actors: [{ id: "actor", company: "示例企业", segment: "示例企业", chainStages: ["material"], routeIds: [],
      sourceUrls: ["https://example.com/actor"] }],
  };
  const scene = buildIndustryChainScenes("玻璃基板/TGV", portrait, buildDemandMapView("玻璃基板/TGV", portrait))[0];
  assert.equal(scene.items.some((item) => item.title === "示例企业" || item.id.endsWith(":unlinked")), false);
});
