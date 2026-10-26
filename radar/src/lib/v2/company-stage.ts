import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { informationUrlKey } from "./information-url";

type Row = Record<string, any>;
export type StageDecision = "advance" | "hold" | "reverse";
export type StageVerdict = {
  company: string; sceneId: string; nodeId: string; stage: string | null;
  decision: StageDecision; reason: string; quote: string; majorFailure: boolean;
};
export type StageCurrent = {
  technology_id: string; company_key: string; company_name: string; scene_id: string;
  node_id: string; stage: string; stage_at: string; source_url: string; reason: string; updated_at: string;
};

export const companyStageKey = (value: unknown) => String(value || "").normalize("NFKC").trim()
  .toLocaleLowerCase().replace(/股份有限公司|有限责任公司|有限公司|集团|\s/g, "");
const stageLetter = (value: unknown) => /^[A-K]$/.test(String(value || "")) ? String(value) : null;
const severeFailure = /(?:客户认证|可靠性验证|临床|试验|项目|产线|产品|合作|订单|技术路线).{0,30}(?:失败|终止|取消|撤回|停产|弃用|否决)|(?:失败|终止|取消|撤回|停产|弃用|否决).{0,30}(?:客户认证|可靠性验证|临床|试验|项目|产线|产品|合作|订单|技术路线)/u;

/** No-stage news never clears a prior stage; reversal needs an explicit major failure. */
export function resolveCompanyStage(previous: { stage: string; stageAt: string } | null,
  verdict: StageVerdict, articleAt: string): string | null {
  const proposed = stageLetter(verdict.stage);
  if (!proposed || verdict.decision === "hold") return previous?.stage || null;
  if (!previous) return verdict.decision === "advance" ? proposed : null;
  if (verdict.decision === "advance") return proposed > previous.stage ? proposed : previous.stage;
  if (verdict.decision === "reverse" && verdict.majorFailure && severeFailure.test(verdict.quote) &&
    proposed < previous.stage && Date.parse(articleAt) >= Date.parse(previous.stageAt)) return proposed;
  return previous.stage;
}

export function stageArticleWindow(db: DatabaseSync, technologyId: string) {
  const oldestReview = db.prepare(`SELECT MIN(COALESCE(published_at,reviewed_at)) AS date
    FROM company_stage_article_reviews WHERE technology_id=?`).get(technologyId) as Row;
  const oldestEvidence = db.prepare(`SELECT MIN(COALESCE(disclosed_at,event_at,collected_at)) AS date
    FROM evidence WHERE technology_id=? AND review_state<>'rejected'`).get(technologyId) as Row;
  // Retain older articles that failed before the first successful review,
  // otherwise they would fall outside the next scan forever.
  const dates = [oldestReview?.date, oldestEvidence?.date].map(String)
    .filter((date) => Number.isFinite(Date.parse(date)));
  return dates.sort((a, b) => Date.parse(a) - Date.parse(b))[0] || "";
}

export function stageArticleCandidates(db: DatabaseSync, technologyId: string, through: string) {
  const from = stageArticleWindow(db, technologyId);
  if (!from) return [] as Row[];
  const rows = db.prepare(`SELECT id,title,url,disclosed_at,event_at,collected_at,content_excerpt,claim,source_kind,review_state
    FROM evidence WHERE technology_id=? AND review_state<>'rejected' ORDER BY collected_at DESC`)
    .all(technologyId) as Row[];
  const context = db.prepare(`SELECT updated_at FROM industry_chain_edits WHERE technology_id=? AND confirmed=1`)
    .get(technologyId) as Row | undefined;
  const contextAt = String(context?.updated_at || "");
  const reviewed = new Map((db.prepare(`SELECT url_key,MAX(reviewed_at) AS reviewed_at
    FROM company_stage_article_reviews WHERE technology_id=? AND context_at=? GROUP BY url_key`).all(technologyId, contextAt) as Row[])
    .map((row) => [String(row.url_key), String(row.reviewed_at)]));
  const unique = new Map<string, Row>();
  for (const row of rows) {
    const date = String(row.disclosed_at || row.event_at || row.collected_at || "");
    const when = Date.parse(date);
    if (!Number.isFinite(when) || when < Date.parse(from) || when > Date.parse(through)) continue;
    const key = informationUrlKey(row.url);
    if (/^https:\/\//i.test(key) && !unique.has(key)) unique.set(key, { ...row, articleAt: date, urlKey: key, contextAt,
      previouslyReviewed: Boolean(reviewed.get(key) && Date.parse(reviewed.get(key)!) >= Date.parse(String(row.collected_at))) });
  }
  return [...unique.values()].sort((a, b) => Date.parse(a.articleAt) - Date.parse(b.articleAt));
}

export function hasStageArticleReview(db: DatabaseSync, technologyId: string, urlKey: string, body: string, contextAt = "") {
  const bodyHash = createHash("sha256").update(body).update("\n").update(contextAt).digest("hex");
  const found = db.prepare(`SELECT 1 FROM company_stage_article_reviews
    WHERE technology_id=? AND url_key=? AND body_hash=? AND context_at=?`).get(technologyId, urlKey, bodyHash, contextAt);
  return { bodyHash, reviewed: Boolean(found) };
}

