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
import { intakeInformation } from "./information-intake";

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
  if (input.technologyId) {
    const domainLead = db.prepare("SELECT id FROM rsshub_articles WHERE technology_id IS NULL AND route_id IS ? AND url=?")
      .get(input.routeId, input.url) as Row | undefined;
    if (domainLead) {
      db.prepare("UPDATE rsshub_articles SET technology_id=?,technology_name=? WHERE id=?")
        .run(input.technologyId, input.technologyName, domainLead.id);
      return true;
    }
  }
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
  const technologyId = String(input.technologyId || "") || null;
  if (technologyId && !db.prepare("SELECT 1 FROM technologies WHERE id=? AND domain_id=?").get(technologyId, domainId))
    throw new Error("二级产业方向不属于所选一级领域");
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
    `INSERT INTO rsshub_routes(id,domain_id,technology_id,name,path,enabled,last_pull_at,last_error,created_at,updated_at,channel,sync_range) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET domain_id=excluded.domain_id,technology_id=excluded.technology_id,name=excluded.name,path=excluded.path,enabled=excluded.enabled,channel=excluded.channel,sync_range=excluded.sync_range,updated_at=excluded.updated_at`,
  ).run(
    id,
    domainId,
    technologyId,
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
    technologyId,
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
const industryKeywords: Record<string, RegExp> = {
  "玻璃基板/TGV": /玻璃基板|TGV|玻璃芯|封装基板/u,
  "人形机器人": /人形机器人|Optimus|宇树|智元|双足机器人|Isaac/u,
  "具身智能": /具身智能|具身公司|具身数据/u,
  "智能工业机器人": /工业机器人|智能制造|工业智能体|机器人进工厂/u,
  "自动驾驶": /自动驾驶|智能驾驶|智驾|智能网联|Robotaxi|Cybercab|L3级|L4|Waymo|小马智行|无人车/u,
};
export function articleMatchesIndustry(name: string, title: string, summary = "") {
  const pattern = industryKeywords[name];
  return pattern ? pattern.test(title) || pattern.test(summary) :
    title.includes(name) || summary.includes(name);
}
export async function pullRoutes(db: DatabaseSync, scope: { domainId?: string; technologyId?: string; collectOnly?: boolean } = {}) {
  const newArticleIndustries = new Set<string>();
  const routes = db
    .prepare(`SELECT * FROM rsshub_routes WHERE enabled=1
      AND (? IS NULL OR domain_id=?)
      AND (? IS NULL OR technology_id IS NULL OR technology_id=?) ORDER BY created_at`)
    .all(scope.domainId || null, scope.domainId || null, scope.technologyId || null, scope.technologyId || null) as Row[];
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
      const technologies = route.technology_id
        ? db.prepare("SELECT id,name FROM technologies WHERE id=?").all(route.technology_id) as Row[]
        : db
        .prepare(
          "SELECT id,name FROM technologies WHERE domain_id=?",
        )
        .all(route.domain_id) as Row[];
      for (const item of items) {
        const title = value(item.title).slice(0, 300);
        const url = link(item.link).slice(0, 2000);
        if (!title || !url || isMarketQuoteNews(title)) continue;
        const summaryText = value(
          item.description || item.summary || item.content,
        ).slice(0, 5000);
        // `updated` may be a feed edit time; it is not proof of article publication.
        const published = value(item.pubDate || item.published);
        const syncDays = Number(route.sync_range);
        if ([30, 60, 90].includes(syncDays) && Number.isFinite(Date.parse(published)) &&
          Date.parse(published) < Date.now() - syncDays * 86_400_000) continue;
        let matchedTechnology = false;
        for (const technology of technologies) {
          if (!articleMatchesIndustry(String(technology.name), title, summaryText)) continue;
          matchedTechnology = true;
          if (route.technology_id) {
            if (recordRsshubCandidate(db, { routeId: String(route.id), technologyId: String(technology.id),
              technologyName: String(technology.name), title, url,
              publishedAt: Number.isNaN(Date.parse(published)) ? null : new Date(published).toISOString(), summary: summaryText })) {
              summary.added++;
              newArticleIndustries.add(String(technology.id));
            }
            intakeInformation(db, { technologyId: String(technology.id), title, url, summary: summaryText,
              publishedAt: Number.isNaN(Date.parse(published)) ? null : new Date(published).toISOString() });
            break;
          }
          try {
            if (recordRsshubCandidate(db, { routeId: String(route.id), technologyId: String(technology.id),
              technologyName: String(technology.name), title, url,
              publishedAt: Number.isNaN(Date.parse(published)) ? null : new Date(published).toISOString(),
              summary: summaryText })) {
              summary.added++;
              newArticleIndustries.add(String(technology.id));
            }
            intakeInformation(db, { technologyId: String(technology.id), title, url, summary: summaryText,
              publishedAt: Number.isNaN(Date.parse(published)) ? null : new Date(published).toISOString() });
          } catch {
            continue;
          }
        }
        // A route without a chosen industry can retain a domain-level lead for
        // later research. It is never auto-filed as industry evidence.
        if (!matchedTechnology && !route.technology_id) {
          if (recordRsshubCandidate(db, { routeId: String(route.id), technologyId: null,
            technologyName: String(route.name), title, url,
            publishedAt: Number.isNaN(Date.parse(published)) ? null : new Date(published).toISOString(),
            summary: summaryText })) summary.added++;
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
  if (!scope.collectOnly && newArticleIndustries.size) {
    const { startCompanyStageResearch } = await import("./company-stage-research");
    for (const technologyId of newArticleIndustries) startCompanyStageResearch(db, technologyId);
  }
  return summary;
}
