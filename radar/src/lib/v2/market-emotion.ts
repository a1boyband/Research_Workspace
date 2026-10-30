import type { DatabaseSync } from "node:sqlite";

export type EmotionDay = { date: string; limitUp: number; limitDown: number; failedLimit: number; chained: number; maxStreak: number | null; collectedAt: string; source: string };
export type EmotionStock = { date: string; code: string; name: string; status: string; streak: number | null; firstLimitAt: string | null; lastLimitAt: string | null; reason: string | null };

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
    CREATE INDEX IF NOT EXISTS market_emotion_stocks_date ON market_emotion_stocks(date);`);
  const columns = new Set((db.prepare("PRAGMA table_info(market_emotion_days)").all() as {name:string}[]).map(row=>row.name));
  if (!columns.has("max_streak")) db.exec("ALTER TABLE market_emotion_days ADD COLUMN max_streak INTEGER");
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
