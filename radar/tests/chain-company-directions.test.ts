import test from "node:test";
import assert from "node:assert/strict";
import { companyChainDirections, resolveChainCompanyName } from "../src/lib/stock/chain-company-directions";
import type { ChainScene } from "../src/lib/v2/industry-chain";

test("company directions include only its occupied chain nodes, even when other actor products exist", () => {
  const item = (id: string, title: string, companies: string[]) => ({ id, stage: "product" as const, title, detail: "", companies, sourceUrls: [], routeIds: [], status: "manual" as const });
  const scenes: ChainScene[] = [
    { id: "s1", title: "场景一", note: "", items: [item("a", "玻璃基板", ["沃格光电"]), item("b", "CPO", ["其他公司"]) ] },
    { id: "s2", title: "场景二", note: "", items: [item("c", "玻璃基板", ["沃格光电"])] },
  ];
  const actors = [
    { company: "沃格光电", product: "玻璃基板", segment: "基板", sourceUrls: ["https://example.com/a"] },
    { company: "沃格光电", product: "CPO", segment: "光互连", sourceUrls: ["https://example.com/b"] },
  ];
  const result = companyChainDirections(scenes, "沃格光电", actors);
  assert.deepEqual(result.map(item => item.id), ["s1:a", "s2:c"]);
  assert.deepEqual(result.map(item => item.label), ["场景一 · 玻璃基板", "场景二 · 玻璃基板"]);
  assert.equal(result.every(item => item.actors.length === 1 && item.actors[0].product === "玻璃基板"), true);
});

test("a confirmed custom node retains its mapped company product and progress", () => {
  const scenes: ChainScene[] = [{ id: "custom-scene", title: "封装", note: "", items: [{
    id: "custom-node", stage: "product", title: "人工定义的产品方向", detail: "", companies: ["沃格光电"],
    sourceUrls: [], routeIds: [], status: "manual",
  }] }];
  const actor = { company: "沃格光电", product: "玻璃基线路板", segment: "玻璃加工", stage: "E",
    sourceUrls: ["https://example.com/report"], chainPlacements: [{ sceneId: "custom-scene", nodeId: "custom-node" }] };
  const result = companyChainDirections(scenes, "沃格光电", [actor]);
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].actors, [actor]);
});

test("a generic TGV substrate claim does not establish a glass interposer stage", () => {
  const scenes: ChainScene[] = [{ id: "glass", title: "封装", note: "", items: [{
    id: "interposer", stage: "product", title: "玻璃中介层（glass interposer）", detail: "",
    companies: ["蓝思科技"], sourceUrls: [], routeIds: [], status: "manual",
  }] }];
  const actors = [{ company: "蓝思科技", product: "TGV玻璃基板", claim: "已送样", sourceUrls: ["https://example.com/source"] }];
  const direction = companyChainDirections(scenes, "蓝思科技", actors)[0];
  assert.equal(direction.actors.length, 0);
});

test("BOE legal and fullwidth A-share names resolve to its existing chain node", () => {
  const scenes: ChainScene[] = [{ id: "glass", title: "玻璃基板/TGV", note: "", items: [{
    id: "core", stage: "product", title: "玻璃核心基板", detail: "", companies: ["京东方"],
    sourceUrls: [], routeIds: [], status: "manual",
  }] }];
  const actors = [{ company: "京东方", product: "玻璃核心基板", stage: "E",
    sourceUrls: ["https://example.com/boe"], chainPlacements: [{ sceneId: "glass", nodeId: "core" }] }];
  assert.equal(companyChainDirections(scenes, "京东方科技集团股份有限公司", actors)[0]?.actors.length, 1);
  assert.equal(companyChainDirections(scenes, "京东方科技集团股份有限公司", actors, ["京东方Ａ"])[0]?.actors.length, 1);
});


test("Keli Sensor legal name resolves to the confirmed sensor module node", () => {
  const scenes: ChainScene[] = [{ id: "scene", title: "具身智能通用场景", note: "", items: [{
    id: "sensor", stage: "product", title: "传感器与感知模组", detail: "", companies: ["柯力传感"],
    sourceUrls: [], routeIds: [], status: "manual",
  }] }];
  const actors = [{ company: "柯力传感", product: "传感器与感知模组",
    chainPlacements: [{ sceneId: "scene", nodeId: "sensor" }], sourceUrls: [] }];
  const directions = companyChainDirections(scenes, "宁波柯力传感科技股份有限公司", actors);
  assert.equal(directions.length, 1);
  assert.equal(directions[0].item.title, "传感器与感知模组");
});

test("Delong Laser legal name resolves to both occupied glass-chain nodes", () => {
  const item = (id: string, title: string) => ({ id, stage: "equipment" as const, title, detail: "", companies: ["德龙激光"], sourceUrls: [], routeIds: [], status: "manual" as const });
  const scenes: ChainScene[] = [{ id: "glass", title: "玻璃基板/TGV", note: "", items: [
    item("laser", "激光加工设备"), item("hybrid", "混合方案（激光、化学）"),
  ] }];
  const actors = [{ company: "德龙激光", product: "TGV激光诱导设备", segment: "TGV加工设备",
    chainPlacements: [{ sceneId: "glass", nodeId: "laser" }], sourceUrls: [] }];
  const directions = companyChainDirections(scenes, "苏州德龙激光股份有限公司", actors);
  assert.deepEqual(directions.map(direction => direction.item.title), ["激光加工设备", "混合方案（激光、化学）"]);
  assert.equal(directions[0].actors.length, 1);
});

test("Leadshine legal name resolves to confirmed embodied-robotics nodes", () => {
  const scenes: ChainScene[] = [{ id: "robot", title: "具身智能通用场景", note: "", items: [{
    id: "drive", stage: "equipment", title: "执行器/电机/驱动器", detail: "",
    companies: ["雷赛智能"], sourceUrls: [], routeIds: [], status: "manual",
  }] }];
  const actors = [{ company: "雷赛智能", product: "无框力矩电机", segment: "执行器",
    chainPlacements: [{ sceneId: "robot", nodeId: "drive" }], sourceUrls: [] }];
  const directions = companyChainDirections(scenes, "深圳市雷赛智能控制股份有限公司", actors);
  assert.equal(directions.length, 1);
  assert.equal(directions[0].actors.length, 1);
});

test("a verified ticker display name resolves a legal name without a hard-coded alias", () => {
  const scenes: ChainScene[] = [{ id: "scene", title: "场景", note: "", items: [{
    id: "node", stage: "equipment", title: "电机", detail: "", companies: ["甲乙智能"],
    sourceUrls: [], routeIds: [], status: "manual",
  }] }];
  assert.equal(resolveChainCompanyName(scenes, "深圳市甲乙控制股份有限公司", [], ["甲乙智能"]), "甲乙智能");
  assert.equal(resolveChainCompanyName(scenes, "深圳市甲乙控制股份有限公司", []), "深圳市甲乙控制股份有限公司");
});

test("historical chain membership is eligible but a dismissed company is not", () => {
  const scenes: ChainScene[] = [{ id: "glass", title: "玻璃基板", note: "", items: [{
    id: "process", stage: "process", title: "激光加工工艺", detail: "", companies: [],
    historicalCompanies: ["德龙激光", "已移除企业"], dismissedCompanies: ["已移除企业"],
    sourceUrls: [], routeIds: [], status: "manual",
  }] }];
  assert.equal(companyChainDirections(scenes, "苏州德龙激光股份有限公司", []).length, 1);
  assert.equal(companyChainDirections(scenes, "已移除企业", []).length, 0);
});
