import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export const CALENDAR_SOURCE = "https://www.cls.cn/investkalendar";
const CALENDAR_API = "https://www.cls.cn/api/calendar/web/list";
type RawItem = Record<string, unknown>;
export type CalendarEvent = {
  id: string; date: string; time: string | null; title: string; kind: "event" | "economic" | "holiday";
  importance: number | null; country: string | null; firstSeenAt: string; lastSeenAt: string;
  changedAt: string | null; status: "upcoming" | "today" | "past"; sourceUrl: string;
};
type NormalizedEvent = Pick<CalendarEvent, "id" | "date" | "time" | "title" | "kind" | "importance" | "country">;

export function calendarRequestUrl() {
  const params = new URLSearchParams({ app: "CailianpressWeb", flag: "0", os: "web", sv: "8.4.6", type: "0" });
  const sha = createHash("sha1").update(params.toString()).digest("hex");
  params.set("sign", createHash("md5").update(sha).digest("hex"));
  return `${CALENDAR_API}?${params}`;
}

export function normalizeCalendarFeed(payload: unknown): NormalizedEvent[] {
  const body = payload as { code?: number; data?: { calendar_day?: unknown; items?: RawItem[] }[] };
  if (body?.code !== 200 || !Array.isArray(body.data)) throw new Error("财联社投资日历数据格式无效");
  const result = new Map<string, NormalizedEvent>();
  for (const day of body.data) {
    if (!Array.isArray(day.items)) continue;
    for (const item of day.items) {
      const id = String(item.id ?? "");
      const date = String(day.calendar_day ?? "");
      const title = String(item.title || (item.event as RawItem | null)?.title || (item.economic as RawItem | null)?.title || "").trim();
      if (!/^\d{1,15}$/.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !title) continue;
      const detail = (item.economic || item.event || item.holiday || {}) as RawItem;
      const timeValue = String(item.calendar_time ?? "").slice(11, 16);
      const importance = Number(detail.star);
      result.set(id, {
        id, date, title: title.slice(0, 500),
        time: /^\d{2}:\d{2}$/.test(timeValue) && timeValue !== "00:00" ? timeValue : null,
        kind: item.type === 1 ? "economic" : item.type === 3 ? "holiday" : "event",
        importance: Number.isInteger(importance) && importance >= 1 && importance <= 5 ? importance : null,
        country: typeof detail.country === "string" ? detail.country.slice(0, 80) : null,
      });
    }
  }
  return [...result.values()];
}

export function ensureCalendarStore(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS investment_calendar_events(
    id TEXT PRIMARY KEY,event_date TEXT NOT NULL,event_time TEXT,title TEXT NOT NULL,kind TEXT NOT NULL,
    importance INTEGER,country TEXT,first_seen_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,changed_at TEXT);
    CREATE INDEX IF NOT EXISTS investment_calendar_by_date ON investment_calendar_events(event_date,id);
    CREATE TABLE IF NOT EXISTS investment_calendar_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);`);
}

export function saveCalendarFeed(db: DatabaseSync, events: NormalizedEvent[], now = new Date()) {
  ensureCalendarStore(db);
  const stamp = now.toISOString();
  const find = db.prepare("SELECT event_date AS date,event_time AS time,title,kind,importance,country FROM investment_calendar_events WHERE id=?");
  const insert = db.prepare("INSERT INTO investment_calendar_events(id,event_date,event_time,title,kind,importance,country,first_seen_at,last_seen_at) VALUES(?,?,?,?,?,?,?,?,?)");
  const update = db.prepare("UPDATE investment_calendar_events SET event_date=?,event_time=?,title=?,kind=?,importance=?,country=?,last_seen_at=?,changed_at=CASE WHEN ? THEN ? ELSE changed_at END WHERE id=?");
  let added = 0, changed = 0;
  db.exec("SAVEPOINT calendar_sync");
  try {
    for (const event of events) {
      const previous = find.get(event.id) as Omit<NormalizedEvent, "id"> | undefined;
      if (!previous) {
        insert.run(event.id, event.date, event.time, event.title, event.kind, event.importance, event.country, stamp, stamp);
        added++;
      } else {
        const different = previous.date !== event.date || previous.time !== event.time || previous.title !== event.title || previous.kind !== event.kind || previous.importance !== event.importance || previous.country !== event.country;
        update.run(event.date, event.time, event.title, event.kind, event.importance, event.country, stamp, different ? 1 : 0, stamp, event.id);
        if (different) changed++;
      }
    }
    db.prepare("INSERT INTO investment_calendar_meta(key,value) VALUES('last_sync_at',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(stamp);
    db.exec("RELEASE SAVEPOINT calendar_sync");
  } catch (error) { db.exec("ROLLBACK TO SAVEPOINT calendar_sync"); db.exec("RELEASE SAVEPOINT calendar_sync"); throw error; }
  return { added, changed };
}

export function readCalendar(db: DatabaseSync, today: string) {
  ensureCalendarStore(db);
  const rows = db.prepare("SELECT id,event_date AS date,event_time AS time,title,kind,importance,country,first_seen_at AS firstSeenAt,last_seen_at AS lastSeenAt,changed_at AS changedAt FROM investment_calendar_events WHERE event_date>=date(?,'-90 days') ORDER BY event_date,event_time,id").all(today) as Omit<CalendarEvent, "status" | "sourceUrl">[];
  return rows.map(row => ({ ...row, status: row.date < today ? "past" as const : row.date === today ? "today" as const : "upcoming" as const, sourceUrl: CALENDAR_SOURCE }));
}

export function calendarLastSync(db: DatabaseSync) {
  ensureCalendarStore(db);
  return (db.prepare("SELECT value FROM investment_calendar_meta WHERE key='last_sync_at'").get() as {value:string} | undefined)?.value || null;
}
