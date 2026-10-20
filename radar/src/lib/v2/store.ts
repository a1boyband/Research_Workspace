import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { commercialScore, commercialState, scoreCommercialLevels, type CommercialLevels, type CommercialScores, type Stage } from "./domain";

type Row = Record<string, any>;
const stamp = () => new Date().toISOString();
const clean = (value: unknown, max = 1000) =>
  String(value ?? "")
    .trim()
    .slice(0, max);
const required = (value: unknown, label: string, max = 1000) => {
  const result = clean(value, max);
  if (!result) throw new Error(`${label}不能为空`);
  return result;
};
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
let singleton: DatabaseSync | null = null;

export function openStore(file: string) {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS domains(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS research_tags(id TEXT PRIMARY KEY,domain_id TEXT NOT NULL REFERENCES domains(id) ON DELETE CASCADE,label TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(domain_id,label));
    CREATE TABLE IF NOT EXISTS technologies(id TEXT PRIMARY KEY,domain_id TEXT NOT NULL REFERENCES domains(id),name TEXT NOT NULL,definition TEXT NOT NULL DEFAULT '',aliases_json TEXT NOT NULL DEFAULT '[]',stage TEXT,commercial_status TEXT NOT NULL DEFAULT 'unverified',watch_state TEXT NOT NULL DEFAULT 'candidate',watch_reason TEXT NOT NULL DEFAULT '',disconfirming_json TEXT NOT NULL DEFAULT '[]',leaders_json TEXT NOT NULL DEFAULT '[]',created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(domain_id,name));
    CREATE TABLE IF NOT EXISTS deleted_technologies(name_key TEXT PRIMARY KEY,name TEXT NOT NULL,deleted_at TEXT NOT NULL,expires_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS technology_discoveries(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,leader_id TEXT REFERENCES leader_watch(id) ON DELETE SET NULL,source_urls_json TEXT NOT NULL DEFAULT '[]',impact_rationale TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(technology_id,leader_id));
    CREATE TABLE IF NOT EXISTS technology_discovery_profiles(technology_id TEXT PRIMARY KEY REFERENCES technologies(id) ON DELETE CASCADE,stage TEXT,stage_reason TEXT NOT NULL DEFAULT '',definition TEXT NOT NULL DEFAULT '',leaders_json TEXT NOT NULL DEFAULT '[]',source_urls_json TEXT NOT NULL DEFAULT '[]',updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS technology_proposals(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,definition TEXT NOT NULL,leaders_json TEXT NOT NULL,evidence_urls_json TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'proposed',decision_note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,decided_at TEXT);
    CREATE TABLE IF NOT EXISTS theses(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,bottleneck TEXT NOT NULL DEFAULT '',demand_driver TEXT NOT NULL DEFAULT '',solution TEXT NOT NULL DEFAULT '',alternatives TEXT NOT NULL DEFAULT '',commercial_necessity TEXT NOT NULL DEFAULT '',economics TEXT NOT NULL DEFAULT '',scores_json TEXT NOT NULL DEFAULT '{}',score INTEGER,coverage INTEGER NOT NULL DEFAULT 0,review_state TEXT NOT NULL DEFAULT 'draft',version INTEGER NOT NULL DEFAULT 1,evidence_urls_json TEXT NOT NULL DEFAULT '[]',created_at TEXT NOT NULL,updated_at TEXT NOT NULL,score_model_version INTEGER NOT NULL DEFAULT 1,floor_score REAL,scored_weight_coverage INTEGER NOT NULL DEFAULT 0,verified_coverage INTEGER NOT NULL DEFAULT 0,levels_json TEXT NOT NULL DEFAULT '{}',score_details_json TEXT NOT NULL DEFAULT '{}',commercial_state TEXT NOT NULL DEFAULT 'S0',risk_state TEXT NOT NULL DEFAULT 'normal',missing_gates_json TEXT NOT NULL DEFAULT '[]',scope_route TEXT NOT NULL DEFAULT '',scope_application TEXT NOT NULL DEFAULT '',scope_bottleneck TEXT NOT NULL DEFAULT '',evidence_snapshot_json TEXT NOT NULL DEFAULT '[]',change_reason TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS industry_portraits(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,version INTEGER NOT NULL,portrait_json TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(technology_id,version));
    CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,company TEXT NOT NULL,route TEXT NOT NULL DEFAULT '',product TEXT NOT NULL DEFAULT '',application TEXT NOT NULL DEFAULT '',customer TEXT NOT NULL DEFAULT '',role TEXT NOT NULL DEFAULT 'potential',stage TEXT,stage_state TEXT NOT NULL DEFAULT 'unverified',next_gate TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(technology_id,company,route,product,application,customer));
    CREATE TABLE IF NOT EXISTS project_proposals(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,changes_json TEXT NOT NULL,evidence_urls_json TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'proposed',decision_note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,decided_at TEXT);
    CREATE TABLE IF NOT EXISTS evidence(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,title TEXT NOT NULL,url TEXT NOT NULL,publisher TEXT NOT NULL DEFAULT '',event_at TEXT,disclosed_at TEXT,collected_at TEXT NOT NULL,content_excerpt TEXT NOT NULL DEFAULT '',claim TEXT NOT NULL DEFAULT '',stance TEXT NOT NULL DEFAULT 'neutral',source_kind TEXT NOT NULL DEFAULT 'manual',source_hash TEXT NOT NULL,review_state TEXT NOT NULL DEFAULT 'unreviewed',review_note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,scope_route TEXT NOT NULL DEFAULT '',scope_application TEXT NOT NULL DEFAULT '',scope_bottleneck TEXT NOT NULL DEFAULT '',fact_group TEXT NOT NULL DEFAULT '',UNIQUE(technology_id,url,source_hash));
    CREATE TABLE IF NOT EXISTS gates(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,from_stage TEXT,to_stage TEXT NOT NULL,criterion TEXT NOT NULL,observed TEXT NOT NULL DEFAULT '',evidence_ids_json TEXT NOT NULL DEFAULT '[]',state TEXT NOT NULL DEFAULT 'proposed',decision_note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,decided_at TEXT);
    CREATE TABLE IF NOT EXISTS milestones(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,title TEXT NOT NULL,target_at TEXT,expected_impact TEXT NOT NULL DEFAULT '',trigger_action TEXT NOT NULL DEFAULT '',state TEXT NOT NULL DEFAULT 'pending',created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,evidence_id TEXT REFERENCES evidence(id) ON DELETE SET NULL,milestone_id TEXT REFERENCES milestones(id) ON DELETE SET NULL,kind TEXT NOT NULL,title TEXT NOT NULL,impact TEXT NOT NULL DEFAULT '',suggested_action TEXT NOT NULL DEFAULT '',review_state TEXT NOT NULL DEFAULT 'proposed',read_at TEXT,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS rsshub_routes(id TEXT PRIMARY KEY,domain_id TEXT NOT NULL REFERENCES domains(id) ON DELETE CASCADE,name TEXT NOT NULL,path TEXT NOT NULL UNIQUE,enabled INTEGER NOT NULL DEFAULT 1,last_pull_at TEXT,last_error TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS cls_topics(id INTEGER PRIMARY KEY,name TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',attention INTEGER NOT NULL DEFAULT 0,categories_json TEXT NOT NULL DEFAULT '[]',first_seen_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,last_visible_at TEXT,last_visible_run_id TEXT,source_created_at TEXT,plate_id INTEGER,plate_name TEXT,plate_checked_at TEXT,plate_attempted_at TEXT);
    CREATE TABLE IF NOT EXISTS cls_topic_sync(id TEXT PRIMARY KEY,status TEXT NOT NULL,mode TEXT NOT NULL,found INTEGER NOT NULL DEFAULT 0,added INTEGER NOT NULL DEFAULT 0,error TEXT,started_at TEXT NOT NULL,finished_at TEXT);
    CREATE TABLE IF NOT EXISTS cls_topic_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ai_profiles(id TEXT PRIMARY KEY,name TEXT NOT NULL,base_url TEXT NOT NULL,model TEXT NOT NULL,task_model TEXT NOT NULL DEFAULT '',api_key_cipher TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ai_jobs(id TEXT PRIMARY KEY,kind TEXT NOT NULL,subject_id TEXT NOT NULL,status TEXT NOT NULL,progress TEXT NOT NULL DEFAULT '',error TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS leader_watch(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,region TEXT NOT NULL DEFAULT '',enabled INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS domain_leaders(domain_id TEXT NOT NULL REFERENCES domains(id) ON DELETE CASCADE,leader_id TEXT NOT NULL REFERENCES leader_watch(id) ON DELETE CASCADE,PRIMARY KEY(domain_id,leader_id));
    CREATE TABLE IF NOT EXISTS research_cache(key TEXT PRIMARY KEY,result_json TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ai_runs(id TEXT PRIMARY KEY,job_id TEXT,kind TEXT NOT NULL,model TEXT NOT NULL,request_json TEXT NOT NULL,response_json TEXT NOT NULL,status TEXT NOT NULL,error TEXT,created_at TEXT NOT NULL,completed_at TEXT);
    CREATE TABLE IF NOT EXISTS configuration_errors(id TEXT PRIMARY KEY,area TEXT NOT NULL,subject TEXT NOT NULL,detail TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS audit_log(id TEXT PRIMARY KEY,entity_type TEXT NOT NULL,entity_id TEXT NOT NULL,action TEXT NOT NULL,detail_json TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS evidence_by_technology ON evidence(technology_id,collected_at DESC);
    CREATE INDEX IF NOT EXISTS events_by_read ON events(read_at,created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS event_by_evidence_milestone ON events(evidence_id,milestone_id) WHERE evidence_id IS NOT NULL AND milestone_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS ai_jobs_by_status ON ai_jobs(status,created_at DESC);`);
  const leaderColumns = db.prepare("PRAGMA table_info(leader_watch)").all() as Row[];
  if (leaderColumns.some((column) => column.name === "role"))
    db.exec("ALTER TABLE leader_watch DROP COLUMN role");
  const thesisColumns = db.prepare("PRAGMA table_info(theses)").all() as Row[];
  if (!thesisColumns.some((column) => column.name === "evidence_urls_json"))
    db.exec("ALTER TABLE theses ADD COLUMN evidence_urls_json TEXT NOT NULL DEFAULT '[]'");
  const assessmentColumns: Record<string, string> = {
    score_model_version: "INTEGER NOT NULL DEFAULT 1", floor_score: "REAL",
    scored_weight_coverage: "INTEGER NOT NULL DEFAULT 0", verified_coverage: "INTEGER NOT NULL DEFAULT 0", levels_json: "TEXT NOT NULL DEFAULT '{}'",
    score_details_json: "TEXT NOT NULL DEFAULT '{}'", commercial_state: "TEXT NOT NULL DEFAULT 'S0'",
    risk_state: "TEXT NOT NULL DEFAULT 'normal'", missing_gates_json: "TEXT NOT NULL DEFAULT '[]'",
    scope_route: "TEXT NOT NULL DEFAULT ''", scope_application: "TEXT NOT NULL DEFAULT ''",
    scope_bottleneck: "TEXT NOT NULL DEFAULT ''", evidence_snapshot_json: "TEXT NOT NULL DEFAULT '[]'",
    change_reason: "TEXT NOT NULL DEFAULT ''",
  };
  for (const [column, definition] of Object.entries(assessmentColumns))
    if (!thesisColumns.some((item) => item.name === column))
      db.exec(`ALTER TABLE theses ADD COLUMN ${column} ${definition}`);
  if (!thesisColumns.some((item) => item.name === "scored_weight_coverage"))
    db.exec("UPDATE theses SET scored_weight_coverage=coverage WHERE score_model_version=1");
  const evidenceColumns = db.prepare("PRAGMA table_info(evidence)").all() as Row[];
  for (const column of ["scope_route", "scope_application", "scope_bottleneck", "fact_group"])
    if (!evidenceColumns.some((item) => item.name === column))
      db.exec(`ALTER TABLE evidence ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
  db.prepare(`UPDATE technologies SET definition='',updated_at=?
    WHERE definition<>'' AND created_at=updated_at
      AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.entity_type='technology' AND a.entity_id=technologies.id AND a.action IN ('update','ai_assessment'))
      AND NOT EXISTS (SELECT 1 FROM technology_proposals p WHERE p.technology_id=technologies.id AND p.state='confirmed')`).run(stamp());
  db.prepare(`UPDATE gates SET state='superseded',decision_note='技术级 AI 阶段现直接生效；旧待复核建议作废',decided_at=?
    WHERE project_id IS NULL AND state='proposed' AND observed='AI 建议，待人工对照原文复核'`).run(stamp());
  db.prepare("UPDATE technology_proposals SET state='superseded',decision_note='技术介绍与牵头企业现按来源直接写入',decided_at=? WHERE state='proposed'")
    .run(stamp());
  db.prepare(
    "UPDATE ai_jobs SET status='interrupted',error='服务已重启，请重新运行',updated_at=? WHERE status IN ('running','queued')",
  ).run(stamp());
  return db;
}

export function getStore() {
  if (!singleton)
    singleton = openStore(
      process.env.RADAR_V2_DB_PATH ||
        join(process.cwd(), "data", "radar-v2.db"),
    );
  return singleton;
}

export function audit(
  db: DatabaseSync,
  entityType: string,
  entityId: string,
  action: string,
  detail: unknown,
) {
  db.prepare("INSERT INTO audit_log VALUES(?,?,?,?,?,?)").run(
    randomUUID(),
    entityType,
    entityId,
    action,
    JSON.stringify(detail),
    stamp(),
  );
}

export function snapshot(db = getStore()) {
  const all = (sql: string) => db.prepare(sql).all() as Row[];
  return {
    domains: all("SELECT * FROM domains ORDER BY created_at"),
    tags: all("SELECT * FROM research_tags ORDER BY domain_id,label"),
    technologies: all("SELECT * FROM technologies ORDER BY updated_at DESC"),
    discoveries: all("SELECT * FROM technology_discoveries ORDER BY updated_at DESC LIMIT 200"),
    discoveryProfiles: all("SELECT * FROM technology_discovery_profiles ORDER BY updated_at DESC"),
    theses: all("SELECT * FROM theses ORDER BY updated_at DESC,version DESC"),
    industryPortraits: all("SELECT p.* FROM industry_portraits p JOIN (SELECT technology_id,max(version) AS version FROM industry_portraits GROUP BY technology_id) latest ON latest.technology_id=p.technology_id AND latest.version=p.version ORDER BY p.created_at DESC"),
    projects: all("SELECT * FROM projects ORDER BY updated_at DESC"),
    projectProposals: all("SELECT * FROM project_proposals ORDER BY created_at DESC LIMIT 100"),
    evidence: all(
      "SELECT * FROM evidence ORDER BY collected_at DESC LIMIT 500",
    ),
    gates: all("SELECT * FROM gates ORDER BY created_at DESC"),
    milestones: all("SELECT * FROM milestones ORDER BY updated_at DESC"),
    events: all("SELECT * FROM events ORDER BY created_at DESC LIMIT 200"),
    routes: all("SELECT * FROM rsshub_routes ORDER BY created_at DESC"),
    profiles: all(
      "SELECT id,name,base_url,model,task_model,api_key_cipher <> '' AS has_key,created_at,updated_at FROM ai_profiles ORDER BY created_at",
    ),
    activeProfileId:
      (
        db
          .prepare("SELECT value FROM settings WHERE key='active_profile_id'")
          .get() as Row | undefined
      )?.value || null,
    jobs: all("SELECT * FROM ai_jobs ORDER BY created_at DESC LIMIT 30"),
    activeJobs: all("SELECT * FROM ai_jobs WHERE status IN ('queued','running') ORDER BY created_at DESC"),
    leaders: all("SELECT l.*,dl.domain_id FROM leader_watch l JOIN domain_leaders dl ON dl.leader_id=l.id ORDER BY dl.domain_id,l.region,l.name"),
    aiRuns: all(
      "SELECT id,job_id,kind,model,status,error,created_at,completed_at FROM ai_runs ORDER BY created_at DESC LIMIT 100",
    ),
    configurationErrors: all(
      "SELECT * FROM configuration_errors ORDER BY created_at DESC LIMIT 100",
    ),
  };
}

export function createDomain(db: DatabaseSync, name: unknown) {
  const id = randomUUID();
  db.prepare("INSERT INTO domains VALUES(?,?,?)").run(
    id,
    required(name, "一级领域", 80),
    stamp(),
  );
  audit(db, "domain", id, "create", { name });
  return id;
}

const splitTags = (value: unknown, label: string, maxLength: number) => {
  const raw = Array.isArray(value) ? value : String(value ?? "").split(/[、,，;；\r\n]+/);
  const names = new Map<string, string>();
  for (const item of raw) {
    const name = String(item ?? "").trim();
    if (!name) continue;
    if (name.length > maxLength) throw new Error(`${label}不能超过 ${maxLength} 字`);
    names.set(name.toLocaleLowerCase(), name);
  }
  if (!names.size) throw new Error(`${label}不能为空`);
  return [...names.values()];
};

export function addMediaTags(db: DatabaseSync, domainId: unknown, value: unknown) {
  const id = required(domainId, "一级领域ID", 100);
  if (!db.prepare("SELECT 1 FROM domains WHERE id=?").get(id)) throw new Error("一级领域不存在");
  const names = splitTags(value, "媒体标签", 100);
  const current = Number((db.prepare("SELECT count(*) AS n FROM research_tags WHERE domain_id=?").get(id) as Row).n);
  const missing = names.filter((name) => !db.prepare("SELECT 1 FROM research_tags WHERE domain_id=? AND label=? COLLATE NOCASE").get(id, name));
  if (current + missing.length > 100) throw new Error("单个领域最多配置 100 个媒体标签");
  db.exec("SAVEPOINT media_tags_add");
  try {
    for (const name of missing)
      db.prepare("INSERT INTO research_tags(id,domain_id,label,created_at) VALUES(?,?,?,?)").run(randomUUID(), id, name, stamp());
    audit(db, "media_tag", id, "add", { names: missing });
    db.exec("RELEASE SAVEPOINT media_tags_add");
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT media_tags_add");
    db.exec("RELEASE SAVEPOINT media_tags_add");
    throw error;
  }
  return missing.length;
}

export function addCoreCompanyTags(db: DatabaseSync, domainId: unknown, value: unknown) {
  const id = required(domainId, "一级领域ID", 100);
  if (!db.prepare("SELECT 1 FROM domains WHERE id=?").get(id)) throw new Error("一级领域不存在");
  const names = splitTags(value, "核心企业标签", 120);
  const current = Number((db.prepare("SELECT count(*) AS n FROM domain_leaders WHERE domain_id=?").get(id) as Row).n);
  const missing = names.filter((name) => !db.prepare("SELECT 1 FROM leader_watch l JOIN domain_leaders dl ON dl.leader_id=l.id WHERE dl.domain_id=? AND l.name=? COLLATE NOCASE").get(id, name));
  if (current + missing.length > 100) throw new Error("单个领域最多配置 100 家核心企业");
  db.exec("SAVEPOINT core_company_tags_add");
  try {
    for (const name of missing) {
      let leader = db.prepare("SELECT id FROM leader_watch WHERE name=? COLLATE NOCASE").get(name) as Row | undefined;
      if (!leader) {
        leader = { id: randomUUID() };
        db.prepare("INSERT INTO leader_watch(id,name,region,enabled,created_at) VALUES(?,?,?,?,?)").run(leader.id, name, "", 1, stamp());
      }
      db.prepare("INSERT OR IGNORE INTO domain_leaders(domain_id,leader_id) VALUES(?,?)").run(id, leader.id);
    }
    audit(db, "core_company_tag", id, "add", { names: missing });
    db.exec("RELEASE SAVEPOINT core_company_tags_add");
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT core_company_tags_add");
    db.exec("RELEASE SAVEPOINT core_company_tags_add");
    throw error;
  }
  return missing.length;
}

export function deleteCoreCompanyTag(db: DatabaseSync, domainId: unknown, leaderId: unknown) {
  const id = required(domainId, "一级领域ID", 100);
  const companyId = required(leaderId, "核心企业ID", 100);
  const leader = db.prepare("SELECT l.name FROM leader_watch l JOIN domain_leaders dl ON dl.leader_id=l.id WHERE dl.domain_id=? AND l.id=?").get(id, companyId) as Row | undefined;
  if (!leader) throw new Error("该领域没有这家核心企业");
  if (db.prepare("SELECT 1 FROM ai_jobs WHERE kind='leader-discovery' AND subject_id=? AND status IN ('queued','running') LIMIT 1").get(companyId))
    throw new Error("该企业的技术发现任务正在进行，请完成后再删除标签");
  db.prepare("DELETE FROM domain_leaders WHERE domain_id=? AND leader_id=?").run(id, companyId);
  audit(db, "core_company_tag", id, "delete", { leaderId: companyId, name: leader.name });
}

export function saveDomain(db: DatabaseSync, input: Row) {
  const id = required(input.id, "一级领域ID", 100);
  const name = required(input.name, "一级领域", 80);
  if (!db.prepare("SELECT 1 FROM domains WHERE id=?").get(id)) throw new Error("一级领域不存在");
  const raw = Array.isArray(input.coreCompanies)
    ? input.coreCompanies
    : String(input.coreCompanies || "").split(/\r?\n/);
  const companies = [...new Map(raw.map((value: unknown) => clean(value, 120))
    .filter(Boolean).map((value: string) => [value.toLocaleLowerCase(), value])).values()] as string[];
  if (companies.length > 100) throw new Error("单个领域最多配置 100 家核心企业");
  db.exec("SAVEPOINT domain_save");
  try {
    db.prepare("UPDATE domains SET name=? WHERE id=?").run(name, id);
    const keep: string[] = [];
    for (const company of companies) {
      let leader = db.prepare("SELECT id FROM leader_watch WHERE name=? COLLATE NOCASE").get(company) as Row | undefined;
      if (!leader) {
        const leaderId = randomUUID();
        db.prepare("INSERT INTO leader_watch(id,name,region,enabled,created_at) VALUES(?,?,?,?,?)").run(
          leaderId, company, "", 1, stamp(),
        );
        leader = { id: leaderId };
      }
      keep.push(String(leader.id));
      db.prepare("INSERT OR IGNORE INTO domain_leaders(domain_id,leader_id) VALUES(?,?)").run(id, leader.id);
    }
    for (const row of db.prepare("SELECT leader_id FROM domain_leaders WHERE domain_id=?").all(id) as Row[])
      if (!keep.includes(String(row.leader_id)))
        db.prepare("DELETE FROM domain_leaders WHERE domain_id=? AND leader_id=?").run(id, row.leader_id);
    audit(db, "domain", id, "update", { name, coreCompanies: companies });
    db.exec("RELEASE SAVEPOINT domain_save");
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT domain_save");
    db.exec("RELEASE SAVEPOINT domain_save");
    throw error;
  }
}

export function deleteDomain(db: DatabaseSync, id: string) {
  const domain = db.prepare("SELECT name FROM domains WHERE id=?").get(id) as Row | undefined;
  if (!domain) throw new Error("一级领域不存在");
  if (db.prepare("SELECT 1 FROM technologies WHERE domain_id=? LIMIT 1").get(id))
    throw new Error("请先删除或移走该领域的二级技术，再删除一级领域");
  db.exec("SAVEPOINT domain_delete");
  try {
    db.prepare("DELETE FROM domains WHERE id=?").run(id);
    audit(db, "domain", id, "delete", { name: domain.name });
    db.exec("RELEASE SAVEPOINT domain_delete");
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT domain_delete");
    db.exec("RELEASE SAVEPOINT domain_delete");
    throw error;
  }
}

export function createTechnology(db: DatabaseSync, input: Row) {
  const id = randomUUID();
  const domainId = required(input.domainId, "一级领域ID", 100);
  const name = required(input.name, "技术名称", 120);
  const nameKey = name.toLocaleLowerCase();
  if (input.autoDiscovered && db.prepare(
    "SELECT 1 FROM deleted_technologies WHERE name_key=? AND expires_at>?",
  ).get(nameKey, stamp())) throw new Error("该技术已删除，30 天内不再自动加入");
  db.prepare(
    "INSERT INTO technologies(id,domain_id,name,created_at,updated_at) VALUES(?,?,?,?,?)",
  ).run(id, domainId, name, stamp(), stamp());
  if (!input.autoDiscovered)
    db.prepare("DELETE FROM deleted_technologies WHERE name_key=?").run(nameKey);
  audit(db, "technology", id, "create", { domainId, name });
  return id;
}

export function deleteTechnology(db: DatabaseSync, id: string) {
  const technology = db.prepare("SELECT name,aliases_json FROM technologies WHERE id=?").get(id) as Row | undefined;
  if (!technology) throw new Error("二级技术不存在");
  const deletedAt = stamp();
  const expiresAt = new Date(Date.parse(deletedAt) + 30 * 24 * 60 * 60 * 1000).toISOString();
  db.exec("SAVEPOINT technology_delete");
  try {
    const aliases = JSON.parse(String(technology.aliases_json || "[]")) as string[];
    for (const name of [technology.name, ...aliases])
      db.prepare("INSERT INTO deleted_technologies(name_key,name,deleted_at,expires_at) VALUES(?,?,?,?) ON CONFLICT(name_key) DO UPDATE SET name=excluded.name,deleted_at=excluded.deleted_at,expires_at=excluded.expires_at").run(
        String(name).trim().toLocaleLowerCase(), name, deletedAt, expiresAt,
      );
    db.prepare("DELETE FROM technologies WHERE id=?").run(id);
    audit(db, "technology", id, "delete", { name: technology.name, suppressedUntil: expiresAt });
    db.exec("RELEASE SAVEPOINT technology_delete");
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT technology_delete");
    db.exec("RELEASE SAVEPOINT technology_delete");
    throw error;
  }
}

export function recordDiscoveredTechnology(db: DatabaseSync, input: Row) {
  const domainId = required(input.domainId, "一级领域ID", 100);
  const leaderId = required(input.leaderId, "核心企业ID", 100);
  const name = required(input.name, "技术名称", 120);
  if (!db.prepare("SELECT 1 FROM domain_leaders WHERE domain_id=? AND leader_id=?").get(domainId, leaderId))
    throw new Error("核心企业不属于该领域");
  if (db.prepare("SELECT 1 FROM deleted_technologies WHERE name_key=? AND expires_at>?").get(name.toLocaleLowerCase(), stamp()))
    return null;
  const sources = Array.isArray(input.sources) ? input.sources as Row[] : [];
  if (!sources.length) return null;
  db.exec("SAVEPOINT technology_discovery");
  try {
    const existing = (db.prepare("SELECT id,name,definition,aliases_json FROM technologies WHERE domain_id=?").all(domainId) as Row[])
      .find((row) => String(row.name).toLocaleLowerCase() === name.toLocaleLowerCase() ||
        (JSON.parse(String(row.aliases_json || "[]")) as string[])
          .some((alias) => alias.toLocaleLowerCase() === name.toLocaleLowerCase()));
    const technologyId = existing
      ? String(existing.id)
      : createTechnology(db, { domainId, name, autoDiscovered: true });
    const urls: string[] = [];
    for (const source of sources) {
      try {
        const url = String(source.url || "");
        addEvidence(db, {
          technologyId,
          title: source.title || `${name} · 技术发现原文`,
          url,
          publisher: source.publisher,
          disclosedAt: source.date || null,
          contentExcerpt: source.content || source.summary || "",
          sourceKind: source.sourceKind || (source.content ? "deepseek_fetch" : "deepseek_search"),
        });
        urls.push(url);
      } catch { /* ignore malformed upstream links */ }
    }
    if (!urls.length) throw new Error("技术发现没有有效原文链接");
    const prior = db.prepare("SELECT id,source_urls_json FROM technology_discoveries WHERE technology_id=? AND leader_id=?").get(technologyId, leaderId) as Row | undefined;
    if (prior) {
      const merged = [...new Set([...(JSON.parse(String(prior.source_urls_json)) as string[]), ...urls])];
      db.prepare("UPDATE technology_discoveries SET source_urls_json=?,impact_rationale=?,updated_at=? WHERE id=?").run(
        JSON.stringify(merged), clean(input.impactRationale, 2000), stamp(), prior.id,
      );
    } else db.prepare("INSERT INTO technology_discoveries VALUES(?,?,?,?,?,?,?)").run(
      randomUUID(), technologyId, leaderId, JSON.stringify([...new Set(urls)]),
      clean(input.impactRationale, 2000), stamp(), stamp(),
    );
    if (input.definition || input.stageProposal || (Array.isArray(input.leaders) && input.leaders.length))
      saveDiscoveryProfile(db, {
        technologyId,
        definition: input.definition,
        stage: input.stageProposal,
        stageReason: input.stageReason,
        leaders: input.leaders,
        sourceUrls: urls,
      });
    applyTechnologyAiAssessment(db, {
      technologyId, definition: input.definition, definitionSourceUrls: urls,
      stage: input.stageProposal, stageReason: input.stageReason,
      stageSourceUrls: input.stageSourceUrls,
      leaderHints: input.leaderHints,
    });
    audit(db, "technology", technologyId, "discovered", { leaderId, urls, impactRationale: input.impactRationale });
    db.exec("RELEASE SAVEPOINT technology_discovery");
    return technologyId;
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT technology_discovery");
    db.exec("RELEASE SAVEPOINT technology_discovery");
    throw error;
  }
}

export function saveDiscoveryProfile(db: DatabaseSync, input: Row) {
  const technologyId = required(input.technologyId, "技术ID", 100);
  if (!db.prepare("SELECT 1 FROM technologies WHERE id=?").get(technologyId))
    throw new Error("技术不存在");
  const urls = Array.isArray(input.sourceUrls)
    ? [...new Set(input.sourceUrls.map(String).filter((url: string) =>
        Boolean(db.prepare("SELECT 1 FROM evidence WHERE technology_id=? AND url=?").get(technologyId, url))))]
    : [];
  if (!urls.length) throw new Error("发现资料必须引用已入库的来源");
  const previous = db.prepare("SELECT * FROM technology_discovery_profiles WHERE technology_id=?").get(technologyId) as Row | undefined;
  const proposedStage = clean(input.stage, 1);
  const stage = /^[A-K]$/.test(proposedStage) ? proposedStage :
    input.clearStage === true ? null : previous?.stage || null;
  const definition = clean(input.definition, 5000) || String(previous?.definition || "");
  const leaders = Array.isArray(input.leaders)
    ? [...new Set(input.leaders.map((name: unknown) => clean(name, 120)).filter(Boolean))].slice(0, 20)
    : [];
  const mergedLeaders = leaders.length ? leaders : JSON.parse(String(previous?.leaders_json || "[]"));
  const mergedUrls = [...new Set([...JSON.parse(String(previous?.source_urls_json || "[]")) as string[], ...urls])];
  db.prepare(`INSERT INTO technology_discovery_profiles VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(technology_id) DO UPDATE SET stage=excluded.stage,stage_reason=excluded.stage_reason,
      definition=excluded.definition,leaders_json=excluded.leaders_json,source_urls_json=excluded.source_urls_json,updated_at=excluded.updated_at`)
    .run(technologyId, stage, stage ? clean(input.stageReason, 1000) :
      input.clearStage === true ? "" : String(previous?.stage_reason || ""),
      definition, JSON.stringify(mergedLeaders), JSON.stringify(mergedUrls), stamp());
  audit(db, "technology_discovery_profile", technologyId, previous ? "update" : "create", { stage, leaders: mergedLeaders, urls });
}

export function applyTechnologyAiAssessment(db: DatabaseSync, input: Row) {
  const technologyId = required(input.technologyId, "技术ID", 100);
  const current = db.prepare("SELECT stage,definition,leaders_json FROM technologies WHERE id=?")
    .get(technologyId) as Row | undefined;
  if (!current) throw new Error("技术不存在");
  const cited = (urls: unknown) => Array.isArray(urls)
    ? [...new Set(urls.map(String).filter((url: string) => Boolean(db.prepare(
      "SELECT 1 FROM evidence WHERE technology_id=? AND url=? AND (review_state='verified' OR (review_state IN ('auto_accepted','ai_accepted') AND stance<>'contradicts'))",
    ).get(technologyId, url))))] : [];
  const definition = clean(input.definition, 5000);
  const definitionUrls = cited(input.definitionSourceUrls);
  const proposedStage = clean(input.stage, 1);
  const stageUrls = cited(input.stageSourceUrls);
  const nextDefinition = definition.length >= 12 && definitionUrls.length ? definition : String(current.definition || "");
  const nextStage = /^[A-K]$/.test(proposedStage) && stageUrls.length ? proposedStage : current.stage;
  const sourcedLeaders = Array.isArray(input.leaderHints)
    ? input.leaderHints.map((hint: Row) => ({ name: clean(hint?.name, 120), urls: cited(hint?.sourceUrls) }))
      .filter((hint: {name:string;urls:string[]}) => hint.name && hint.urls.length).slice(0, 20)
    : [];
  const existingLeaders = JSON.parse(String(current.leaders_json || "[]")) as string[];
  const nextLeaders = [...new Set([...existingLeaders, ...sourcedLeaders.map((hint: {name:string}) => hint.name)])];
  const acceptedUrls = [...new Set([
    ...(definition.length >= 12 ? definitionUrls : []),
    ...(/^[A-K]$/.test(proposedStage) ? stageUrls : []),
    ...sourcedLeaders.flatMap((hint: {urls:string[]}) => hint.urls),
  ])];
  if (nextDefinition === current.definition && nextStage === current.stage &&
      nextLeaders.length === existingLeaders.length &&
      !acceptedUrls.some((url) => db.prepare("SELECT 1 FROM evidence WHERE technology_id=? AND url=? AND review_state='unreviewed'")
        .get(technologyId, url))) return;
  db.exec("SAVEPOINT technology_ai_assessment");
  try {
    db.prepare("UPDATE technologies SET definition=?,stage=?,leaders_json=?,updated_at=? WHERE id=?")
      .run(nextDefinition, nextStage || null, JSON.stringify(nextLeaders), stamp(), technologyId);
    if (nextStage && nextStage !== current.stage)
      db.prepare("INSERT INTO gates(id,technology_id,from_stage,to_stage,criterion,observed,evidence_ids_json,state,decision_note,created_at,decided_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
        .run(randomUUID(), technologyId, current.stage || null, nextStage,
          "AI 技术阶段研判", clean(input.stageReason, 1000), JSON.stringify(stageUrls),
          "ai_applied", "AI 自动采纳；可在候选池手动编辑", stamp(), stamp());
    for (const url of acceptedUrls)
      db.prepare("UPDATE evidence SET review_state='auto_accepted',review_note='技术阶段或技术介绍由 AI 直接采纳；未经人工核验' WHERE technology_id=? AND url=? AND review_state='unreviewed' AND stance<>'contradicts'")
        .run(technologyId, url);
    audit(db, "technology", technologyId, "ai_assessment", {
      fromStage: current.stage, toStage: nextStage,
      definitionUpdated: nextDefinition !== current.definition,
      leadersAdded: nextLeaders.filter((name) => !existingLeaders.includes(name)),
      definitionUrls, stageUrls,
    });
    db.exec("RELEASE SAVEPOINT technology_ai_assessment");
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT technology_ai_assessment");
    db.exec("RELEASE SAVEPOINT technology_ai_assessment");
    throw error;
  }
}

export function saveTechnology(db: DatabaseSync, input: Row) {
  const id = required(input.id, "技术ID", 100);
  const current = db
    .prepare("SELECT * FROM technologies WHERE id=?")
    .get(id) as Row | undefined;
  if (!current) throw new Error("技术不存在");
  const watched =
    input.watchState === "watched" ||
    input.watchState === "candidate" ||
    input.watchState === "dismissed"
      ? input.watchState
      : current.watch_state;
  const aliases = Array.isArray(input.aliases)
    ? [...new Set(input.aliases.map((name: unknown) => clean(name, 120)).filter(Boolean))]
    : JSON.parse(String(current.aliases_json));
  db.prepare(
    `UPDATE technologies SET domain_id=?,name=?,aliases_json=?,definition=?,commercial_status=?,watch_state=?,watch_reason=?,disconfirming_json=?,leaders_json=?,updated_at=? WHERE id=?`,
  ).run(
    required(input.domainId ?? current.domain_id, "一级领域ID", 100),
    required(input.name ?? current.name, "技术名称", 120),
    JSON.stringify(aliases),
    clean(input.definition ?? current.definition, 5000),
    clean(input.commercialStatus ?? current.commercial_status, 40),
    watched,
    clean(input.watchReason ?? current.watch_reason, 2000),
    JSON.stringify(
      input.disconfirming ?? JSON.parse(String(current.disconfirming_json)),
    ),
    JSON.stringify(input.leaders ?? JSON.parse(String(current.leaders_json))),
    stamp(),
    id,
  );
  audit(db, "technology", id, "update", input);
}

export function saveThesis(db: DatabaseSync, input: Row) {
  const technologyId = required(input.technologyId, "技术ID", 100);
    const existing = db
    .prepare(
      "SELECT id,version FROM theses WHERE technology_id=? ORDER BY version DESC LIMIT 1",
    )
    .get(technologyId) as Row | undefined;
  const scores = (
    input.scores && typeof input.scores === "object" ? input.scores : {}
  ) as CommercialScores;
  const isV2 = input.levels && typeof input.levels === "object";
  const levels = (isV2 ? input.levels : {}) as CommercialLevels;
  const result = isV2 ? scoreCommercialLevels(levels) : commercialScore(scores);
  const state = isV2 ? commercialState(levels, input.gates || {}, Boolean(input.hasVerifiedContradiction)) : null;
  const id = randomUUID();
  const version = Number(existing?.version || 0) + 1;
  db.prepare(
    `INSERT INTO theses(id,technology_id,bottleneck,demand_driver,solution,alternatives,commercial_necessity,economics,scores_json,score,coverage,review_state,version,evidence_urls_json,created_at,updated_at,score_model_version,floor_score,scored_weight_coverage,verified_coverage,levels_json,score_details_json,commercial_state,risk_state,missing_gates_json,scope_route,scope_application,scope_bottleneck,evidence_snapshot_json,change_reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    technologyId,
    clean(input.bottleneck, 5000),
    clean(input.demandDriver, 5000),
    clean(input.solution, 5000),
    clean(input.alternatives, 5000),
    clean(input.commercialNecessity, 5000),
    clean(input.economics, 5000),
    JSON.stringify(isV2 ? scoreCommercialLevels(levels).scores : scores),
    result.score,
    result.coverage,
    "draft",
    version,
    JSON.stringify(Array.isArray(input.evidenceUrls) ? input.evidenceUrls.map(String) : []),
    stamp(),
    stamp(),
    isV2 ? 2 : 1,
    isV2 ? result.floor : null,
    result.coverage,
    isV2 ? result.coverage : 0,
    JSON.stringify(levels),
    JSON.stringify(input.scoreDetails || {}),
    state?.state || "S0",
    state?.risk || "normal",
    JSON.stringify(state?.missing || []),
    clean(input.scopeRoute, 300),
    clean(input.scopeApplication, 300),
    clean(input.scopeBottleneck, 500),
    JSON.stringify(input.evidenceSnapshot || []),
    clean(input.changeReason, 1000),
  );
  audit(db, "thesis", id, "create", { technologyId, version });
  return id;
}

const reverseEvidencePattern = /受阻|未通过|推迟|延期|暂停|终止|取消|撤回|停产|减产|不及预期|不达预期|认证失败|验证失败|研发失败|订单流失|订单减少|需求下滑|客户流失|亏损扩大|项目搁浅|投资缩减|业绩下修|风险增加/u;

export function evidenceStance(input: { stance?: unknown; title?: unknown; contentExcerpt?: unknown; claim?: unknown }): "supports" | "contradicts" | "neutral" {
  if (input.stance === "contradicts" || reverseEvidencePattern.test(`${input.title || ""} ${input.contentExcerpt || ""} ${input.claim || ""}`))
    return "contradicts";
  return input.stance === "supports" ? "supports" : "neutral";
}

function remindReverseEvidence(db: DatabaseSync, id: string, technologyId: string, title: string, excerpt: string) {
  if (db.prepare("SELECT 1 FROM events WHERE evidence_id=? AND kind='reverse-evidence' LIMIT 1").get(id)) return;
  db.prepare("INSERT INTO events(id,technology_id,evidence_id,kind,title,impact,suggested_action,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .run(randomUUID(), technologyId, id, "reverse-evidence", `反向证据待核验：${title}`, excerpt.slice(0, 500), "请核对原文，判断产业或企业进展是否需要重新评估", stamp());
}

export function addEvidence(db: DatabaseSync, input: Row) {
  const technologyId = required(input.technologyId, "技术ID", 100);
  const url = required(input.url, "原文链接", 2000);
  const parsed = new URL(url);
  if (
    !["http:", "https:"].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password
  )
    throw new Error("原文链接无效");
  const excerpt = clean(input.contentExcerpt, 12000);
  const stance = evidenceStance(input);
  const sourceHash = hash(`${url}\n${excerpt}`);
  const existing = db
    .prepare(
      "SELECT id,review_state,stance FROM evidence WHERE technology_id=? AND url=? AND source_hash=?",
    )
    .get(technologyId, url, sourceHash) as Row | undefined;
  if (existing) {
    if (stance === "contradicts" && existing.review_state !== "rejected" && !(existing.review_state === "verified" && existing.stance === "contradicts")) {
      db.prepare("UPDATE evidence SET stance='contradicts',review_state='unreviewed',review_note='发现反向线索，待人工核验' WHERE id=?").run(existing.id);
      remindReverseEvidence(db, String(existing.id), technologyId, required(input.title, "标题", 300), excerpt);
    }
    return String(existing.id);
  }
  const id = randomUUID();
  db.prepare(
    `INSERT INTO evidence(id,technology_id,project_id,title,url,publisher,event_at,disclosed_at,collected_at,content_excerpt,claim,stance,source_kind,source_hash,created_at,scope_route,scope_application,scope_bottleneck,fact_group) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    technologyId,
    input.projectId || null,
    required(input.title, "标题", 300),
    url,
    clean(input.publisher, 120),
    input.eventAt || null,
    input.disclosedAt || null,
    stamp(),
    excerpt,
    clean(input.claim, 3000),
    stance,
    clean(input.sourceKind || "manual", 40),
    sourceHash,
    stamp(),
    clean(input.scopeRoute, 300),
    clean(input.scopeApplication, 300),
    clean(input.scopeBottleneck, 500),
    clean(input.factGroup, 200),
  );
  db.prepare("UPDATE evidence SET review_state=?,review_note=? WHERE id=?")
    .run(stance === "contradicts" ? "unreviewed" : "auto_accepted", stance === "contradicts" ? "发现反向线索，待人工核验" : "非反向证据自动入库；未经人工核验", id);
  if (stance === "contradicts") remindReverseEvidence(db, id, technologyId, required(input.title, "标题", 300), excerpt);
  audit(db, "evidence", id, "create", { technologyId, url });
  linkEvidenceToMilestones(db,id,technologyId,required(input.title,"标题",300),excerpt);
  return id;
}

export function setEvidenceScope(db: DatabaseSync, id: string, scope: Row) {
  const evidence = db.prepare("SELECT technology_id,scope_route,scope_application,scope_bottleneck,fact_group,review_state,stance FROM evidence WHERE id=?").get(id) as Row | undefined;
  if (!evidence) throw new Error("证据不存在");
  const route = clean(scope.route, 300);
  const application = clean(scope.application, 300);
  const bottleneck = clean(scope.bottleneck, 500);
  const factGroup = clean(scope.factGroup, 200);
  const changed = route !== evidence.scope_route || application !== evidence.scope_application || bottleneck !== evidence.scope_bottleneck || factGroup !== evidence.fact_group;
  if (!changed) return;
  db.prepare("UPDATE evidence SET scope_route=?,scope_application=?,scope_bottleneck=?,fact_group=?,review_state=CASE WHEN review_state='rejected' THEN 'rejected' WHEN stance='contradicts' THEN 'unreviewed' ELSE 'auto_accepted' END,review_note=CASE WHEN review_state='rejected' THEN review_note WHEN stance='contradicts' THEN '反向证据适用范围已修改，待人工核验' ELSE '非反向证据自动入库；适用范围已修改' END WHERE id=?")
    .run(route, application, bottleneck, factGroup, id);
  audit(db, "evidence", id, "scope", { route, application, bottleneck, factGroup });
}

function linkEvidenceToMilestones(db:DatabaseSync,evidenceId:string,technologyId:string,title:string,excerpt:string) {
  const milestones=db.prepare("SELECT * FROM milestones WHERE technology_id=? AND state='pending'").all(technologyId) as Row[];
  const haystack=`${title} ${excerpt}`.replace(/\s+/g,"").toLowerCase();
  for (const milestone of milestones) {
    const target=String(milestone.title).replace(/\s+/g,"").toLowerCase();
    const chunks=[...new Set([...target].slice(0,-1).map((ch,index)=>ch+target[index+1]).filter(ch=>!/[\p{P}\p{S}]/u.test(ch)))];
    const matches=chunks.filter(chunk=>haystack.includes(chunk)).length;
    if (target.length < 4 || matches < Math.min(3,Math.ceil(chunks.length/2))) continue;
    db.prepare("INSERT OR IGNORE INTO events(id,technology_id,project_id,evidence_id,milestone_id,kind,title,impact,suggested_action,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)").run(
      randomUUID(),technologyId,milestone.project_id || null,evidenceId,milestone.id,"milestone-signal",`里程碑线索：${milestone.title}`,String(milestone.expected_impact),String(milestone.trigger_action || "核查原文并更新论点"),stamp());
  }
}

export function saveProject(db: DatabaseSync, input: Row) {
  const id = input.id ? required(input.id, "项目ID", 100) : randomUUID();
  const technologyId = required(input.technologyId, "技术ID", 100);
  const current = db.prepare("SELECT * FROM projects WHERE id=?").get(id) as
    Row | undefined;
  const fields = [
    "company",
    "route",
    "product",
    "application",
    "customer",
    "role",
    "nextGate",
  ] as const;
  const values = fields.map((field) =>
    clean(
      input[field] ??
        (current ? current[field === "nextGate" ? "next_gate" : field] : ""),
      field === "nextGate" ? 2000 : 200,
    ),
  );
  values[5] ||= "potential";
  if (!values[0]) throw new Error("公司不能为空");
  const newClaim = (values[4] && values[4] !== String(current?.customer || "")) ||
    (values[5] !== "potential" && values[5] !== String(current?.role || "potential"));
  if (newClaim && !db.prepare(
    "SELECT 1 FROM evidence WHERE technology_id=? AND url=? AND (review_state='verified' OR (review_state IN ('auto_accepted','ai_accepted') AND stance<>'contradicts'))",
  ).get(technologyId, String(input.evidenceUrl || "")))
    throw new Error("客户或参与角色须引用已核验原文");
  if (current)
    db.prepare(
      "UPDATE projects SET company=?,route=?,product=?,application=?,customer=?,role=?,next_gate=?,updated_at=? WHERE id=?",
    ).run(...values, stamp(), id);
  else
    db.prepare(
      "INSERT INTO projects(id,technology_id,company,route,product,application,customer,role,next_gate,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    ).run(id, technologyId, ...values, stamp(), stamp());
  audit(db, "project", id, current ? "update" : "create", input);
  return id;
}

export function proposeProjectChange(db: DatabaseSync, input: Row) {
  const projectId = required(input.projectId, "项目ID", 100);
  const project = db.prepare("SELECT technology_id FROM projects WHERE id=?").get(projectId) as Row | undefined;
  if (!project) throw new Error("公司项目不存在");
  const urls = Array.isArray(input.evidenceUrls)
    ? [...new Set(input.evidenceUrls.map(String).filter(Boolean))]
    : [];
  if (!urls.length) throw new Error("项目变更建议必须引用原文");
  const fields = ["route", "product", "application", "customer", "role", "nextGate"] as const;
  const changes = Object.fromEntries(fields.map((field) => [field, clean(input[field], field === "nextGate" ? 2000 : 200)]));
  const id = randomUUID();
  db.prepare("INSERT INTO project_proposals(id,project_id,technology_id,changes_json,evidence_urls_json,created_at) VALUES(?,?,?,?,?,?)").run(
    id, projectId, project.technology_id, JSON.stringify(changes), JSON.stringify(urls), stamp(),
  );
  audit(db, "project_proposal", id, "create", { projectId, urls });
  return id;
}

export function reviewProjectChange(db: DatabaseSync, id: string, accept: boolean, note: string) {
  if (!note.trim()) throw new Error("请填写复核理由");
  const proposal = db.prepare("SELECT * FROM project_proposals WHERE id=?").get(id) as Row | undefined;
  if (!proposal || proposal.state !== "proposed") throw new Error("项目变更建议不存在或已复核");
  const urls = JSON.parse(String(proposal.evidence_urls_json)) as string[];
  if (accept && (!urls.length || urls.some((url) => !db.prepare(
    "SELECT 1 FROM evidence WHERE technology_id=? AND url=? AND (review_state='verified' OR (review_state IN ('auto_accepted','ai_accepted') AND stance<>'contradicts'))",
  ).get(proposal.technology_id, url))))
    throw new Error("项目变更引用的原文须逐条核验");
  db.exec("SAVEPOINT project_review");
  try {
    if (accept) {
      const current = db.prepare("SELECT * FROM projects WHERE id=? AND technology_id=?").get(proposal.project_id, proposal.technology_id) as Row | undefined;
      if (!current) throw new Error("公司项目不存在");
      saveProject(db, {
        id: current.id,
        technologyId: current.technology_id,
        company: current.company,
        ...JSON.parse(String(proposal.changes_json)),
        evidenceUrl: urls[0],
      });
    }
    db.prepare("UPDATE project_proposals SET state=?,decision_note=?,decided_at=? WHERE id=?").run(
      accept ? "confirmed" : "rejected", note, stamp(), id,
    );
    audit(db, "project_proposal", id, "review", { accept, note });
    db.exec("RELEASE SAVEPOINT project_review");
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT project_review");
    db.exec("RELEASE SAVEPOINT project_review");
    throw error;
  }
}

export function addMilestone(db: DatabaseSync, input: Row) {
  const id = randomUUID();
  db.prepare("INSERT INTO milestones VALUES(?,?,?,?,?,?,?,?,?,?)").run(
    id,
    required(input.technologyId, "技术ID", 100),
    input.projectId || null,
    required(input.title, "里程碑", 300),
    input.targetAt || null,
    clean(input.expectedImpact, 2000),
    clean(input.triggerAction, 2000),
    "pending",
    stamp(),
    stamp(),
  );
  audit(db, "milestone", id, "create", input);
  return id;
}

export function review(
  db: DatabaseSync,
  entity: "evidence" | "thesis" | "gate" | "event",
  id: string,
  decision: string,
  note: string,
) {
  const states: Record<string, string[]> = {
    evidence: ["verified", "rejected"],
    thesis: ["confirmed", "rejected"],
    gate: ["confirmed", "rejected"],
    event: ["confirmed", "rejected"],
  };
  if (!states[entity].includes(decision)) throw new Error("复核决定无效");
  if (!note.trim()) throw new Error("请填写复核理由");
  if (entity === "evidence") {
    const evidence = db.prepare("SELECT stance FROM evidence WHERE id=?").get(id) as Row | undefined;
    if (!evidence) throw new Error("证据不存在");
    if (evidence.stance !== "contradicts") throw new Error("正向及中性资料自动入库，无需人工核验");
  }
  if (decision === "confirmed" && entity === "thesis") {
    const thesis = db
      .prepare("SELECT technology_id,evidence_urls_json FROM theses WHERE id=?")
      .get(id) as Row | undefined;
    if (!thesis) throw new Error("商业论点不存在");
    const refs = JSON.parse(String(thesis.evidence_urls_json || "[]")) as string[];
    if (!refs.length || refs.some((url) => !db.prepare(
      "SELECT 1 FROM evidence WHERE technology_id=? AND url=? AND (review_state='verified' OR (review_state IN ('auto_accepted','ai_accepted') AND stance<>'contradicts'))",
    ).get(thesis.technology_id, url)))
      throw new Error("商业论点引用的原文须逐条核验");
  }
  if (decision === "confirmed" && entity === "gate") {
    const gate = db.prepare("SELECT * FROM gates WHERE id=?").get(id) as
      Row | undefined;
    if (!gate) throw new Error("阶段门槛不存在");
    if (gate.state !== "proposed") throw new Error("该阶段门槛已完成复核，请重新提出建议");
    const subject = gate.project_id
      ? db.prepare("SELECT stage FROM projects WHERE id=? AND technology_id=?").get(gate.project_id, gate.technology_id) as Row | undefined
      : db.prepare("SELECT stage FROM technologies WHERE id=?").get(gate.technology_id) as Row | undefined;
    if (!subject) throw new Error("门槛对应的技术或公司项目不存在");
    if (gate.from_stage && gate.from_stage !== subject.stage)
      throw new Error("当前阶段已变化，请按最新阶段重新提出门槛建议");
    const refs = JSON.parse(String(gate.evidence_ids_json || "[]")) as string[];
    if (
      !refs.length ||
      refs.some(
        (url) =>
          !db
            .prepare(
              "SELECT 1 FROM evidence WHERE technology_id=? AND url=? AND (review_state='verified' OR (review_state IN ('auto_accepted','ai_accepted') AND stance<>'contradicts'))",
            )
            .get(gate.technology_id, url),
      )
    )
      throw new Error("阶段门槛引用的原文须逐条核验");
  }
  const column =
    entity === "evidence"
      ? "review_state"
      : entity === "thesis"
        ? "review_state"
        : entity === "gate"
          ? "state"
          : "review_state";
  db.exec("SAVEPOINT review_change");
  try {
  const changed = db
    .prepare(
      `UPDATE ${entity === "thesis" ? "theses" : entity === "gate" ? "gates" : entity === "event" ? "events" : "evidence"} SET ${column}=?${entity === "evidence" ? ",review_note=?" : entity === "gate" ? ",decision_note=?,decided_at=?" : ""} WHERE id=?`,
    )
    .run(
      ...(entity === "gate"
        ? [decision, note, stamp(), id]
        : entity === "evidence"
        ? [decision, note, id]
        : [decision, id]),
    );
  if (!changed.changes) throw new Error("记录不存在");
  if (entity === "evidence")
    db.prepare("UPDATE events SET review_state=? WHERE evidence_id=? AND kind='reverse-evidence'")
      .run(decision === "verified" ? "confirmed" : "rejected", id);
  if (decision === "confirmed" && entity === "gate") {
    const gate = db.prepare("SELECT * FROM gates WHERE id=?").get(id) as Row;
    if (gate.project_id) {
      const changedProject = db.prepare(
        "UPDATE projects SET stage=?,stage_state='confirmed',updated_at=? WHERE id=? AND technology_id=?",
      ).run(gate.to_stage, stamp(), gate.project_id, gate.technology_id);
      if (!changedProject.changes) throw new Error("门槛对应的公司项目不存在");
    } else db.prepare("UPDATE technologies SET stage=?,updated_at=? WHERE id=?").run(
      gate.to_stage, stamp(), gate.technology_id,
    );
  }
  audit(db, entity, id, "review", { decision, note });
  db.exec("RELEASE SAVEPOINT review_change");
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT review_change");
    db.exec("RELEASE SAVEPOINT review_change");
    throw error;
  }
}

export function verifyAllEvidence(db: DatabaseSync): number {
  db.exec("SAVEPOINT verify_all_evidence");
  try {
    db.prepare("UPDATE events SET review_state='confirmed' WHERE kind='reverse-evidence' AND evidence_id IN (SELECT id FROM evidence WHERE stance='contradicts' AND review_state='unreviewed')").run();
    const changed = db.prepare(
      "UPDATE evidence SET review_state='verified',review_note='用户批量核验通过反向证据' WHERE stance='contradicts' AND review_state='unreviewed'",
    ).run();
    if (changed.changes) audit(db, "evidence", "all", "bulk_verify", { count: changed.changes });
    db.exec("RELEASE SAVEPOINT verify_all_evidence");
    return Number(changed.changes);
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT verify_all_evidence");
    db.exec("RELEASE SAVEPOINT verify_all_evidence");
    throw error;
  }
}

export function addGate(db: DatabaseSync, input: Row) {
  const technologyId = required(input.technologyId, "技术ID", 100);
  const stage = required(input.toStage, "目标阶段", 1) as Stage;
  if (!/^[A-K]$/.test(stage)) throw new Error("目标阶段无效");
  const refs = Array.isArray(input.evidenceUrls)
    ? input.evidenceUrls.map(String)
    : [];
  if (!refs.length) throw new Error("请选择阶段证据");
  const subject = input.projectId
    ? db.prepare("SELECT stage FROM projects WHERE id=? AND technology_id=?").get(input.projectId, technologyId) as Row | undefined
    : db.prepare("SELECT stage FROM technologies WHERE id=?").get(technologyId) as Row | undefined;
  if (!subject) throw new Error("关联的技术或公司项目不存在");
  const id = randomUUID();
  db.prepare(
    "INSERT INTO gates(id,technology_id,project_id,from_stage,to_stage,criterion,observed,evidence_ids_json,state,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
  ).run(
    id,
    technologyId,
    input.projectId || null,
    subject.stage || null,
    stage,
    required(input.criterion, "门槛标准", 2000),
    clean(input.observed, 2000),
    JSON.stringify(refs),
    "proposed",
    stamp(),
  );
  audit(db, "gate", id, "create", { technologyId, stage, refs });
  return id;
}

export function setRead(db: DatabaseSync, eventId: string, read: boolean) {
  db.prepare("UPDATE events SET read_at=? WHERE id=?").run(
    read ? stamp() : null,
    eventId,
  );
}
