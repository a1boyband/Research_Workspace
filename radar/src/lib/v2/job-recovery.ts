import type { DatabaseSync } from "node:sqlite";
import { startTechnologyResearch, startCoreLeaderResearch, startForecastInstitutionResearch, startIndustryPortrait, startLeaderScan } from "./research";
import { startStockPortrait, startStockQuoteRefresh, startStockOpportunity, startStockOpportunityBatch } from "../stock/research";
import { startCompanyStageResearch } from "./company-stage-research";

import {startCycleScan,startCycleNews} from "./cycles";
const recovered = new WeakSet<DatabaseSync>();
/** Recover only tasks with a persisted operation descriptor, never guess legacy arguments. */
export function recoverInterruptedJobs(db: DatabaseSync) {
  if (recovered.has(db)) return;
  recovered.add(db);
  db.exec("CREATE TABLE IF NOT EXISTS ai_job_resume(job_id TEXT PRIMARY KEY, payload TEXT NOT NULL, resumed_job_id TEXT)");
  const rows = db.prepare(`SELECT r.job_id,r.payload FROM ai_job_resume r JOIN ai_jobs j ON j.id=r.job_id
    WHERE j.status='interrupted' AND r.resumed_job_id IS NULL ORDER BY j.created_at`).all() as { job_id: string; payload: string }[];
  for (const row of rows) {
    try {
      const p = JSON.parse(row.payload) as Record<string, string>;
      let id: string;
      switch (p.kind) {
        case "technology": id = p.operation === "core" ? startCoreLeaderResearch(db,p.subjectId) : p.operation === "forecast" ? startForecastInstitutionResearch(db,p.subjectId) : startTechnologyResearch(db,p.subjectId); break;
        case "industry-portrait": id = startIndustryPortrait(db,p.subjectId); break;
        case "company-stage": { const resumed = startCompanyStageResearch(db,p.subjectId); if (!resumed) continue; id = resumed; break; }
        case "leader-discovery": if (!p.domainId) continue; id = startLeaderScan(db,p.subjectId,p.domainId); break;
        case "stock-portrait": id = startStockPortrait(db,p.subjectId); break;
        case "stock-opportunity": id = startStockOpportunity(db,p.subjectId); break;
        case "stock-opportunity-batch": id = startStockOpportunityBatch(db,p.subjectId,JSON.parse(p.profileIds))[0]; break;
        case "stock-quotes": id = startStockQuoteRefresh(db); break;
        case "cycle-scan": id=startCycleScan(db); break;
        case "cycle-news": if(!p.date||!p.sector||!p.lead)continue; id=startCycleNews(db,p.date,p.sector,p.lead); break;
        default: continue;
      }
      db.prepare("UPDATE ai_job_resume SET resumed_job_id=? WHERE job_id=?").run(id,row.job_id);
    } catch (error) {
      db.prepare("UPDATE ai_jobs SET error=? WHERE id=?").run(`自动恢复失败：${String(error)}`,row.job_id);
    }
  }
}
