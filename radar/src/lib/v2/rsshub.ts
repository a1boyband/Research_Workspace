import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { XMLParser } from "fast-xml-parser";
import { isMarketQuoteNews } from "@/lib/market-news";
import {
  localRssHubRoute,
  localRssHubUrl,
  previewLocalRssHub,
  readLocalRssHubFeed,
} from "@/lib/server/local-rsshub";
import { audit } from "./store";

type Row = Record<string, any>;
const now = () => new Date().toISOString();
export function recordRsshubCandidate(db: DatabaseSync, input: {
  routeId: string | null; technologyId: string | null; technologyName: string; title: string;
  url: string; publishedAt: string | null; summary: string; content?: string;
}) {
  const existing = input.technologyId
    ? db.prepare("SELECT id FROM rsshub_articles WHERE technology_id=? AND url=?").get(input.technologyId, input.url)
    : db.prepare("SELECT id FROM rsshub_articles WHERE technology_id IS NULL AND route_id IS ? AND url=?").get(input.routeId, input.url);
  if (existing) return false;
  db.prepare(`INSERT INTO rsshub_articles(id,route_id,technology_id,technology_name,title,url,published_at,summary,content_text,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run(randomUUID(), input.routeId, input.technologyId, input.technologyName,
    input.title, input.url, input.publishedAt, input.summary, input.content || "", now());
  return true;
}
export function saveRoute(db: DatabaseSync, input: Row) {
  const id = input.id ? String(input.id) : randomUUID();
  const domainId = String(input.domainId || "");
  if (!db.prepare("SELECT 1 FROM domains WHERE id=?").get(domainId))
    throw new Error("一级领域不存在");
  const name = String(input.name || "")
    .trim()
    .slice(0, 120);
  if (!name) throw new Error("来源名称不能为空");
  const path = localRssHubRoute(
    String(input.path || input.hubRoute || "").trim(),
  );
  const existing = db
    .prepare("SELECT id,created_at FROM rsshub_routes WHERE id=?")
    .get(id) as Row | undefined;
  const channel = ["media", "conference", "leader"].includes(String(input.channel)) ? String(input.channel) : "media";
  const syncRange = ["30", "60", "90", "all"].includes(String(input.syncRange)) ? String(input.syncRange) : "all";
  db.prepare(
    `INSERT INTO rsshub_routes(id,domain_id,name,path,enabled,last_pull_at,last_error,created_at,updated_at,channel,sync_range) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET domain_id=excluded.domain_id,name=excluded.name,path=excluded.path,enabled=excluded.enabled,channel=excluded.channel,sync_range=excluded.sync_range,updated_at=excluded.updated_at`,
  ).run(
    id,
    domainId,
    name,
    path,
    input.enabled === false ? 0 : 1,
    null,
    null,
    existing?.created_at || now(),
    now(),
    channel,
    syncRange,
  );
  audit(db, "rsshub_route", id, existing ? "update" : "create", {
    domainId,
    name,
    path,
  });
  return id;
}
export function deleteRoute(db: DatabaseSync, id: string) {
  db.exec("SAVEPOINT rsshub_route_delete");
  try {
    const deletedArticles = db.prepare("DELETE FROM rsshub_articles WHERE route_id=?").run(id).changes;
    db.prepare("DELETE FROM rsshub_routes WHERE id=?").run(id);
    audit(db, "rsshub_route", id, "delete", { deletedArticles });
    db.exec("RELEASE SAVEPOINT rsshub_route_delete");
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT rsshub_route_delete");
    db.exec("RELEASE SAVEPOINT rsshub_route_delete");
    throw error;
  }
}
export async function previewRoute(path: string) {
  return previewLocalRssHub(localRssHubRoute(path));
}
const value = (input: unknown) =>
  typeof input === "object" && input
    ? String((input as Row)["#text"] || "")
    : String(input || "");
const link = (input: unknown) => {
  if (Array.isArray(input)) return link(input[0]);
  if (input && typeof input === "object")
    return String((input as Row)["@_href"] || (input as Row)["#text"] || "");
  return String(input || "");
};
export async function pullRoutes(db: DatabaseSync) {
  const routes = db
    .prepare("SELECT * FROM rsshub_routes WHERE enabled=1 ORDER BY created_at")
    .all() as Row[];
  const summary = {
    routes: routes.length,
    added: 0,
    failed: 0,
    errors: [] as string[],
  };
  for (const route of routes) {
    try {
      const xml = await readLocalRssHubFeed(localRssHubUrl(String(route.path)));
      const parsed = new XMLParser({
        ignoreAttributes: false,
        processEntities: false,
      }).parse(xml) as Row;
      const channel = (parsed.rss as Row | undefined)?.channel as
        Row | undefined;
      const feed = parsed.feed as Row | undefined;
      const raw = channel?.item || feed?.entry;
      const items = (Array.isArray(raw) ? raw : raw ? [raw] : []).slice(
        0,
        100,
      ) as Row[];
      const topicId = /^\/cls\/subject\/(\d+)$/.exec(String(route.path))?.[1];
      const topic = topicId
        ? (db
            .prepare("SELECT name FROM cls_topics WHERE id=?")
            .get(Number(topicId)) as Row | undefined)
        : undefined;
      const technologies = db
        .prepare(
          "SELECT id,name FROM technologies WHERE domain_id=? AND watch_state='watched'",
        )
        .all(route.domain_id) as Row[];
      for (const item of items) {
        const title = value(item.title).slice(0, 300);
        const url = link(item.link).slice(0, 2000);
        if (!title || !url || isMarketQuoteNews(title)) continue;
        const summaryText = value(
          item.description || item.summary || item.content,
        ).slice(0, 5000);
        const published = value(item.pubDate || item.published || item.updated);
        const syncDays = Number(route.sync_range);
        if ([30, 60, 90].includes(syncDays) && (!Number.isFinite(Date.parse(published)) ||
          Date.parse(published) < Date.now() - syncDays * 86_400_000)) continue;
        let matchedTechnology = false;
        for (const technology of technologies) {
          if (
            topic &&
            technology.name !== topic.name &&
            !`${title} ${summaryText}`.includes(String(technology.name))
          )
            continue;
          if (
            !topic &&
            !`${title} ${summaryText}`.includes(String(technology.name))
          )
            continue;
          try {
            matchedTechnology = true;
            if (recordRsshubCandidate(db, { routeId: String(route.id), technologyId: String(technology.id),
              technologyName: String(technology.name), title, url,
              publishedAt: Number.isNaN(Date.parse(published)) ? null : new Date(published).toISOString(),
              summary: summaryText })) summary.added++;
          } catch {
            continue;
          }
        }
        if (topic && !matchedTechnology) {
          try {
            if (recordRsshubCandidate(db, { routeId: String(route.id), technologyId: null,
              technologyName: String(topic.name), title, url,
              publishedAt: Number.isNaN(Date.parse(published)) ? null : new Date(published).toISOString(),
              summary: summaryText })) summary.added++;
          } catch {
            continue;
          }
        }
      }
      db.prepare(
        "UPDATE rsshub_routes SET last_pull_at=?,last_error=NULL WHERE id=?",
      ).run(now(), route.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      db.prepare("UPDATE rsshub_routes SET last_error=? WHERE id=?").run(
        message,
        route.id,
      );
      summary.failed++;
      summary.errors.push(`${route.name}：${message}`);
    }
  }
  return summary;
}
