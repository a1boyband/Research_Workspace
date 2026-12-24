import { AsyncLocalStorage } from "node:async_hooks";
import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

type Context = { db: DatabaseSync; id: string; controller: AbortController; tokens: number; tokenLimit: number };
const context = new AsyncLocalStorage<Context>();
const progressScope = new AsyncLocalStorage<() => string>();
export function withProgressScope<T>(label: () => string, work: () => Promise<T>) {
  return progressScope.run(label, work);
}
export function jobProgressLabel() { return progressScope.getStore()?.(); }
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
  return c ? AbortSignal.any([c.controller.signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout);
}
export async function withJobBudget<T>(db: DatabaseSync, id: string, work: () => Promise<T>) {
  const controller = new AbortController();
  // Whole-job usage is metered; completion depends on work and per-request timeouts.
  return context.run({db,id,controller,tokens:0,tokenLimit:Infinity}, work);
}
/** Each company scan has its own token budget. */
export async function withJobBudgetSegment<T>(work: () => Promise<T>, tokenLimit = 150000) {
  const parent = context.getStore();
  if (!parent) return work();
  assertJobActive();
  return context.run({ ...parent, tokens: 0, tokenLimit }, work);
}
