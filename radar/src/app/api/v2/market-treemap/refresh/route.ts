import { randomUUID } from "node:crypto";
import { checkAccess } from "@/lib/server/access";
import { getStore } from "@/lib/v2/store";
import { GET as heatGet } from "../route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Run = { id: string; status: string; step: string; done: number; total: number; error: string | null; updated_at: string };
type Options = { industryPeriod: string; stockPeriod: string; metric: string; category: string; sector: string };
const shared = globalThis as typeof globalThis & { radarHeatRefresh?: Promise<void> };

function table() {
  const db = getStore();
  db.exec("CREATE TABLE IF NOT EXISTS market_heat_refresh_run (id TEXT PRIMARY KEY,status TEXT NOT NULL,step TEXT NOT NULL,done INTEGER NOT NULL,total INTEGER NOT NULL,error TEXT,updated_at TEXT NOT NULL)");
  return db;
}
function latest(): Run | undefined {
  return table().prepare("SELECT * FROM market_heat_refresh_run ORDER BY updated_at DESC LIMIT 1").get() as Run | undefined;
}
function update(id: string, status: string, step: string, done: number, error: string | null = null) {
  table().prepare("UPDATE market_heat_refresh_run SET status=?,step=?,done=?,error=?,updated_at=? WHERE id=?")
    .run(status, step, done, error, new Date().toISOString(), id);
}
function current() {
  const run = latest();
  if (run && ["queued", "running"].includes(run.status) && !shared.radarHeatRefresh) {
    update(run.id, "interrupted", "服务已重启，请重新更新", run.done, "更新任务中断");
    return latest();
  }
  return run;
}
function options(input: unknown): Options {
  const value = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const industryPeriod = String(value.industryPeriod || "day");
  const stockPeriod = String(value.stockPeriod || "day");
  const metric = String(value.metric || "change");
  const category = String(value.category || "auto");
  const sector = String(value.sector || "");
  if (!["day", "week", "month", "quarter", "year"].includes(industryPeriod) ||
      !["day", "week", "month", "quarter", "year"].includes(stockPeriod) ||
      !["change", "flow"].includes(metric) ||
      !["auto", "tencent-industry", "tencent-concept"].includes(category) ||
      (sector && !/^pt[0-9A-Z]{8}$/.test(sector))) throw new Error("热力图更新参数无效");
  return { industryPeriod, stockPeriod, metric, category, sector };
}
async function run(id: string, selection: Options) {
  const failures: string[] = [];
  let done = 0;
  try {
    for (const [kind, period, sector] of [
      ["industry", selection.industryPeriod, ""], ["stock", selection.stockPeriod, selection.sector],
    ] as const) {
      const name = kind === "industry" ? "产业行情" : "个股行情";
      update(id, "running", `正在更新${name}`, done);
      const query = new URLSearchParams({ kind, period, metric: selection.metric, category: selection.category,
        top: kind === "industry" ? "200" : "240", refresh: String(Date.now()) });
      if (sector) query.set("sector", sector);
      try {
        const response = await heatGet(new Request(`http://127.0.0.1/api/v2/market-treemap?${query}`, {
          headers: { "x-radar-token": process.env.RADAR_ADMIN_TOKEN || "" },
        }));
        const body = await response.json() as { failed?: number; error?: string };
        if (!response.ok || body.failed) failures.push(`${name}：${body.error || `${body.failed} 项未取得`}`);
      } catch (error) { failures.push(`${name}：${error instanceof Error ? error.message : String(error)}`); }
      done++;
      update(id, "running", `${name}已处理`, done);
    }
    update(id, failures.length === 2 ? "error" : failures.length ? "partial" : "success",
      failures.length ? "部分行情更新失败" : "热力图行情已更新", done, failures.join("；") || null);
  } catch (error) {
    update(id, "error", "更新中断", done, error instanceof Error ? error.message : String(error));
  }
}
export async function GET(request: Request) {
  try { checkAccess(request); return Response.json({ run: current() }, { headers: { "Cache-Control": "no-store" } }); }
  catch (error) { return Response.json({ error: String(error) }, { status: 400 }); }
}
export async function POST(request: Request) {
  try {
    checkAccess(request, true);
    const selection = options(await request.json());
    const previous = current();
    if (previous && ["queued", "running"].includes(previous.status)) return Response.json({ run: previous });
    const id = randomUUID();
    table().prepare("INSERT INTO market_heat_refresh_run VALUES(?,?,?,?,?,?,?)")
      .run(id, "queued", "等待更新", 0, 2, null, new Date().toISOString());
    shared.radarHeatRefresh = run(id, selection).finally(() => { shared.radarHeatRefresh = undefined; });
    return Response.json({ run: latest() });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}
