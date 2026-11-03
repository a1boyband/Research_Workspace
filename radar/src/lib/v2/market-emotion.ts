import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

export type EmotionDay = { date: string; limitUp: number; limitDown: number; failedLimit: number; chained: number; maxStreak: number | null; collectedAt: string; source: string };
export type EmotionStock = { date: string; code: string; name: string; status: string; streak: number | null; firstLimitAt: string | null; lastLimitAt: string | null; reason: string | null };
export type EmotionJob = { id: string; date: string; status: "queued" | "running" | "success" | "error"; error: string | null; createdAt: string; updatedAt: string };

export function marketEmotionTargetDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const value = (type: string) => parts.find(part => part.type === type)?.value || "";
  let date = `${value("year")}-${value("month")}-${value("day")}`;
  if (`${value("hour")}:${value("minute")}` < "15:30") date = new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  while ([0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay()))
    date = new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  return date;
}

export type EmotionTemperature = "hot" | "ice" | "neutral";
export function emotionTemperature(day: Pick<EmotionDay,"limitUp"|"limitDown"|"failedLimit"|"maxStreak">): EmotionTemperature {
  if (day.limitUp <= 30 || day.limitDown >= day.limitUp) return "ice";
  if (day.limitUp >= 60 && day.limitUp >= day.limitDown * 2 && day.failedLimit <= day.limitUp * 0.5 && (day.maxStreak || 0) >= 4) return "hot";
  return "neutral";
}

export function marketEmotionSchema(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS market_emotion_days (
    date TEXT PRIMARY KEY, limit_up INTEGER NOT NULL, limit_down INTEGER NOT NULL,
    failed_limit INTEGER NOT NULL, chained INTEGER NOT NULL, collected_at TEXT NOT NULL, source TEXT NOT NULL,
    max_streak INTEGER);
    CREATE TABLE IF NOT EXISTS market_emotion_stocks (
    date TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL,
    streak INTEGER, first_limit_at TEXT, last_limit_at TEXT, reason TEXT,
    PRIMARY KEY(date,code,status));
    CREATE INDEX IF NOT EXISTS market_emotion_stocks_date ON market_emotion_stocks(date);
    CREATE TABLE IF NOT EXISTS market_emotion_jobs (
      id TEXT PRIMARY KEY, date TEXT NOT NULL, status TEXT NOT NULL,
      error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);`);
  const columns = new Set((db.prepare("PRAGMA table_info(market_emotion_days)").all() as {name:string}[]).map(row=>row.name));
  if (!columns.has("max_streak")) db.exec("ALTER TABLE market_emotion_days ADD COLUMN max_streak INTEGER");
}

export function latestMarketEmotionJob(db: DatabaseSync): EmotionJob | null {
  marketEmotionSchema(db);
  return (db.prepare(`SELECT id,date,status,error,created_at AS createdAt,updated_at AS updatedAt
    FROM market_emotion_jobs ORDER BY created_at DESC LIMIT 1`).get() as EmotionJob | undefined) || null;
}

export function startMarketEmotionJob(db: DatabaseSync, launch: (job: EmotionJob) => void, manual = false, now = new Date()) {
  marketEmotionSchema(db);
  const date = marketEmotionTargetDate(now);
  const stamp = now.toISOString();
  db.exec("BEGIN IMMEDIATE");
  let result: { job: EmotionJob | null; current: boolean; targetDate: string };
  let launchJob: EmotionJob | null = null;
  try {
    db.prepare("UPDATE market_emotion_jobs SET status='error',error='采集任务超时或服务中断',updated_at=? WHERE status IN ('queued','running') AND created_at<?")
      .run(stamp, new Date(now.getTime() - 20 * 60_000).toISOString());
    const active = db.prepare(`SELECT id,date,status,error,created_at AS createdAt,updated_at AS updatedAt
      FROM market_emotion_jobs WHERE status IN ('queued','running') ORDER BY created_at DESC LIMIT 1`).get() as EmotionJob | undefined;
    const chinaToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    const current = Boolean(db.prepare("SELECT 1 FROM market_emotion_days WHERE date=? OR date(collected_at,'+8 hours')=? LIMIT 1")
      .get(date, chinaToday));
    const last = latestMarketEmotionJob(db);
    if (!active && !current && (manual || last?.date !== date || last.status !== "error")) {
      launchJob = { id: randomUUID(), date, status: "queued", error: null, createdAt: stamp, updatedAt: stamp };
      db.prepare("INSERT INTO market_emotion_jobs(id,date,status,error,created_at,updated_at) VALUES(?,?,?,NULL,?,?)")
        .run(launchJob.id, date, "queued", stamp, stamp);
    }
    result = { job: launchJob || active || last, current, targetDate: date };
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
  if (launchJob) {
    try { launch(launchJob); }
    catch (error) {
      db.prepare("UPDATE market_emotion_jobs SET status='error',error=?,updated_at=? WHERE id=?")
        .run(error instanceof Error ? error.message : String(error), new Date().toISOString(), launchJob.id);
      result.job = latestMarketEmotionJob(db);
    }
  }
  return result;
}

export function listMarketEmotion(db: DatabaseSync, date?: string) {
  marketEmotionSchema(db);
  const days = db.prepare(`SELECT date,limit_up AS limitUp,limit_down AS limitDown,
    failed_limit AS failedLimit,chained,max_streak AS maxStreak,collected_at AS collectedAt,source
    FROM market_emotion_days ORDER BY date DESC LIMIT 250`).all() as EmotionDay[];
  const stocks = db.prepare(`SELECT date,code,name,status,streak,first_limit_at AS firstLimitAt,
    last_limit_at AS lastLimitAt,reason FROM market_emotion_stocks
    WHERE date=? ORDER BY status,streak DESC,code`).all(date || days[0]?.date || "") as EmotionStock[];
  return { days, stocks };
}
