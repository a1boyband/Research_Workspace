import { checkAccess } from "@/lib/server/access";
import { getStore } from "@/lib/v2/store";
import {
  cycleState,
  startCycleScan,
  drillCycle,
  startCycleNews,
  createCycle,
  cycleHistory,
  cycleCurrent,
} from "@/lib/v2/cycles";
import { recoverInterruptedJobs } from "@/lib/v2/job-recovery";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const err = (e: unknown) =>
  Response.json(
    { error: e instanceof Error ? e.message : String(e) },
    { status: 400 },
  );
export async function GET(request: Request) {
  try {
    checkAccess(request);
    const q = new URL(request.url).searchParams;
    const db = getStore();
    recoverInterruptedJobs(db);
    return Response.json(
      cycleState(
        db,
        q.get("date") || undefined,
        q.get("sector") || undefined,
        q.get("lead") || undefined,
      ),
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return err(e);
  }
}
export async function POST(request: Request) {
  try {
    checkAccess(request, true);
    const db = getStore(),
      p = await request.json();
    switch (p.action) {
      case "scan":
        return Response.json({ jobId: startCycleScan(db) });
      case "drill":
        return Response.json(
          await drillCycle(
            db,
            String(p.date),
            String(p.sectorCode),
            String(p.lead),
          ),
        );
      case "news":
        return Response.json({
          jobId: startCycleNews(
            db,
            String(p.date),
            String(p.sectorCode),
            String(p.lead),
          ),
        });
      case "create":
        return Response.json(
          createCycle(db, {
            date: String(p.date),
            sectorCode: String(p.sectorCode),
            lead: String(p.lead),
            bindingId: String(p.bindingId),
            confirmed: p.confirmed === true,
            name: String(p.name || ""),
            reason: String(p.reason || ""),
            followers: Array.isArray(p.followers)
              ? p.followers.map(String)
              : [],
          }),
        );
      case "current":
        return Response.json(await cycleCurrent(db, String(p.id)));
      case "history":
        return Response.json(await cycleHistory(db, String(p.id)));
      default:
        throw new Error("未知周期操作");
    }
  } catch (e) {
    return err(e);
  }
}
