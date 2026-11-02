import { test } from "node:test";
import { strict as assert } from "node:assert";
import { capitalSankey } from "../src/lib/v2/capital-sankey";

test("三层桑基图汇总基金、地区、产业并保留总量", () => {
  const graph = capitalSankey([
    { fund: "基金A", region: "美国", industry: "AI", amount: 30 },
    { fund: "基金A", region: "美国", industry: "半导体", amount: 20 },
    { fund: "基金B", region: "欧洲", industry: "AI", amount: 10 },
  ], "amount");
  assert.equal(graph.displayed, 3);
  assert.deepEqual(graph.nodes.map(node => node.level).sort(), [0, 0, 1, 1, 2, 2]);
  assert.equal(graph.nodes.find(node => node.key === "0:基金A")?.value, 50);
  assert.equal(graph.nodes.find(node => node.key === "2:AI")?.value, 40);
  assert.equal(graph.links.filter(link => link.level === 0).reduce((sum, link) => sum + link.value, 0), 60);
  assert.equal(graph.links.filter(link => link.level === 1).reduce((sum, link) => sum + link.value, 0), 60);
  assert.ok(graph.links.every(link => link.path.endsWith("Z")));
});

test("缺少投向地区或产业的记录不生成推断路径", () => {
  const graph = capitalSankey([
    { fund: "基金A", region: "", industry: "AI", amount: 50 },
    { fund: "基金B", region: "欧洲", industry: "AI", amount: null },
  ], "events");
  assert.equal(graph.displayed, 1);
  assert.equal(graph.excluded, 1);
  assert.equal(graph.links.length, 2);
  assert.equal(capitalSankey([{ fund: "基金B", region: "欧洲", industry: "AI", amount: null }], "amount").displayed, 0);
});