export function saveStageArticleReview(db: DatabaseSync, technologyId: string, article: Row, bodyHash: string,
  verdicts: StageVerdict[], reviewedAt: string) {
  db.prepare(`INSERT OR IGNORE INTO company_stage_article_reviews
    (id,technology_id,url_key,body_hash,article_url,article_title,published_at,reviewed_at,result_json,context_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run(randomUUID(), technologyId, article.urlKey, bodyHash,
      article.url, article.title, article.articleAt, reviewedAt, JSON.stringify(verdicts), String(article.contextAt || ""));
}

export function seedCompanyStages(db: DatabaseSync, technologyId: string, portrait: Row, assessedAt: string,
  nodes: {sceneId: string; nodeId: string; title: string; companies: string[]}[] = []) {
  for (const actor of Array.isArray(portrait.actors) ? portrait.actors : []) {
    const stage = stageLetter(actor.stage);
    if (!stage || !Array.isArray(actor.sourceUrls) || !actor.sourceUrls.length) continue;
    const company = String(actor.company || "").trim();
    const explicit = Array.isArray(actor.chainPlacements) ? actor.chainPlacements : [];
    const named = explicit.length ? [] : nodes.filter((node) =>
      node.companies.some((name) => companyStageKey(name) === companyStageKey(company)) &&
      [actor.product, actor.segment].some((label) => label && normalizeStageNode(label) === normalizeStageNode(node.title)));
    for (const place of [...explicit, ...named]) {
      if (!company || !place.sceneId || !place.nodeId) continue;
      db.prepare(`INSERT OR IGNORE INTO company_stage_current
        (technology_id,company_key,company_name,scene_id,node_id,stage,stage_at,source_url,reason,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?)`).run(technologyId, companyStageKey(company), company,
          place.sceneId, place.nodeId, stage, String(actor.reviewedAt || assessedAt),
          String(actor.sourceUrls[0]), String(actor.claim || "历史画像阶段").slice(0, 500), assessedAt);
    }
  }
}

const normalizeStageNode = (value: unknown) => String(value || "").normalize("NFKC").toLocaleLowerCase()
  .replace(/[\s·・_／/（）()【】\[\]：:，,。;；.-]+/g, "");

export function applyStageVerdict(db: DatabaseSync, technologyId: string, article: Row,
  verdict: StageVerdict, reviewedAt: string) {
  const key = companyStageKey(verdict.company);
  const old = db.prepare(`SELECT stage,stage_at FROM company_stage_current
    WHERE technology_id=? AND company_key=? AND scene_id=? AND node_id=?`)
    .get(technologyId, key, verdict.sceneId, verdict.nodeId) as Row | undefined;
  const next = resolveCompanyStage(old ? { stage: String(old.stage), stageAt: String(old.stage_at) } : null,
    verdict, String(article.articleAt));
  if (!next || next === old?.stage) return false;
  db.prepare(`INSERT INTO company_stage_current
    (technology_id,company_key,company_name,scene_id,node_id,stage,stage_at,source_url,reason,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(technology_id,company_key,scene_id,node_id)
    DO UPDATE SET stage=excluded.stage,stage_at=excluded.stage_at,source_url=excluded.source_url,
      reason=excluded.reason,updated_at=excluded.updated_at`).run(technologyId, key, verdict.company,
      verdict.sceneId, verdict.nodeId, next, article.articleAt, article.url,
      verdict.reason.slice(0, 500), reviewedAt);
  return true;
}

export function companyStageRows(db: DatabaseSync, technologyId: string): StageCurrent[] {
  return db.prepare(`SELECT technology_id,company_key,company_name,scene_id,node_id,stage,stage_at,source_url,reason,updated_at
    FROM company_stage_current WHERE technology_id=?`).all(technologyId) as StageCurrent[];
}

export function companyStageNodes(db: DatabaseSync, technologyId: string) {
  const edit = db.prepare(`SELECT data_json FROM industry_chain_edits
    WHERE technology_id=? AND confirmed=1`).get(technologyId) as Row | undefined;
  if (!edit) return [] as {sceneId: string; nodeId: string; title: string; stage: string}[];
  try {
    const layout = JSON.parse(String(edit.data_json)) as {scenes: {id: string; items: {id: string; title: string; stage: string}[]}[]};
    return layout.scenes.flatMap((scene) => scene.items.map((item) => ({
      sceneId: scene.id, nodeId: item.id, title: item.title, stage: item.stage,
    })));
  } catch { return []; }
}

export function withCompanyStages(portrait: Row, rows: StageCurrent[], nodes: {sceneId: string; nodeId: string; title: string; stage: string}[]) {
  const keyed = new Map(rows.map((row) => [`${row.company_key}:${row.scene_id}:${row.node_id}`, row]));
  const base = (Array.isArray(portrait.actors) ? portrait.actors : []).filter((actor: Row) => actor.stageLedger !== true)
    .map((actor: Row) => {
      const locked = Array.isArray(actor.chainPlacements) && actor.chainPlacements.some((place: Row) =>
        keyed.has(`${companyStageKey(actor.company)}:${place.sceneId}:${place.nodeId}`));
      return locked ? { ...actor, stage: null, stageLocked: true } : actor;
    });
  const additions = rows.map((row) => {
    const node = nodes.find((item) => item.sceneId === row.scene_id && item.nodeId === row.node_id);
    if (!node) return null;
    return { id: `stage:${row.company_key}:${row.scene_id}:${row.node_id}`, company: row.company_name,
      segment: node.title, role: "逐篇新闻阶段研判", product: node.title, application: "",
      chainStages: [node.stage], chainPlacements: [{sceneId: row.scene_id, nodeId: row.node_id}],
      stage: row.stage, claim: row.reason, sourceUrls: [row.source_url],
      reviewState: "current", reviewedAt: row.updated_at, stageLedger: true, stageLocked: true };
  }).filter((item): item is NonNullable<typeof item> => Boolean(item));
  return { ...portrait, actors: [...base, ...additions] };
}
