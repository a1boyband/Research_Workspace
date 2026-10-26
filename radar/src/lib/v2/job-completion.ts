export type JobCompletion = { id: string; status: string; created_at?: string };
const active = new Set(["queued", "running"]);
const terminal = new Set(["success", "insufficient", "error", "partial", "interrupted", "cancelled"]);

/** Signal observed transitions and jobs created after monitoring began. */
export function completedJobs(
  previous: ReadonlyMap<string, string>,
  current: readonly JobCompletion[],
  monitoringStartedAt: number,
) {
  return current.filter((job) => {
    if (!terminal.has(job.status)) return false;
    const prior = previous.get(job.id);
    if (prior !== undefined) return active.has(prior);
    const createdAt = Date.parse(job.created_at || "");
    return Number.isFinite(createdAt) && createdAt > monitoringStartedAt;
  });
}
