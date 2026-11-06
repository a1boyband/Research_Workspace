import test from "node:test";
import assert from "node:assert/strict";
import { openStore, createDomain, createTechnology } from "../src/lib/v2/store";
import { addTelegraphTopics } from "../src/lib/v2/telegraph-topic";

test("电报话题进入候选池并关联订阅，重复提交不会生成第二个方向", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "半导体");
  const result = addTelegraphTopics(db, { domainId, topics: [{ id: 12345, name: "先进封装" }], mode: "candidate" });
  const row = db.prepare("SELECT technology_id,path FROM rsshub_routes WHERE path=?").get("/cls/subject/12345") as { technology_id: string; path: string };
  assert.equal(row.technology_id, result.technologyIds[0]);
  assert.equal(row.path, "/cls/subject/12345");
  assert.throws(() => addTelegraphTopics(db, { domainId, topics: [{ id: 12345, name: "先进封装" }], mode: "candidate" }), /已关注/);
  assert.equal((db.prepare("SELECT count(*) AS n FROM technologies").get() as { n: number }).n, 1);
});

test("多话题写入中发生冲突时全部回滚，并可合并到已有方向", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "机器人");
  const existingId = createTechnology(db, { domainId, name: "具身智能" });
  assert.throws(() => addTelegraphTopics(db, { domainId, topics: [{ id: 1, name: "机器人零部件" }, { id: 2, name: "具身智能" }], mode: "candidate" }), /已存在/);
  assert.equal((db.prepare("SELECT count(*) AS n FROM rsshub_routes").get() as { n: number }).n, 0);
  assert.equal((db.prepare("SELECT count(*) AS n FROM technologies").get() as { n: number }).n, 1);
  addTelegraphTopics(db, { domainId, topics: [{ id: 2, name: "具身智能" }], mode: "merge", technologyId: existingId });
  assert.equal((db.prepare("SELECT technology_id FROM rsshub_routes WHERE path=?").get("/cls/subject/2") as { technology_id: string }).technology_id, existingId);
});
