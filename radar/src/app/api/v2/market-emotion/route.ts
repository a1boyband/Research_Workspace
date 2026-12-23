import { checkAccess } from "@/lib/server/access";
import { getStore } from "@/lib/v2/store";
import { listMarketEmotion, startMarketEmotionJob, type EmotionJob } from "@/lib/v2/market-emotion";
import { execFile } from "node:child_process";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { westockEnabled, westockMarketOverview } from "@/lib/server/westock";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function marketBreadth(db: DatabaseSync, refresh: boolean) {
  db.exec("CREATE TABLE IF NOT EXISTS market_breadth_tencent (date TEXT PRIMARY KEY,payload TEXT NOT NULL,fetched_at INTEGER NOT NULL)");
  const saved = db.prepare("SELECT payload,fetched_at FROM market_breadth_tencent ORDER BY date DESC LIMIT 1").get() as {payload:string;fetched_at:number}|undefined;
  if (!westockEnabled() || !refresh || (saved && Date.now()-saved.fetched_at<900000)) return saved ? JSON.parse(saved.payload) : null;
  try {
    const breadth = await westockMarketOverview();
    db.prepare("INSERT INTO market_breadth_tencent VALUES(?,?,?) ON CONFLICT(date) DO UPDATE SET payload=excluded.payload,fetched_at=excluded.fetched_at").run(breadth.date,JSON.stringify(breadth),Date.now());
    return breadth;
  } catch { return saved ? JSON.parse(saved.payload) : null; }
}

function launchCollection(db: DatabaseSync, job: EmotionJob) {
  db.prepare("UPDATE market_emotion_jobs SET status='running',updated_at=? WHERE id=?")
    .run(new Date().toISOString(), job.id);
  execFile(process.execPath, [join(process.cwd(), "scripts", "collect-market-emotion.mjs"), `--date=${job.date}`],
    { cwd: process.cwd(), windowsHide: true, timeout: 20 * 60_000, maxBuffer: 1024 * 1024 },
    (error, _stdout, stderr) => {
      db.prepare("UPDATE market_emotion_jobs SET status=?,error=?,updated_at=? WHERE id=?")
        .run(error ? "error" : "success", error ? String(stderr || error.message).slice(0, 2000) : null, new Date().toISOString(), job.id);
    });
}

export async function GET(request: Request) {
  try {
    checkAccess(request);
    const date = new URL(request.url).searchParams.get("date") || undefined;
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("日期格式无效");
    const db = getStore();
    const refresh = new URL(request.url).searchParams.get("cached") !== "1";
    const sync = refresh ? startMarketEmotionJob(db, job => launchCollection(db, job)) : {};
    return Response.json({ ...listMarketEmotion(db, date), ...sync, breadth: await marketBreadth(db, refresh) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}


export async function POST(request: Request) {
  try {
    checkAccess(request, true);
    const db = getStore();
    const sync = startMarketEmotionJob(db, job => launchCollection(db, job), true);
    return Response.json({ ...listMarketEmotion(db), ...sync, breadth: await marketBreadth(db, true) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}
