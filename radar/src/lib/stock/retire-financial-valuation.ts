import type { DatabaseSync } from "node:sqlite";

/** One-time removal of the retired financial valuation stack; shared research is deliberately retained. */
export function retireFinancialValuation(db: DatabaseSync) {
  const marker="financial_valuation_v4_v5_retired";
  if(db.prepare("SELECT 1 FROM settings WHERE key=?").get(marker))return;
  const exists=(table:string)=>Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table));
  if(db.prepare("SELECT 1 FROM ai_jobs WHERE kind='stock-valuation' AND status IN ('queued','running')").get())
    throw new Error("旧估值任务尚未结束，暂不清理；请先停止该任务后重新启动");
  db.exec("SAVEPOINT retire_financial_valuation");
  try {
    const counts:Record<string,number>={};
    for(const table of ["stock_valuation_history","stock_valuation_models","stock_valuation_gaps"] as const) {
      if(exists(table)) {counts[table]=Number(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n||0);db.exec(`DROP TABLE ${table}`);}
    }
    for(const table of ["ai_job_steps","ai_job_resume","ai_request_metrics"] as const)
      if(exists(table))db.exec(`DELETE FROM ${table} WHERE job_id IN (SELECT id FROM ai_jobs WHERE kind='stock-valuation')`);
    counts.aiRuns=Number(db.prepare(`DELETE FROM ai_runs WHERE kind IN ('stock-valuation','valuation-facts')
      OR job_id IN (SELECT id FROM ai_jobs WHERE kind='stock-valuation')`).run().changes);
    if(exists("ai_request_metrics"))db.exec("DELETE FROM ai_request_metrics WHERE kind IN ('stock-valuation','valuation-facts','valuation-facts-accepted')");
    counts.jobs=Number(db.prepare("DELETE FROM ai_jobs WHERE kind='stock-valuation'").run().changes);
    if(exists("research_analysis_cache"))counts.caches=Number(db.prepare(`DELETE FROM research_analysis_cache
      WHERE key LIKE 'validated-valuation:%' OR key LIKE 'insufficient-valuation:%'
        OR key LIKE 'checkpoint:valuation-facts:%' OR key LIKE 'checkpoint:stock-valuation:%'`).run().changes);
    db.prepare("INSERT INTO settings(key,value) VALUES(?,?)").run(marker,JSON.stringify({removedAt:new Date().toISOString(),counts}));
    db.exec("RELEASE retire_financial_valuation");
  }catch(error){db.exec("ROLLBACK TO retire_financial_valuation; RELEASE retire_financial_valuation");throw error;}
}
