import test from "node:test";
import assert from "node:assert/strict";
import { openStore, createDomain, createTechnology } from "../src/lib/v2/store";
import { addTelegraphToInformation } from "../src/lib/v2/cls-telegraph-actions";
import type { StoredTelegraph } from "../src/lib/v2/cls-telegraph-store";

test("电报录入催化剂与退出监控后默认已读，重复录入也保持已读", () => {
  const db = openStore(":memory:");
  const technologyId = createTechnology(db, { domainId: createDomain(db, "半导体"), name: "先进封装" });
  const item: StoredTelegraph = { id: "12345", category: "red", title: "产业进展", content: "产线开始建设", url: "https://www.cls.cn/detail/12345", publishedAt: "2026-11-07T02:00:00.000Z", level: null, subjects: [] };
  const evidenceId = addTelegraphToInformation(db, item, technologyId, "catalyst");
  const catalyst = db.prepare("SELECT read_at FROM events WHERE evidence_id=? AND kind='catalyst'").get(evidenceId) as { read_at: string | null };
  assert.ok(catalyst.read_at);
  db.prepare("UPDATE events SET read_at=NULL WHERE evidence_id=? AND kind='catalyst'").run(evidenceId);
  addTelegraphToInformation(db, item, technologyId, "catalyst");
  assert.ok((db.prepare("SELECT read_at FROM events WHERE evidence_id=? AND kind='catalyst'").get(evidenceId) as { read_at: string | null }).read_at);
  addTelegraphToInformation(db, item, technologyId, "exit");
  assert.ok((db.prepare("SELECT read_at FROM events WHERE evidence_id=? AND kind='reverse-evidence'").get(evidenceId) as { read_at: string | null }).read_at);
  db.close();
});
