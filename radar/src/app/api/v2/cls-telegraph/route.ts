import { checkAccess } from "@/lib/server/access";
import { directFetch } from "@/lib/server/direct-fetch";
import { localRssHubUrl, readLocalRssHubFeed } from "@/lib/server/local-rsshub";
import { getStore } from "@/lib/v2/store";
import { addTelegraphToInformation } from "@/lib/v2/cls-telegraph-actions";
import { dateTelegraphs, dayLabel, detailStatus, favoriteTelegraphs, latestByCategory, pruneTelegraphs, saveTelegraphImage, saveTelegraphs, searchTelegraphs, setTelegraphFavorite, telegraphById, telegraphImage, todayTelegraphs, updateTelegraphDetail, type StoredTelegraph } from "@/lib/v2/cls-telegraph-store";
import { parseClsTelegraphDetail } from "@/lib/v2/cls-telegraph-detail";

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
    if (url.searchParams.get("mode") === "favorites") return Response.json({ items: favoriteTelegraphs(db) }, { headers: { "Cache-Control": "private, no-store" } });
    if (url.searchParams.get("mode") === "image") {
      const id = url.searchParams.get("id") || "";
      const index = Number(url.searchParams.get("index"));
      if (!/^\d{1,12}$/.test(id) || !Number.isSafeInteger(index) || index < 0 || index > 9 || !telegraphById(db, id)) throw new Error("电报图片无效");
      const image = telegraphImage(db, id, index);
      if (!image) throw new Error("电报图片尚未缓存");
      return new Response(new Uint8Array(image.data), { headers: { "Content-Type": image.contentType, "Cache-Control": "private, max-age=1800", "X-Content-Type-Options": "nosniff" } });
    }
    if (url.searchParams.get("mode") === "detail") {
      const id = url.searchParams.get("id") || "";
      if (!/^\d{1,12}$/.test(id)) throw new Error("电报编号无效");
      const current = telegraphById(db, id);
      if (!current) throw new Error("电报不存在或已过期");
      const status = detailStatus(db, id);
      if (!status.checkedAt || Date.now() - status.checkedAt > 30 * 60_000) {
        const source = `https://api3.cls.cn/share/article/${id}?app=&os=android&sv=882`;
        const response = await directFetch(source, { signal: AbortSignal.timeout(12000), cache: "no-store" });
        if (!response.ok) throw new Error(`财联社原文 HTTP ${response.status}`);
        const html = await response.text();
        if (html.length > 2_000_000) throw new Error("财联社原文过大");
        const detail = parseClsTelegraphDetail(html);
        if (!detail.content) throw new Error("财联社原文正文未取得");
        const downloaded: string[] = [];
        for (const imageUrl of detail.images) {
          try {
            const imageResponse = await directFetch(imageUrl, { signal: AbortSignal.timeout(12000), cache: "no-store" });
            const contentType = (imageResponse.headers.get("content-type") || "").split(";")[0].toLowerCase();
            if (!imageResponse.ok || !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(contentType) || Number(imageResponse.headers.get("content-length") || 0) > 5_000_000) continue;
            const bytes = new Uint8Array(await imageResponse.arrayBuffer());
            if (!bytes.length || bytes.length > 5_000_000) continue;
            saveTelegraphImage(db, id, downloaded.length, contentType, bytes);
            downloaded.push(imageUrl);
          } catch { /* The full text remains available if an image cannot be fetched. */ }
        }
        updateTelegraphDetail(db, id, { title: detail.title || current.title, content: detail.content.length >= current.content.length ? detail.content : current.content, images: downloaded });
      }
      return Response.json({ item: telegraphById(db, id) }, { headers: { "Cache-Control": "private, no-store" } });
    }
    if (url.searchParams.get("mode") === "search") {
      return Response.json({ items: searchTelegraphs(db, url.searchParams.get("q") || "") }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const selectedDate = url.searchParams.get("date");
    if (selectedDate && selectedDate !== dayLabel(new Date())) {
      const selected = dateTelegraphs(db, selectedDate);
      return Response.json({ ...selected, todayDate: dayLabel(new Date()), complete: true, errors: {}, added: 0, fetchedAt: new Date().toISOString() }, { headers: { "Cache-Control": "private, no-store" } });
    }
    if (!pendingSync) pendingSync = sync().finally(() => { pendingSync = null; });
    let state: { errors: Record<string, string>; complete: boolean; added: number };
    try { state = await pendingSync; }
    catch (error) { state = { errors: { sync: error instanceof Error ? error.message : "增量采集失败" }, complete: false, added: 0 }; }
    const today = todayTelegraphs(db);
    return Response.json({ ...today, todayDate: today.date, complete: state.complete, errors: state.errors, added: state.added, fetchedAt: new Date().toISOString(), archiveSince: dayLabel(new Date((Date.now() - 6 * 86400_000))) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "电报暂不可用" }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
}
export async function POST(request: Request) {
  try {
    checkAccess(request, true);
    const db = getStore();
    const input = await request.json() as { action?: string; id?: string; favorite?: boolean; technologyId?: string; destination?: string };
    const id = String(input.id || "");
    if (!/^\d{1,12}$/.test(id)) throw new Error("电报编号无效");
    const item = telegraphById(db, id);
    if (!item) throw new Error("电报不存在或已过期");
    if (input.action === "favorite") return Response.json({ items: setTelegraphFavorite(db, id, input.favorite === true) });
    if (input.action === "information") {
      const technologyId = String(input.technologyId || "");
      const destination = String(input.destination || "");
      const evidenceId = addTelegraphToInformation(db, item, technologyId, destination);
      return Response.json({ evidenceId });
    }
    throw new Error("操作无效");
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "操作失败" }, { status: 400 }); }
}
