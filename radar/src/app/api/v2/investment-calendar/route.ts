import { checkAccess } from "@/lib/server/access";
import { directFetch } from "@/lib/server/direct-fetch";
import { getStore } from "@/lib/v2/store";
import { calendarLastSync, calendarRequestUrl, normalizeCalendarFeed, readCalendar, saveCalendarFeed } from "@/lib/v2/investment-calendar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
let pending: Promise<{added:number;changed:number}> | null = null;
const todayInChina = () => new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
async function syncCalendar() {
  if (pending) return pending;
  pending = (async () => {
    const response = await directFetch(calendarRequestUrl(), {
      headers: { "User-Agent": "Mozilla/5.0", "Referer": "https://www.cls.cn/", "Accept-Language": "zh-CN,zh;q=0.9" },
      signal: AbortSignal.timeout(15000), cache: "no-store",
    });
    if (!response.ok) throw new Error(`财联社接口返回 ${response.status}`);
    const events = normalizeCalendarFeed(await response.json());
    return saveCalendarFeed(getStore(), events);
  })();
  try { return await pending; } finally { pending = null; }
}
async function handle(request: Request, force: boolean) {
  try {
    checkAccess(request, force);
    const db = getStore();
    let warning: string | null = null;
    let changes: {added:number;changed:number} | null = null;
    const lastSync = calendarLastSync(db);
    if (force || !lastSync || Date.now() - Date.parse(lastSync) > 30 * 60_000) {
      try { changes = await syncCalendar(); }
      catch (error) { warning = error instanceof Error ? error.message : String(error); }
    }
    const items = readCalendar(db, todayInChina());
    return Response.json({items,lastSyncAt:calendarLastSync(db),changes,warning}, {headers:{"Cache-Control":"private, no-store"}});
  } catch (error) {
    return Response.json({error:error instanceof Error ? error.message : "投资日历读取失败"},{status:503,headers:{"Cache-Control":"private, no-store"}});
  }
}
export const GET = (request: Request) => handle(request, false);
export const POST = (request: Request) => handle(request, true);
