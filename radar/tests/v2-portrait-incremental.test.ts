import test from "node:test";
import assert from "node:assert/strict";
import { historicalParticipants, mergePortraitActors, mergePortraitRoutes, selectPortraitCompanies } from "../src/lib/v2/portrait-incremental";
import { buildDemandMapView } from "../src/lib/v2/demand-map";
import { buildIndustryChainScenes } from "../src/lib/v2/industry-chain";

test("incremental portrait keeps sourced companies omitted by a later scan", () => {
  const history = historicalParticipants([
    { version: 3, created_at: "2026-10-20T08:00:00Z", portrait_json: JSON.stringify({
      routes: [{ id: "new-route", name: "玻璃芯板" }],
      actors: [{ company: "蓝思科技", segment: "玻璃芯板", application: "先进封装", routeIds: ["new-route"], sourceUrls: ["https://example.com/new"] }],
    }) },
    { version: 1, created_at: "2026-10-19T08:00:00Z", portrait_json: JSON.stringify({
      routes: [{ id: "old-route", name: "玻璃芯板" }],
      actors: [
        { company: "京东方", segment: "玻璃芯板", application: "先进封装", routeIds: ["old-route"], sourceUrls: ["https://example.com/boe"] },
        { company: "沃格光电", segment: "TGV加工", application: "CPO", routeIds: [], sourceUrls: ["https://example.com/woge"] },
        { company: "无来源公司", segment: "材料", sourceUrls: [] },
      ],
    }) },
  ]);
  const candidates = selectPortraitCompanies(["英特尔"], ["英特尔"], history, [{ name: "新企业" }]);
  assert.deepEqual(candidates, ["英特尔", "京东方", "沃格光电", "蓝思科技", "新企业"]);
  const actors = mergePortraitActors([], history, [{ id: "current-route", name: "玻璃芯板" }]);
  assert.equal(actors.find((item) => item.company === "京东方")?.reviewState, "carried_forward");
  assert.deepEqual(actors.find((item) => item.company === "京东方")?.routeIds, ["current-route"]);
  assert.deepEqual(actors.find((item) => item.company === "沃格光电")?.routeIds, []);
  assert.equal(actors.some((item) => item.company === "无来源公司"), false);
});

test("a full twenty-company portrait reserves research slots for new discoveries", () => {
  const manual = Array.from({ length: 20 }, (_, index) => `既有企业${index + 1}`);
  const candidates = selectPortraitCompanies(manual, [], [], [{ name: "新企业A" }, { name: "新企业B" }]);
  assert.equal(candidates.length, 20);
  assert.ok(candidates.includes("新企业A"));
  assert.ok(candidates.includes("新企业B"));
  assert.ok(candidates.includes("既有企业1"));
});

test("new company evidence replaces the matching historical position", () => {
  const history = historicalParticipants([{ version: 1, created_at: "2026-10-19T08:00:00Z", portrait_json: JSON.stringify({
    routes: [], actors: [{ company: "帝尔激光", segment: "成孔设备", application: "先进封装", sourceUrls: ["https://example.com/old"] }],
  }) }]);
  const fresh = [{ company: "帝尔激光", segment: "成孔设备", application: "先进封装", sourceUrls: ["https://example.com/new"], reviewState: "current" as const }];
  assert.deepEqual(mergePortraitActors(fresh, history, []), fresh);
});

test("company aliases share one research slot and a new alias does not revive the old position", () => {
  const history = historicalParticipants([{ version: 1, created_at: "2026-10-19T08:00:00Z", portrait_json: JSON.stringify({
    routes: [], actors: [{ company: "梅卡曼德机器人", segment: "机器人视觉", application: "工业任务", sourceUrls: ["https://example.com/old"] }],
  }) }]);
  assert.deepEqual(selectPortraitCompanies(["Mech-Mind Robotics"], [], history, []), ["Mech-Mind Robotics"]);
  const fresh = [{ company: "Mech-Mind Robotics", segment: "机器人视觉", application: "工业任务", sourceUrls: ["https://example.com/new"] }];
  assert.deepEqual(mergePortraitActors(fresh, history, []), fresh);
});

test("a sourced move replaces only the named old position while other company roles remain", () => {
  const history = historicalParticipants([{ version: 1, created_at: "2026-10-19T08:00:00Z", portrait_json: JSON.stringify({
    routes: [{ id: "old-route", name: "玻璃芯板" }], actors: [
      { id: "old-equipment", company: "示例企业", segment: "成孔设备", application: "先进封装", routeIds: ["old-route"], sourceUrls: ["https://example.com/equipment"] },
      { id: "old-material", company: "示例企业", segment: "玻璃材料", application: "先进封装", routeIds: ["old-route"], sourceUrls: ["https://example.com/material"] },
    ],
  }) }]);
  const fresh = [{ id: "new-process", company: "示例企业", segment: "成孔工艺", application: "先进封装",
    supersedesIds: ["old-equipment"], routeIds: ["new-route"], sourceUrls: ["https://example.com/move"], reviewState: "current" as const }];
  const merged = mergePortraitActors(fresh, history, [{ id: "new-route", name: "玻璃芯板" }]);
  assert.deepEqual(merged.map((item) => item.id), ["new-process", "old-material"]);
  assert.equal(merged[1].reviewState, "carried_forward");
});

test("a sparse rerun retains sourced routes and their company placements in the chain", () => {
  const rows = [{ version: 1, created_at: "2026-10-19T08:00:00Z", portrait_json: JSON.stringify({
    routes: [{ id: "old-core", name: "玻璃芯基板", category: "方案级路径", description: "先进封装路线", sourceUrls: ["https://example.com/core"] }],
    actors: [{ id: "old-actor", company: "京东方", segment: "玻璃芯基板", chainStages: ["product"],
      routeIds: ["old-core"], sourceUrls: ["https://example.com/boe"] }],
  }) }];
  const routes = mergePortraitRoutes([], rows);
  const actors = mergePortraitActors([], historicalParticipants(rows), routes);
  assert.equal(routes.length, 1);
  assert.equal(routes[0].reviewState, "carried_forward");
  assert.deepEqual(actors[0].routeIds, ["old-core"]);
  assert.equal(actors[0].reviewState, "carried_forward");
  const portrait = { routes, actors };
  const scene = buildIndustryChainScenes("玻璃基板/TGV", portrait, buildDemandMapView("玻璃基板/TGV", portrait))[0];
  assert.ok(scene.items.some((item) => item.stage === "product" && item.historicalCompanies?.includes("京东方")));
});

test("repeated route names merge before saving while retaining all source URLs", () => {
  const routes = mergePortraitRoutes([
    { id: "new", name: "TGV 加工", sourceUrls: ["https://example.com/new"] },
    { id: "duplicate", name: "tgv加工", sourceUrls: ["https://example.com/second"] },
  ], [{ version: 1, created_at: "2026-10-01T00:00:00Z", portrait_json: JSON.stringify({
    routes: [{ id: "old", name: "TGV 加工", sourceUrls: ["https://example.com/old"] }],
  }) }]);
  assert.equal(routes.length, 1);
  assert.equal(routes[0].id, "new");
  assert.deepEqual(routes[0].sourceUrls, ["https://example.com/new", "https://example.com/second", "https://example.com/old"]);
});
