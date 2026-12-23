import { randomUUID } from "node:crypto";
import { checkAccess } from "@/lib/server/access";
import { getStore } from "@/lib/v2/store";
import { refreshIndustryIndices } from "@/lib/v2/industry-indices";
import { fetchStockQuote } from "@/lib/stock/research";
import { saveQuote, markQuoteError } from "@/lib/stock/store";
import { chinaToday } from "@/lib/v2/overview-date";
import { getHeatHistory } from "@/lib/v2/heat-history";
import { GET as indexGet } from "../market-index/route";
import { GET as heatGet } from "../market-treemap/route";
import { POST as emotionPost } from "../market-emotion/route";
import { westockEnabled } from "@/lib/server/westock";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Run = { id: string; status: string; step: string; done: number; total: number; error: string | null; updated_at: string };
const active = globalThis as typeof globalThis & { radarMarketUpdate?: Promise<void> };
function table() {
  const db = getStore();
  db.exec("CREATE TABLE IF NOT EXISTS market_update_run (id TEXT PRIMARY KEY,status TEXT NOT NULL,step TEXT NOT NULL,done INTEGER NOT NULL,total INTEGER NOT NULL,error TEXT,updated_at TEXT NOT NULL)");
  return db;
}
function latest(): Run | undefined { return table().prepare("SELECT * FROM market_update_run ORDER BY updated_at DESC LIMIT 1").get() as Run | undefined; }
function update(id: string, status: string, step: string, done: number, total: number, error: string | null = null) {
  table().prepare("UPDATE market_update_run SET status=?,step=?,done=?,total=?,error=?,updated_at=? WHERE id=?").run(status,step,done,total,error,new Date().toISOString(),id);
}
async function routeGet(handler: (request: Request) => Promise<Response>, path: string) {
  const response = await handler(new Request(`http://127.0.0.1:3000${path}`, { headers: { "x-radar-token": process.env.RADAR_ADMIN_TOKEN || "" } }));
  if (!response.ok) { const body = await response.json() as { error?: string }; throw new Error(body.error || `HTTP ${response.status}`); }
  return response.json() as Promise<{ items?: { code: string }[]; failed?: number }>;
}
async function run(id: string) {
  const db = table();
  const tickers = (db.prepare("SELECT DISTINCT ticker FROM stock_profiles WHERE active=1 ORDER BY ticker").all() as { ticker: string }[]).map(row => row.ticker);
  let total = tickers.length + 6;
  let done = 0;
  const failures: string[] = [];
  const task = async (label: string, work: () => Promise<unknown>) => {
    update(id, "running", label, done, total);
    try { await work(); } catch (error) { failures.push(`${label}：${error instanceof Error ? error.message : String(error)}`); }
    update(id, "running", label, ++done, total);
  };
  try {
    await task("产业指数目录", () => refreshIndustryIndices(db));
    for (const ticker of tickers) await task(`个股 ${ticker}`, async () => {
      try { saveQuote(db, await fetchStockQuote(ticker)); }
      catch (error) { markQuoteError(db, ticker, error instanceof Error ? error.message : String(error)); throw error; }
    });
    const end = chinaToday(), start = new Date(Date.parse(`${end}T00:00:00Z`) - 3653 * 86400000).toISOString().slice(0, 10);
    for (const code of ["000001.SH", "399006.SZ"]) await task(`大盘指数 ${code}`, () => routeGet(indexGet, `/api/v2/market-index?code=${code}&start=${start}&end=${end}`));
    for (const kind of ["industry", "stock"] as const) {
      let items: { code: string }[] = [];
      await task(`${kind === "industry" ? "产业" : "个股"}热力图`, async () => {
        const result = await routeGet(heatGet, `/api/v2/market-treemap?kind=${kind}&period=day&metric=change&top=240&category=industry&refresh=${Date.now()}`);
        items = (result.items || []).slice(0, 40);
        if (result.failed) throw new Error(`${result.failed} 项历史数据未取得`);
      });
      total += items.length;
      for (const item of items) await task(`${kind === "industry" ? "产业" : "个股"}资金历史 ${item.code}`, async()=>{
        const history=await getHeatHistory(`${kind === "industry" ? "90" : /^[6]/.test(item.code) ? "1" : "0"}.${item.code}`, Date.now());
        if(!history.priceAvailable||!history.flowAvailable)throw new Error("价格或资金历史未完整更新");
      });
    }
    if(westockEnabled()){
      total+=1;
      let sectors:{code:string}[]=[];
      await task("腾讯行业热力图",async()=>{
        const result=await routeGet(heatGet,`/api/v2/market-treemap?kind=industry&period=day&metric=change&top=200&category=auto&refresh=${Date.now()}`);
        sectors=(result.items||[]).slice(0,40);
      });
      total+=sectors.length;
      for(const sector of sectors)await task(`腾讯板块资金历史 ${sector.code}`,async()=>{
        const history=await getHeatHistory(`90.${sector.code}`,Date.now());
        if(!history.priceAvailable||!history.flowAvailable)throw new Error("腾讯价格或资金历史未完整更新");
      });
    }
    await task("市场情绪", async () => {
      const response = await emotionPost(new Request("http://127.0.0.1:3000/api/v2/market-emotion", { method: "POST", headers: { "x-radar-token": process.env.RADAR_ADMIN_TOKEN || "" } }));
      const body = await response.json() as { error?: string; job?: { id: string; status: string }; current?: boolean };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      if (body.current || !body.job || body.job.status === "success") return;
      for (let attempt = 0; attempt < 600; attempt++) {
        const state = db.prepare("SELECT status,error FROM market_emotion_jobs WHERE id=?").get(body.job.id) as { status: string; error: string | null } | undefined;
        if (state?.status === "success") return;
        if (state?.status === "error") throw new Error(state.error || "市场情绪采集失败");
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      throw new Error("市场情绪采集超时");
    });
    update(id, failures.length ? "partial" : "success", failures.length ? "部分更新失败" : "全部行情已更新", done, total, failures.length ? failures.slice(0, 8).join("；") : null);
  } catch (error) { update(id, "error", "更新中断", done, total, error instanceof Error ? error.message : String(error)); }
}
export async function GET(request: Request) {
  try { checkAccess(request); return Response.json({ run: latest() }, { headers: { "Cache-Control": "no-store" } }); }
  catch (error) { return Response.json({ error: String(error) }, { status: 400 }); }
}
export async function POST(request: Request) {
  try {
    checkAccess(request, true);
    const previous = latest();
    if (previous && ["queued", "running"].includes(previous.status) && Date.now() - Date.parse(previous.updated_at) < 2 * 60 * 60_000) return Response.json({ run: previous });
    const id = randomUUID();
    table().prepare("INSERT INTO market_update_run VALUES(?,?,?,?,?,?,?)").run(id,"queued","等待更新",0,0,null,new Date().toISOString());
    active.radarMarketUpdate = run(id).finally(() => { active.radarMarketUpdate = undefined; });
    return Response.json({ run: latest() });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 }); }
}
