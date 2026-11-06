import type { DatabaseSync } from "node:sqlite";

export type RotationDay = { date: string; close: number | null; netFlow: number | null; turnover: number | null };

export function rotationHistorySchema(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS industry_rotation_days (
    index_code TEXT NOT NULL, trade_date TEXT NOT NULL,
    close REAL NOT NULL, net_flow REAL NOT NULL, turnover REAL NOT NULL,
    fetched_at TEXT NOT NULL, source TEXT NOT NULL,
    PRIMARY KEY(index_code, trade_date));
    CREATE INDEX IF NOT EXISTS industry_rotation_days_date ON industry_rotation_days(trade_date);`);
}

/** Keep only complete, dated observations; a failed refresh never erases history. */
export function saveRotationDays(db: DatabaseSync, code: string, points: RotationDay[], now = new Date()) {
  rotationHistorySchema(db);
  if (!/^BK\d{4}$/.test(code)) throw new Error("产业指数代码无效");
  const write = db.prepare(`INSERT INTO industry_rotation_days
    (index_code,trade_date,close,net_flow,turnover,fetched_at,source)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(index_code,trade_date) DO UPDATE SET
    close=excluded.close,net_flow=excluded.net_flow,turnover=excluded.turnover,
    fetched_at=excluded.fetched_at,source=excluded.source`);
  const stamp = now.toISOString();
  db.exec("SAVEPOINT save_rotation_days");
  try {
    for (const point of points) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(point.date) ||
        point.close === null || !Number.isFinite(point.close) || point.close <= 0 ||
        point.netFlow === null || !Number.isFinite(point.netFlow) ||
        point.turnover === null || !Number.isFinite(point.turnover) || point.turnover <= 0) continue;
      write.run(code, point.date, point.close, point.netFlow, point.turnover, stamp, "eastmoney-board-daily");
    }
    db.exec("RELEASE save_rotation_days");
  } catch (error) {
    db.exec("ROLLBACK TO save_rotation_days; RELEASE save_rotation_days");
    throw error;
  }
}

export function loadRotationDays(db: DatabaseSync, code: string): RotationDay[] {
  rotationHistorySchema(db);
  if (!/^BK\d{4}$/.test(code)) throw new Error("产业指数代码无效");
  return db.prepare(`SELECT trade_date AS date,close,net_flow AS netFlow,turnover
    FROM industry_rotation_days WHERE index_code=? ORDER BY trade_date`).all(code) as RotationDay[];
}

export function mergeRotationDays(live: RotationDay[], stored: RotationDay[]): RotationDay[] {
  const byDate = new Map(stored.map(point => [point.date, point]));
  for (const point of live) {
    const old = byDate.get(point.date);
    byDate.set(point.date, old ? {
      date: point.date,
      close: point.close ?? old.close,
      netFlow: point.netFlow ?? old.netFlow,
      turnover: point.turnover ?? old.turnover,
    } : point);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}
