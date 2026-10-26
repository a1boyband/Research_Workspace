import { checkAccess } from "@/lib/server/access";
import { getStore } from "@/lib/v2/store";
import { recoverInterruptedJobs } from "@/lib/v2/job-recovery";
import { startStockPortrait, startStockQuoteRefresh, startStockOpportunity, startStockOpportunityBatch } from "@/lib/stock/research";
import { reviewStockRevision, setStockWatch, stockSnapshot } from "@/lib/stock/store";
import { saveFactorSettings, saveFactorStartDate } from "@/lib/stock/opportunity-factor-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export async function GET(request: Request) {
  try {
    checkAccess(request);
    const db = getStore();
    recoverInterruptedJobs(db);
    return Response.json(stockSnapshot(db), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return Response.json({ error: message(error) }, { status: 400 }); }
}

export async function POST(request: Request) {
  try {
    checkAccess(request, true);
    const raw = await request.text();
    if (raw.length > 50_000) throw new Error("请求过大");
    const input = JSON.parse(raw) as { action?: string; payload?: Record<string, unknown> };
    const payload = input.payload || {};
    const db = getStore();
    let result: unknown;
    switch (input.action) {
      case "portrait.generate": result = startStockPortrait(db, String(payload.technologyId || "")); break;
      case "watch.set": result = setStockWatch(db, String(payload.technologyId || ""), payload.ticker, payload.watched === true); break;
      case "quotes.refresh": result = startStockQuoteRefresh(db); break;
      case "opportunity.analyze": result = startStockOpportunity(db, String(payload.profileId || "")); break;
      case "opportunity.analyzeBatch": result = startStockOpportunityBatch(db, String(payload.technologyId || ""), payload.profileIds); break;
      case "opportunity.settings": result = saveFactorSettings(db, String(payload.technologyId || ""), payload.expectation, payload.windowDays); break;
      case "opportunity.startDate": result = saveFactorStartDate(db, String(payload.profileId || ""), payload.startDate); break;
      case "revision.review": reviewStockRevision(db, String(payload.id || ""), String(payload.decision) as "accept" | "reject"); result = true; break;
      default: throw new Error("操作无效");
    }
    return Response.json({ result, snapshot: stockSnapshot(db) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return Response.json({ error: message(error) }, { status: 400 }); }
}
