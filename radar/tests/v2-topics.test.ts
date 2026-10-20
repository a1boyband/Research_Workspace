import test from "node:test";
import assert from "node:assert/strict";
import { openStore, createDomain } from "../src/lib/v2/store";
import { followClsTopic } from "../src/lib/server/cls-topics";

test("following a CLS topic atomically creates a watched technology and local RSSHub route", () => {
  const db=openStore(":memory:");
  const domainId=createDomain(db,"半导体");
  db.prepare("INSERT INTO cls_topics(id,name,first_seen_at,last_seen_at) VALUES(?,?,?,?)").run(11626,"玻璃基板","2026-10-01","2026-10-01");
  const first=followClsTopic(db,11626,domainId);
  const second=followClsTopic(db,11626,domainId);
  assert.equal(first.technologyId,second.technologyId);
  assert.equal(first.subscriptionId,second.subscriptionId);
  assert.equal(first.route,"/cls/subject/11626");
  const technology=db.prepare("SELECT watch_state FROM technologies WHERE id=?").get(first.technologyId) as {watch_state:string};
  assert.equal(technology.watch_state,"watched");
  db.close();
});
