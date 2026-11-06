import type { DatabaseSync } from "node:sqlite";

export type StoredTelegraph = { id: string; category: string; title: string; content: string; url: string; publishedAt: string; level: "A" | "B" | null; subjects: { id: number; name: string }[] };
const day = (date: Date) => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const part = (name: string) => parts.find((item) => item.type === name)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
};
export const dayStart = (date = new Date()) => Math.floor(Date.parse(`${day(date)}T00:00:00+08:00`) / 1000);
export const retentionStart = (date = new Date()) => dayStart(new Date(date.getTime() - 6 * 86400_000));
export const dayLabel = day;
export function ensureTelegraphStore(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS cls_telegrams(
    category TEXT NOT NULL,id TEXT NOT NULL,published_at INTEGER NOT NULL,title TEXT NOT NULL,
    content TEXT NOT NULL,url TEXT NOT NULL,level TEXT,subjects_json TEXT NOT NULL,created_at TEXT NOT NULL,
    PRIMARY KEY(category,id));
    CREATE INDEX IF NOT EXISTS cls_telegrams_by_time ON cls_telegrams(published_at DESC);
    CREATE INDEX IF NOT EXISTS cls_telegrams_by_category_time ON cls_telegrams(category,published_at DESC);`);
}
export function pruneTelegraphs(db: DatabaseSync, now = new Date()) {
  ensureTelegraphStore(db);
  return db.prepare("DELETE FROM cls_telegrams WHERE published_at<?").run(retentionStart(now)).changes;
}
export function latestByCategory(db: DatabaseSync, now = new Date()) {
  ensureTelegraphStore(db);
  const floor = retentionStart(now);
  const rows = db.prepare("SELECT category,max(published_at) AS latest FROM cls_telegrams GROUP BY category").all() as { category: string; latest: number }[];
  const latest = Object.fromEntries(rows.map((row) => [row.category, Number(row.latest)]));
  return Object.fromEntries(["red", "announcement", "watch", "hk_us", "fund"].map((category) => [category, Math.max(floor, latest[category] || floor)]));
}
export function saveTelegraphs(db: DatabaseSync, items: StoredTelegraph[]) {
  ensureTelegraphStore(db);
  const insert = db.prepare(`INSERT INTO cls_telegrams(category,id,published_at,title,content,url,level,subjects_json,created_at)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(category,id) DO NOTHING`);
  let added = 0;
  db.exec("SAVEPOINT cls_telegram_save");
  try {
    for (const item of items) {
      const seconds = Math.floor(Date.parse(item.publishedAt) / 1000);
      if (!Number.isFinite(seconds) || !item.id || !item.title || !item.url) continue;
      added += insert.run(item.category, item.id, seconds, item.title, item.content, item.url, item.level, JSON.stringify(item.subjects), new Date().toISOString()).changes;
    }
    db.exec("RELEASE SAVEPOINT cls_telegram_save");
  } catch (error) { db.exec("ROLLBACK TO SAVEPOINT cls_telegram_save"); db.exec("RELEASE SAVEPOINT cls_telegram_save"); throw error; }
  return added;
}
function readRows(rows: Record<string, unknown>[]) {
  const map = new Map<string, Omit<StoredTelegraph, "category"> & { categories: string[] }>();
  for (const row of rows) {
    const id = String(row.id);
    const existing = map.get(id);
    if (existing) { existing.categories.push(String(row.category)); continue; }
    map.set(id, { id, title: String(row.title), content: String(row.content), url: String(row.url), publishedAt: new Date(Number(row.published_at) * 1000).toISOString(), level: row.level === "A" || row.level === "B" ? row.level : null,
      subjects: JSON.parse(String(row.subjects_json || "[]")), categories: [String(row.category)] });
  }
  return [...map.values()];
}
export function todayTelegraphs(db: DatabaseSync, now = new Date()) {
  ensureTelegraphStore(db);
  const rows = db.prepare("SELECT * FROM cls_telegrams WHERE published_at>=? ORDER BY published_at DESC").all(dayStart(now)) as Record<string, unknown>[];
  const items = readRows(rows);
  const counts = Object.fromEntries(["red", "announcement", "watch", "hk_us", "fund"].map((category) => [category, items.filter((item) => item.categories.includes(category)).length]));
  return { items, counts, date: day(now) };
}
export function searchTelegraphs(db: DatabaseSync, query: string, now = new Date()) {
  ensureTelegraphStore(db);
  const q = query.trim().slice(0, 100).toLocaleLowerCase();
  if (!q) return [];
  const rows = db.prepare("SELECT * FROM cls_telegrams WHERE published_at>=? AND (instr(lower(title),?)>0 OR instr(lower(content),?)>0 OR instr(lower(subjects_json),?)>0) ORDER BY published_at DESC LIMIT 500")
    .all(retentionStart(now), q, q, q) as Record<string, unknown>[];
  return readRows(rows);
}
