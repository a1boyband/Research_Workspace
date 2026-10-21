import { DatabaseSync } from "node:sqlite";
import { openStore } from "./store";

type Row = Record<string, any>;

/** Idempotent, additive import. Historical records remain distinct from current v2 evidence. */
export function importV1Information(v1File: string, v2File: string) {
  const source = new DatabaseSync(v1File, { readOnly: true });
  const target = openStore(v2File);
  const counts = {
    information: 0,
    alerts: 0,
    localRoutes: 0,
    manualUrls: 0,
    rssCandidates: 0,
    archivedSources: 0,
    archivedDocuments: 0,
  };
  try {
    const v1Technologies = source
      .prepare("SELECT id,name,category FROM technologies")
      .all() as Row[];
    const v2Technologies = target
      .prepare("SELECT id,name FROM technologies")
      .all() as Row[];
    const v2ById = new Map(
      v2Technologies.map((item) => [String(item.id), String(item.id)]),
    );
    const v2ByName = new Map(
      v2Technologies.map((item) => [
        String(item.name).normalize("NFKC").trim().toLocaleLowerCase(),
        String(item.id),
      ]),
    );
    const v1ById = new Map(
      v1Technologies.map((item) => [String(item.id), item]),
    );
    const mapTechnology = (id: unknown) => {
      const old = v1ById.get(String(id));
      return {
        id:
          v2ById.get(String(id)) ||
          (old
            ? v2ByName.get(
                String(old.name).normalize("NFKC").trim().toLocaleLowerCase(),
              )
            : undefined) ||
          null,
        name: String(old?.name || "历史产业方向"),
        domain: String(old?.category || ""),
      };
    };
    const v1Domains = new Map(
      (
        source.prepare("SELECT id,name FROM technology_domains").all() as Row[]
      ).map((item) => [String(item.id), String(item.name)]),
    );
    const v2Domains = new Map(
      (target.prepare("SELECT id,name FROM domains").all() as Row[]).map(
        (item) => [
          String(item.name).normalize("NFKC").toLocaleLowerCase(),
          String(item.id),
        ],
      ),
    );
    target.exec("SAVEPOINT v1_information_import");
    try {
      const findingInsert =
        target.prepare(`INSERT OR IGNORE INTO legacy_information
        (id,technology_id,technology_name,domain_name,title,url,published_at,source_type,publisher,summary,relevance,stage_impact,is_key,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      for (const row of source
        .prepare("SELECT * FROM ai_findings")
        .all() as Row[]) {
        const tech = mapTechnology(row.technology_id);
        counts.information += Number(
          findingInsert.run(
            row.id,
            tech.id,
            tech.name,
            tech.domain,
            row.title,
            row.url,
            row.published_at,
            row.source_type || "",
            row.publisher || "",
            row.summary || "",
            row.relevance,
            row.stage_impact || "",
            row.is_key,
            row.created_at,
          ).changes,
        );
      }
      const alertInsert =
        target.prepare(`INSERT OR IGNORE INTO legacy_decision_alerts
        (id,technology_id,technology_name,ticker,kind,title,impact,action,source_url,source_date,read_at,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`);
      for (const row of source
        .prepare("SELECT * FROM decision_alerts")
        .all() as Row[]) {
        const tech = mapTechnology(row.technology_id);
        counts.alerts += Number(
          alertInsert.run(
            row.id,
            tech.id,
            tech.name,
            row.ticker || "",
            row.kind,
            row.title,
            row.impact || "",
            row.action || "",
            row.source_url,
            row.source_date,
            row.read_at,
            row.created_at,
          ).changes,
        );
      }
      const configInsert =
        target.prepare(`INSERT OR IGNORE INTO legacy_source_configs
        (id,domain_name,name,kind,channel,feed_url,hub_route,enabled,created_at) VALUES(?,?,?,?,?,?,?,?,?)`);
      const routeInsert = target.prepare(`INSERT OR IGNORE INTO rsshub_routes
        (id,domain_id,name,path,enabled,last_pull_at,last_error,created_at,updated_at,channel,sync_range) VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
      for (const row of source
        .prepare("SELECT * FROM domain_rss_subscriptions")
        .all() as Row[]) {
        const oldDomain = v1Domains.get(String(row.domain_id)) || "";
        counts.archivedSources += Number(
          configInsert.run(
            row.id,
            oldDomain,
            row.name,
            row.kind,
            row.channel || "",
            row.feed_url,
            row.hub_route || "",
            row.enabled,
            row.created_at,
          ).changes,
        );
        if (row.kind !== "rsshub_local" || !row.hub_route) continue;
        const domainId = v2Domains.get(
          (oldDomain === "半导体" ? "AI" : oldDomain)
            .normalize("NFKC")
            .toLocaleLowerCase(),
        );
        if (!domainId) continue;
        counts.localRoutes += Number(
          routeInsert.run(
            row.id,
            domainId,
            row.name,
            row.hub_route,
            row.enabled,
            null,
            null,
            row.created_at,
            row.updated_at,
            row.channel || "media",
            row.sync_range || "all",
          ).changes,
        );
      }
      const urlInsert =
        target.prepare(`INSERT OR IGNORE INTO manual_information_urls
        (id,technology_id,technology_name,url,title,last_checked_at,last_error,content_text,created_at)
        VALUES(?,?,?,?,?,?,?,?,?)`);
      for (const row of source
        .prepare("SELECT * FROM manual_information_urls")
        .all() as Row[]) {
        const tech = mapTechnology(row.technology_id);
        counts.manualUrls += Number(
          urlInsert.run(
            row.id,
            tech.id,
            tech.name,
            row.url,
            row.title || "",
            row.last_checked_at,
            row.last_error,
            "",
            row.created_at,
          ).changes,
        );
      }
      const documentInsert =
        target.prepare(`INSERT OR IGNORE INTO legacy_source_documents
        (id,technology_name,title,url,published_at,summary,status,content_text,created_at) VALUES(?,?,?,?,?,?,?,?,?)`);
      for (const row of source
        .prepare("SELECT * FROM source_documents")
        .all() as Row[]) {
        counts.archivedDocuments += Number(
          documentInsert.run(
            row.id,
            mapTechnology(row.technology_id).name,
            row.title,
            row.url,
            row.published_at,
            row.summary || "",
            row.status || "",
            row.content_text || "",
            row.created_at,
          ).changes,
        );
      }
      const candidateInsert =
        target.prepare(`INSERT OR IGNORE INTO rsshub_articles
        (id,route_id,technology_id,technology_name,title,url,published_at,summary,content_text,status,created_at)
        VALUES(?,NULL,?,?,?,?,?,?,?,?,?)`);
      for (const row of source
        .prepare(
          `SELECT d.* FROM source_documents d JOIN source_configs s ON s.id=d.source_id
        WHERE s.kind IN ('rss','rss_custom') AND d.status<>'dismissed' AND d.technology_id IS NOT NULL`,
        )
        .all() as Row[]) {
        const tech = mapTechnology(row.technology_id);
        if (!tech.id) continue;
        counts.rssCandidates += Number(
          candidateInsert.run(
            row.id,
            tech.id,
            tech.name,
            row.title,
            row.url,
            row.published_at,
            row.summary || "",
            row.content_text || "",
            "pending",
            row.created_at,
          ).changes,
        );
      }
      target.exec("RELEASE SAVEPOINT v1_information_import");
    } catch (error) {
      target.exec("ROLLBACK TO SAVEPOINT v1_information_import");
      target.exec("RELEASE SAVEPOINT v1_information_import");
      throw error;
    }
    return counts;
  } finally {
    source.close();
    target.close();
  }
}
