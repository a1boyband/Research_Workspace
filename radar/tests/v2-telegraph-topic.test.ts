import test from "node:test";
import assert from "node:assert/strict";
import { openStore, createDomain, createTechnology } from "../src/lib/v2/store";
import { addTelegraphTopics } from "../src/lib/v2/telegraph-topic";

test("电报话题进入候选池并关联订阅，重复提交不会生成第二个方向", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "半导体");
  const result = addTelegraphTopics(db, { domainId, topics: [{ id: 12345, name: "先进封装" }] });
  const row = db.prepare("SELECT technology_id,path FROM rsshub_routes WHERE path=?").get("/cls/subject/12345") as { technology_id: string; path: string };
  assert.equal(row.technology_id, result.technologyIds[0]);
  assert.equal(row.path, "/cls/subject/12345");
  assert.throws(() => addTelegraphTopics(db, { domainId, topics: [{ id: 12345, name: "先进封装" }] }), /已关注/);
  assert.equal((db.prepare("SELECT count(*) AS n FROM technologies").get() as { n: number }).n, 1);
});

test("仅接受一个话题，且不覆盖已有产业方向", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "机器人");
  createTechnology(db, { domainId, name: "具身智能" });
  assert.throws(() => addTelegraphTopics(db, { domainId, topics: [{ id: 1, name: "机器人零部件" }, { id: 2, name: "具身智能" }] }), /只能选择一个/);
  assert.equal((db.prepare("SELECT count(*) AS n FROM rsshub_routes").get() as { n: number }).n, 0);
  assert.equal((db.prepare("SELECT count(*) AS n FROM technologies").get() as { n: number }).n, 1);
  assert.throws(() => addTelegraphTopics(db, { domainId, topics: [{ id: 2, name: "具身智能" }] }), /已存在/);
  assert.equal((db.prepare("SELECT count(*) AS n FROM rsshub_routes").get() as { n: number }).n, 0);
});
