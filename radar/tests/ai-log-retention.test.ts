import test from "node:test";
import assert from "node:assert/strict";
import { openStore } from "../src/lib/v2/store";
import { aiLogDayStart, pruneAiRunLogs } from "../src/lib/v2/ai-log-retention";

test("AI run logs retain only today's Shanghai records without interrupting an older active run", () => {
  const db = openStore(":memory:");
  const insert = db.prepare("INSERT INTO ai_runs(id,kind,model,request_json,response_json,status,created_at) VALUES(?,?,?,?,?,?,?)");
  insert.run("old", "test", "model", "{}", "{}", "success", "2026-11-05T15:59:59.000Z");
  insert.run("active", "test", "model", "{}", "{}", "running", "2026-11-05T15:59:59.000Z");
  insert.run("today", "test", "model", "{}", "{}", "success", "2026-11-05T16:00:00.000Z");
  const morning = new Date("2026-11-05T16:30:00.000Z");
  assert.equal(aiLogDayStart(morning), "2026-11-05T16:00:00.000Z");
  pruneAiRunLogs(db, morning);
  assert.deepEqual(db.prepare("SELECT id FROM ai_runs ORDER BY id").all().map((row) => row.id), ["active", "today"]);
  db.prepare("UPDATE ai_runs SET status='success' WHERE id='active'").run();
  pruneAiRunLogs(db, new Date("2026-11-06T16:30:00.000Z"));
  assert.equal((db.prepare("SELECT count(*) AS n FROM ai_runs").get() as { n: number }).n, 0);
  db.close();
});
