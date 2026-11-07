import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export type MarketNote = { id: string; date: string; kind: string; cycle: string; title: string; content: string; price: number | null; shares: number | null; tacticId: string | null; tacticName: string | null; createdAt: string; updatedAt: string };
const kinds = new Set(["随笔", "买入", "卖出"]);
const day = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

export function marketJournalSchema(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS market_journal_notes(
    id TEXT PRIMARY KEY, date TEXT NOT NULL, kind TEXT NOT NULL, cycle TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '', content TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    price REAL, shares INTEGER, tactic_id TEXT, tactic_name TEXT);
    CREATE INDEX IF NOT EXISTS market_journal_notes_date ON market_journal_notes(date);`);
  const columns = new Set((db.prepare("PRAGMA table_info(market_journal_notes)").all() as {name:string}[]).map(column=>column.name));
  if (!columns.has("price")) db.exec("ALTER TABLE market_journal_notes ADD COLUMN price REAL");
  if (!columns.has("shares")) db.exec("ALTER TABLE market_journal_notes ADD COLUMN shares INTEGER");
  if (!columns.has("tactic_id")) db.exec("ALTER TABLE market_journal_notes ADD COLUMN tactic_id TEXT");
  if (!columns.has("tactic_name")) db.exec("ALTER TABLE market_journal_notes ADD COLUMN tactic_name TEXT");
  db.prepare("UPDATE market_journal_notes SET kind='随笔' WHERE kind NOT IN ('随笔','买入','卖出')").run();
}

export function listMarketNotes(db: DatabaseSync): MarketNote[] {
  marketJournalSchema(db);
  return db.prepare(`SELECT id,date,kind,cycle,title,content,price,shares,tactic_id AS tacticId,tactic_name AS tacticName,created_at AS createdAt,updated_at AS updatedAt
    FROM market_journal_notes ORDER BY date,id`).all() as MarketNote[];
}

export function saveMarketNote(db: DatabaseSync, input: Partial<MarketNote>): MarketNote {
  marketJournalSchema(db);
  const date = String(input.date || "");
  if (!day(date)) throw new Error("请选择有效日期");
  const kind = String(input.kind || "随笔");
  if (!kinds.has(kind)) throw new Error("记录类型无效");
  const trade = kind === "买入" || kind === "卖出";
  const requestedTitle = String(input.title || "").trim();
  const cycle = String(input.cycle || "").trim().slice(0, 80);
  const content = String(input.content || "").trim();
  if ((!trade && !content) || content.length > 10000) throw new Error("内容需为 1 至 10000 字");
  const price = trade ? Number(input.price) : null;
  const shares = trade ? Number(input.shares) : null;
  const tacticId = trade ? String(input.tacticId || "").trim() || null : null;
  if (trade && !cycle) throw new Error("请输入股票名称或代码");
  if (trade && Array.from(cycle).length > 5 && !/^\d{6}$/.test(cycle)) throw new Error("股票名称最多 5 个字，代码应为 6 位");
  if (trade && (!Number.isFinite(price) || price! <= 0 || price! > 99999)) throw new Error("成交价格应在 0 至 99999 元之间");
  if (trade && (!Number.isSafeInteger(shares) || shares! <= 0 || shares! > 1e9)) throw new Error("请输入有效的股数");
  const title = (requestedTitle || (trade ? `${kind} ${cycle} ${shares}股` : "")).slice(0, 80);
  const id = input.id ? String(input.id) : randomUUID();
  const old = db.prepare("SELECT created_at AS createdAt,tactic_id AS tacticId,tactic_name AS tacticName FROM market_journal_notes WHERE id=?").get(id) as {createdAt:string;tacticId:string|null;tacticName:string|null}|undefined;
  if (input.id && !old) throw new Error("记录不存在");
  if (trade && !tacticId && !old) throw new Error("请选择战术或随意操作");
  let tacticName: string | null = null;
  if (tacticId === "spontaneous") tacticName = "随意操作";
  else if (tacticId) {
    const exists = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='tactics'").get();
    const tactic = exists ? db.prepare("SELECT name FROM tactics WHERE id=?").get(tacticId) as {name:string}|undefined : undefined;
    if (!tactic && tacticId !== old?.tacticId) throw new Error("所选战术不存在");
    tacticName = tactic?.name || old?.tacticName || null;
  }
  const updatedAt = new Date().toISOString();
  const note = { id, date, kind, cycle, title, content, price, shares, tacticId, tacticName, createdAt: old?.createdAt || updatedAt, updatedAt };
  db.prepare(`INSERT INTO market_journal_notes(id,date,kind,cycle,title,content,created_at,updated_at,price,shares,tactic_id,tactic_name) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
    date=excluded.date,kind=excluded.kind,cycle=excluded.cycle,title=excluded.title,
    content=excluded.content,price=excluded.price,shares=excluded.shares,tactic_id=excluded.tactic_id,tactic_name=excluded.tactic_name,updated_at=excluded.updated_at`).run(id,date,kind,cycle,title,content,note.createdAt,updatedAt,price,shares,tacticId,tacticName);
  return note;
}

export function deleteMarketNote(db: DatabaseSync, id: string) {
  marketJournalSchema(db);
  if (!db.prepare("DELETE FROM market_journal_notes WHERE id=?").run(id).changes) throw new Error("记录不存在");
}
