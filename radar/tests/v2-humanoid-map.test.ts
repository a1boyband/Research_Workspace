import test from "node:test";
import assert from "node:assert/strict";
import { buildDemandMapView } from "../src/lib/v2/demand-map";
import { buildIndustryChainScenes } from "../src/lib/v2/industry-chain";
import { buildParticipantTiers } from "../src/lib/v2/industry-participants";
import { buildCommercialNecessity } from "../src/lib/v2/commercial-necessity";

const source = (name: string) => [`https://example.com/${name}`];
const portrait = {
  driver: { text: "制造与物流存在柔性作业需求，但采购量未知。", sourceUrls: source("demand") },
  bottlenecks: [
    { name: "物流分拣操作速度与精度", impact: "每小时处理量待验证", sourceUrls: source("speed") },
    { name: "环境适应和跨机器人校准", impact: "变化环境下的成功率待验证", sourceUrls: source("adaptation") },
    { name: "通用性与成本效益", impact: "部署成本未量化", sourceUrls: source("cost") },
  ],
  routes: [
    { id: "robot", name: "人形机器人", category: "方案级路径", sourceUrls: source("robot") },
    { id: "vla", name: "VLA 模型路线", category: "方案级路径", sourceUrls: source("vla") },
    { id: "motor", name: "电驱动肢体执行机构", category: "材料与组件", sourceUrls: source("motor") },
  ],
  actors: [
    { company: "仙工智能", segment: "人形机器人整机", product: "X1-PRO轮式人形机器人", application: "拣选、搬运", participantLevel: "L2", sourceUrls: source("x1") },
    { company: "智元", segment: "具身机器人整机", product: "精灵G2", application: "平板量产质检工段", participantLevel: "L2", sourceUrls: source("g2") },
    { company: "雷赛智能", segment: "无框电机", product: "高功率密度无框电机", application: "人形机器人关节控制", participantLevel: "L2", sourceUrls: source("leisai") },
    { company: "绿的谐波", segment: "减速器", product: "微型谐波减速器", application: "灵巧手", participantLevel: "L2", sourceUrls: source("leaderdrive") },
    { company: "柯力传感", segment: "六维力传感器", product: "六维力传感器", participantLevel: "L2", sourceUrls: source("keli") },
    { company: "因时机器人", segment: "仿人灵巧手", product: "RH56灵巧手", participantLevel: "L2", sourceUrls: source("inspire") },
  ],
  commercialNecessity: {},
};

test("humanoid decision map shows tasks, not components or model types as peer landing scenes", () => {
  const map = buildDemandMapView("人形机器人", portrait);
  assert.equal(map.bottlenecks.length, 3);
  assert.ok(map.paths.every((path) => !/VLA|电机|关节|传动/.test(path.title)));
  assert.ok(map.paths.some((path) => path.title.includes("物流")));
  assert.equal(map.details.reduce((total, group) => total + group.routes.length, 0), portrait.routes.length);
});

test("humanoid graph puts component companies upstream, tasks downstream, and never infers supplier edges", () => {
  const scenes = buildIndustryChainScenes("人形机器人", portrait, buildDemandMapView("人形机器人", portrait));
  const scene = scenes[0];
  assert.deepEqual(scene.links, []);
  assert.ok(scene.items.filter((item) => item.stage === "equipment").some((item) => item.companies.includes("雷赛智能")));
  assert.ok(!scene.items.find((item) => item.id === "h:sensing")?.companies.includes("绿的谐波"));
  assert.ok(scene.items.filter((item) => item.stage === "product").some((item) => item.companies.includes("仙工智能")));
  assert.ok(scene.items.filter((item) => item.stage === "application").every((item) => !/关节|减速器|电机|传动/.test(item.title)));
  assert.ok(scene.items.every((item) => !["雷赛智能", "智元"].includes(item.title)));
});

test("component specialists appear in ecosystem tier and deployment economics stays gated", () => {
  const tiers = buildParticipantTiers("人形机器人", [], [], portrait.actors);
  assert.ok(tiers[1].companies.some((company) => company.name === "仙工智能"));
  assert.ok(!tiers[1].companies.some((company) => company.name === "雷赛智能"));
  assert.ok(tiers[2].companies.some((company) => company.name === "雷赛智能"));
  const necessity = buildCommercialNecessity(portrait, [], "人形机器人");
  assert.equal(necessity.verdict, "商业逻辑验证中");
  assert.ok(necessity.missingGates.includes("部署经济性"));
  assert.match(necessity.dimensions.find((item) => item.id === "advantage")?.explanation || "", /固定机械臂/);
});

test("new sourced companies extend the graph and AI judges placement separately from importance", () => {
  const expanded = { ...portrait, actors: [
    ...portrait.actors,
    { company: "新模型公司", segment: "人形机器人模型与软件", role: "模型软件商", product: "基础模型", participantLevel: "L1", displayTier: 3, sourceUrls: source("model") },
    { company: "新平台公司", segment: "整机方案", role: "人形机器人参考平台与使能方", product: "参考平台", participantLevel: "L2", displayTier: 1, sourceUrls: source("platform") },
  ] };
  const oldScene = buildIndustryChainScenes("人形机器人", portrait, buildDemandMapView("人形机器人", portrait))[0];
  const scene = buildIndustryChainScenes("人形机器人", expanded, buildDemandMapView("人形机器人", expanded))[0];
  assert.equal(scene.items.length, oldScene.items.length + 2);
  assert.ok(scene.items.some((item) => item.stage === "process" && item.companies.includes("新模型公司")));
  assert.ok(scene.items.some((item) => item.stage === "process" && item.companies.includes("新平台公司")));
  assert.deepEqual(scene.links, []);
  const tiers = buildParticipantTiers("人形机器人", [{ name: "新模型公司", influence: "route_choice", scope: "模型路线", basis: "有来源", sourceUrls: source("model") }], [], expanded.actors);
  assert.equal(tiers[2].companies.find((item) => item.name === "新模型公司")?.importance, "L1");
  assert.ok(!tiers[0].companies.some((item) => item.name === "新模型公司"));
  assert.equal(tiers[0].companies.find((item) => item.name === "新平台公司")?.importance, "L2");
});
