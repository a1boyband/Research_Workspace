import type { DatabaseSync } from "node:sqlite";

export type StoredTelegraph = { id: string; category: string; title: string; content: string; url: string; publishedAt: string; level: "A" | "B" | null; subjects: { id: number; name: string }[]; images?: string[] };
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
    CREATE INDEX IF NOT EXISTS cls_telegrams_by_category_time ON cls_telegrams(category,published_at DESC);
    CREATE TABLE IF NOT EXISTS cls_telegram_images(id TEXT NOT NULL,image_index INTEGER NOT NULL,content_type TEXT NOT NULL,data BLOB NOT NULL,PRIMARY KEY(id,image_index));`);
  const columns = new Set((db.prepare("PRAGMA table_info(cls_telegrams)").all() as { name: string }[]).map(row => row.name));
  if (!columns.has("images_json")) db.exec("ALTER TABLE cls_telegrams ADD COLUMN images_json TEXT NOT NULL DEFAULT '[]'");
  if (!columns.has("source_checked_at")) db.exec("ALTER TABLE cls_telegrams ADD COLUMN source_checked_at INTEGER NOT NULL DEFAULT 0");
  if (!columns.has("is_favorite")) db.exec("ALTER TABLE cls_telegrams ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0");
}
export function detailStatus(db: DatabaseSync, id: string) {
  ensureTelegraphStore(db);
  return db.prepare("SELECT max(source_checked_at) AS checkedAt,count(*) AS copies FROM cls_telegrams WHERE id=?").get(id) as { checkedAt: number; copies: number };
}
export function updateTelegraphDetail(db: DatabaseSync, id: string, detail: { title: string; content: string; images: string[] }) {
  ensureTelegraphStore(db);
  db.prepare("UPDATE cls_telegrams SET title=?,content=?,images_json=?,source_checked_at=? WHERE id=?").run(detail.title, detail.content, JSON.stringify(detail.images), Date.now(), id);
}
export function pruneTelegraphs(db: DatabaseSync, now = new Date()) {
  ensureTelegraphStore(db);
  db.exec("SAVEPOINT cls_telegram_prune");
  try {
    const removed = db.prepare("DELETE FROM cls_telegrams WHERE published_at<? AND is_favorite=0").run(retentionStart(now)).changes;
    db.exec("DELETE FROM cls_telegram_images WHERE id NOT IN (SELECT DISTINCT id FROM cls_telegrams)");
    db.exec("RELEASE SAVEPOINT cls_telegram_prune");
    return removed;
  } catch (error) { db.exec("ROLLBACK TO SAVEPOINT cls_telegram_prune"); db.exec("RELEASE SAVEPOINT cls_telegram_prune"); throw error; }
}
export function favoriteTelegraphs(db: DatabaseSync) {
  ensureTelegraphStore(db);
  return readRows(db.prepare("SELECT * FROM cls_telegrams WHERE is_favorite=1 ORDER BY published_at DESC").all() as Record<string, unknown>[]);
}
export function setTelegraphFavorite(db: DatabaseSync, id: string, favorite: boolean, now = new Date()) {
  ensureTelegraphStore(db);
  db.exec("SAVEPOINT cls_favorite");
  try {
    const changed = db.prepare("UPDATE cls_telegrams SET is_favorite=? WHERE id=?").run(favorite ? 1 : 0, id).changes;
    if (!changed) throw new Error("电报不存在或已过期");
    if (!favorite) pruneTelegraphs(db, now);
    db.exec("RELEASE SAVEPOINT cls_favorite");
    return favoriteTelegraphs(db);
  } catch (error) { db.exec("ROLLBACK TO SAVEPOINT cls_favorite"); db.exec("RELEASE SAVEPOINT cls_favorite"); throw error; }
}
export function saveTelegraphImage(db: DatabaseSync, id: string, index: number, contentType: string, bytes: Uint8Array) {
  ensureTelegraphStore(db);
  db.prepare("INSERT INTO cls_telegram_images(id,image_index,content_type,data) VALUES(?,?,?,?) ON CONFLICT(id,image_index) DO UPDATE SET content_type=excluded.content_type,data=excluded.data").run(id, index, contentType, bytes);
}
export function telegraphImage(db: DatabaseSync, id: string, index: number) {
  ensureTelegraphStore(db);
  return db.prepare("SELECT content_type AS contentType,data FROM cls_telegram_images WHERE id=? AND image_index=?").get(id, index) as { contentType: string; data: Uint8Array } | undefined;
}
export function latestByCategory(db: DatabaseSync, now = new Date()) {
  ensureTelegraphStore(db);
  const floor = retentionStart(now);
  const rows = db.prepare("SELECT category,max(published_at) AS latest FROM cls_telegrams GROUP BY category").all() as { category: string; latest: number }[];
  const latest = Object.fromEntries(rows.map((row) => [row.category, Number(row.latest)]));
  return Object.fromEntries(["red", "watch", "hk_us", "announcement", "fund"].map((category) => [category, Math.max(floor, latest[category] || floor)]));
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
      added += Number(insert.run(item.category, item.id, seconds, item.title, item.content, item.url, item.level, JSON.stringify(item.subjects), new Date().toISOString()).changes);
    }
    db.exec("RELEASE SAVEPOINT cls_telegram_save");
  } catch (error) { db.exec("ROLLBACK TO SAVEPOINT cls_telegram_save"); db.exec("RELEASE SAVEPOINT cls_telegram_save"); throw error; }
  return added;
}
function readRows(rows: Record<string, unknown>[]) {
  const priority = ["red", "watch", "hk_us", "announcement", "fund"];
  const map = new Map<string, Omit<StoredTelegraph, "category"> & { categories: string[] }>();
  for (const row of rows.sort((a, b) => priority.indexOf(String(a.category)) - priority.indexOf(String(b.category)))) {
    const id = String(row.id);
    if (map.has(id)) continue;
    map.set(id, { id, title: String(row.title), content: String(row.content), url: String(row.url), publishedAt: new Date(Number(row.published_at) * 1000).toISOString(), level: row.level === "A" || row.level === "B" ? row.level : null, images: JSON.parse(String(row.images_json || "[]")),
      subjects: JSON.parse(String(row.subjects_json || "[]")), categories: [String(row.category)] });
  }
  return [...map.values()].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}
export function telegraphById(db: DatabaseSync, id: string) {
  ensureTelegraphStore(db);
  return readRows(db.prepare("SELECT * FROM cls_telegrams WHERE id=? ORDER BY published_at DESC").all(id) as Record<string, unknown>[])[0] || null;
}
export function dateTelegraphs(db: DatabaseSync, date: string, now = new Date()) {
  ensureTelegraphStore(db);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00+08:00`)) || day(new Date(`${date}T00:00:00+08:00`)) !== date || date < day(new Date(retentionStart(now) * 1000)) || date > day(now)) throw new Error("日期不在近7天范围内");
  const start = Math.floor(Date.parse(`${date}T00:00:00+08:00`) / 1000);
  const rows = db.prepare("SELECT * FROM cls_telegrams WHERE published_at>=? AND published_at<? ORDER BY published_at DESC").all(start, start + 86400) as Record<string, unknown>[];
  const items = readRows(rows);
  const counts = Object.fromEntries(["red", "watch", "hk_us", "announcement", "fund"].map((category) => [category, items.filter((item) => item.categories.includes(category)).length]));
  return { items, counts, date };
}
export function todayTelegraphs(db: DatabaseSync, now = new Date()) { return dateTelegraphs(db, day(now), now); }
export function searchTelegraphs(db: DatabaseSync, query: string, now = new Date()) {
  ensureTelegraphStore(db);
  const q = query.trim().slice(0, 100).toLocaleLowerCase();
  if (!q) return [];
  const rows = db.prepare(`SELECT * FROM cls_telegrams WHERE published_at>=? AND id IN (
    SELECT id FROM cls_telegrams WHERE published_at>=? AND (instr(lower(title),?)>0 OR instr(lower(content),?)>0 OR instr(lower(subjects_json),?)>0)
  ) ORDER BY published_at DESC`)
    .all(retentionStart(now), retentionStart(now), q, q, q) as Record<string, unknown>[];
  return readRows(rows);
}
