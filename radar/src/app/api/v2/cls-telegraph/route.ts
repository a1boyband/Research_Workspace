import { checkAccess } from "@/lib/server/access";
import { localRssHubUrl, readLocalRssHubFeed } from "@/lib/server/local-rsshub";
import { getStore } from "@/lib/v2/store";
import { dayLabel, latestByCategory, pruneTelegraphs, saveTelegraphs, searchTelegraphs, todayTelegraphs, type StoredTelegraph } from "@/lib/v2/cls-telegraph-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type FeedItem = Record<string, unknown>;
type Feed = { categories: Record<string, { items: FeedItem[]; complete: boolean }>; errors: Record<string, string> };
let pendingSync: Promise<{ errors: Record<string, string>; complete: boolean; added: number }> | null = null;
const value = (input: unknown) => String(input ?? "");
const plain = (input: unknown) => value(input).replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const link = (input: unknown) => {
  try { const url = new URL(value(input)); return ["https:", "http:"].includes(url.protocol) ? url.toString() : ""; }
  catch { return ""; }
};
function normalize(item: FeedItem, category: string): StoredTelegraph | null {
  const content = plain(item.content).slice(0, 10000);
  const title = (plain(item.title) || content).slice(0, 300);
  const url = link(item.shareurl);
  const seconds = Number(item.ctime);
  if (!title || !url || !Number.isFinite(seconds)) return null;
  const level = value(item.level).toUpperCase();
  const subjects = (Array.isArray(item.subjects) ? item.subjects : []).map((raw) => {
    const row = raw as FeedItem;
    const id = Number(row.subject_id);
    const name = plain(row.subject_name).slice(0, 80);
    return Number.isSafeInteger(id) && id > 0 && name ? { id, name } : null;
  }).filter((subject): subject is { id: number; name: string } => subject !== null)
    .filter((subject, index, all) => all.findIndex((entry) => entry.id === subject.id) === index);
  return { id: value(item.id || url), category, title, content, url, publishedAt: new Date(seconds * 1000).toISOString(), level: level === "A" || level === "B" ? level : null, subjects };
}
async function sync() {
  const db = getStore();
  const now = new Date();
  pruneTelegraphs(db, now);
  const cursors = latestByCategory(db, now);
  const route = `/cls/telegraph/incremental?${new URLSearchParams(Object.entries(cursors).map(([key, stamp]) => [key, String(stamp)])).toString()}`;
  const raw = await readLocalRssHubFeed(localRssHubUrl(route), 180000, 12_000_000);
  const feed = JSON.parse(raw) as Feed;
  if (!feed.categories || typeof feed.categories !== "object") throw new Error("增量电报数据格式无效");
  const items: StoredTelegraph[] = [];
  for (const [category, group] of Object.entries(feed.categories)) {
    if (!["red", "announcement", "watch", "hk_us", "fund"].includes(category)) continue;
    if (!Array.isArray(group.items)) continue;
    for (const rawItem of group.items) {
      const item = normalize(rawItem, category);
      if (item) items.push(item);
    }
  }
  const added = saveTelegraphs(db, items);
  pruneTelegraphs(db, now);
  const errors = { ...(feed.errors || {}) };
  for (const [category, group] of Object.entries(feed.categories)) if (!group.complete) errors[category] = "达到分页上限，数据尚未完整";
  return { errors, complete: Object.values(feed.categories).every((group) => group.complete) && !Object.keys(errors).length, added };
}
export async function GET(request: Request) {
  try {
    checkAccess(request);
    const db = getStore();
    pruneTelegraphs(db);
    const url = new URL(request.url);
    if (url.searchParams.get("mode") === "search") {
      return Response.json({ items: searchTelegraphs(db, url.searchParams.get("q") || "") }, { headers: { "Cache-Control": "private, no-store" } });
    }
    if (!pendingSync) pendingSync = sync().finally(() => { pendingSync = null; });
    let state: { errors: Record<string, string>; complete: boolean; added: number };
    try { state = await pendingSync; }
    catch (error) { state = { errors: { sync: error instanceof Error ? error.message : "增量采集失败" }, complete: false, added: 0 }; }
    const today = todayTelegraphs(db);
    return Response.json({ ...today, complete: state.complete, errors: state.errors, added: state.added, fetchedAt: new Date().toISOString(), archiveSince: dayLabel(new Date((Date.now() - 6 * 86400_000))) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "电报暂不可用" }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
}
