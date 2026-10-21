import { checkAccess } from "@/lib/server/access";
import { getStore } from "@/lib/v2/store";
import { startStockCompanyProfile, startStockPortrait, startStockQuoteRefresh, startStockValuation } from "@/lib/stock/research";
import { reviewStockRevision, saveStockValuation, setStockWatch, stockSnapshot } from "@/lib/stock/store";
import type { InvestmentValueAssumptions } from "@/lib/stock/investment-value";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export async function GET(request: Request) {
  try {
    checkAccess(request);
    return Response.json(stockSnapshot(getStore()), { headers: { "Cache-Control": "no-store" } });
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
      case "company.analyze": result = startStockCompanyProfile(db, String(payload.technologyId || ""), String(payload.query || "")); break;
      case "watch.set": result = setStockWatch(db, String(payload.technologyId || ""), payload.ticker, payload.watched === true); break;
      case "quotes.refresh": result = startStockQuoteRefresh(db); break;
      case "valuation.analyze": result = startStockValuation(db, String(payload.profileId || "")); break;
      case "revision.review": reviewStockRevision(db, String(payload.id || ""), String(payload.decision) as "accept" | "reject"); result = true; break;
      case "valuation.save": saveStockValuation(db, payload as InvestmentValueAssumptions); result = true; break;
      default: throw new Error("操作无效");
    }
    return Response.json({ result, snapshot: stockSnapshot(db) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return Response.json({ error: message(error) }, { status: 400 }); }
}
