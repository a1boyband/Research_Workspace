import { checkAccess } from "@/lib/server/access";
import { localRssHubUrl, readLocalRssHubFeed } from "@/lib/server/local-rsshub";
import { getStore } from "@/lib/v2/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    checkAccess(request);
    const id = new URL(request.url).searchParams.get("id") || "";
    const route = getStore().prepare("SELECT path FROM rsshub_routes WHERE id=?").get(id) as { path: string } | undefined;
    if (!route) return new Response("路由不存在", { status: 404 });
    const xml = await readLocalRssHubFeed(localRssHubUrl(route.path));
    return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "private, no-store" } });
  } catch (error) {
    return new Response(error instanceof Error ? error.message : "Feed 暂不可用", { status: 400 });
  }
}
