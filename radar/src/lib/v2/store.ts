import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { informationUrlKey } from "./information-url";
import { companyStageNodes, companyStageRows, stageReviewScope, stageScopeNodes, withCompanyStages } from "./company-stage";
import { type Stage } from "./domain";
import { validateChainLayout, validateConfirmedChainAdditions, validateDemandLayout, validateParticipantLayout, type ChainLayout, type MapPanel } from "./industry-map-edits";
import { industryIndexLinks, industryIndexSchema, pruneExcludedIndustryIndices } from "./industry-indices";
import { pruneAiRunLogs } from "./ai-log-retention";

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
    CREATE TABLE IF NOT EXISTS forecast_institution_rules(id TEXT PRIMARY KEY,topics_json TEXT NOT NULL,institutions_json TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS technologies(id TEXT PRIMARY KEY,domain_id TEXT NOT NULL REFERENCES domains(id),name TEXT NOT NULL,definition TEXT NOT NULL DEFAULT '',aliases_json TEXT NOT NULL DEFAULT '[]',stage TEXT,commercial_status TEXT NOT NULL DEFAULT 'unverified',watch_state TEXT NOT NULL DEFAULT 'candidate',watch_reason TEXT NOT NULL DEFAULT '',disconfirming_json TEXT NOT NULL DEFAULT '[]',leaders_json TEXT NOT NULL DEFAULT '[]',manual_core_leaders_json TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(domain_id,name));
    CREATE TABLE IF NOT EXISTS deleted_technologies(name_key TEXT PRIMARY KEY,name TEXT NOT NULL,deleted_at TEXT NOT NULL,expires_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS technology_discoveries(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,leader_id TEXT REFERENCES leader_watch(id) ON DELETE SET NULL,source_urls_json TEXT NOT NULL DEFAULT '[]',impact_rationale TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(technology_id,leader_id));
    CREATE TABLE IF NOT EXISTS technology_discovery_profiles(technology_id TEXT PRIMARY KEY REFERENCES technologies(id) ON DELETE CASCADE,stage TEXT,stage_reason TEXT NOT NULL DEFAULT '',definition TEXT NOT NULL DEFAULT '',leaders_json TEXT NOT NULL DEFAULT '[]',source_urls_json TEXT NOT NULL DEFAULT '[]',updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS technology_proposals(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,definition TEXT NOT NULL,leaders_json TEXT NOT NULL,evidence_urls_json TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'proposed',decision_note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,decided_at TEXT);
    CREATE TABLE IF NOT EXISTS theses(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,bottleneck TEXT NOT NULL DEFAULT '',demand_driver TEXT NOT NULL DEFAULT '',solution TEXT NOT NULL DEFAULT '',alternatives TEXT NOT NULL DEFAULT '',commercial_necessity TEXT NOT NULL DEFAULT '',economics TEXT NOT NULL DEFAULT '',scores_json TEXT NOT NULL DEFAULT '{}',score INTEGER,coverage INTEGER NOT NULL DEFAULT 0,review_state TEXT NOT NULL DEFAULT 'draft',version INTEGER NOT NULL DEFAULT 1,evidence_urls_json TEXT NOT NULL DEFAULT '[]',created_at TEXT NOT NULL,updated_at TEXT NOT NULL,score_model_version INTEGER NOT NULL DEFAULT 1,floor_score REAL,scored_weight_coverage INTEGER NOT NULL DEFAULT 0,verified_coverage INTEGER NOT NULL DEFAULT 0,levels_json TEXT NOT NULL DEFAULT '{}',score_details_json TEXT NOT NULL DEFAULT '{}',commercial_state TEXT NOT NULL DEFAULT 'S0',risk_state TEXT NOT NULL DEFAULT 'normal',missing_gates_json TEXT NOT NULL DEFAULT '[]',scope_route TEXT NOT NULL DEFAULT '',scope_application TEXT NOT NULL DEFAULT '',scope_bottleneck TEXT NOT NULL DEFAULT '',evidence_snapshot_json TEXT NOT NULL DEFAULT '[]',change_reason TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS industry_portraits(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,version INTEGER NOT NULL,portrait_json TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(technology_id,version));
    CREATE TABLE IF NOT EXISTS company_stage_article_reviews(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,url_key TEXT NOT NULL,body_hash TEXT NOT NULL,article_url TEXT NOT NULL,article_title TEXT NOT NULL,published_at TEXT,reviewed_at TEXT NOT NULL,result_json TEXT NOT NULL,context_at TEXT NOT NULL DEFAULT '',UNIQUE(technology_id,url_key,body_hash));
    CREATE INDEX IF NOT EXISTS company_stage_reviews_by_date ON company_stage_article_reviews(technology_id,published_at,reviewed_at);
    CREATE TABLE IF NOT EXISTS company_stage_current(technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,company_key TEXT NOT NULL,company_name TEXT NOT NULL,scene_id TEXT NOT NULL,node_id TEXT NOT NULL,stage TEXT NOT NULL CHECK(stage BETWEEN 'A' AND 'K'),stage_at TEXT NOT NULL,source_url TEXT NOT NULL,reason TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(technology_id,company_key,scene_id,node_id));
    CREATE TABLE IF NOT EXISTS industry_map_edits(technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,panel TEXT NOT NULL CHECK(panel IN ('demand','participants')),data_json TEXT NOT NULL,confirmed INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL,PRIMARY KEY(technology_id,panel));
    CREATE TABLE IF NOT EXISTS industry_chain_edits(technology_id TEXT PRIMARY KEY REFERENCES technologies(id) ON DELETE CASCADE,panel TEXT NOT NULL DEFAULT 'chain' CHECK(panel='chain'),data_json TEXT NOT NULL,confirmed INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS stock_profiles(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,ticker TEXT NOT NULL,company_name TEXT NOT NULL,quadrant TEXT NOT NULL,x REAL NOT NULL,y REAL NOT NULL,summary TEXT NOT NULL DEFAULT '',rationale TEXT NOT NULL DEFAULT '',factors_json TEXT NOT NULL,source_urls_json TEXT NOT NULL DEFAULT '[]',model TEXT NOT NULL DEFAULT '',updated_at TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,UNIQUE(technology_id,ticker));
    CREATE TABLE IF NOT EXISTS stock_quotes(ticker TEXT PRIMARY KEY,payload_json TEXT NOT NULL,fetched_at TEXT NOT NULL,last_error TEXT);
    CREATE TABLE IF NOT EXISTS stock_profile_revisions(id TEXT PRIMARY KEY,profile_id TEXT NOT NULL REFERENCES stock_profiles(id) ON DELETE CASCADE,proposed_json TEXT NOT NULL,reason TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',created_at TEXT NOT NULL,decided_at TEXT);
    CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,company TEXT NOT NULL,route TEXT NOT NULL DEFAULT '',product TEXT NOT NULL DEFAULT '',application TEXT NOT NULL DEFAULT '',customer TEXT NOT NULL DEFAULT '',role TEXT NOT NULL DEFAULT 'potential',stage TEXT,stage_state TEXT NOT NULL DEFAULT 'unverified',next_gate TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(technology_id,company,route,product,application,customer));
    CREATE TABLE IF NOT EXISTS project_proposals(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,changes_json TEXT NOT NULL,evidence_urls_json TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'proposed',decision_note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,decided_at TEXT);
    CREATE TABLE IF NOT EXISTS evidence(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,title TEXT NOT NULL,url TEXT NOT NULL,publisher TEXT NOT NULL DEFAULT '',event_at TEXT,disclosed_at TEXT,collected_at TEXT NOT NULL,content_excerpt TEXT NOT NULL DEFAULT '',claim TEXT NOT NULL DEFAULT '',stance TEXT NOT NULL DEFAULT 'neutral',source_kind TEXT NOT NULL DEFAULT 'manual',source_hash TEXT NOT NULL,review_state TEXT NOT NULL DEFAULT 'unreviewed',review_note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,scope_route TEXT NOT NULL DEFAULT '',scope_application TEXT NOT NULL DEFAULT '',scope_bottleneck TEXT NOT NULL DEFAULT '',fact_group TEXT NOT NULL DEFAULT '',UNIQUE(technology_id,url,source_hash));
    CREATE TABLE IF NOT EXISTS gates(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,from_stage TEXT,to_stage TEXT NOT NULL,criterion TEXT NOT NULL,observed TEXT NOT NULL DEFAULT '',evidence_ids_json TEXT NOT NULL DEFAULT '[]',state TEXT NOT NULL DEFAULT 'proposed',decision_note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,decided_at TEXT);
    CREATE TABLE IF NOT EXISTS milestones(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,title TEXT NOT NULL,target_at TEXT,expected_impact TEXT NOT NULL DEFAULT '',trigger_action TEXT NOT NULL DEFAULT '',state TEXT NOT NULL DEFAULT 'pending',created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,evidence_id TEXT REFERENCES evidence(id) ON DELETE SET NULL,milestone_id TEXT REFERENCES milestones(id) ON DELETE SET NULL,kind TEXT NOT NULL,title TEXT NOT NULL,impact TEXT NOT NULL DEFAULT '',suggested_action TEXT NOT NULL DEFAULT '',review_state TEXT NOT NULL DEFAULT 'proposed',read_at TEXT,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS rsshub_routes(id TEXT PRIMARY KEY,domain_id TEXT NOT NULL REFERENCES domains(id) ON DELETE CASCADE,technology_id TEXT REFERENCES technologies(id) ON DELETE SET NULL,name TEXT NOT NULL,path TEXT NOT NULL UNIQUE,enabled INTEGER NOT NULL DEFAULT 1,last_pull_at TEXT,last_error TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,channel TEXT NOT NULL DEFAULT 'media',sync_range TEXT NOT NULL DEFAULT 'all');
    CREATE TABLE IF NOT EXISTS rsshub_articles(id TEXT PRIMARY KEY,route_id TEXT REFERENCES rsshub_routes(id) ON DELETE SET NULL,technology_id TEXT REFERENCES technologies(id) ON DELETE SET NULL,technology_name TEXT NOT NULL,title TEXT NOT NULL,url TEXT NOT NULL,published_at TEXT,summary TEXT NOT NULL DEFAULT '',content_text TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'pending',last_checked_at TEXT,last_error TEXT,created_at TEXT NOT NULL,UNIQUE(technology_id,url));
    CREATE TABLE IF NOT EXISTS cls_topics(id INTEGER PRIMARY KEY,name TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',attention INTEGER NOT NULL DEFAULT 0,categories_json TEXT NOT NULL DEFAULT '[]',first_seen_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,last_visible_at TEXT,last_visible_run_id TEXT,source_created_at TEXT,plate_id INTEGER,plate_name TEXT,plate_checked_at TEXT,plate_attempted_at TEXT);
    CREATE TABLE IF NOT EXISTS cls_topic_sync(id TEXT PRIMARY KEY,status TEXT NOT NULL,mode TEXT NOT NULL,found INTEGER NOT NULL DEFAULT 0,added INTEGER NOT NULL DEFAULT 0,error TEXT,started_at TEXT NOT NULL,finished_at TEXT);
    CREATE TABLE IF NOT EXISTS cls_topic_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ai_profiles(id TEXT PRIMARY KEY,name TEXT NOT NULL,base_url TEXT NOT NULL,model TEXT NOT NULL,task_model TEXT NOT NULL DEFAULT '',api_key_cipher TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ai_jobs(id TEXT PRIMARY KEY,kind TEXT NOT NULL,subject_id TEXT NOT NULL,status TEXT NOT NULL,progress TEXT NOT NULL DEFAULT '',error TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ai_job_steps(job_id TEXT PRIMARY KEY REFERENCES ai_jobs(id) ON DELETE CASCADE,completed INTEGER NOT NULL DEFAULT 0,total INTEGER NOT NULL DEFAULT 0,CHECK(completed>=0 AND total>=completed));
    CREATE TABLE IF NOT EXISTS leader_watch(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,region TEXT NOT NULL DEFAULT '',enabled INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS domain_leaders(domain_id TEXT NOT NULL REFERENCES domains(id) ON DELETE CASCADE,leader_id TEXT NOT NULL REFERENCES leader_watch(id) ON DELETE CASCADE,PRIMARY KEY(domain_id,leader_id));
    CREATE TABLE IF NOT EXISTS research_cache(key TEXT PRIMARY KEY,result_json TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS legacy_information(id TEXT PRIMARY KEY,technology_id TEXT REFERENCES technologies(id) ON DELETE SET NULL,technology_name TEXT NOT NULL,domain_name TEXT NOT NULL DEFAULT '',title TEXT NOT NULL,url TEXT NOT NULL,published_at TEXT,source_type TEXT NOT NULL DEFAULT '',publisher TEXT NOT NULL DEFAULT '',summary TEXT NOT NULL DEFAULT '',relevance REAL,stage_impact TEXT NOT NULL DEFAULT '',is_key INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS legacy_decision_alerts(id TEXT PRIMARY KEY,technology_id TEXT REFERENCES technologies(id) ON DELETE SET NULL,technology_name TEXT NOT NULL,ticker TEXT NOT NULL DEFAULT '',kind TEXT NOT NULL,title TEXT NOT NULL,impact TEXT NOT NULL DEFAULT '',action TEXT NOT NULL DEFAULT '',source_url TEXT,source_date TEXT,read_at TEXT,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS legacy_source_configs(id TEXT PRIMARY KEY,domain_name TEXT NOT NULL,name TEXT NOT NULL,kind TEXT NOT NULL,channel TEXT NOT NULL DEFAULT '',feed_url TEXT NOT NULL,hub_route TEXT NOT NULL DEFAULT '',enabled INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS legacy_source_documents(id TEXT PRIMARY KEY,technology_name TEXT NOT NULL DEFAULT '',title TEXT NOT NULL,url TEXT NOT NULL,published_at TEXT,summary TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT '',content_text TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS research_analysis_cache(key TEXT PRIMARY KEY,input_hash TEXT NOT NULL,result_json TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS stock_identity_checks(technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,name_key TEXT NOT NULL,name TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('confirmed','unconfirmed')),ticker TEXT,source_urls_json TEXT NOT NULL DEFAULT '[]',participant_hash TEXT NOT NULL,checked_at TEXT NOT NULL,PRIMARY KEY(technology_id,name_key));
    CREATE TABLE IF NOT EXISTS ai_runs(id TEXT PRIMARY KEY,job_id TEXT,kind TEXT NOT NULL,model TEXT NOT NULL,request_json TEXT NOT NULL,response_json TEXT NOT NULL,status TEXT NOT NULL,error TEXT,created_at TEXT NOT NULL,completed_at TEXT);
    CREATE TABLE IF NOT EXISTS configuration_errors(id TEXT PRIMARY KEY,area TEXT NOT NULL,subject TEXT NOT NULL,detail TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS audit_log(id TEXT PRIMARY KEY,entity_type TEXT NOT NULL,entity_id TEXT NOT NULL,action TEXT NOT NULL,detail_json TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS evidence_by_technology ON evidence(technology_id,collected_at DESC);
    CREATE INDEX IF NOT EXISTS events_by_read ON events(read_at,created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS event_by_evidence_milestone ON events(evidence_id,milestone_id) WHERE evidence_id IS NOT NULL AND milestone_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS ai_jobs_by_status ON ai_jobs(status,created_at DESC);`);
  industryIndexSchema(db);
  pruneExcludedIndustryIndices(db);
  if (!db.prepare("SELECT 1 FROM settings WHERE key='industry_contrarian_retired'").get()) {
    db.exec("SAVEPOINT retire_industry_contrarian");
    try {
      db.exec(`UPDATE industry_portraits SET portrait_json=json_remove(portrait_json,'$.contrarian')
        WHERE json_valid(portrait_json) AND json_type(portrait_json,'$.contrarian') IS NOT NULL;
        DELETE FROM ai_runs WHERE kind='industry-contrarian';`);
      db.prepare("INSERT INTO settings(key,value) VALUES('industry_contrarian_retired',?)").run(stamp());
      db.exec("RELEASE retire_industry_contrarian");
    } catch(error) {db.exec("ROLLBACK TO retire_industry_contrarian; RELEASE retire_industry_contrarian");throw error;}
  }
  const stageReviewColumns = db.prepare("PRAGMA table_info(company_stage_article_reviews)").all() as Row[];
  if (!stageReviewColumns.some((column) => column.name === "context_at")) {
    db.exec("ALTER TABLE company_stage_article_reviews ADD COLUMN context_at TEXT NOT NULL DEFAULT ''");
    db.exec(`UPDATE company_stage_article_reviews SET context_at=COALESCE(
      (SELECT updated_at FROM industry_chain_edits WHERE technology_id=company_stage_article_reviews.technology_id),'')
      WHERE context_at=''`);
  }
  if (!stageReviewColumns.some((column) => column.name === "scope_json"))
    db.exec("ALTER TABLE company_stage_article_reviews ADD COLUMN scope_json TEXT");
  if (!stageReviewColumns.some((column) => column.name === "body_digest"))
    db.exec("ALTER TABLE company_stage_article_reviews ADD COLUMN body_digest TEXT");
  // Reviews made under the still-confirmed layout covered all of its company/node
  // relationships, including articles for which the model returned no verdict.
  for (const row of db.prepare(`SELECT e.technology_id,e.updated_at,e.data_json
    FROM industry_chain_edits e WHERE e.confirmed=1 AND EXISTS (
      SELECT 1 FROM company_stage_article_reviews r
      WHERE r.technology_id=e.technology_id AND r.context_at=e.updated_at AND r.scope_json IS NULL)`).all() as Row[]) {
    try {
      const scope = stageReviewScope(stageScopeNodes(JSON.parse(String(row.data_json))));
      db.prepare(`UPDATE company_stage_article_reviews SET scope_json=?
        WHERE technology_id=? AND context_at=? AND scope_json IS NULL`)
        .run(JSON.stringify(scope), row.technology_id, row.updated_at);
    } catch { /* Malformed historical layouts retain conservative re-review. */ }
  }
  const leaderColumns = db.prepare("PRAGMA table_info(leader_watch)").all() as Row[];
  const routeColumns = db.prepare("PRAGMA table_info(rsshub_routes)").all() as Row[];
  for (const [column, definition] of Object.entries({ channel: "TEXT NOT NULL DEFAULT 'media'", sync_range: "TEXT NOT NULL DEFAULT 'all'", technology_id: "TEXT REFERENCES technologies(id) ON DELETE SET NULL" }))
    if (!routeColumns.some((item) => item.name === column)) db.exec(`ALTER TABLE rsshub_routes ADD COLUMN ${column} ${definition}`);
  if (leaderColumns.some((column) => column.name === "role"))
    db.exec("ALTER TABLE leader_watch DROP COLUMN role");
  const technologyColumns = db.prepare("PRAGMA table_info(technologies)").all() as Row[];
  const stockProfileColumns = db.prepare("PRAGMA table_info(stock_profiles)").all() as Row[];
  if (!stockProfileColumns.some((item) => item.name === "active"))
    db.exec("ALTER TABLE stock_profiles ADD COLUMN active INTEGER NOT NULL DEFAULT 1");
  for (const [column, definition] of Object.entries({
    core_leaders_json: "TEXT NOT NULL DEFAULT '[]'",
    manual_core_leaders_json: "TEXT",
    market_estimate_json: "TEXT NOT NULL DEFAULT '{}'",
    candidate_outlook_json: "TEXT NOT NULL DEFAULT '{}'",
    forecast_institution_results_json: "TEXT NOT NULL DEFAULT '[]'",
    research_mode: "TEXT NOT NULL DEFAULT 'technology'",
  }))
    if (!technologyColumns.some((item) => item.name === column))
      db.exec(`ALTER TABLE technologies ADD COLUMN ${column} ${definition}`);
  db.prepare("UPDATE technologies SET research_mode='mature',stage=NULL,market_estimate_json='{}',forecast_institution_results_json='[]' WHERE name='银行' AND research_mode='technology'").run();
  if (!db.prepare("SELECT 1 FROM settings WHERE key='manual_core_leaders_migrated'").get()) {
    db.exec("SAVEPOINT manual_core_leaders_migration");
    try {
    const edits = db.prepare("SELECT entity_id,detail_json FROM audit_log WHERE entity_type='technology' AND action='update' ORDER BY created_at DESC,rowid DESC").all() as Row[];
    const restored = new Set<string>();
    for (const edit of edits) {
      if (restored.has(String(edit.entity_id))) continue;
      try {
        const detail = JSON.parse(String(edit.detail_json));
        if (!Array.isArray(detail.leaders)) continue;
        const names = [...new Set(detail.leaders.map((name: unknown) => clean(name, 120)).filter(Boolean))];
        db.prepare("UPDATE technologies SET manual_core_leaders_json=? WHERE id=?")
          .run(JSON.stringify(names), edit.entity_id);
        restored.add(String(edit.entity_id));
      } catch { /* ignore malformed historical audit entries */ }
    }
      db.prepare("INSERT INTO settings(key,value) VALUES('manual_core_leaders_migrated','1')").run();
      db.exec("RELEASE SAVEPOINT manual_core_leaders_migration");
    } catch (error) {
      db.exec("ROLLBACK TO SAVEPOINT manual_core_leaders_migration");
      db.exec("RELEASE SAVEPOINT manual_core_leaders_migration");
      throw error;
    }
  }
  if (!db.prepare("SELECT 1 FROM settings WHERE key='forecast_institution_rules_seeded'").get()) {
    const defaults: Array<[string[], string[]]> = [
      [["玻璃基板", "先进封装"], ["Yole Group", "TechInsights", "TrendForce"]],
      [["HBM", "DRAM", "NAND"], ["TrendForce", "Omdia", "WSTS"]],
      [["CPO", "800G", "1.6T光模块"], ["LightCounting", "TrendForce", "Dell'Oro Group"]],
      [["企业软件", "SaaS", "AI Agent"], ["Gartner", "IDC", "Forrester"]],
      [["AI云服务", "数据中心"], ["Synergy Research Group", "IDC", "Gartner"]],
      [["AI应用", "移动App"], ["Sensor Tower", "Similarweb", "QuestMobile"]],
    ];
    db.exec("SAVEPOINT forecast_institution_seed");
    try {
      for (const [topics, institutions] of defaults)
        db.prepare("INSERT INTO forecast_institution_rules VALUES(?,?,?,?,?)")
          .run(randomUUID(), JSON.stringify(topics), JSON.stringify(institutions), stamp(), stamp());
      db.prepare("INSERT INTO settings(key,value) VALUES('forecast_institution_rules_seeded','1')").run();
      db.exec("RELEASE SAVEPOINT forecast_institution_seed");
    } catch (error) {
      db.exec("ROLLBACK TO SAVEPOINT forecast_institution_seed");
      db.exec("RELEASE SAVEPOINT forecast_institution_seed");
      throw error;
    }
  }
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
  if (!db.prepare("SELECT 1 FROM settings WHERE key='legacy_workspace_research_removed'").get()) {
    db.exec("SAVEPOINT remove_legacy_workspace_research");
    try {
      // Keep shared evidence, technology-stage history, and the source-backed inputs
      // used by the three remaining panels. Remove only results of retired modules.
      for (const row of db.prepare("SELECT id,portrait_json FROM industry_portraits").all() as Row[]) {
        const portrait = JSON.parse(String(row.portrait_json)) as Row;
        if (!("paths" in portrait || "coverage" in portrait)) continue;
        delete portrait.paths;
        delete portrait.coverage;
        db.prepare("UPDATE industry_portraits SET portrait_json=? WHERE id=?")
          .run(JSON.stringify(portrait), row.id);
      }
      db.exec(`DELETE FROM events WHERE kind='milestone-signal' OR project_id IS NOT NULL OR milestone_id IS NOT NULL;
        DELETE FROM milestones;
        DELETE FROM project_proposals;
        DELETE FROM gates WHERE project_id IS NOT NULL;
        UPDATE evidence SET project_id=NULL WHERE project_id IS NOT NULL;
        DELETE FROM projects;
        DELETE FROM theses;
        DELETE FROM ai_runs WHERE kind IN ('industry-path','company-project');
        DELETE FROM ai_jobs WHERE kind='project';
        DELETE FROM audit_log WHERE entity_type IN ('project','project_proposal','milestone','thesis')
          OR (entity_type='industry_portrait' AND action='path_research_failed');`);
      db.prepare("INSERT INTO settings(key,value) VALUES('legacy_workspace_research_removed','1')").run();
      db.exec("RELEASE SAVEPOINT remove_legacy_workspace_research");
    } catch (error) {
      db.exec("ROLLBACK TO SAVEPOINT remove_legacy_workspace_research");
      db.exec("RELEASE SAVEPOINT remove_legacy_workspace_research");
      throw error;
    }
  }
  db.prepare(
    "UPDATE ai_jobs SET status='interrupted',error='服务已重启，请重新运行',updated_at=? WHERE status IN ('running','queued')",
  ).run(stamp());
  db.prepare("UPDATE ai_runs SET status='interrupted',error='服务重启，请查看恢复任务',completed_at=? WHERE status='running'").run(stamp());
  return db;
}

export function getStore() {
  if (!singleton)
    singleton = openStore(
      process.env.RADAR_V2_DB_PATH ||
        join(process.cwd(), "data", "radar-v2.db"),
    );
  pruneAiRunLogs(singleton);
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
  const stageRows = all("SELECT * FROM company_stage_current ORDER BY technology_id,company_name,scene_id,node_id");
  const portraits = all("SELECT p.* FROM industry_portraits p JOIN (SELECT technology_id,max(version) AS version FROM industry_portraits GROUP BY technology_id) latest ON latest.technology_id=p.technology_id AND latest.version=p.version ORDER BY p.created_at DESC")
    .map((portrait) => {
      const rows = stageRows.filter((row) => row.technology_id === portrait.technology_id);
      if (!rows.length) return portrait;
      try { return { ...portrait, portrait_json: JSON.stringify(withCompanyStages(
        JSON.parse(String(portrait.portrait_json)), companyStageRows(db, String(portrait.technology_id)),
        companyStageNodes(db, String(portrait.technology_id)))) }; }
      catch { return portrait; }
    });
  return {
    domains: all("SELECT * FROM domains ORDER BY created_at"),
    tags: all("SELECT * FROM research_tags ORDER BY domain_id,label"),
    forecastInstitutionRules: all("SELECT * FROM forecast_institution_rules ORDER BY created_at"),
    technologies: all("SELECT * FROM technologies ORDER BY updated_at DESC"),
    discoveries: all("SELECT * FROM technology_discoveries ORDER BY updated_at DESC LIMIT 200"),
    discoveryProfiles: all("SELECT * FROM technology_discovery_profiles ORDER BY updated_at DESC"),
    industryPortraits: portraits,
    industryIndexLinks: industryIndexLinks(db),
    companyStages: stageRows,
    companyStageReviewCounts: all("SELECT technology_id,count(*) AS reviewed_articles,min(published_at) AS oldest_article,max(reviewed_at) AS last_reviewed FROM company_stage_article_reviews GROUP BY technology_id"),
    industryMapEdits: all("SELECT * FROM industry_map_edits UNION ALL SELECT * FROM industry_chain_edits ORDER BY updated_at DESC"),
    evidence: all(
      "SELECT * FROM evidence ORDER BY collected_at DESC",
    ),
    legacyInformation: all("SELECT * FROM legacy_information ORDER BY published_at DESC,created_at DESC"),
    legacyDecisionAlerts: all("SELECT * FROM legacy_decision_alerts ORDER BY created_at DESC"),
    gates: all("SELECT * FROM gates ORDER BY created_at DESC"),
    events: all("SELECT ev.*,e.url AS evidence_url FROM events ev LEFT JOIN evidence e ON e.id=ev.evidence_id ORDER BY ev.created_at DESC"),
    routes: all("SELECT * FROM rsshub_routes ORDER BY created_at DESC"),
    rsshubArticles: all("SELECT id,route_id,technology_id,technology_name,title,url,published_at,status,last_checked_at,last_error,created_at FROM rsshub_articles WHERE route_id IS NOT NULL ORDER BY created_at DESC LIMIT 500"),
    rsshubPublicationDates: all("SELECT technology_id,url,published_at FROM rsshub_articles WHERE technology_id IS NOT NULL AND published_at IS NOT NULL"),
    rsshubArticleCounts: all("SELECT route_id,count(*) AS total FROM rsshub_articles WHERE route_id IS NOT NULL GROUP BY route_id"),
    profiles: all(
      "SELECT id,name,base_url,model,task_model,api_key_cipher <> '' AS has_key,created_at,updated_at FROM ai_profiles ORDER BY created_at",
    ),
    activeProfileId:
      (
        db
          .prepare("SELECT value FROM settings WHERE key='active_profile_id'")
          .get() as Row | undefined
      )?.value || null,
    jobs: all("SELECT j.*,s.completed AS steps_completed,s.total AS steps_total FROM ai_jobs j LEFT JOIN ai_job_steps s ON s.job_id=j.id ORDER BY j.created_at DESC LIMIT 30"),
    portraitRuns: all("SELECT kind,subject_id,max(updated_at) AS completed_at FROM ai_jobs WHERE kind IN ('industry-portrait','stock-portrait') AND status IN ('success','partial') GROUP BY kind,subject_id"),
    activeJobs: all("SELECT j.*,s.completed AS steps_completed,s.total AS steps_total FROM ai_jobs j LEFT JOIN ai_job_steps s ON s.job_id=j.id WHERE j.status IN ('queued','running') ORDER BY j.created_at DESC"),
    leaders: all("SELECT l.*,dl.domain_id FROM leader_watch l JOIN domain_leaders dl ON dl.leader_id=l.id ORDER BY dl.domain_id,l.region,l.name"),
    aiRuns: all(
      "SELECT id,job_id,kind,model,status,error,created_at,completed_at FROM ai_runs ORDER BY created_at DESC LIMIT 100",
    ),
    configurationErrors: all(
      "SELECT * FROM configuration_errors ORDER BY created_at DESC LIMIT 100",
    ),
  };
}

export function saveIndustryMapEdit(db: DatabaseSync, technologyId: unknown, panelValue: unknown, value: unknown, confirmedValue: unknown) {
  const id = required(technologyId, "产业方向", 100);
  const panel = String(panelValue) as MapPanel;
  if (panel !== "demand" && panel !== "participants" && panel !== "chain") throw new Error("画像面板无效");
  if (!db.prepare("SELECT 1 FROM technologies WHERE id=? AND watch_state='watched'").get(id)) throw new Error("请选择已观察的产业方向");
  const data = panel === "demand" ? validateDemandLayout(value) : panel === "participants" ? validateParticipantLayout(value) : validateChainLayout(value);
  const previous = panel === "chain"
    ? db.prepare("SELECT confirmed,data_json FROM industry_chain_edits WHERE technology_id=?").get(id) as Row | undefined
    : db.prepare("SELECT confirmed FROM industry_map_edits WHERE technology_id=? AND panel=?").get(id, panel) as Row | undefined;
  if (previous?.confirmed && confirmedValue !== false) {
    if (panel !== "chain") throw new Error("请先关闭人工已确认开关再编辑");
    validateConfirmedChainAdditions(validateChainLayout(JSON.parse(String(previous.data_json))), data as ChainLayout);
  }
  const confirmed = confirmedValue === true ? 1 : 0;
  const updatedAt = stamp();
  if (panel === "chain") db.prepare("INSERT INTO industry_chain_edits(technology_id,panel,data_json,confirmed,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(technology_id) DO UPDATE SET data_json=excluded.data_json,confirmed=excluded.confirmed,updated_at=excluded.updated_at")
    .run(id, panel, JSON.stringify(data), confirmed, updatedAt);
  else db.prepare("INSERT INTO industry_map_edits(technology_id,panel,data_json,confirmed,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(technology_id,panel) DO UPDATE SET data_json=excluded.data_json,confirmed=excluded.confirmed,updated_at=excluded.updated_at")
    .run(id, panel, JSON.stringify(data), confirmed, updatedAt);
  audit(db, "industry_map_edit", id, confirmed ? "confirm" : "save_draft", { panel });
  return { technology_id: id, panel, data_json: JSON.stringify(data), confirmed, updated_at: updatedAt };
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

export function renameDomain(db: DatabaseSync, idValue: unknown, nameValue: unknown) {
  const id = required(idValue, "一级领域ID", 100);
  const name = required(nameValue, "一级领域名称", 80);
  const previous = db.prepare("SELECT name FROM domains WHERE id=?").get(id) as Row | undefined;
  if (!previous) throw new Error("一级领域不存在");
  if (db.prepare("SELECT 1 FROM domains WHERE id<>? AND name=? COLLATE NOCASE").get(id, name))
    throw new Error("一级领域名称已存在");
  if (previous.name === name) return;
  db.prepare("UPDATE domains SET name=? WHERE id=?").run(name, id);
  audit(db, "domain", id, "rename", { from: previous.name, to: name });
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

export function saveForecastInstitutionRule(db: DatabaseSync, input: Row) {
  const topics = splitTags(input.topics, "适用产业方向", 80);
  const institutions = splitTags(input.institutions, "预测机构", 120);
  if (topics.length > 12 || institutions.length > 12) throw new Error("每组最多配置 12 个方向关键词和 12 家机构");
  const id = clean(input.id, 100) || randomUUID();
  const existing = db.prepare("SELECT created_at FROM forecast_institution_rules WHERE id=?").get(id) as Row | undefined;
  db.prepare(`INSERT INTO forecast_institution_rules(id,topics_json,institutions_json,created_at,updated_at) VALUES(?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET topics_json=excluded.topics_json,institutions_json=excluded.institutions_json,updated_at=excluded.updated_at`)
    .run(id, JSON.stringify(topics), JSON.stringify(institutions), existing?.created_at || stamp(), stamp());
  audit(db, "forecast_institution_rule", id, existing ? "update" : "create", { topics, institutions });
  return id;
}

export function deleteForecastInstitutionRule(db: DatabaseSync, id: unknown) {
  const key = required(id, "预测机构配置ID", 100);
  if (!db.prepare("SELECT 1 FROM forecast_institution_rules WHERE id=?").get(key)) throw new Error("预测机构配置不存在");
  db.prepare("DELETE FROM forecast_institution_rules WHERE id=?").run(key);
  audit(db, "forecast_institution_rule", key, "delete", {});
}

export function applyForecastInstitutionResults(db: DatabaseSync, technologyId: string, results: Row[]) {
  if (!db.prepare("SELECT 1 FROM technologies WHERE id=?").get(technologyId)) throw new Error("产业方向不存在");
  const distinct = new Set<string>();
  const stored = (Array.isArray(results) ? results : []).slice(0, 3).map((row) => {
    const institution = clean(row.institution, 120);
    const sourceUrls = [...new Set((Array.isArray(row.sourceUrls) ? row.sourceUrls : []).map((url: unknown) => clean(url, 2000)))]
      .filter((url) => Boolean(db.prepare("SELECT 1 FROM evidence WHERE technology_id=? AND url=? AND stance<>'contradicts'").get(technologyId, url)));
    const key = institution.toLocaleLowerCase();
    if (!institution || distinct.has(key)) return null;
    distinct.add(key);
    const status = sourceUrls.length ? "found" : clean(row.status, 20) === "error" ? "error" : "no_result";
    return {
      institution, status,
      summary: status === "found" ? clean(row.summary, 600) : "本轮未找到该机构对这一方向的可引用分析",
      estimate: status === "found" ? clean(row.estimate, 180) : "",
      scope: status === "found" ? clean(row.scope, 180) : "",
      period: status === "found" ? clean(row.period, 80) : "",
      caveat: status === "found" ? clean(row.caveat, 320) : "",
      sourceUrls, analyzedAt: stamp(),
    };
  }).filter((row): row is NonNullable<typeof row> => row !== null);
  db.prepare("UPDATE technologies SET forecast_institution_results_json=?,updated_at=? WHERE id=?")
    .run(JSON.stringify(stored), stamp(), technologyId);
  audit(db, "technology", technologyId, "forecast_institutions", { institutions: stored.map((row) => row.institution) });
  return stored;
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
    "INSERT INTO technologies(id,domain_id,name,research_mode,created_at,updated_at) VALUES(?,?,?,?,?,?)",
  ).run(id, domainId, name, input.researchMode === "mature" ? "mature" : "technology", stamp(), stamp());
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
    db.prepare("DELETE FROM research_analysis_cache WHERE key LIKE ? OR key LIKE ?")
      .run(`%:${id}`, `%:${id}:%`);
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
  const current = db.prepare("SELECT stage,definition,leaders_json,research_mode FROM technologies WHERE id=?")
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
  const nextStage = current.research_mode === "mature" ? null : /^[A-K]$/.test(proposedStage) && stageUrls.length ? proposedStage : current.stage;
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

// The legacy leaders_json is a search lead list. Only this separately sourced L1 result is a core company.
export function applyCandidateL1Assessment(db: DatabaseSync, technologyId: string, hints: Row[]) {
  const current = db.prepare("SELECT core_leaders_json FROM technologies WHERE id=?").get(technologyId) as Row | undefined;
  if (!current) throw new Error("产业方向不存在");
  const eligible = new Set(["demand", "architecture", "specification", "procurement", "route_choice"]);
  const next = (Array.isArray(hints) ? hints : []).slice(0, 20).map((hint) => {
    const name = clean(hint.name, 120);
    const influence = clean(hint.influence, 40);
    const scope = clean(hint.scope, 240);
    const basis = clean(hint.basis, 500);
    const sourceUrls = [...new Set((Array.isArray(hint.sourceUrls) ? hint.sourceUrls : []).map((url: unknown) => clean(url, 2000)))]
      .filter((url) => Boolean(db.prepare("SELECT 1 FROM evidence WHERE technology_id=? AND url=? AND stance<>'contradicts'").get(technologyId, url)));
    return { name, influence, scope, basis, sourceUrls, adoptionConfirmed: hint.adoptionConfirmed === true };
  }).filter((hint) => hint.name && hint.scope && hint.basis && eligible.has(hint.influence) && hint.sourceUrls.length);
  const unique = [...new Map(next.map((hint) => [hint.name.toLocaleLowerCase(), hint])).values()];
  if (!unique.length) return 0; // A sparse search must not erase previously sourced L1 findings.
  db.prepare("UPDATE technologies SET core_leaders_json=?,updated_at=? WHERE id=?")
    .run(JSON.stringify(unique), stamp(), technologyId);
  audit(db, "technology", technologyId, "l1_assessment", { names: unique.map((hint) => hint.name) });
  return unique.length;
}

export function applyCandidateOutlook(db: DatabaseSync, technologyId: string, input: Row) {
  const current = db.prepare("SELECT market_estimate_json,candidate_outlook_json FROM technologies WHERE id=?").get(technologyId) as Row | undefined;
  if (!current) throw new Error("产业方向不存在");
  const cited = (urls: unknown) => [...new Set((Array.isArray(urls) ? urls : []).map((url: unknown) => clean(url, 2000)))]
    .filter((url) => Boolean(db.prepare("SELECT 1 FROM evidence WHERE technology_id=? AND url=? AND stance<>'contradicts' AND review_state<>'rejected'").get(technologyId, url)));
  const market = input.market && typeof input.market === "object" ? input.market : {};
  const marketUrls = cited(market.sourceUrls);
  const nextMarket = clean(market.scope, 160) && clean(market.period, 80) && clean(market.estimate, 180) && marketUrls.length
    ? { scope: clean(market.scope, 160), period: clean(market.period, 80), estimate: clean(market.estimate, 180), caveat: clean(market.caveat, 320), sourceUrls: marketUrls }
    : JSON.parse(String(current.market_estimate_json || "{}"));
  const catalysts = (Array.isArray(input.catalysts) ? input.catalysts : []).slice(0, 3).map((item: Row) => ({
    title: clean(item.title, 180), sourceUrls: cited(item.sourceUrls),
  })).filter((item: {title:string;sourceUrls:string[]}) => item.title && item.sourceUrls.length);
  const gate = input.nextGate && typeof input.nextGate === "object" ? input.nextGate : {};
  const gateUrls = cited(gate.sourceUrls);
  const previous = JSON.parse(String(current.candidate_outlook_json || "{}"));
  const nextOutlook = {
    catalysts: catalysts.length ? catalysts : previous.catalysts || [],
    nextGate: clean(gate.criterion, 220) && gateUrls.length
      ? { criterion: clean(gate.criterion, 220), sourceUrls: gateUrls } : previous.nextGate || {},
  };
  db.prepare("UPDATE technologies SET market_estimate_json=?,candidate_outlook_json=?,updated_at=? WHERE id=?")
    .run(JSON.stringify(nextMarket), JSON.stringify(nextOutlook), stamp(), technologyId);
  const appendEvent = (kind: string, title: string, sourceUrls: string[], action: string) => {
    if (!sourceUrls.length || db.prepare(`SELECT 1 FROM events ev LEFT JOIN evidence e ON e.id=ev.evidence_id
      WHERE ev.technology_id=? AND ev.kind=? AND (ev.title=? OR e.url=?) LIMIT 1`)
      .get(technologyId, kind, title, sourceUrls[0])) return;
    const source = db.prepare("SELECT id FROM evidence WHERE technology_id=? AND url=? ORDER BY collected_at DESC LIMIT 1")
      .get(technologyId, sourceUrls[0]) as Row | undefined;
    db.prepare("INSERT INTO events(id,technology_id,evidence_id,kind,title,impact,suggested_action,created_at) VALUES(?,?,?,?,?,?,?,?)")
      .run(randomUUID(), technologyId, source?.id || null, kind, title, "有来源的研究线索；实际结果尚待验证", action, stamp());
  };
  for (const catalyst of catalysts) appendEvent("catalyst", `关键催化：${catalyst.title}`, catalyst.sourceUrls, "关注实际进展，发生变化时重新评估");
  if (clean(gate.criterion, 220) && gateUrls.length)
    appendEvent("reassessment-gate", `下一验证门禁：${clean(gate.criterion, 220)}`, gateUrls, "门禁达成或失败时重新评估产业方向");
  audit(db, "technology", technologyId, "candidate_outlook", { market: nextMarket, outlook: nextOutlook });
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
  const manualLeaders = Array.isArray(input.leaders)
    ? [...new Set(input.leaders.map((name: unknown) => clean(name, 120)).filter(Boolean))]
    : null;
  const researchMode = input.researchMode === "mature" || input.researchMode === "technology" ? input.researchMode : current.research_mode;
  db.prepare(
    `UPDATE technologies SET domain_id=?,name=?,aliases_json=?,definition=?,commercial_status=?,watch_state=?,watch_reason=?,disconfirming_json=?,leaders_json=?,manual_core_leaders_json=?,research_mode=?,stage=CASE WHEN ?='mature' THEN NULL ELSE stage END,market_estimate_json=CASE WHEN ?='mature' THEN '{}' ELSE market_estimate_json END,forecast_institution_results_json=CASE WHEN ?='mature' THEN '[]' ELSE forecast_institution_results_json END,updated_at=? WHERE id=?`,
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
    JSON.stringify(manualLeaders ?? JSON.parse(String(current.leaders_json))),
    manualLeaders === null ? current.manual_core_leaders_json : JSON.stringify(manualLeaders),
    researchMode, researchMode, researchMode, researchMode,
    stamp(),
    id,
  );
  audit(db, "technology", id, "update", input);
}

const reverseEvidencePattern = /受阻|未通过|推迟|延期|暂停|终止|取消|撤回|停产|减产|不及预期|不达预期|认证失败|验证失败|研发失败|订单流失|订单减少|需求下滑|客户流失|亏损扩大|项目搁浅|投资缩减|业绩下修|风险增加/u;

export function evidenceStance(input: { stance?: unknown; title?: unknown; contentExcerpt?: unknown; claim?: unknown }): "supports" | "contradicts" | "neutral" {
  if (input.stance === "contradicts" || reverseEvidencePattern.test(`${input.title || ""} ${input.contentExcerpt || ""} ${input.claim || ""}`))
    return "contradicts";
  return input.stance === "supports" ? "supports" : "neutral";
}

function remindReverseEvidence(db: DatabaseSync, id: string, technologyId: string, title: string, excerpt: string) {
  if (db.prepare("SELECT 1 FROM technologies WHERE id=? AND research_mode='mature'").get(technologyId)) return;
  if (db.prepare(`SELECT 1 FROM events ev JOIN evidence source ON source.id=ev.evidence_id
    JOIN evidence current ON current.id=? WHERE ev.technology_id=? AND ev.kind='reverse-evidence' AND source.url=current.url LIMIT 1`)
    .get(id, technologyId)) return;
  db.prepare("INSERT INTO events(id,technology_id,evidence_id,kind,title,impact,suggested_action,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .run(randomUUID(), technologyId, id, "reverse-evidence", `反向证据待核验：${title}`, excerpt.slice(0, 500), "请核对原文，判断产业或企业进展是否需要重新评估", stamp());
}

export function addEvidence(db: DatabaseSync, input: Row) {
  if (String(input.title || "").includes("\uFFFD")) throw new Error("标题包含解码乱码，未入库");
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
  const urlKey = informationUrlKey(url);
  const existing = (db.prepare(`SELECT id,url,review_state,stance,content_excerpt,claim,disclosed_at,source_kind
    FROM evidence WHERE technology_id=? ORDER BY collected_at,id`).all(technologyId) as Row[])
    .find(row => informationUrlKey(row.url) === urlKey);
  if (existing) {
    const previousExcerpt = String(existing.content_excerpt || "");
    const combinedExcerpt = excerpt && !previousExcerpt.includes(excerpt)
      ? [previousExcerpt, excerpt].filter(Boolean).join("\n\n").slice(0, 12000)
      : previousExcerpt;
    const claim = clean(input.claim, 3000);
    const previousClaim = String(existing.claim || "");
    const combinedClaim = claim && !previousClaim.includes(claim)
      ? [previousClaim, claim].filter(Boolean).join("\n\n").slice(0, 3000)
      : previousClaim;
    const rssDate = String(input.sourceKind || "").startsWith("rsshub_") && input.disclosedAt;
    const replaceSearchDate = rssDate && ["ai_search", "ai_event", "responses_web_search"].includes(String(existing.source_kind));
    db.prepare(`UPDATE evidence SET content_excerpt=?,claim=?,disclosed_at=? WHERE id=?`)
      .run(combinedExcerpt, combinedClaim,
        replaceSearchDate ? input.disclosedAt : existing.disclosed_at || input.disclosedAt || null, existing.id);
    if (existing.review_state === "verified" && (combinedExcerpt !== previousExcerpt || combinedClaim !== previousClaim))
      db.prepare("UPDATE evidence SET review_state='auto_accepted',review_note='同一原文新增摘录，需重新人工核验' WHERE id=?").run(existing.id);
    if (stance === "contradicts" && existing.review_state !== "rejected" &&
      (!(existing.review_state === "verified" && existing.stance === "contradicts") || combinedExcerpt !== previousExcerpt || combinedClaim !== previousClaim)) {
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

export function review(
  db: DatabaseSync,
  entity: "evidence" | "gate" | "event",
  id: string,
  decision: string,
  note: string,
) {
  const states: Record<string, string[]> = {
    evidence: ["verified", "rejected"],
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
  if (decision === "confirmed" && entity === "gate") {
    const gate = db.prepare("SELECT * FROM gates WHERE id=?").get(id) as
      Row | undefined;
    if (!gate) throw new Error("阶段门槛不存在");
    if (gate.state !== "proposed") throw new Error("该阶段门槛已完成复核，请重新提出建议");
    if (gate.project_id) throw new Error("旧公司项目门槛已停用");
    const subject = db.prepare("SELECT stage FROM technologies WHERE id=?").get(gate.technology_id) as Row | undefined;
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
    entity === "gate" ? "state" : "review_state";
  db.exec("SAVEPOINT review_change");
  try {
  const changed = db
    .prepare(
      `UPDATE ${entity === "gate" ? "gates" : entity === "event" ? "events" : "evidence"} SET ${column}=?${entity === "evidence" ? ",review_note=?" : entity === "gate" ? ",decision_note=?,decided_at=?" : ""} WHERE id=?`,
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
    db.prepare("UPDATE technologies SET stage=?,updated_at=? WHERE id=?").run(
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
  if (input.projectId) throw new Error("旧公司项目门槛已停用");
  const subject = db.prepare("SELECT stage FROM technologies WHERE id=?").get(technologyId) as Row | undefined;
  if (!subject) throw new Error("关联的技术或公司项目不存在");
  const id = randomUUID();
  db.prepare(
    "INSERT INTO gates(id,technology_id,project_id,from_stage,to_stage,criterion,observed,evidence_ids_json,state,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
  ).run(
    id,
    technologyId,
    null,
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
  const event = db.prepare(`SELECT ev.technology_id,ev.kind,e.url FROM events ev
    LEFT JOIN evidence e ON e.id=ev.evidence_id WHERE ev.id=?`).get(eventId) as Row | undefined;
  if (!event) throw new Error("监控事件不存在");
  const readAt = read ? stamp() : null;
  if (event.url) {
    const urlKey = informationUrlKey(event.url);
    for (const row of db.prepare(`SELECT ev.id,e.url FROM events ev JOIN evidence e ON e.id=ev.evidence_id
      WHERE ev.technology_id=? AND ev.kind=?`).all(event.technology_id, event.kind) as Row[])
      if (informationUrlKey(row.url) === urlKey) db.prepare("UPDATE events SET read_at=? WHERE id=?").run(readAt, row.id);
    for (const row of db.prepare("SELECT id,source_url FROM legacy_decision_alerts WHERE technology_id=? AND kind=?")
      .all(event.technology_id, event.kind) as Row[])
      if (informationUrlKey(row.source_url) === urlKey) db.prepare("UPDATE legacy_decision_alerts SET read_at=? WHERE id=?").run(readAt, row.id);
  } else db.prepare("UPDATE events SET read_at=? WHERE id=?").run(readAt, eventId);
}

export function setLegacyAlertRead(db: DatabaseSync, id: string, read: boolean) {
  const alert = db.prepare("SELECT technology_id,kind,source_url FROM legacy_decision_alerts WHERE id=?").get(id) as Row | undefined;
  if (!alert) throw new Error("历史提醒不存在");
  const readAt = read ? stamp() : null;
  if (alert.source_url) {
    const urlKey = informationUrlKey(alert.source_url);
    for (const row of db.prepare("SELECT id,source_url FROM legacy_decision_alerts WHERE technology_id=? AND kind=?")
      .all(alert.technology_id, alert.kind) as Row[])
      if (informationUrlKey(row.source_url) === urlKey) db.prepare("UPDATE legacy_decision_alerts SET read_at=? WHERE id=?").run(readAt, row.id);
    for (const row of db.prepare(`SELECT ev.id,e.url FROM events ev JOIN evidence e ON e.id=ev.evidence_id
      WHERE ev.technology_id=? AND ev.kind=?`).all(alert.technology_id, alert.kind) as Row[])
      if (informationUrlKey(row.url) === urlKey) db.prepare("UPDATE events SET read_at=? WHERE id=?").run(readAt, row.id);
  } else db.prepare("UPDATE legacy_decision_alerts SET read_at=? WHERE id=?").run(readAt, id);
  audit(db, "legacy_decision_alert", id, read ? "read" : "unread", {});
}
