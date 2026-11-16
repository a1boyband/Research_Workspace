import test from "node:test";
import assert from "node:assert/strict";
import { openStore, createDomain, createTechnology, setInformationRead, snapshot } from "../src/lib/v2/store";
import { mergedInformation } from "../src/app/information-center";
import { addTelegraphToInformation } from "../src/lib/v2/cls-telegraph-actions";
import type { StoredTelegraph } from "../src/lib/v2/cls-telegraph-store";

test("电报只录入信息库，同一产业原文去重且阅读状态可调整", () => {
  const db = openStore(":memory:");
  const technologyId = createTechnology(db, { domainId: createDomain(db, "半导体"), name: "先进封装" });
  const item: StoredTelegraph = { id: "12345", category: "red", title: "产业进展", content: "产线开始建设", url: "https://www.cls.cn/detail/12345", publishedAt: "2026-11-07T02:00:00.000Z", level: null, subjects: [] };
  const evidenceId = addTelegraphToInformation(db, item, technologyId, "important");
  assert.equal(addTelegraphToInformation(db, item, technologyId, "important"), evidenceId);
  assert.throws(() => addTelegraphToInformation(db, item, technologyId, "catalyst"), /信息库/);
  assert.equal(snapshot(db).events.length, 0);
  assert.equal(mergedInformation(snapshot(db)).length, 1);
  setInformationRead(db, technologyId, item.url, true);
  assert.ok(mergedInformation(snapshot(db))[0].readAt);
  setInformationRead(db, technologyId, item.url, false);
  assert.equal(mergedInformation(snapshot(db))[0].readAt, null);
  db.close();
});
