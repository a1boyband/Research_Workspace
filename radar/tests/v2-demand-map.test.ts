import test from "node:test";
import assert from "node:assert/strict";
import { buildDemandMapView } from "../src/lib/v2/demand-map";

test("glass substrate map groups processes under the sourced packaging scene", () => {
  const routes = [
    { id: "core", name: "玻璃芯基板（封装架构）", description: "封装方案", sourceUrls: ["https://example.com/core"] },
    { id: "interposer", name: "玻璃中介层（封装架构）", description: "互连方案", sourceUrls: ["https://example.com/interposer"] },
    { id: "laser", name: "二氧化碳激光TGV加工（成孔工艺）", description: "成孔", sourceUrls: ["https://example.com/laser"] },
    { id: "aoi", name: "AOI检测设备", description: "检测", sourceUrls: ["https://example.com/aoi"] },
    { id: "support", name: "临时支撑玻璃（应用）", description: "临时支撑", sourceUrls: ["https://example.com/support"] },
  ];
  const view = buildDemandMapView("玻璃基板/TGV", {
    driver: { text: "AI芯片封装需求增长。相关资料继续讨论工程限制。", sourceUrls: ["https://example.com/demand"] },
    bottlenecks: [{ name: "TGV成孔限制", impact: "需要提高可靠性", sourceUrls: ["https://example.com/bottleneck"] }], routes,
  }, [{ title: "CPO相关资料", url: "https://example.com/cpo" }]);
  assert.equal(view.demand.title, "AI算力系统复杂度持续增长");
  assert.equal(view.bottlenecks.length, 2);
  assert.deepEqual(view.paths.map((path) => path.title), ["Glass Core / TGV / 玻璃中介层", "CPO / 高速光互连"]);
  assert.deepEqual(view.paths[0].routeIds, ["core", "interposer"]);
  assert.equal(view.paths[1].status, "to_verify");
  assert.deepEqual(view.paths[1].sourceUrls, []);
  assert.equal(view.details.reduce((count, group) => count + group.routes.length, 0), routes.length);
  assert.equal(view.details.find((group) => group.title === "制造加工工艺")?.routes[0].id, "laser");
});

test("other topics keep at most three sourced solution-level routes", () => {
  const view = buildDemandMapView("测试产业", {
    driver: { text: "系统需要更高效率。后续解释。", sourceUrls: [] },
    bottlenecks: Array.from({ length: 4 }, (_, index) => ({ name: `瓶颈${index}`, impact: "待研究" })),
    routes: [
      { id: "step", name: "激光成孔工艺", description: "工艺资料" },
      ...Array.from({ length: 4 }, (_, index) => ({ id: `route-${index}`, name: `封装架构${index}`, description: "方案资料" })),
    ],
  });
  assert.equal(view.demand.title, "系统需要更高效率");
  assert.equal(view.bottlenecks.length, 3);
  assert.equal(view.paths.length, 3);
  assert.ok(view.paths.every((path) => path.title !== "激光成孔工艺"));
  assert.equal(view.rawRouteCount, 5);
});
