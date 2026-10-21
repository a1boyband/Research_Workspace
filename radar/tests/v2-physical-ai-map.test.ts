import test from "node:test";
import assert from "node:assert/strict";
import { buildDemandMapView } from "../src/lib/v2/demand-map";
import { buildIndustryChainScenes } from "../src/lib/v2/industry-chain";
import { buildCommercialNecessity } from "../src/lib/v2/commercial-necessity";
import { buildParticipantTiers } from "../src/lib/v2/industry-participants";

const portrait = {
  driver: { text: "机器人需要从仿真走向工业任务。", sourceUrls: ["https://example.com/demand"] },
  bottlenecks: [{ name: "仿真与现实精度差距", impact: "迁移效果待验证", sourceUrls: ["https://example.com/gap"] }],
  routes: [
    { id: "base", name: "机器人基础模型", category: "方案级路径", description: "模型研究", sourceUrls: ["https://example.com/model"] },
    { id: "vla", name: "视觉语言动作模型", category: "方案级路径", description: "动作模型", sourceUrls: ["https://example.com/vla"] },
  ],
  actors: [
    { company: "软银", claim: "线束处理演示", sourceUrls: ["https://example.com/softbank"] },
    { company: "Google DeepMind", claim: "Gemini Robotics 2 抓取与放置演示", sourceUrls: ["https://example.com/google"] },
    { company: "ABB", claim: "RobotStudio 集成 Omniverse", sourceUrls: ["https://example.com/abb"] },
    { company: "英伟达", claim: "Isaac Sim 与 Omniverse 仿真平台", sourceUrls: ["https://example.com/nvidia"] },
  ],
};

test("physical AI map shows tasks while preserving model types in research details", () => {
  const map = buildDemandMapView("物理AI", portrait);
  assert.equal(map.bottlenecks.length, 3);
  assert.equal(map.paths.length, 3);
  assert.ok(map.paths.some((item) => item.title.includes("线束")));
  assert.ok(map.paths.every((item) => !/基础模型|VLA|机器人开发/.test(item.title)));
  assert.equal(map.details.reduce((sum, item) => sum + item.routes.length, 0), portrait.routes.length);
});

test("physical AI uses three complementary chains and only explicit sourced links", () => {
  const scenes = buildIndustryChainScenes("物理AI", portrait, buildDemandMapView("物理AI", portrait));
  assert.deepEqual(scenes.map((item) => item.id), ["physical-model", "physical-hardware", "physical-simulation"]);
  assert.ok(scenes.every((item) => Array.isArray(item.links)));
  assert.ok(scenes.flatMap((item) => item.items).every((item) => !["英伟达", "ABB", "软银"].includes(item.title)));
  assert.ok(scenes[2].links?.some((item) => item.source === "simulation:platform" && item.target === "simulation:robotstudio"));
  assert.deepEqual(scenes[1].links, []);
});

test("physical AI keeps deployment economics gated and deduplicates company aliases", () => {
  const necessity = buildCommercialNecessity(portrait, [], "物理AI");
  assert.ok(necessity.missingGates.includes("部署经济性"));
  assert.match(necessity.dimensions.find((item) => item.id === "economics")?.explanation || "", /任务的成功率/);
  const tiers = buildParticipantTiers("物理AI", [
    { name: "NVIDIA", influence: "architecture", scope: "模型", basis: "路线", sourceUrls: ["https://example.com/leader"] },
  ], [], [{ company: "英伟达", participantLevel: "L1", role: "平台架构", sourceUrls: ["https://example.com/nvidia"] }]);
  assert.equal(tiers[0].companies.filter((item) => /英伟达|NVIDIA/.test(item.name)).length, 1);
});
