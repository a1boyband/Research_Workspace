import test from "node:test";
import assert from "node:assert/strict";
import { openStore, snapshot } from "../src/lib/v2/store";
import { completeJobStep, planJobSteps } from "../src/lib/v2/research";

test("portrait progress is persisted, grows with newly discovered companies, and cannot exceed total", () => {
  const db = openStore(":memory:");
  const created = "2026-10-21T00:00:00Z";
  db.prepare(`INSERT INTO ai_jobs(id,kind,subject_id,status,progress,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?)`).run("job-1", "industry-portrait", "tech-1", "running", "检索中", created, created);
  planJobSteps(db, "job-1", 9);
  completeJobStep(db, "job-1");
  completeJobStep(db, "job-1");
  planJobSteps(db, "job-1", 11);
  assert.deepEqual(
    (({ steps_completed, steps_total }) => [steps_completed, steps_total])(snapshot(db).activeJobs[0]),
    [2, 11],
  );
  for (let index = 0; index < 9; index++) completeJobStep(db, "job-1");
  assert.throws(() => completeJobStep(db, "job-1"), /超出/);
  assert.deepEqual(
    (({ steps_completed, steps_total }) => [steps_completed, steps_total])(snapshot(db).jobs[0]),
    [11, 11],
  );
  db.close();
});
