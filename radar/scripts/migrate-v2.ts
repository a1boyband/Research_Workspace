import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { openStore } from "../src/lib/v2/store";

type Row = Record<string, any>;
const sourcePath = resolve(
  process.argv[2] || join(process.cwd(), "data", "radar.db"),
);
const targetPath = resolve(
  process.argv[3] || join(process.cwd(), "data", "radar-v2.db"),
);
if (!existsSync(sourcePath)) throw new Error(`旧数据文件不存在：${sourcePath}`);
if (sourcePath === targetPath) throw new Error("迁移目标不能覆盖旧数据库");
const source = new DatabaseSync(sourcePath, { readOnly: true });
const target = openStore(targetPath);
const rows = (table: string) =>
  source.prepare(`SELECT * FROM ${table}`).all() as Row[];
const date = (value: unknown) => String(value || new Date().toISOString());
const text = (value: unknown) => String(value ?? "");
const tableExists = (table: string) =>
  Boolean(
    source
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
      .get(table),
  );
const migrate = () => {
  target.exec("BEGIN IMMEDIATE");
  try {
    const oldDomainIds = new Map<string, string>();
    for (const domain of rows("technology_domains")) {
      const domainName = text(domain.name) === "半导体" ? "AI" : text(domain.name);
      target
        .prepare(
          "INSERT OR IGNORE INTO domains(id,name,created_at) VALUES(?,?,?)",
        )
        .run(domain.id, domainName, date(domain.created_at));
      oldDomainIds.set(text(domain.name), text(domain.id));
    }
    for (const tag of rows("domain_research_tags"))
      target
        .prepare("INSERT OR IGNORE INTO research_tags VALUES(?,?,?,?)")
        .run(tag.id, tag.domain_id, tag.label, date(tag.created_at));
    const watched = new Set(
      rows("watchlist").map((row) => text(row.technology_id)),
    );
    for (const technology of rows("technologies")) {
      if (Number(technology.archived) || Number(technology.is_demo)) continue;
      const domainId = oldDomainIds.get(text(technology.category));
      if (!domainId) continue;
      const stage = /^[A-K]$/.test(text(technology.stage))
        ? technology.stage
        : null;
      target
        .prepare(
          `INSERT OR IGNORE INTO technologies(id,domain_id,name,definition,stage,watch_state,watch_reason,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          technology.id,
          domainId,
          technology.name,
          "",
          stage,
          watched.has(text(technology.id)) ? "watched" : "candidate",
          "",
          date(technology.created_at),
          date(technology.created_at),
        );
    }
    if (tableExists("technology_leader_targets")) {
      const leaders = rows("technology_leader_targets");
      for (const technologyId of new Set(
        leaders.map((row) => text(row.technology_id)),
      )) {
        const names = leaders
          .filter((row) => row.technology_id === technologyId)
          .map((row) => text(row.name || row.company_name))
          .filter(Boolean);
        target
          .prepare("UPDATE technologies SET leaders_json=? WHERE id=?")
          .run(JSON.stringify(names), technologyId);
      }
    }
    for (const route of rows("domain_rss_subscriptions")) {
      if (route.kind !== "rsshub_local") continue;
      target
        .prepare(
          "INSERT OR IGNORE INTO rsshub_routes VALUES(?,?,?,?,?,?,?,?,?)",
        )
        .run(
          route.id,
          route.domain_id,
          route.name,
          route.hub_route,
          route.enabled ? 1 : 0,
          null,
          null,
          date(route.created_at),
          date(route.updated_at),
        );
    }
    for (const topic of rows("cls_topics")) {
      target
        .prepare(
          `INSERT OR IGNORE INTO cls_topics(id,name,description,attention,categories_json,first_seen_at,last_seen_at,last_visible_at,last_visible_run_id,source_created_at,plate_id,plate_name,plate_checked_at,plate_attempted_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          topic.id,
          topic.name,
          topic.description,
          topic.attention,
          topic.categories_json,
          topic.first_seen_at,
          topic.last_seen_at,
          topic.last_visible_at,
          topic.last_visible_run_id,
          topic.source_created_at,
          topic.plate_id,
          topic.plate_name,
          topic.plate_checked_at,
          topic.plate_attempted_at,
        );
    }
    for (const meta of rows("cls_topic_meta"))
      target
        .prepare("INSERT OR IGNORE INTO cls_topic_meta VALUES(?,?)")
        .run(meta.key, meta.value);
    for (const profile of rows("ai_profiles"))
      target
        .prepare("INSERT OR IGNORE INTO ai_profiles VALUES(?,?,?,?,?,?,?,?)")
        .run(
          profile.id,
          profile.name,
          profile.base_url,
          profile.model,
          profile.task_model || "",
          profile.api_key_cipher || "",
          date(profile.created_at),
          date(profile.updated_at),
        );
    const settings = source
      .prepare("SELECT active_profile_id FROM ai_settings WHERE id='default'")
      .get() as Row | undefined;
    if (settings?.active_profile_id)
      target
        .prepare(
          "INSERT OR REPLACE INTO settings VALUES('active_profile_id',?)",
        )
        .run(settings.active_profile_id);
    // Configurable discovery seeds from the user's product notes; these are not verified project participants.
    const leaderSeeds = {
      US: ["NVIDIA", "Microsoft", "Google / Alphabet", "Amazon / AWS", "Meta", "AMD", "Intel", "Broadcom", "OpenAI", "Tesla"],
      CN: ["华为", "阿里巴巴", "腾讯", "百度", "字节跳动", "寒武纪", "中芯国际", "中际旭创", "海光信息", "长鑫科技"],
    };
    const aiDomainId = (target.prepare("SELECT id FROM domains WHERE name='AI'").get() as Row | undefined)?.id;
    for (const [region,names] of Object.entries(leaderSeeds))
      for (const name of names) {
        target.prepare("INSERT OR IGNORE INTO leader_watch(id,name,region,enabled,created_at) VALUES(?,?,?,?,?)").run(randomUUID(),name,region,1,new Date().toISOString());
        const leader = target.prepare("SELECT id FROM leader_watch WHERE name=?").get(name) as Row | undefined;
        if (aiDomainId && leader) target.prepare("INSERT OR IGNORE INTO domain_leaders VALUES(?,?)").run(aiDomainId,leader.id);
      }
    // Old articles are imported only as unreviewed candidates. Historical AI claims remain in the backup.
    for (const doc of rows("source_documents")) {
      if (!doc.technology_id || !doc.url || !doc.title) continue;
      const content = text(doc.content_text || doc.summary).slice(0, 12000);
      const hash = createHash("sha256")
        .update(`${doc.url}\n${content}`)
        .digest("hex");
      target
        .prepare(
          `INSERT OR IGNORE INTO evidence(id,technology_id,title,url,publisher,disclosed_at,collected_at,content_excerpt,claim,stance,source_kind,source_hash,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          doc.id,
          doc.technology_id,
          doc.title,
          doc.url,
          "",
          doc.published_at,
          date(doc.created_at),
          content,
          "",
          "neutral",
          "legacy_article",
          hash,
          date(doc.created_at),
        );
    }
    const knownTechnology = new Set((target.prepare("SELECT id FROM technologies").all() as Row[]).map(row => text(row.id)));
    const importCandidate = (technologyId: unknown,title: unknown,urlInput: unknown,publisher: unknown,disclosedAt: unknown,excerptInput: unknown,collectedAt: unknown,kind: string) => {
      const url=text(urlInput);
      const excerpt=text(excerptInput).slice(0,12000);
      if (!knownTechnology.has(text(technologyId)) || !/^https?:\/\//i.test(url) || !title) return;
      const hash=createHash("sha256").update(`${url}\n${excerpt}`).digest("hex");
      target.prepare(`INSERT OR IGNORE INTO evidence(id,technology_id,title,url,publisher,disclosed_at,collected_at,content_excerpt,claim,stance,source_kind,source_hash,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        randomUUID(),text(technologyId),text(title).slice(0,300),url.slice(0,2000),text(publisher).slice(0,120),disclosedAt ? text(disclosedAt) : null,date(collectedAt),excerpt,"","neutral",kind,hash,date(collectedAt));
    };
    for (const finding of rows("ai_findings"))
      importCandidate(finding.technology_id,finding.title,finding.url,finding.publisher,finding.published_at,finding.summary,finding.created_at,"legacy_ai_finding");
    for (const raw of rows("research_evidence")) {
      let body:Row={};
      try { body=JSON.parse(text(raw.body)); } catch { continue; }
      importCandidate(raw.technology_id,body.title || raw.url,raw.url,body.publisher,body.date,body.summary || body.content || "",raw.observed_at,"legacy_research");
    }
    for (const manual of rows("manual_information_urls"))
      importCandidate(manual.technology_id,manual.title || manual.url,manual.url,"",null,"",manual.created_at,"legacy_manual_url");
    target.exec("COMMIT");
  } catch (error) {
    target.exec("ROLLBACK");
    throw error;
  }
};
migrate();
console.log(
  JSON.stringify(
    Object.fromEntries(
      [
        "domains",
        "technologies",
        "research_tags",
        "rsshub_routes",
        "cls_topics",
        "evidence",
        "ai_profiles",
      ].map((table) => [
        table,
        (
          target.prepare(`SELECT count(*) AS n FROM ${table}`).get() as {
            n: number;
          }
        ).n,
      ]),
    ),
  ),
);
source.close();
target.close();
