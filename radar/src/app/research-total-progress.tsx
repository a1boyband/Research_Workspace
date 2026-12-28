type Job = { status: string; steps_total?: unknown; steps_completed?: unknown };

export function ResearchTotalProgress({ job, unit = "项" }: { job: Job; unit?: string }) {
  const total = Math.max(0, Number(job.steps_total) || 0);
  const completed = Math.min(total, Math.max(0, Number(job.steps_completed) || 0));
  return <div className="research-alert research-job-progress" role="status" aria-live="polite">
    <div className="research-job-progress-head">
      <strong>{job.status === "queued" ? "投资机会分析排队中" : "投资机会分析进度"}</strong>
      <span>{total ? `已完成 ${completed}/${total} ${unit} · 剩余 ${total - completed} ${unit}` : "开始后显示任务数"}</span>
    </div>
    <progress value={total ? completed : undefined} max={total || undefined} aria-label="投资机会分析进度" />
  </div>;
}
