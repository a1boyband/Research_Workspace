type ResearchJob = {
  kind: string;
  subject_id: string;
  status: string;
  created_at: string;
  error?: string;
};

/** The latest relevant job decides which past error can still be shown. */
export function latestStockResearchJob<T extends ResearchJob>(
  jobs: T[], technologyId: string, selectedProfileId: string, profileIds: string[],
): T | undefined {
  const profiles = new Set(profileIds);
  return jobs.filter((job) =>
    (job.kind === "stock-portrait" || job.kind === "stock-opportunity-batch") && job.subject_id === technologyId ||
    job.kind === "stock-opportunity" && job.subject_id === selectedProfileId && profiles.has(job.subject_id),
  ).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
}

export function showLatestResearchError(job: ResearchJob | undefined, kind: string): boolean {
  return job?.kind === kind && ["error", "partial", "interrupted"].includes(job.status);
}
