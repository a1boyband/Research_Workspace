import { checkAccess } from "@/lib/server/access";
import { getStore } from "@/lib/v2/store";
import { listMarketEmotion, startMarketEmotionJob, type EmotionJob } from "@/lib/v2/market-emotion";
import { execFile } from "node:child_process";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
    const sync = new URL(request.url).searchParams.get("cached") === "1" ? {} : startMarketEmotionJob(db, job => launchCollection(db, job));
    return Response.json({ ...listMarketEmotion(db, date), ...sync }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}


export async function POST(request: Request) {
  try {
    checkAccess(request, true);
    const db = getStore();
    const sync = startMarketEmotionJob(db, job => launchCollection(db, job), true);
    return Response.json({ ...listMarketEmotion(db), ...sync }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}
