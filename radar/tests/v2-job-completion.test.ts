import assert from "node:assert/strict";
import test from "node:test";
import { completedJobs } from "../src/lib/v2/job-completion";

test("only newly completed AI jobs trigger a sound", () => {
  const started = Date.parse("2026-10-23T08:00:00.000Z");
  const previous = new Map([
    ["running", "running"],
    ["queued", "queued"],
    ["already-done", "success"],
  ]);
  const jobs = [
    { id: "running", status: "success" },
    { id: "queued", status: "error" },
    { id: "already-done", status: "success" },
    { id: "historical", status: "insufficient", created_at: "2026-10-22T08:00:00.000Z" },
    { id: "quick", status: "insufficient", created_at: "2026-10-23T08:00:01.000Z" },
  ];
  assert.deepEqual(completedJobs(previous, jobs, started).map((job) => job.id), [
    "running", "queued", "quick",
  ]);
  assert.deepEqual(
    completedJobs(new Map(jobs.map((job) => [job.id, job.status])), jobs, started),
    [],
  );
});
