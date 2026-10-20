import { checkAccess } from "@/lib/server/access";
import { getStore } from "@/lib/v2/store";
import {
  enrichClsTopicPlates,
  listClsTopics,
  syncClsTopics,
} from "@/lib/server/cls-topics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    checkAccess(request);
    const url = new URL(request.url);
    return Response.json(
      listClsTopics(
        getStore(),
        Number(url.searchParams.get("page") || 1),
        url.searchParams.get("search") || "",
        url.searchParams.get("scope") === "plate" ? "plate" : "all",
        url.searchParams.get("sort") === "attention"
          ? "attention"
          : url.searchParams.get("sort") === "oldest"
            ? "oldest"
            : "newest",
      ),
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "读取失败" },
      { status: 400 },
    );
  }
}

export async function POST(request: Request) {
  let authorized = false;
  try {
    checkAccess(request, true);
    authorized = true;
    const db = getStore();
    const url = new URL(request.url);
    if (url.searchParams.get("mode") === "plates")
      return Response.json(await enrichClsTopicPlates(db, 30), {
        headers: { "Cache-Control": "no-store" },
      });
    const result = await syncClsTopics(db);
    const plates = await enrichClsTopicPlates(db, 30);
    return Response.json(
      { ...result, plates },
      {
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (error) {
    if (authorized)
      getStore()
        .prepare("INSERT INTO configuration_errors VALUES(?,?,?,?,?)")
        .run(
          crypto.randomUUID(),
          "更新财联社话题广场",
          "财联社话题列表",
          error instanceof Error ? error.message : String(error),
          new Date().toISOString(),
        );
    return Response.json(
      { error: error instanceof Error ? error.message : "更新失败" },
      { status: 502 },
    );
  }
}
