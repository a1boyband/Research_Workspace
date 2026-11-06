import type { DatabaseSync } from "node:sqlite";

const cleanedDay = new WeakMap<DatabaseSync, string>();

/** Start of the current calendar day in the user's Asia/Shanghai timezone. */
export function aiLogDayStart(now = new Date()): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now).map((part) => [part.type, part.value]));
  return new Date(`${parts.year}-${parts.month}-${parts.day}T00:00:00+08:00`).toISOString();
}

/** Delete completed runs from previous days once per local calendar day. */
export function pruneAiRunLogs(db: DatabaseSync, now = new Date()): void {
  const cutoff = aiLogDayStart(now);
  if (cleanedDay.get(db) === cutoff) return;
  db.prepare("DELETE FROM ai_runs WHERE julianday(created_at) < julianday(?) AND status != 'running'").run(cutoff);
  cleanedDay.set(db, cutoff);
}
