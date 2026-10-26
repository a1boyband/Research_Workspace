import { AsyncLocalStorage } from "node:async_hooks";
import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

type Context = { db: DatabaseSync; id: string; controller: AbortController; requests: number; tokens: number; tokenLimit: number; requestLimit: number };
const context = new AsyncLocalStorage<Context>();
export function jobSignal() { return context.getStore()?.controller.signal; }
export function metricsSchema(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS ai_request_metrics(id TEXT PRIMARY KEY,job_id TEXT,kind TEXT,
    cache_hit INTEGER NOT NULL DEFAULT 0,attempt INTEGER,duration_ms INTEGER,status TEXT,input_tokens INTEGER,
    output_tokens INTEGER,cached_tokens INTEGER,created_at TEXT)`);
  db.exec("CREATE INDEX IF NOT EXISTS ai_request_metrics_job ON ai_request_metrics(job_id)");
  db.exec("CREATE INDEX IF NOT EXISTS ai_request_metrics_created ON ai_request_metrics(created_at)");
}
export function metric(kind: string, values: { cacheHit?: boolean; attempt?: number; duration?: number; status?: string; usage?: Record<string, any> } = {}) {
  const c = context.getStore(); if (!c) return;
  metricsSchema(c.db);
  const u = values.usage;
  c.db.prepare("INSERT INTO ai_request_metrics VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(randomUUID(), c.id, kind,
    values.cacheHit ? 1 : 0, values.attempt ?? null, values.duration ?? null, values.status || "success",
    u?.input_tokens ?? null, u?.output_tokens ?? null, u?.input_tokens_details?.cached_tokens ?? null, new Date().toISOString());
  if (u) c.tokens += Number(u.input_tokens || 0) + Number(u.output_tokens || 0);
}
export function assertJobActive() {
  const c = context.getStore();
  if (c?.controller.signal.aborted) throw c.controller.signal.reason;
  if (c && c.tokens >= c.tokenLimit) throw new Error(`当前分析批次已达到 ${c.tokenLimit} token 预算，已完成结果保留`);
}
export function requestSignal(timeout: number) {
  const c = context.getStore(); assertJobActive();
  if (c && ++c.requests > c.requestLimit) throw new Error(`任务已达到 ${c.requestLimit} 次请求预算，已完成结果保留`);
  return c ? AbortSignal.any([c.controller.signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout);
}
export async function withJobBudget<T>(db: DatabaseSync, id: string, work: () => Promise<T>) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("任务达到 45 分钟总时限，已完成结果保留")), 45 * 60000);
  // Whole-job token usage is metered, but does not stop multi-company research.
  try { return await context.run({db,id,controller,requests:0,tokens:0,tokenLimit:Infinity,requestLimit:120}, work); }
  finally { clearTimeout(timer); }
}
/** Each company scan has its own request budget; the deadline remains job-wide. */
export async function withJobBudgetSegment<T>(work: () => Promise<T>, tokenLimit = 150000) {
  const parent = context.getStore();
  if (!parent) return work();
  assertJobActive();
  return context.run({ ...parent, tokens: 0, requests: 0, tokenLimit, requestLimit: 30 }, work);
}
