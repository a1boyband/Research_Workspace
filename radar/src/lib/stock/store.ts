import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { normalizeAShareTicker } from "./a-share";
import { winnerQuadrant, type WinnerFactors } from "./winner-scoring";
import type { StockQuote } from "./stock-market";
import { factorSnapshot } from "./opportunity-factor-store";
import { FACTOR_VERSION, stageReference } from "./opportunity-factor";
import { opportunityInputs } from "./opportunity-factor-context";
import { loadOpportunitySkill } from "./opportunity-skill";
import { technicalBuyLevels, type OpportunityTechnical } from "./opportunity-technical";
import { historyUrl } from "./opportunity-factor-market";

type Row = Record<string, any>;
// Earlier evidence remains usable; old pricing must be recomputed under the new start-date rule.
const compatibleEvidenceSkillHashes = new Set([
  "64c157f820aac0b9afa19fc5aa369fb85cf2f4a9713c79f4bf55462fab00fb13",
  "2cf8442c3170c6ff4e658b5f0e0a10eec0d7692d96da47c71f1bac59d8abf1a9",
]);
const startDateSkillHash = "fe855aa3919f3a515eca2c885d27a09b2941f808f7a45c107b6e7ad662247d26";
const stamp = () => new Date().toISOString();
const parse = <T>(value: unknown, fallback: T): T => { try { return JSON.parse(String(value)) as T; } catch { return fallback; } };
export type StockProfile = { id: string; technologyId: string; ticker: string; companyName: string; quadrant: string;
  x: number; y: number; summary: string; rationale: string; factors: WinnerFactors; sourceUrls: string[]; model: string; updatedAt: string };

export function stockSnapshot(db: DatabaseSync) {
  const watches = db.prepare("SELECT * FROM stock_watch_history ORDER BY first_watched_at DESC").all() as Row[];
  const profiles = (db.prepare("SELECT * FROM stock_profiles ORDER BY updated_at DESC").all() as Row[]).map((row): StockProfile => ({
    id: String(row.id), technologyId: String(row.technology_id), ticker: String(row.ticker), companyName: String(row.company_name),
    quadrant: winnerQuadrant(Number(row.x), Number(row.y)), x: Number(row.x), y: Number(row.y), summary: String(row.summary),
    rationale: String(row.rationale), factors: parse(row.factors_json, {} as WinnerFactors), sourceUrls: parse(row.source_urls_json, [] as string[]),
    model: String(row.model), updatedAt: String(row.updated_at),
  }));
  const quotes = (db.prepare("SELECT * FROM stock_quotes ORDER BY fetched_at DESC").all() as Row[])
    .map((row) => ({ ...parse(row.payload_json, {} as StockQuote), error: row.last_error == null ? null : String(row.last_error) }));
  const revisions = (db.prepare("SELECT * FROM stock_profile_revisions WHERE status='pending' ORDER BY created_at DESC").all() as Row[])
    .map((row) => ({ id: String(row.id), profileId: String(row.profile_id), proposed: parse(row.proposed_json, {} as StockProfile), reason: String(row.reason), createdAt: String(row.created_at) }));
  const factors=factorSnapshot(db);
  const technicals: Record<string, OpportunityTechnical> = {};
  const analyzedTickers = new Set(profiles.filter((profile) => factors.opportunityResults.some(
    (record) => record.profileId === profile.id)).map((profile) => profile.ticker));
  const cachedPrice = db.prepare("SELECT payload_json,fetched_at FROM stock_opportunity_market_cache WHERE cache_key=?");
  for (const ticker of analyzedTickers) {
    const secid=`${ticker.startsWith("6") ? "1" : "0"}.${ticker}`;
    const cached=cachedPrice.get(`qfq-price-v1:${secid}`) as {payload_json:string;fetched_at:string}|undefined;
    if (!cached) continue;
    try {
      const history=parse(cached.payload_json, {bars:[] as {date:string;close:number}[]});
      const summary=technicalBuyLevels(history.bars,historyUrl(secid),cached.fetched_at);
      if (summary) technicals[ticker]=summary;
    } catch { /* Damaged cache is not a source for price levels. */ }
  }
  const startDates=new Map(factors.opportunityStartDates.map(row=>[row.profileId,row.startDate]));
  let skillHash="";
  if(factors.opportunityResults.some(r=>r.skillHash))try {skillHash=loadOpportunitySkill().hash;}catch {/* Changed or missing skill requires fresh analysis. */}
  const inputs=new Map<string,ReturnType<typeof opportunityInputs>|null>();
  for(const record of factors.opportunityResults) {
    if(!inputs.has(record.profileId)) {
      try {inputs.set(record.profileId,opportunityInputs(db,record.profileId));}
      catch {inputs.set(record.profileId,null);}
    }
    const input=inputs.get(record.profileId);
    // Recalculate the presentation copy from its saved stage; keep the historical row intact.
    record.stageReference=stageReference(record.stage||record.stageAssumption||null);
    // Importance is a live participant attribute; recompute b without another paid AI scan
    // when the rest of the research inputs still match the saved result.
    const importanceOnlyChanged=!!input && record.inputFingerprint===input.fingerprintForImportance(record.importance);
    if(importanceOnlyChanged)record.importance=input.importance;
    const skillChanged=Boolean(record.skillHash&&record.skillHash!==skillHash&&
      !(compatibleEvidenceSkillHashes.has(record.skillHash)&&skillHash===startDateSkillHash));
    record.ruleChanged=record.version!==FACTOR_VERSION || skillChanged;
    record.contextChanged=(!importanceOnlyChanged && record.inputFingerprint!==input?.inputFingerprint) ||
      (record.startDateOverride||null)!==(startDates.get(record.profileId)||null) ||
      Boolean(record.pricing && !record.pricing.requestedStartDate);
  }
  return { ...factors, profiles, quotes, revisions, technicals,
    watches: watches.map((row) => ({ technologyId: String(row.technology_id), ticker: String(row.ticker), watched: Boolean(row.watched), firstWatchedAt: String(row.first_watched_at) })) };
}

