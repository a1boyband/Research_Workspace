import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { defaultOpportunitySettings, validateOpportunitySettings, validateStartDate, type FactorRecord, type OpportunitySettings } from "./opportunity-factor";

export function factorSchema(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS stock_opportunity_settings(technology_id TEXT PRIMARY KEY REFERENCES technologies(id) ON DELETE CASCADE,payload_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS stock_opportunity_results(profile_id TEXT NOT NULL REFERENCES stock_profiles(id) ON DELETE CASCADE,product TEXT NOT NULL,payload_json TEXT NOT NULL,PRIMARY KEY(profile_id,product));
    CREATE TABLE IF NOT EXISTS stock_opportunity_history(id TEXT PRIMARY KEY,profile_id TEXT NOT NULL REFERENCES stock_profiles(id) ON DELETE CASCADE,payload_json TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS stock_opportunity_settings_history(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL,payload_json TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS stock_opportunity_history_date ON stock_opportunity_history(created_at);
    CREATE TABLE IF NOT EXISTS stock_opportunity_market_cache(cache_key TEXT PRIMARY KEY,payload_json TEXT NOT NULL,fetched_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS stock_opportunity_start_dates(profile_id TEXT PRIMARY KEY REFERENCES stock_profiles(id) ON DELETE CASCADE,start_date TEXT NOT NULL,updated_at TEXT NOT NULL);`);
  db.prepare("INSERT OR IGNORE INTO settings(key,value) VALUES('opportunity_factor_activated_at',?)").run(new Date().toISOString());
}
export function factorSnapshot(db: DatabaseSync) {
  factorSchema(db);
  const current=(db.prepare(`SELECT r.payload_json FROM stock_opportunity_results r WHERE json_extract(r.payload_json,'$.updatedAt')=(
      SELECT max(json_extract(s.payload_json,'$.updatedAt')) FROM stock_opportunity_results s WHERE s.profile_id=r.profile_id)`)
      .all() as {payload_json:string}[]).map(r=>JSON.parse(r.payload_json) as FactorRecord);
  const onePerCompany=new Map<string,FactorRecord>();
  for(const record of current) {
    const prior=onePerCompany.get(record.profileId);
    if(!prior || (record.stage||"").localeCompare(prior.stage||"")>0 ||
      (record.stage===prior.stage&&record.product.localeCompare(prior.product,"zh-CN")<0))onePerCompany.set(record.profileId,record);
  }
  return { opportunityActivatedAt:String(db.prepare("SELECT value FROM settings WHERE key='opportunity_factor_activated_at'").get()?.value||""),
    opportunitySettings:(db.prepare("SELECT payload_json FROM stock_opportunity_settings").all() as {payload_json:string}[]).map(r=>JSON.parse(r.payload_json) as OpportunitySettings),
    opportunityStartDates:(db.prepare("SELECT profile_id AS profileId,start_date AS startDate FROM stock_opportunity_start_dates").all() as {profileId:string;startDate:string}[]),
    opportunityResults:[...onePerCompany.values()] };
}
export function getFactorSettings(db: DatabaseSync, technologyId: string) {
  factorSchema(db);
  const row=db.prepare("SELECT payload_json FROM stock_opportunity_settings WHERE technology_id=?").get(technologyId) as {payload_json:string}|undefined;
  return row?JSON.parse(row.payload_json) as OpportunitySettings:defaultOpportunitySettings(technologyId);
}
export function getFactorStartDate(db: DatabaseSync, profileId: string): string | null {
  factorSchema(db);
  const row=db.prepare("SELECT start_date FROM stock_opportunity_start_dates WHERE profile_id=?").get(profileId) as {start_date:string}|undefined;
  return row?.start_date||null;
}
export function saveFactorStartDate(db: DatabaseSync, profileId: string, value: unknown) {
  const startDate=validateStartDate(value);factorSchema(db);
  if(!db.prepare("SELECT 1 FROM stock_profiles WHERE id=?").get(profileId))throw new Error("股票画像不存在");
  if(startDate)db.prepare(`INSERT INTO stock_opportunity_start_dates(profile_id,start_date,updated_at) VALUES(?,?,?)
    ON CONFLICT(profile_id) DO UPDATE SET start_date=excluded.start_date,updated_at=excluded.updated_at`)
    .run(profileId,startDate,new Date().toISOString());
  else db.prepare("DELETE FROM stock_opportunity_start_dates WHERE profile_id=?").run(profileId);
  return {profileId,startDate};
}
export function saveFactorSettings(db: DatabaseSync, technologyId: string, a: unknown, x: unknown) {
  const values=validateOpportunitySettings(a,x); factorSchema(db);
  if(!db.prepare("SELECT 1 FROM technologies WHERE id=? AND watch_state='watched'").get(technologyId))throw new Error("请选择已观察的产业方向");
  const settings={technologyId,...values,updatedAt:new Date().toISOString()};
  db.exec("SAVEPOINT factor_settings");
  try {
    db.prepare("INSERT INTO stock_opportunity_settings VALUES(?,?) ON CONFLICT(technology_id) DO UPDATE SET payload_json=excluded.payload_json").run(technologyId,JSON.stringify(settings));
    db.prepare("INSERT INTO stock_opportunity_settings_history VALUES(?,?,?,?)").run(randomUUID(),technologyId,JSON.stringify(settings),settings.updatedAt);
    db.exec("RELEASE factor_settings");
  } catch(error) {db.exec("ROLLBACK TO factor_settings; RELEASE factor_settings");throw error;}
  return settings;
}
export function factorHistory(db: DatabaseSync) {
  factorSchema(db);
  return (db.prepare("SELECT payload_json FROM stock_opportunity_history ORDER BY created_at DESC").all() as {payload_json:string}[]).map(r=>JSON.parse(r.payload_json) as FactorRecord);
}
export function saveFactorRecord(db: DatabaseSync, record: FactorRecord) {
  factorSchema(db);
  db.exec("SAVEPOINT factor_result");
  try {
    db.prepare("INSERT INTO stock_opportunity_results VALUES(?,?,?) ON CONFLICT(profile_id,product) DO UPDATE SET payload_json=excluded.payload_json").run(record.profileId,record.product,JSON.stringify(record));
    db.prepare("INSERT INTO stock_opportunity_history VALUES(?,?,?,?)").run(randomUUID(),record.profileId,JSON.stringify(record),record.updatedAt);
    db.exec("RELEASE factor_result");
  } catch(error) {db.exec("ROLLBACK TO factor_result; RELEASE factor_result");throw error;}
}
