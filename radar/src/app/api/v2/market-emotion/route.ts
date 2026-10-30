import { checkAccess } from "@/lib/server/access";
import { getStore } from "@/lib/v2/store";
import { listMarketEmotion } from "@/lib/v2/market-emotion";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    checkAccess(request);
    const date = new URL(request.url).searchParams.get("date") || undefined;
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("日期格式无效");
    return Response.json(listMarketEmotion(getStore(), date), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}
