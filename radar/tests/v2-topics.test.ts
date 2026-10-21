import test from "node:test";
import assert from "node:assert/strict";
import { openStore, createDomain, createTechnology } from "../src/lib/v2/store";
import { followClsTopic, topicIdsToScan } from "../src/lib/server/cls-topics";

test("topic sync scans all missing IDs without keyword search", () => {
  assert.deepEqual(topicIdsToScan(12870, 12868, new Set([12869])), [12870, 12868]);
});

test("following an existing topic does not change a matching industry candidate", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "AI");
  const technologyId = createTechnology(db, { domainId, name: "物理AI" });
  db.prepare("INSERT INTO cls_topics(id,name,first_seen_at,last_seen_at) VALUES(?,?,?,?)").run(100, "物理AI", "2026-10-01", "2026-10-01");
  followClsTopic(db, 100, domainId);
  assert.equal((db.prepare("SELECT watch_state FROM technologies WHERE id=?").get(technologyId) as {watch_state:string}).watch_state, "candidate");
  db.close();
});

test("following a CLS topic creates only one local RSSHub route", () => {
  const db=openStore(":memory:");
  const domainId=createDomain(db,"半导体");
  db.prepare("INSERT INTO cls_topics(id,name,first_seen_at,last_seen_at) VALUES(?,?,?,?)").run(11626,"玻璃基板","2026-10-01","2026-10-01");
  const first=followClsTopic(db,11626,domainId);
  const second=followClsTopic(db,11626,domainId);
  assert.equal(first.subscriptionId,second.subscriptionId);
  assert.equal(first.route,"/cls/subject/11626");
  assert.equal((db.prepare("SELECT count(*) n FROM technologies").get() as {n:number}).n,0);
  const subscription=db.prepare("SELECT enabled FROM rsshub_routes WHERE id=?").get(first.subscriptionId) as {enabled:number};
  assert.equal(subscription.enabled,1);
  db.close();
});