export function setStockWatch(db: DatabaseSync, technologyId: string, tickerInput: unknown, watched: boolean) {
  const ticker = normalizeAShareTicker(tickerInput);
  if (!ticker) throw new Error("只支持有效的六位 A 股代码");
  if (!db.prepare("SELECT 1 FROM technologies WHERE id=? AND watch_state='watched'").get(technologyId))
    throw new Error("请先观察该产业方向");
  if (!db.prepare("SELECT 1 FROM stock_profiles WHERE technology_id=? AND ticker=?").get(technologyId, ticker))
    throw new Error("请先生成该股票的赢家画像");
  db.prepare(`INSERT INTO stock_watch_history(technology_id,ticker,watched,first_watched_at,updated_at)
    VALUES(?,?,?,?,?) ON CONFLICT(technology_id,ticker) DO UPDATE SET watched=excluded.watched,updated_at=excluded.updated_at`)
    .run(technologyId, ticker, watched ? 1 : 0, stamp(), stamp());
  return { ticker, watched };
}

export function everWatchedTickers(db: DatabaseSync) {
  return (db.prepare("SELECT DISTINCT ticker FROM stock_watch_history ORDER BY ticker").all() as Row[]).map((row) => String(row.ticker));
}

export function saveQuote(db: DatabaseSync, quote: StockQuote) {
  db.prepare(`INSERT INTO stock_quotes(ticker,payload_json,fetched_at,last_error) VALUES(?,?,?,NULL)
    ON CONFLICT(ticker) DO UPDATE SET payload_json=excluded.payload_json,fetched_at=excluded.fetched_at,last_error=NULL`)
    .run(quote.ticker, JSON.stringify(quote), quote.fetchedAt);
}
export function markQuoteError(db: DatabaseSync, ticker: string, message: string) {
  db.prepare("UPDATE stock_quotes SET last_error=? WHERE ticker=?").run(message.slice(0, 500), ticker);
}

export function upsertStockProfile(db: DatabaseSync, next: StockProfile) {
  const old = db.prepare("SELECT id,x,y FROM stock_profiles WHERE technology_id=? AND ticker=?")
    .get(next.technologyId, next.ticker) as Row | undefined;
  if (old && winnerQuadrant(Number(old.x), Number(old.y)) !== winnerQuadrant(next.x, next.y)) {
    db.prepare("DELETE FROM stock_profile_revisions WHERE profile_id=? AND status='pending'").run(old.id);
    db.prepare("INSERT INTO stock_profile_revisions VALUES(?,?,?,?,?,?,?)")
      .run(randomUUID(), old.id, JSON.stringify({ ...next, id: String(old.id) }), "新证据建议切换象限，待人工确认", "pending", stamp(), null);
    return "pending" as const;
  }
  db.prepare(`INSERT INTO stock_profiles(id,technology_id,ticker,company_name,quadrant,x,y,summary,rationale,factors_json,source_urls_json,model,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(technology_id,ticker) DO UPDATE SET company_name=excluded.company_name,quadrant=excluded.quadrant,
    x=excluded.x,y=excluded.y,summary=excluded.summary,rationale=excluded.rationale,factors_json=excluded.factors_json,
    source_urls_json=excluded.source_urls_json,model=excluded.model,updated_at=excluded.updated_at`)
    .run(old?.id || next.id, next.technologyId, next.ticker, next.companyName, next.quadrant, next.x, next.y,
      next.summary, next.rationale, JSON.stringify(next.factors), JSON.stringify(next.sourceUrls), next.model, stamp());
  return "applied" as const;
}

export function reviewStockRevision(db: DatabaseSync, id: string, decision: "accept" | "reject") {
  if (decision !== "accept" && decision !== "reject") throw new Error("复核决定无效");
  const row = db.prepare("SELECT * FROM stock_profile_revisions WHERE id=? AND status='pending'").get(id) as Row | undefined;
  if (!row) throw new Error("待复核的建议不存在");
  if (decision === "accept") upsertStockProfileDirect(db, parse(row.proposed_json, {} as StockProfile));
  db.prepare("UPDATE stock_profile_revisions SET status=?,decided_at=? WHERE id=?")
    .run(decision === "accept" ? "accepted" : "rejected", stamp(), id);
}
function upsertStockProfileDirect(db: DatabaseSync, next: StockProfile) {
  db.prepare(`UPDATE stock_profiles SET company_name=?,quadrant=?,x=?,y=?,summary=?,rationale=?,factors_json=?,source_urls_json=?,model=?,updated_at=? WHERE id=?`)
    .run(next.companyName, next.quadrant, next.x, next.y, next.summary, next.rationale,
      JSON.stringify(next.factors), JSON.stringify(next.sourceUrls), next.model, stamp(), next.id);
}
