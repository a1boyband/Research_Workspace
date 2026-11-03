import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export type Condition = { id: string; kind: "hard" | "soft" | "veto"; text: string; source: string };
export type Tactic = { id:string; name:string; category:string; status:string; version:number; original:string; environment:string; risk:string; positionRule:string; conditions:Condition[]; createdAt:string; updatedAt:string };
const categories = new Set(["买入","持仓","卖出","风控"]);
const statuses = new Set(["草稿","启用","停用"]);

export function playbookSchema(db:DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS tactics(id TEXT PRIMARY KEY,name TEXT NOT NULL,category TEXT NOT NULL,status TEXT NOT NULL,version INTEGER NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tactic_versions(tactic_id TEXT NOT NULL REFERENCES tactics(id) ON DELETE CASCADE,version INTEGER NOT NULL,payload_json TEXT NOT NULL,confirmed_at TEXT,created_at TEXT NOT NULL,PRIMARY KEY(tactic_id,version));
    CREATE TABLE IF NOT EXISTS tactic_evaluations(id TEXT PRIMARY KEY,tactic_id TEXT NOT NULL REFERENCES tactics(id),version INTEGER NOT NULL,target TEXT NOT NULL,as_of TEXT NOT NULL,results_json TEXT NOT NULL,conclusion TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tactic_trade_links(tactic_id TEXT NOT NULL REFERENCES tactics(id) ON DELETE CASCADE,note_id TEXT NOT NULL REFERENCES market_journal_notes(id) ON DELETE CASCADE,review TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,PRIMARY KEY(tactic_id,note_id));
    CREATE INDEX IF NOT EXISTS tactic_evaluations_target ON tactic_evaluations(target,created_at);`);
}
const parse = (value:string) => JSON.parse(value) as Omit<Tactic,"id"|"name"|"category"|"status"|"version"|"createdAt"|"updatedAt">;
export function listTactics(db:DatabaseSync):Tactic[] {
  playbookSchema(db);
  return (db.prepare(`SELECT t.*,v.payload_json FROM tactics t JOIN tactic_versions v ON v.tactic_id=t.id AND v.version=t.version ORDER BY t.updated_at DESC`).all() as Record<string,unknown>[]).map(row=>({
    ...parse(String(row.payload_json)),id:String(row.id),name:String(row.name),category:String(row.category),status:String(row.status),version:Number(row.version),createdAt:String(row.created_at),updatedAt:String(row.updated_at),
  }));
}
export function saveTactic(db:DatabaseSync,input:Partial<Tactic>):Tactic {
  playbookSchema(db);
  const name=String(input.name||"").trim().slice(0,100), original=String(input.original||"").trim();
  const category=String(input.category||"买入"), status=String(input.status||"草稿");
  if(!categories.has(category)||!statuses.has(status)) throw new Error("分类或状态无效");
  if(!name) throw new Error("请填写战术名称");
  if(original.length>20000) throw new Error("原始描述不能超过 20000 字");
  if(status!=="草稿" && !original) throw new Error("启用或停用战术前，请填写原始描述");
  const id=input.id?String(input.id):randomUUID();
  const old=db.prepare("SELECT version,created_at FROM tactics WHERE id=?").get(id) as {version:number;created_at:string}|undefined;
  if(input.id&&!old) throw new Error("战术不存在");
  const now=new Date().toISOString(),version=(old?.version||0)+1;
  const payload={original,environment:String(input.environment||"").slice(0,1000),risk:String(input.risk||"").slice(0,1000),positionRule:String(input.positionRule||"").slice(0,1000),conditions:[] as Condition[]};
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("INSERT INTO tactics(id,name,category,status,version,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,category=excluded.category,status=excluded.status,version=excluded.version,updated_at=excluded.updated_at").run(id,name,category,status,version,old?.created_at||now,now);
    db.prepare("INSERT INTO tactic_versions(tactic_id,version,payload_json,confirmed_at,created_at) VALUES(?,?,?,?,?)").run(id,version,JSON.stringify(payload),status==="启用"?now:null,now);
    db.exec("COMMIT");
  } catch(error) {db.exec("ROLLBACK");throw error;}
  return {id,name,category,status,version,createdAt:old?.created_at||now,updatedAt:now,...payload};
}
export function deleteTactic(db:DatabaseSync,id:string) {
  playbookSchema(db);
  if(!id || !db.prepare("SELECT id FROM tactics WHERE id=?").get(id)) throw new Error("战术不存在");
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("DELETE FROM tactic_trade_links WHERE tactic_id=?").run(id);
    db.prepare("DELETE FROM tactic_evaluations WHERE tactic_id=?").run(id);
    db.prepare("DELETE FROM tactic_versions WHERE tactic_id=?").run(id);
    db.prepare("DELETE FROM tactics WHERE id=?").run(id);
    db.exec("COMMIT");
  } catch(error) {db.exec("ROLLBACK");throw error;}
}
export type Result = {conditionId:string; state:"met"|"unmet"|"unknown"; evidence:string};
export function evaluateTactic(db:DatabaseSync,input:{tacticId:string;target:string;asOf:string;results:Result[]}) {
  const tactic=listTactics(db).find(t=>t.id===input.tacticId);
  if(!tactic||tactic.status!=="启用") throw new Error("请选择已启用战术");
  if(!tactic.conditions.length) throw new Error("该战术没有可核验的条件，不能生成条件结论");
  const target=String(input.target||"").trim().slice(0,100),asOf=String(input.asOf||"");
  if(!target||!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error("请填写分析对象和日期");
  const results=tactic.conditions.map(c=>{const r=input.results?.find(x=>x.conditionId===c.id);return {conditionId:c.id,state:r?.state==="met"||r?.state==="unmet"?r.state:"unknown",evidence:String(r?.evidence||"").slice(0,1000)};});
  if(results.some(r=>r.state!=="unknown"&&!r.evidence.trim())) throw new Error("已核验条件必须填写依据");
  const state=(c:Condition)=>results.find(r=>r.conditionId===c.id)!.state;
  const conclusion=tactic.conditions.some(c=>c.kind==="veto"&&state(c)==="met")?"否决":tactic.conditions.some(c=>c.kind!=="veto"&&state(c)==="unmet")?"不满足":tactic.conditions.some(c=>state(c)==="unknown")?"待核验":"条件满足";
  const item={id:randomUUID(),tacticId:tactic.id,version:tactic.version,target,asOf,results,conclusion,createdAt:new Date().toISOString()};
  db.prepare("INSERT INTO tactic_evaluations VALUES(?,?,?,?,?,?,?,?)").run(item.id,item.tacticId,item.version,item.target,item.asOf,JSON.stringify(results),conclusion,item.createdAt);
  return item;
}
export function listEvaluations(db:DatabaseSync) {
  playbookSchema(db);
  return (db.prepare("SELECT * FROM tactic_evaluations ORDER BY created_at DESC LIMIT 200").all() as Record<string,unknown>[]).map(r=>({id:r.id,tacticId:r.tactic_id,version:r.version,target:r.target,asOf:r.as_of,results:JSON.parse(String(r.results_json)),conclusion:r.conclusion,createdAt:r.created_at}));
}
export function linkTrade(db:DatabaseSync,input:{tacticId:string;noteId:string;review:string}) {
  playbookSchema(db);
  if(!listTactics(db).some(t=>t.id===input.tacticId)) throw new Error("战术不存在");
  if(!db.prepare("SELECT id FROM market_journal_notes WHERE id=? AND kind IN ('买入','卖出')").get(input.noteId)) throw new Error("交易手记不存在");
  db.prepare("INSERT INTO tactic_trade_links VALUES(?,?,?,?) ON CONFLICT(tactic_id,note_id) DO UPDATE SET review=excluded.review").run(input.tacticId,input.noteId,String(input.review||"").slice(0,3000),new Date().toISOString());
}
export function listTradeLinks(db:DatabaseSync) {
  playbookSchema(db);
  return db.prepare("SELECT l.tactic_id AS tacticId,l.note_id AS noteId,l.review,n.date,n.kind,n.cycle,n.title,n.content FROM tactic_trade_links l JOIN market_journal_notes n ON n.id=l.note_id ORDER BY n.date DESC").all();
}
