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
import { addEvidence, audit } from "./store";

type Row = Record<string, any>;
const now = () => new Date().toISOString();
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
  db.prepare(
    `INSERT INTO rsshub_routes VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET domain_id=excluded.domain_id,name=excluded.name,path=excluded.path,enabled=excluded.enabled,updated_at=excluded.updated_at`,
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
  );
  audit(db, "rsshub_route", id, existing ? "update" : "create", {
    domainId,
    name,
    path,
  });
  return id;
}
export function deleteRoute(db: DatabaseSync, id: string) {
  db.prepare("DELETE FROM rsshub_routes WHERE id=?").run(id);
  audit(db, "rsshub_route", id, "delete", {});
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
          const before = (
            db
              .prepare(
                "SELECT count(*) AS n FROM evidence WHERE technology_id=? AND url=?",
              )
              .get(technology.id, url) as { n: number }
          ).n;
          try {
            addEvidence(db, {
              technologyId: technology.id,
              title,
              url,
              disclosedAt: Number.isNaN(Date.parse(published))
                ? null
                : new Date(published).toISOString(),
              contentExcerpt: summaryText,
              sourceKind: "rsshub",
            });
          } catch {
            continue;
          }
          const after = (
            db
              .prepare(
                "SELECT count(*) AS n FROM evidence WHERE technology_id=? AND url=?",
              )
              .get(technology.id, url) as { n: number }
          ).n;
          summary.added += after - before;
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
