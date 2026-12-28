import { GET as readTelegraphs } from "../cls-telegraph/route";
import { POST as refreshCalendar } from "../investment-calendar/route";
import { syncClsTopics, enrichClsTopicPlates } from "@/lib/server/cls-topics";
import { pullRoutes } from "@/lib/v2/rsshub";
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
  const watchedIndices = (db.prepare(`SELECT DISTINCT c.id FROM industry_index_catalog c
    JOIN technology_industry_indices l ON l.index_id=c.id
    JOIN technologies t ON t.id=l.technology_id
    WHERE t.watch_state='watched' AND c.id LIKE '90.pt%' ORDER BY c.id`).all() as {id:string}[]).map(row=>row.id);
  let total = tickers.length + 10 + watchedIndices.length;
  let done = 0;
  const failures: string[] = [];
  const task = async (label: string, work: () => Promise<unknown>) => {
    update(id, "running", label, done, total);
    try { await work(); } catch (error) { failures.push(`${label}：${error instanceof Error ? error.message : String(error)}`); }
    update(id, "running", label, ++done, total);
  };
  try {
    const internal = (path:string, method:string) => new Request("http://127.0.0.1:3000/api/v2/"+path,{
      method, headers:{"x-radar-token":process.env.RADAR_ADMIN_TOKEN||""}
    });
    await task("财联社电报",async()=>{
      const response=await readTelegraphs(internal("cls-telegraph","GET"));
      const body=await response.json();
      if(!response.ok || !body.complete) throw new Error(body.error || Object.values(body.errors||{}).join("；") || "电报采集不完整");
    });
    await task("投资日历",async()=>{
      const response=await refreshCalendar(internal("investment-calendar","POST"));
      const body=await response.json();
      if(!response.ok || body.warning) throw new Error(body.error || body.warning || "日历更新失败");
    });
    await task("话题广场",async()=>{
      await syncClsTopics(db);
      await enrichClsTopicPlates(db,30);
    });
    await task("RSSHub 订阅",async()=>{
      const result=await pullRoutes(db,{collectOnly:true});
      if(result.failed)throw new Error(result.errors.slice(0,3).join("；"));
    });
    await task("产业指数目录", () => refreshIndustryIndices(db));
    for (const ticker of tickers) await task(`个股 ${ticker}`, async () => {
      try {
        const saved=db.prepare("SELECT payload_json FROM stock_quotes WHERE ticker=?").get(ticker) as {payload_json:string}|undefined;
        const quote=saved?JSON.parse(saved.payload_json):null;
        const day=chinaToday(),close=Date.parse(`${day}T16:00:00+08:00`);
        if(quote?.asOf===day&&quote.priceCny>0&&Date.parse(quote.fetchedAt)>=close&&Date.now()>=close&&String(quote.quoteUrl).includes("qt.gtimg.cn")){
          db.prepare("UPDATE stock_quotes SET last_error=NULL WHERE ticker=?").run(ticker);return;
        }
        saveQuote(db, await fetchStockQuote(ticker));
      }
      catch (error) { markQuoteError(db, ticker, error instanceof Error ? error.message : String(error)); throw error; }
    });
    for (const id of watchedIndices) await task(`关注板块资金历史 ${id.slice(3)}`, async () => {
      const history=await getHeatHistory(id,Date.now());
      if(!history.priceAvailable||!history.flowAvailable)throw new Error("价格或资金历史未完整更新");
    });
    const end = chinaToday(), start = new Date(Date.parse(`${end}T00:00:00Z`) - 3653 * 86400000).toISOString().slice(0, 10);
    for (const code of ["000001.SH", "399006.SZ"]) await task(`大盘指数 ${code}`, () => routeGet(indexGet, `/api/v2/market-index?code=${code}&start=${start}&end=${end}`));
    for (const kind of ["industry", "stock"] as const) {
      let items: { code: string }[] = [];
      await task(`${kind === "industry" ? "产业" : "个股"}热力图`, async () => {
        const result = await routeGet(heatGet, `/api/v2/market-treemap?kind=${kind}&period=day&metric=change&top=240&category=auto&refresh=${Date.now()}`);
        items = (result.items || []).slice(0, 40);
        if (result.failed) throw new Error(`${result.failed} 项历史数据未取得`);
      });
      total += items.length;
      for (const item of items) await task(`${kind === "industry" ? "产业" : "个股"}资金历史 ${item.code}`, async()=>{
        const history=await getHeatHistory(`${kind === "industry" ? "90" : /^[6]/.test(item.code) ? "1" : "0"}.${item.code}`, Date.now());
        if(!history.priceAvailable||!history.flowAvailable)throw new Error("价格或资金历史未完整更新");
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
    update(id, failures.length ? "partial" : "success", failures.length ? "部分更新失败" : "行情、电报、话题、日历及订阅已更新", done, total, failures.length ? failures.slice(0, 8).join("；") : null);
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
