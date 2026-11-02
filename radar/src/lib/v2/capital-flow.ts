import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export const capitalStatuses = ["已出资", "已退出", "承诺出资", "意向", "持仓推算", "估值变化"] as const;
export type CapitalStatus = typeof capitalStatuses[number];
export type CapitalEvent = { id:string; fund:string; fundType:string; country:string; region:string; assetClass:string; industry:string; target:string; status:CapitalStatus; amount:number|null; currency:string; eventDate:string|null; reportDate:string|null; disclosedDate:string; collectedDate:string; sourceUrl:string; sourceTitle:string; note:string; technologyId:string|null };
const value = (input:unknown, max=200) => String(input ?? "").trim().slice(0,max);
export function capitalFlowSchema(db:DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS capital_events (
    id TEXT PRIMARY KEY, fund TEXT NOT NULL, fund_type TEXT NOT NULL DEFAULT '', country TEXT NOT NULL DEFAULT '',
    region TEXT NOT NULL DEFAULT '', asset_class TEXT NOT NULL DEFAULT '', industry TEXT NOT NULL DEFAULT '',
    target TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, amount REAL, currency TEXT NOT NULL DEFAULT '',
    event_date TEXT, report_date TEXT, disclosed_date TEXT NOT NULL, collected_date TEXT NOT NULL,
    source_url TEXT NOT NULL, source_title TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
    technology_id TEXT REFERENCES technologies(id) ON DELETE SET NULL);
    CREATE INDEX IF NOT EXISTS capital_events_date ON capital_events(disclosed_date DESC);`);
}
export function listCapitalEvents(db:DatabaseSync):CapitalEvent[] {
  capitalFlowSchema(db);
  return db.prepare(`SELECT id,fund,fund_type AS fundType,country,region,asset_class AS assetClass,industry,target,status,amount,currency,event_date AS eventDate,report_date AS reportDate,disclosed_date AS disclosedDate,collected_date AS collectedDate,source_url AS sourceUrl,source_title AS sourceTitle,note,technology_id AS technologyId FROM capital_events ORDER BY disclosed_date DESC,id DESC`).all() as CapitalEvent[];
}
export function saveCapitalEvent(db:DatabaseSync, input:Record<string,unknown>, officialExtracted=false) {
  capitalFlowSchema(db);
  const fund=value(input.fund), status=value(input.status) as CapitalStatus, sourceUrl=value(input.sourceUrl,2000), disclosedDate=value(input.disclosedDate,10);
  if (!fund || !capitalStatuses.includes(status) || !/^https?:\/\/[^\s]+$/i.test(sourceUrl) || !/^\d{4}-\d{2}-\d{2}$/.test(disclosedDate)) throw new Error("请填写基金、有效状态、披露日期和来源链接");
  const rawAmount=input.amount;
  const amount=rawAmount===null || rawAmount==="" || rawAmount===undefined ? null : Number(rawAmount);
  const currency=value(input.currency,12).toUpperCase();
  if (amount!==null && (!Number.isFinite(amount) || amount<0 || !currency)) throw new Error("金额必须为非负数，且须注明原币种");
  const requestedId=value(input.id,80);
  if (!officialExtracted && requestedId.startsWith("official:")) throw new Error("官方采集记录不能通过人工接口修改");
  const id=requestedId || randomUUID();
  const technologyId=value(input.technologyId,80) || null;
  if (technologyId && !db.prepare("SELECT 1 FROM technologies WHERE id=?").get(technologyId)) throw new Error("关联产业不存在");
  const data=[id,fund,value(input.fundType),value(input.country),value(input.region),value(input.assetClass),value(input.industry),value(input.target),status,amount,currency,value(input.eventDate,10)||null,value(input.reportDate,10)||null,disclosedDate,new Date().toISOString(),sourceUrl,value(input.sourceTitle,300),value(input.note,2000),technologyId];
  db.prepare(`INSERT INTO capital_events(id,fund,fund_type,country,region,asset_class,industry,target,status,amount,currency,event_date,report_date,disclosed_date,collected_date,source_url,source_title,note,technology_id)
    VALUES(${Array(19).fill("?").join(",")}) ON CONFLICT(id) DO UPDATE SET fund=excluded.fund,fund_type=excluded.fund_type,country=excluded.country,region=excluded.region,asset_class=excluded.asset_class,industry=excluded.industry,target=excluded.target,status=excluded.status,amount=excluded.amount,currency=excluded.currency,event_date=excluded.event_date,report_date=excluded.report_date,disclosed_date=excluded.disclosed_date,collected_date=excluded.collected_date,source_url=excluded.source_url,source_title=excluded.source_title,note=excluded.note,technology_id=excluded.technology_id`).run(...data);
  return id;
}
