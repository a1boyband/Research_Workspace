import { createHash } from "node:crypto";

const endpoint = "https://www.cls.cn/v1/roll/get_roll_list";
const shanghaiDay = (date) => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
};

export function signClsParams(params) {
  const input = Object.keys(params).sort().map((key) => `${key}=${params[key]}`).join("&");
  const sha1 = createHash("sha1").update(input).digest("hex");
  return createHash("md5").update(sha1).digest("hex");
}

export function shanghaiDayStart(date = new Date()) {
  return Math.floor(Date.parse(`${shanghaiDay(date)}T00:00:00+08:00`) / 1000);
}

export const clsCategories = ["red", "watch", "hk_us", "announcement", "fund"];
export async function fetchClsPage(cursor, category = "red", fetcher = fetch) {
  if (!clsCategories.includes(category)) throw new Error("不支持的财联社电报分类");
  const params = { app: "CailianpressWeb", category, last_time: String(cursor), os: "web", refresh_type: "1", rn: "50", sv: "8.4.6" };
  const url = new URL(endpoint);
  for (const [key, value] of Object.entries({ ...params, sign: signClsParams(params) })) url.searchParams.set(key, value);
  const response = await fetcher(url, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36", Accept: "application/json" }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(`财联社电报接口 HTTP ${response.status}`);
  const body = await response.json();
  if (body.errno != null && Number(body.errno) !== 0) throw new Error(`财联社电报接口：${String(body.msg || body.errno).slice(0, 120)}`);
  if (!Array.isArray(body.data?.roll_data)) throw new Error("财联社电报接口返回格式无效");
  return body.data.roll_data;
}

export async function collectTodayTelegraphs({ now = new Date(), category = "red", since, fetchPage = (cursor) => fetchClsPage(cursor, category), maxPages = 30 } = {}) {
  if (!clsCategories.includes(category)) throw new Error("不支持的财联社电报分类");
  const start = Number.isSafeInteger(since) && since > 0 ? since : shanghaiDayStart(now);
  let cursor = Math.floor(now.getTime() / 1000) + 1;
  const items = new Map();
  for (let page = 0; page < maxPages; page++) {
    const batch = await fetchPage(cursor);
    if (!batch.length) return { items: [...items.values()], complete: true, date: shanghaiDay(now) };
    let oldest = cursor;
    for (const item of batch) {
      const published = Number(item.ctime);
      if (!Number.isFinite(published)) throw new Error("财联社电报缺少有效发布时间");
      oldest = Math.min(oldest, published);
      if (published >= start && published <= now.getTime() / 1000 + 60) {
        const id = String(item.id || item.shareurl || `${published}:${item.title || item.content}`);
        items.set(id, item);
      }
    }
    if (oldest <= start) return { items: [...items.values()], complete: true, date: shanghaiDay(now) };
    if (oldest >= cursor) throw new Error("财联社电报分页游标未前进");
    cursor = oldest;
  }
  return { items: [...items.values()], complete: false, date: shanghaiDay(now) };
}
