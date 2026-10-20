import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  addEvidence,
  applyTechnologyAiAssessment,
  audit,
  getStore,
  proposeProjectChange,
  recordDiscoveredTechnology,
  saveDiscoveryProfile,
  saveThesis,
} from "./store";
import {
  askModel,
  fetchPage,
  isOfficialDeepSeek,
  loadProfile,
  loggedToolCall,
  searchWeb,
  searchWithResponses,
  type Profile,
} from "./ai";
import { commercialDimensions, commercialGrades, type CommercialDimension, type CommercialGrade, type CommercialLevels } from "./domain";

type Row = Record<string, any>;
const now = () => new Date().toISOString();
const compact = (value: unknown, max = 1000) =>
  String(value ?? "")
    .trim()
    .slice(0, max);
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const stageGuide = "A 科学发现；B 实验室验证；C 工程样机；D 产业链跟进；E 客户送样/认证；F 首批商业订单/出货；G 小批量生产；H 多客户导入；I 大规模量产；J 产业爆发；K 渗透率成熟";
let queue = Promise.resolve();

function enqueue(
  db: DatabaseSync,
  kind: string,
  subjectId: string,
  worker: (id: string) => Promise<void>,
) {
  const running = db
    .prepare(
      "SELECT id FROM ai_jobs WHERE kind=? AND subject_id=? AND status IN ('queued','running')",
    )
    .get(kind, subjectId) as Row | undefined;
  if (running) return String(running.id);
  const id = randomUUID();
  db.prepare("INSERT INTO ai_jobs VALUES(?,?,?,?,?,?,?,?)").run(
    id,
    kind,
    subjectId,
    "queued",
    "排队中",
    null,
    now(),
    now(),
  );
  queue = queue
    .catch(() => {})
    .then(async () => {
      db.prepare(
        "UPDATE ai_jobs SET status='running',progress='开始检索',updated_at=? WHERE id=?",
      ).run(now(), id);
      try {
        await worker(id);
        db.prepare(
          "UPDATE ai_jobs SET status='success',progress='完成',updated_at=? WHERE id=?",
        ).run(now(), id);
      } catch (error) {
        db.prepare(
          "UPDATE ai_jobs SET status='error',error=?,updated_at=? WHERE id=?",
        ).run(
          error instanceof Error ? error.message : String(error),
          now(),
          id,
        );
      }
    });
  return id;
}
function progress(db: DatabaseSync, id: string, value: string) {
  db.prepare("UPDATE ai_jobs SET progress=?,updated_at=? WHERE id=?").run(
    value,
    now(),
    id,
  );
}

async function cachedSearch(db: DatabaseSync, profile: Profile, query: string, jobId: string) {
  const key = `search:${profile.id}:${sha(query)}`;
  const cached = db
    .prepare("SELECT result_json,created_at FROM research_cache WHERE key=?")
    .get(key) as Row | undefined;
  if (cached && Date.now() - Date.parse(String(cached.created_at)) < 86400000)
    return JSON.parse(String(cached.result_json)) as Row[];
  const results = isOfficialDeepSeek(profile)
    ? await loggedToolCall(db,jobId,"deepseek-search",{query,count:5},()=>searchWeb(profile, query, 5))
    : await searchWithResponses(db, profile, query, jobId);
  db.prepare("INSERT OR REPLACE INTO research_cache VALUES(?,?,?)").run(
    key,
    JSON.stringify(results),
    now(),
  );
  return results;
}
async function cachedFetch(db: DatabaseSync, profile: Profile, url: string, jobId: string) {
  const key = `fetch:${sha(url)}`;
  const cached = db
    .prepare("SELECT result_json,created_at FROM research_cache WHERE key=?")
    .get(key) as Row | undefined;
  if (cached && Date.now() - Date.parse(String(cached.created_at)) < 86400000)
    return JSON.parse(String(cached.result_json)) as {
      title: string;
      content: string;
    };
  const result = await loggedToolCall(db,jobId,"deepseek-fetch",{url},()=>fetchPage(profile, url));
  db.prepare("INSERT OR REPLACE INTO research_cache VALUES(?,?,?)").run(
    key,
    JSON.stringify(result),
    now(),
  );
  return result;
}
async function collect(
  db: DatabaseSync,
  profile: Profile,
  queries: string[],
  jobId: string,
) {
  const found = new Map<
    string,
    {
      title: string;
      url: string;
      summary: string;
      content: string;
      publisher: string;
      date: string;
    }
  >();
  for (let i = 0; i < queries.length; i++) {
    progress(db, jobId, `检索原文 ${i + 1}/${queries.length}`);
    const results = await cachedSearch(db, profile, queries[i], jobId);
    for (const item of results.slice(0, 3)) {
      const url = compact(item.url, 2000);
      if (!url || found.has(url)) continue;
      found.set(url, {
        title: compact(item.title, 300),
        url,
        summary: compact(item.summary || item.snippet, 1000),
        content: "",
        publisher: compact(item.site_name, 120),
        date: compact(item.date, 30),
      });
    }
  }
  // One small fetch per origin; this bounds both tokens and external requests.
  const selected = [...found.values()].slice(0, 8);
  for (const item of isOfficialDeepSeek(profile) ? selected : []) {
    try {
      const page = await cachedFetch(db, profile, item.url, jobId);
      item.content = compact(page.content, 3000);
      item.title = page.title || item.title;
    } catch {
      /* retain search result as an unverified lead */
    }
  }
  return selected;
}

function evidenceBlock(items: Awaited<ReturnType<typeof collect>>, limit = 6) {
  return items
    .slice(0, limit)
    .map(
      (item, index) =>
        `[${index + 1}] ${item.title}\nURL: ${item.url}\n来源: ${item.publisher} 日期: ${item.date}\n原文: ${item.content || `仅搜索摘要：${item.summary}`}`,
    )
    .join("\n\n");
}
function sourceUrls(items: Awaited<ReturnType<typeof collect>>) {
  return new Set(items.map((item) => item.url));
}
const scoreDimensions = ["demand", "solution", "leader", "ecosystem", "economics"] as const;
export function sourcedCommercialScores(result: Row, available: Set<string>) {
  const sources = result.scoreEvidence && typeof result.scoreEvidence === "object" ? result.scoreEvidence : {};
  const raw = result.scores && typeof result.scores === "object" ? result.scores : {};
  const scores: Record<string, number | null> = {};
  const cited: string[] = [];
  for (const key of scoreDimensions) {
    const urls = Array.isArray(sources[key]) ? sources[key].map(String).filter((url: string) => available.has(url)) : [];
    const value = raw[key];
    scores[key] = typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100 && urls.length
      ? value : null;
    if (scores[key] !== null) cited.push(...urls);
  }
  return { scores, cited: [...new Set(cited)] };
}

const dimensionKeywords: Record<CommercialDimension, string[]> = {
  demand: ["需求", "客户", "采购", "应用", "订单"],
  bottleneck: ["瓶颈", "限制", "不足", "失效", "性能"],
  solution: ["对比", "替代", "优势", "测试", "材料"],
  leader: ["研发", "投资", "龙头", "合作", "项目"],
  ecosystem: ["供应链", "合作", "产能", "验证", "参与"],
  economics: ["成本", "良率", "利润", "价格", "付费"],
};
const gateKeys = ["paidCustomer", "delivery", "unitEconomics", "repeatOrders", "stableYield", "sustainableProfit", "scalableDemand"] as const;
const gatePatterns: Record<typeof gateKeys[number], RegExp> = {
  paidCustomer: /付费|付款|采购合同|支付|paid|purchase/i,
  delivery: /交付|出货|发运|验收|deliver|shipment/i,
  unitEconomics: /单位成本|单位利润|毛利|售价|成本.*良率|unit economics|gross margin/i,
  repeatOrders: /复购|重复订单|续单|再次采购|repeat order/i,
  stableYield: /稳定良率|良率.{0,12}%|stable yield/i,
  sustainableProfit: /持续盈利|连续.{0,8}盈利|可持续利润|sustainable profit/i,
  scalableDemand: /规模化需求|多客户.{0,8}需求|scale.{0,8}demand/i,
};

function evidenceForDimension(rows: Row[], dimension: CommercialDimension) {
  const words = dimensionKeywords[dimension];
  const unique = new Map<string, Row>();
  for (const row of rows) {
    const key = String(row.source_hash || row.url);
    if (!unique.has(key)) unique.set(key, row);
  }
  return [...unique.values()]
    .sort((a, b) => {
      const relevance = (row: Row) => words.reduce((score, word) =>
        score + (String(row.title || "").includes(word) ? 2 : 0) +
        (String(row.claim || row.content_excerpt || "").includes(word) ? 1 : 0), 0);
      return relevance(b) - relevance(a) || String(b.disclosed_at || "").localeCompare(String(a.disclosed_at || ""));
    })
    .slice(0, 4);
}

export function validatedCommercialGrade(result: Row, rows: Row[], dimension: CommercialDimension) {
  const unknown = { level: "U" as CommercialGrade, fact: "", reason: "", quote: "", sourceUrls: [] as string[], gates: [] as string[] };
  const level = String(result.level || "U") as CommercialGrade;
  if (level === "U" || !(level in commercialGrades)) return unknown;
  const fact = compact(result.fact, 500);
  const reason = compact(result.reason, 500);
  const quote = compact(result.quote, 500);
  const urls = Array.isArray(result.sourceUrls) ? [...new Set(result.sourceUrls.map(String))] as string[] : [];
  const sourceQuotes = Array.isArray(result.sourceQuotes) ? result.sourceQuotes as Row[] : [];
  const cited = rows.filter((row) => {
    if (!urls.includes(String(row.url))) return false;
    const proof = sourceQuotes.find((item) => String(item.url) === String(row.url));
    const sourceQuote = compact(level === "L4" ? proof?.quote : proof?.quote ?? quote, 500);
    return sourceQuote.length >= 8 && String(row.content_excerpt).replace(/\s+/g, "").includes(sourceQuote.replace(/\s+/g, ""));
  });
  if (!fact || !reason || !cited.length) return unknown;
  if (level === "L0" && !cited.some((row) => row.stance === "contradicts")) return unknown;
  if (level === "L3" && !["independent_validation", "investment", "customer_project"].includes(String(result.anchor))) return unknown;
  if (level === "L4" && (new Set(cited.map((row) => String(row.fact_group || "").trim()).filter(Boolean)).size < 2 ||
    !cited.some((row) => /\d/.test(compact(sourceQuotes.find((item) => String(item.url) === String(row.url))?.quote ?? quote, 500))))) return unknown;
  if (dimension === "economics" && level !== "L0" && !/成本|良率|价格|利润|付费|收入|收益/.test(`${fact} ${quote}`)) return unknown;
  const gates = Array.isArray(result.gateEvidence) ? result.gateEvidence
    .filter((proof: Row) => {
      const key = String(proof.key) as typeof gateKeys[number];
      const gateQuote = compact(proof.quote, 500);
      return gateKeys.includes(key) && gateQuote.length >= 8 && gatePatterns[key].test(gateQuote) &&
        cited.some((row) => String(row.url) === String(proof.url) && String(row.content_excerpt).replace(/\s+/g, "").includes(gateQuote.replace(/\s+/g, "")));
    }).map((proof: Row) => String(proof.key)) : [];
  return { level, fact, reason, quote, sourceUrls: cited.map((row) => String(row.url)), gates };
}

export function commercialEvidenceRows(db: DatabaseSync, technologyId: string, route: string, application: string, bottleneck: string) {
  return db.prepare(`SELECT id,title,url,publisher,disclosed_at,content_excerpt,claim,stance,source_hash,review_state,scope_route,scope_application,scope_bottleneck,fact_group
    FROM evidence WHERE technology_id=? AND (review_state='verified' OR (review_state IN ('auto_accepted','ai_accepted') AND stance<>'contradicts')) AND scope_route=? AND scope_application=? AND scope_bottleneck=?
      AND length(trim(content_excerpt)) >= 20 ORDER BY collected_at DESC`).all(technologyId, route, application, bottleneck) as Row[];
}

export async function assessCommercialLogic(db: DatabaseSync, technologyId: string, jobId: string, force = false) {
  const technology = db.prepare("SELECT name FROM technologies WHERE id=?").get(technologyId) as Row | undefined;
  if (!technology) throw new Error("技术不存在");
  const latest = db.prepare("SELECT * FROM theses WHERE technology_id=? ORDER BY version DESC LIMIT 1")
    .get(technologyId) as Row | undefined;
  const route = compact(latest?.scope_route, 300);
  const application = compact(latest?.scope_application, 300);
  const bottleneck = compact(latest?.scope_bottleneck, 500);
  if (!route || !application || !bottleneck) return null;
  // Scope and quoted source text are still required; unreviewed reversals never affect scoring.
  const rows = commercialEvidenceRows(db, technologyId, route, application, bottleneck);
  if (!rows.length) return null;
  const snapshot = rows.map((row) => ({ id: row.id, url: row.url, hash: row.source_hash, reviewState: row.review_state, route, application, bottleneck, factGroup: row.fact_group }));
  if (!force && latest?.score_model_version === 2 && String(latest.evidence_snapshot_json) === JSON.stringify(snapshot)) return null;
  const profile = loadProfile(db);
  const levels: CommercialLevels = {};
  const details: Record<string, unknown> = {};
  const cited = new Set<string>();
  const gates: Record<string, boolean> = {};
  for (const dimension of commercialDimensions) {
    const selected = evidenceForDimension(rows, dimension.key);
    if (!selected.length) { levels[dimension.key] = "U"; continue; }
    const sources = selected.map((row, index) => `[${index + 1}] ${row.title}\nURL: ${row.url}\n机构: ${row.publisher} 披露: ${row.disclosed_at || "未知"}\n方向: ${row.stance}\n来源摘录（${row.review_state === "verified" ? "已人工核验" : "自动入库"}）: ${String(row.content_excerpt).slice(0, 850)}`).join("\n\n");
    const result = await askModel(db, profile, "commercial-score",
      `只评估一项技术的一个维度：${technology.name}；技术路线：${route}；下游应用：${application}；所解决的瓶颈：${bottleneck}；维度：${dimension.label}。严禁把其他应用的事实转移到本应用。只根据给定的自动入库或人工核验摘录判定。L0=可靠直接反证，L1=理论/路线图/厂商主张，L2=具体实验/样品/工程数据，L3=独立下游验证/正式投资/客户项目，L4=两个独立主体的重复、量化产业或商业成果；不足则U。AI只提出等级，程序计算分数。L3 anchor 从 independent_validation/investment/customer_project 选；无则留空。fact 为具体原子事实，quote 必须逐字摘自一条给定摘录，reason 说明它如何支持本应用和维度。L4 的两个独立来源必须分别填写 sourceQuotes 中各自的逐字摘录，不得将新闻转载当独立证据。只有明确证实的客户付费、交付、单位经济性、重复订单、稳定良率、可持续利润、规模化需求才可填 gateEvidence；每项列 key、url、逐字摘录 quote；缺失留空。返回JSON：{"level":"U","anchor":"","fact":"","quote":"","reason":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}],"gateEvidence":[{"key":"paidCustomer","url":"","quote":""}]}。\n${sources}`,
      jobId, false);
    const validated = validatedCommercialGrade(result, selected, dimension.key);
    levels[dimension.key] = validated.level;
    details[dimension.key] = validated;
    validated.sourceUrls.forEach((url) => cited.add(url));
    validated.gates.forEach((key) => { gates[key] = true; });
  }
  const verifiedContradiction = rows.some((row) => row.stance === "contradicts");
  const previousCoverage = Number(latest?.verified_coverage || 0);
  const currentCoverage = commercialDimensions.reduce((sum, item) => sum + (levels[item.key] && levels[item.key] !== "U" ? item.weight : 0), 0);
  const changeReason = latest?.score_model_version !== 2 ? "新版六维等级模型首次评估；旧版分数保留为历史" :
    currentCoverage < previousCoverage ? "合格证据覆盖下降；支持度即使上升也不能视为商业进展" :
    currentCoverage > previousCoverage ? "合格证据覆盖增加；请核对新增事实" : "同一覆盖口径下重新评估；请核对各维事实变化";
  return saveThesis(db, {
    technologyId, commercialNecessity: `按${route}用于${application}、解决${bottleneck}评估；各维事实和缺失门禁见评分详情。`,
    scopeRoute: route, scopeApplication: application, scopeBottleneck: bottleneck,
    levels, scoreDetails: details, gates, evidenceUrls: [...cited], evidenceSnapshot: snapshot,
    hasVerifiedContradiction: verifiedContradiction, changeReason,
  });
}

export async function enrichCommercialScore(db: DatabaseSync, technologyId: string) {
  const jobId = randomUUID();
  db.prepare("INSERT INTO ai_jobs VALUES(?,?,?,?,?,?,?,?)")
    .run(jobId, "commercial-score", technologyId, "running", "计算商业逻辑评分", null, now(), now());
  try {
    const thesisId = await assessCommercialLogic(db, technologyId, jobId);
    db.prepare("UPDATE ai_jobs SET status='success',progress=?,updated_at=? WHERE id=?")
      .run(thesisId ? "商业逻辑评分已生成" : "来源不足或已有评分，保持待评分", now(), jobId);
    return thesisId;
  } catch (error) {
    db.prepare("UPDATE ai_jobs SET status='error',error=?,updated_at=? WHERE id=?")
      .run(error instanceof Error ? error.message : String(error), now(), jobId);
    throw error;
  }
}
export function startCommercialScore(db: DatabaseSync, technologyId: string) {
  return enqueue(db, "commercial-score", technologyId, async (jobId) => {
    const thesisId = await assessCommercialLogic(db, technologyId, jobId, true);
    if (!thesisId) throw new Error("请先在商业论点中填写技术路线、下游应用和具体瓶颈，并将对应证据标注为该应用；反向证据须先人工核验");
    progress(db, jobId, "新版商业支持度已生成");
  });
}
function addCitedEvidence(
  db: DatabaseSync,
  technologyId: string,
  items: Awaited<ReturnType<typeof collect>>,
  profile: Profile,
  negativeUrls = new Set<string>(),
) {
  const ids: string[] = [];
  for (const item of items) {
    try {
      ids.push(
        addEvidence(db, {
          technologyId,
          title: item.title || item.url,
          url: item.url,
          publisher: item.publisher,
          disclosedAt: item.date || null,
          contentExcerpt: item.content || item.summary,
          stance: negativeUrls.has(item.url) ? "contradicts" : "neutral",
          sourceKind: item.content ? "deepseek_fetch" : isOfficialDeepSeek(profile) ? "deepseek_search" : "responses_web_search",
        }),
      );
    } catch {
      /* search results may have malformed URLs */
    }
  }
  return ids;
}

export function startTechnologyResearch(
  db: DatabaseSync,
  technologyId: string,
) {
  return enqueue(db, "technology", technologyId, async (jobId) => {
    const technology = db
      .prepare(
        "SELECT t.*,d.name AS domain_name FROM technologies t JOIN domains d ON d.id=t.domain_id WHERE t.id=?",
      )
      .get(technologyId) as Row | undefined;
    if (!technology) throw new Error("技术不存在");
    const profile = loadProfile(db);
    const name = String(technology.name);
    const tags = (
      db
        .prepare(
          "SELECT label FROM research_tags WHERE domain_id=? ORDER BY label LIMIT 12",
        )
        .all(technology.domain_id) as Row[]
    ).map((row) => String(row.label));
    const queries = [
      `${name} 技术瓶颈 商业化 龙头企业 原文`,
      `${name} 客户验证 订单 量产 延期 竞争技术 ${tags.slice(0, 2).join(" ")}`,
    ].map((query) => query.slice(0, 128));
    const items = await collect(db, profile, queries, jobId);
    if (!items.length) throw new Error("未找到可追溯原文，保留原画像");
    addCitedEvidence(db, technologyId, items, profile);
    progress(db, jobId, "研判牵头企业、阶段和技术介绍");
    const result = await askModel(
      db,
      profile,
      "technology-profile",
      `只分析当前这一项二级技术：${name}；领域：${technology.domain_name}。本次只更新牵头企业、技术阶段、技术介绍；商业逻辑评分由随后独立的小请求计算。只依据给定资料，不确定留空或 null，引用只能来自给定 URL。definition 只写技术原理、架构、解决的问题和应用，不写最新新闻或订单；definitionSourceUrls 必须直接支持它。阶段定义：${stageGuide}。stageProposal 必须描述整项技术，不能把单家公司、产品或部署的进展当作整项技术阶段；stageReason 与 stageSourceUrls 给出直接依据。leaderHints 只列来源明确显示牵头研发、主导架构或产业化的企业，各自列 URL；一般客户、供应商或检索词企业不能自动算牵头企业。返回 JSON：{"definition":"","definitionSourceUrls":[],"stageProposal":null,"stageReason":"","stageSourceUrls":[],"leaderHints":[{"name":"","sourceUrls":[]}],"sourceUrls":[]}。\n${evidenceBlock(items)}`,
      jobId,
    );
    const cited = [...new Set([
      ...(Array.isArray(result.sourceUrls) ? result.sourceUrls : []),
      ...(Array.isArray(result.definitionSourceUrls) ? result.definitionSourceUrls : []),
      ...(Array.isArray(result.stageSourceUrls) ? result.stageSourceUrls : []),
      ...(Array.isArray(result.leaderHints) ? result.leaderHints.flatMap((hint: Row) =>
        Array.isArray(hint.sourceUrls) ? hint.sourceUrls : []) : []),
    ].map(String).filter((url) => sourceUrls(items).has(url)))];
    if (!cited.length)
      throw new Error("AI 未引用本轮可追溯原文，未保存分析结果");
    const leaderHints = Array.isArray(result.leaderHints)
      ? result.leaderHints.slice(0, 20).map((hint: Row) => ({
        name: compact(hint?.name, 120),
        sourceUrls: Array.isArray(hint?.sourceUrls) ? hint.sourceUrls.map(String).filter((url: string) => cited.includes(url)) : [],
      })).filter((hint: {name:string;sourceUrls:string[]}) => hint.name && hint.sourceUrls.length)
      : [];
    const stage = String(result.stageProposal || "");
    const stageReason = compact(result.stageReason, 1000);
    const stageUrls = Array.isArray(result.stageSourceUrls) ? result.stageSourceUrls.map(String).filter((url: string) => cited.includes(url)) : [];
    const definitionUrls = Array.isArray(result.definitionSourceUrls) ? result.definitionSourceUrls.map(String).filter((url: string) => cited.includes(url)) : [];
    applyTechnologyAiAssessment(db, {
      technologyId, definition: result.definition, definitionSourceUrls: definitionUrls,
      stage: /^[A-K]$/.test(stage) && stageReason.length >= 8 &&
        !/不能据此确认整个|不能据此确认该|不足以确认整个.*该阶段|不足以证明整个.*该阶段|无法确认.*该阶段/.test(stageReason)
          ? stage : null,
      stageReason, stageSourceUrls: stageUrls,
      leaderHints,
    });
    progress(db, jobId, "计算商业逻辑闭环评分");
    const thesisId = await assessCommercialLogic(db, technologyId, jobId, true);
    audit(db, "technology", technologyId, "ai_research", {
      thesisId,
      leaderHints: leaderHints.map((hint: {name:string}) => hint.name),
      cited,
      stageProposal: stage,
    });
  });
}

type ResearchItem = Awaited<ReturnType<typeof collect>>[number];
const portraitText = (value: unknown, max = 400) => compact(value, max);
export function portraitCitations(value: Row, items: ResearchItem[]) {
  const available = sourceUrls(items);
  const declared = Array.isArray(value?.sourceUrls) ? value.sourceUrls.map(String) : [];
  const proofs = Array.isArray(value?.sourceQuotes) ? value.sourceQuotes as Row[] : [];
  return [...new Set(proofs.filter((proof) => {
    const url = String(proof?.url || "");
    const quote = portraitText(proof?.quote, 500).replace(/\s+/g, "");
    const item = items.find((source) => source.url === url);
    return /^https:\/\//i.test(url) && available.has(url) && declared.includes(url) && quote.length >= 8 &&
      `${item?.title || ""} ${item?.content || item?.summary || ""}`.replace(/\s+/g, "").includes(quote);
  }).map((proof) => String(proof.url)))].slice(0, 5);
}
function sourcedPortraitItems(value: unknown, items: ResearchItem[], mapper: (row: Row, urls: string[]) => Row, max = 8) {
  return (Array.isArray(value) ? value : []).slice(0, max).map((row: Row) => {
    const urls = portraitCitations(row, items);
    return urls.length ? mapper(row, urls) : null;
  }).filter(Boolean) as Row[];
}

export function startIndustryPortrait(db: DatabaseSync, technologyId: string) {
  const watch = db.prepare("SELECT watch_state FROM technologies WHERE id=?").get(technologyId) as Row | undefined;
  if (watch?.watch_state !== "watched") throw new Error("只有已观察的产业方向可以生成产业研究画像");
  return enqueue(db, "industry-portrait", technologyId, async (jobId) => {
    const technology = db.prepare("SELECT t.*,d.name AS domain_name FROM technologies t JOIN domains d ON d.id=t.domain_id WHERE t.id=?")
      .get(technologyId) as Row | undefined;
    if (!technology) throw new Error("产业方向不存在");
    if (technology.watch_state !== "watched") throw new Error("只有已观察的产业方向可以生成产业研究画像");
    const profile = loadProfile(db);
    const name = String(technology.name);
    const citedItems = new Map<string, ResearchItem>();
    const remember = (items: ResearchItem[]) => items.forEach((item) => citedItems.set(item.url, item));

    progress(db, jobId, "识别下游需求与工程瓶颈");
    const demandSources = await collect(db, profile, [
      `${name} 下游需求 工程瓶颈 原始公告 技术报告`,
      `${name} 替代路线 失败风险 成本 良率 客户验证`,
    ], jobId);
    if (!demandSources.length) throw new Error("未找到可追溯来源，保留原有产业画像");
    const demandRaw = await askModel(db, profile, "industry-demand",
      `仅研究「${name}」的需求与瓶颈，不做公司评级。driver 是下游系统需求；bottlenecks 每项是具体工程约束；counterEvidence 是不利证据。每项必须引用给定 URL，且在 sourceQuotes 中提供与该 URL 一一对应、逐字来自给定资料的摘录（至少 8 字）；不能把同一市场中的其他技术等同本方向；资料不足留空。返回 JSON：{"driver":{"text":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]},"bottlenecks":[{"name":"","impact":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}],"counterEvidence":[{"claim":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}]}。\n${evidenceBlock(demandSources, 4)}`, jobId);
    const driverUrls = portraitCitations(demandRaw.driver, demandSources);
    const driver = driverUrls.length ? {text: portraitText(demandRaw.driver?.text), sourceUrls: driverUrls} : null;
    const bottlenecks = sourcedPortraitItems(demandRaw.bottlenecks, demandSources, (row, urls) => ({
      name: portraitText(row.name, 120), impact: portraitText(row.impact), sourceUrls: urls,
    }), 5).filter((row) => row.name && row.impact);
    const counterEvidence = sourcedPortraitItems(demandRaw.counterEvidence, demandSources, (row, urls) => ({
      claim: portraitText(row.claim), sourceUrls: urls,
    }), 5).filter((row) => row.claim);
    remember(demandSources);

    progress(db, jobId, "识别竞争技术路径");
    const routeSources = await collect(db, profile, [
      `${name} 技术路线 竞争方案 下游应用 对比 原文`,
      `${name} 产业链 材料 工艺 设备 封装 客户 参与企业`,
    ], jobId);
    const routeRaw = await askModel(db, profile, "industry-routes",
      `分析「${name}」所在产业的不同竞争技术路径，不能将材料、工艺、架构和应用混为同一层。给定瓶颈：${bottlenecks.map((item) => item.name).join("；") || "未知"}。routes 每条写清应用、解决的瓶颈、相对优势与待验证风险；companies 只列来源明确提及的参与企业，不推断供应关系或客户关系。每项引用给定 URL 并在 sourceQuotes 中填写对应的逐字摘录，最多 8 条路线、20 家公司。返回 JSON：{"routes":[{"name":"","application":"","description":"","solves":"","advantage":"","risk":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}],"companies":[{"name":"","sourceUrls":[]}]}。\n${evidenceBlock(routeSources, 6)}`, jobId);
    const routes = sourcedPortraitItems(routeRaw.routes, routeSources, (row, urls) => ({
      id: randomUUID(), name: portraitText(row.name, 120), application: portraitText(row.application, 160),
      description: portraitText(row.description), solves: portraitText(row.solves), advantage: portraitText(row.advantage),
      risk: portraitText(row.risk), sourceUrls: urls,
    }), 8).filter((row) => row.name && row.description);
    remember(routeSources);

    const paths: Row[] = [];
    for (const [index, route] of routes.entries()) {
      progress(db, jobId, `核查商业落地途径 ${index + 1}/${routes.length}`);
      try {
        const sources = await collect(db, profile, [`${name} ${route.name} ${route.application} 产品 客户 采购 交付 商业化`], jobId);
        if (!sources.length) continue;
        const raw = await askModel(db, profile, "industry-path",
          `只研究「${name}」中的单一路线「${route.name}」，应用「${route.application || "未知"}」。区分最终应用、直接采购方、交付产品/服务、实际付费证据。不得把技术可行性写成商业订单，未披露的买方或付款方式写未知。每条商业途径必须引用给定 URL，sourceQuotes 中逐字引用同一来源至少 8 字。返回 JSON：{"paths":[{"product":"","buyer":"","payment":"","application":"","status":"","nextGate":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}]}。\n${evidenceBlock(sources, 3)}`, jobId);
        paths.push(...sourcedPortraitItems(raw.paths, sources, (row, urls) => ({
          id: randomUUID(), routeId: route.id, product: portraitText(row.product, 180), buyer: portraitText(row.buyer, 160),
          payment: portraitText(row.payment, 180), application: portraitText(row.application, 160),
          status: portraitText(row.status, 200), nextGate: portraitText(row.nextGate, 200), sourceUrls: urls,
        }), 4).filter((row) => row.product && row.application));
        remember(sources);
      } catch (error) {
        audit(db, "industry_portrait", technologyId, "path_research_failed", {route: route.name, error: String(error)});
      }
    }

    const existingNames = [
      ...(JSON.parse(String(technology.leaders_json || "[]")) as unknown[]).map((item) => typeof item === "string" ? item : (item as Row)?.name),
      ...(db.prepare("SELECT company FROM projects WHERE technology_id=?").all(technologyId) as Row[]).map((item) => item.company),
    ];
    const candidates = [...new Set([...existingNames, ...(Array.isArray(routeRaw.companies) ? routeRaw.companies.map((item: Row) => item?.name) : [])]
      .map((item) => portraitText(item, 120)).filter(Boolean))].slice(0, 20);
    const actors: Row[] = [];
    for (const [index, company] of candidates.entries()) {
      progress(db, jobId, `逐家公司定位产业链位置 ${index + 1}/${candidates.length}：${company}`);
      try {
        const sources = await collect(db, profile, [`${company} ${name} 产品 工艺 应用 客户 产业链 公告`], jobId);
        if (!sources.length) continue;
        const raw = await askModel(db, profile, "industry-company",
          `只核查「${company}」在「${name}」产业链的位置。可选技术路径：${routes.map((route) => route.name).join("、") || "暂无明确路径"}。一家公司可以有多个不同的产品/路线/应用位置，请分别列 positions，最多 4 项。只能据给定材料描述该公司实际披露的产品、工艺、应用与进度；不凭企业名称或行业地位推断供应链、客户、订单或阶段。若资料未直接证明参与，positions 留空；每个 position 的 sourceQuotes 提供所引用来源中逐字包含的摘录。stage 只有来源明确说明该公司对应路线/产品/应用进度时才填 A-K，否则 null。返回 JSON：{"positions":[{"segment":"","role":"","routeNames":[],"product":"","application":"","stage":null,"claim":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}]}。\n${evidenceBlock(sources, 3)}`, jobId);
        for (const position of (Array.isArray(raw.positions) ? raw.positions : []).slice(0, 4)) {
          const urls = portraitCitations(position, sources).filter((url) => {
            const item = sources.find((source) => source.url === url);
            return `${item?.title || ""} ${item?.content || item?.summary || ""}`.toLocaleLowerCase().includes(company.toLocaleLowerCase());
          });
          if (!urls.length || !portraitText(position.claim)) continue;
          actors.push({ id: randomUUID(), company, segment: portraitText(position.segment, 100), role: portraitText(position.role, 120),
            routeIds: routes.filter((route) => Array.isArray(position.routeNames) && position.routeNames.includes(route.name)).map((route) => route.id),
            product: portraitText(position.product, 180), application: portraitText(position.application, 160),
            stage: /^[A-K]$/.test(String(position.stage)) ? String(position.stage) : null,
            claim: portraitText(position.claim, 500), sourceUrls: urls });
        }
        remember(sources);
      } catch (error) {
        audit(db, "industry_portrait", technologyId, "company_research_failed", {company, error: String(error)});
      }
    }
    if (!driver && !routes.length) throw new Error("AI 未形成带来源的需求或技术路径，保留原有产业画像");
    const portrait = { driver, bottlenecks, counterEvidence, routes, paths, actors,
      coverage: {companiesConsidered: candidates.length, companiesLocated: new Set(actors.map((actor) => actor.company)).size, companyLimitReached: candidates.length === 20},
      sourceStatus: "正向资料自动入库；反向线索待人工核验" };
    const citedUrls = new Set<string>([driver, ...bottlenecks, ...counterEvidence, ...routes, ...paths, ...actors]
      .flatMap((item) => item?.sourceUrls || []));
    const latest = db.prepare("SELECT coalesce(max(version),0) AS version FROM industry_portraits WHERE technology_id=?").get(technologyId) as Row;
    const id = randomUUID();
    db.prepare("INSERT INTO industry_portraits(id,technology_id,version,portrait_json,created_at) VALUES(?,?,?,?,?)")
      .run(id, technologyId, Number(latest.version) + 1, JSON.stringify(portrait), now());
    const negativeUrls = new Set<string>(counterEvidence.flatMap((item) => item.sourceUrls || []));
    addCitedEvidence(db, technologyId, [...citedItems.values()].filter((item) => citedUrls.has(item.url)), profile, negativeUrls);
    audit(db, "industry_portrait", id, "generate", {technologyId, routeCount: routes.length, pathCount: paths.length, actorCount: actors.length});
  });
}

export function startProjectResearch(db: DatabaseSync, projectId: string) {
  return enqueue(db, "project", projectId, async (jobId) => {
    const project = db
      .prepare(
        "SELECT p.*,t.name AS technology_name FROM projects p JOIN technologies t ON t.id=p.technology_id WHERE p.id=?",
      )
      .get(projectId) as Row | undefined;
    if (!project) throw new Error("公司项目不存在");
    const profile = loadProfile(db);
    const query =
      `${project.company} ${project.technology_name} ${project.product || ""} 客户 验证 量产 公告`.slice(
        0,
        128,
      );
    const items = await collect(db, profile, [query], jobId);
    if (!items.length) throw new Error("未找到该项目的可追溯原文");
    addCitedEvidence(db, String(project.technology_id), items, profile);
    progress(db, jobId, "逐家公司评估项目阶段");
    const result = await askModel(
      db,
      profile,
      "company-project",
      `只分析一家公司的一个项目。公司：${project.company}，技术：${project.technology_name}，路线：${project.route}，产品：${project.product}，应用：${project.application}。当前阶段：${project.stage || "未知"}。返回 JSON：{"role":"demand|technology|ecosystem|supplier|potential","route":"","product":"","application":"","customer":"","stageProposal":null,"gateCriterion":"","observed":"","sourceUrls":[]}。客户如无直接证据必须为空；合作意向不等于商业订单。\n${evidenceBlock(items, 4)}`,
      jobId,
    );
    const cited = Array.isArray(result.sourceUrls)
      ? result.sourceUrls
          .map(String)
          .filter((url) => sourceUrls(items).has(url))
      : [];
    if (!cited.length) throw new Error("项目分析未引用可追溯原文，保留原项目");
    const role = [
      "demand",
      "technology",
      "ecosystem",
      "supplier",
      "potential",
    ].includes(String(result.role))
      ? result.role
      : project.role;
    const proposalId = proposeProjectChange(db, {
      projectId,
      route: result.route || project.route,
      product: result.product || project.product,
      application: result.application || project.application,
      customer: result.customer || project.customer,
      role,
      nextGate: result.gateCriterion || project.next_gate,
      evidenceUrls: cited,
    });
    const stage = String(result.stageProposal || "");
    if (/^[A-K]$/.test(stage) && stage !== project.stage)
      db.prepare(
        "INSERT INTO gates(id,technology_id,project_id,from_stage,to_stage,criterion,observed,evidence_ids_json,state,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
      ).run(
        randomUUID(),
        project.technology_id,
        projectId,
        project.stage || null,
        stage,
        compact(result.gateCriterion, 1000),
        compact(result.observed, 2000),
        JSON.stringify(cited),
        "proposed",
        now(),
      );
    audit(db, "project", projectId, "ai_research", {
      proposalId,
      cited,
      stageProposal: stage,
    });
  });
}

export function startLeaderScan(
  db: DatabaseSync,
  leaderId: string,
  domainId: string,
) {
  return enqueue(db, "leader-discovery", leaderId, async (jobId) => {
    const leader = db
      .prepare("SELECT l.*,d.name AS domain_name FROM leader_watch l JOIN domain_leaders dl ON dl.leader_id=l.id JOIN domains d ON d.id=dl.domain_id WHERE l.id=? AND dl.domain_id=? AND l.enabled=1")
      .get(leaderId, domainId) as Row | undefined;
    if (!leader) throw new Error("这家企业不在该领域的核心企业名单中");
    const profile = loadProfile(db);
    const tagHints = (db.prepare("SELECT label FROM research_tags WHERE domain_id=? ORDER BY label LIMIT 12").all(domainId) as Row[])
      .map((tag) => String(tag.label));
    const queries = [
      `${leader.name} ${leader.domain_name} 下一代产品 技术瓶颈 研发 路线图`,
      `${leader.name} ${leader.domain_name} ${tagHints.slice(0, 3).join(" ")} 供应链 联合开发 客户验证 商业化`,
    ].map((x) => x.slice(0, 128));
    const items = await collect(db, profile, queries, jobId);
    if (!items.length) throw new Error("未找到可追溯资料");
    progress(db, jobId, "抽取技术候选");
    const result = await askModel(
      db,
      profile,
      "leader-discovery",
      `一级领域：${leader.domain_name}；检索关键词企业：${leader.name}。媒体标签（仅作检索线索，不能当作证据）：${tagHints.join("、") || "无"}。仅发现会导致技术架构变革或产业链多个环节更新升级的大技术；单点工艺优化、参数提升、版本迭代、单一零部件改良、既有技术的正常演进都不要入池。不确定时返回空数组。企业名称只是检索词，不代表其已采用或牵头技术。definition 只描述技术原理、架构、解决的问题与应用，不要写新闻事实或订单。阶段定义：${stageGuide}。stageProposal 依据给定来源中的可观察进展直接研判整项技术，不能以单个公司或部署代替；缺少直接证据填 null。技术介绍与技术阶段会在对应来源有效时直接写入。leaderHints 仅列有来源明确显示牵头研发、主导架构或产业化的企业，不把一般客户、供应商或检索关键词自动当牵头企业；企业线索仍待人工核验。返回 JSON：{"candidates":[{"name":"","definition":"","isSystemic":true,"isRoutineIteration":false,"impactScope":"architecture|value_chain","affectedSegments":["",""],"impactRationale":"说明如何改变系统架构或升级产业链","stageProposal":"A-K或null","stageReason":"对应的可观察进展","stageSourceUrls":[],"leaderHints":[{"name":"","sourceUrls":[]}],"sourceUrls":[]}]}; sourceUrls、stageSourceUrls、leaderHints.sourceUrls 都只能取给定 URL，最多 3 项。缺少技术介绍、阶段或可核实牵头企业的候选不要返回。\n${evidenceBlock(items)}`,
      jobId,
      true,
    );
    const available = sourceUrls(items);
    for (const candidate of Array.isArray(result.candidates)
      ? (result.candidates.slice(0, 5) as Row[])
      : []) {
      const name = compact(candidate.name, 120);
      const cited = [...new Set([
        ...(Array.isArray(candidate.sourceUrls) ? candidate.sourceUrls : []),
        ...(Array.isArray(candidate.stageSourceUrls) ? candidate.stageSourceUrls : []),
        ...(Array.isArray(candidate.leaderHints) ? candidate.leaderHints.flatMap((hint: Row) =>
          Array.isArray(hint.sourceUrls) ? hint.sourceUrls : []) : []),
      ].map(String).filter((url) => available.has(url)))];
      const preview = discoveryCandidateProfile(candidate, new Set(cited));
      if (!name || !cited.length || !isSystemicTechnologyCandidate(candidate) || !preview) continue;
      const discoveredId = recordDiscoveredTechnology(db, {
        domainId,
        leaderId,
        name,
        definition: preview.definition,
        stageProposal: preview.stage,
        stageReason: preview.stageReason,
        stageSourceUrls: preview.stageSourceUrls,
        leaders: preview.leaders,
        leaderHints: preview.leaderHints,
        impactRationale: candidate.impactRationale,
        sources: items.filter((item) => cited.includes(item.url)).map((item) => ({
          ...item,
          sourceKind: isOfficialDeepSeek(profile)
            ? item.content ? "deepseek_fetch" : "deepseek_search"
            : "responses_web_search",
        })),
      });
      if (discoveredId) {
        try {
          progress(db, jobId, `计算 ${name} 的商业逻辑评分`);
          await assessCommercialLogic(db, discoveredId, jobId);
        } catch (error) {
          audit(db, "commercial_score", discoveredId, "error", {
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }
  });
}

export function discoveryCandidateProfile(candidate: Row, citedUrls: Set<string>, allowUnknownStage = false) {
  const definition = compact(candidate.definition, 5000);
  const stage = compact(candidate.stageProposal, 1);
  const stageReason = compact(candidate.stageReason, 1000);
  const stageSources = Array.isArray(candidate.stageSourceUrls)
    ? candidate.stageSourceUrls.map(String).filter((url: string) => citedUrls.has(url))
    : [];
  const supportedLeaders = Array.isArray(candidate.leaderHints)
    ? candidate.leaderHints.filter((hint: Row) =>
        compact(hint?.name, 120) && Array.isArray(hint.sourceUrls) &&
        hint.sourceUrls.some((url: unknown) => citedUrls.has(String(url)))).slice(0, 10)
    : [];
  // A product or one deployment does not establish the stage of the whole technology.
  const stageIsQualified = /^[A-K]$/.test(stage) && stageReason.length >= 8 &&
    stageSources.length > 0 &&
    !/不能据此确认整个|不能据此确认该|不足以确认整个.*该阶段|不足以证明整个.*该阶段|无法确认.*该阶段|无法判定.*该阶段|不代表整个.*该阶段|不代表整项.*该阶段/.test(stageReason);
  if (definition.length < 12 || !supportedLeaders.length ||
      (!stageIsQualified && !allowUnknownStage)) return null;
  const leaders = [...new Set(supportedLeaders.map((hint: Row) => compact(hint.name, 120)))];
  const sourceUrls = [...new Set([...(stageIsQualified ? stageSources : []), ...supportedLeaders.flatMap((hint: Row) =>
    hint.sourceUrls.map(String).filter((url: string) => citedUrls.has(url)))])];
  return { definition, stage: stageIsQualified ? stage : null,
    stageReason: stageIsQualified ? stageReason : "", leaders, sourceUrls,
    stageSourceUrls: stageIsQualified ? stageSources : [],
    leaderHints: supportedLeaders.map((hint: Row) => ({name: compact(hint.name,120),
      sourceUrls: hint.sourceUrls.map(String).filter((url: string) => citedUrls.has(url))})) };
}

export async function enrichDiscoveredTechnology(db: DatabaseSync, technologyId: string) {
  const technology = db.prepare("SELECT t.id,t.name,d.name AS domain_name FROM technologies t JOIN domains d ON d.id=t.domain_id WHERE t.id=? AND EXISTS(SELECT 1 FROM technology_discoveries x WHERE x.technology_id=t.id)")
    .get(technologyId) as Row | undefined;
  if (!technology) throw new Error("该技术不是自动发现的候选");
  const jobId = randomUUID();
  db.prepare("INSERT INTO ai_jobs VALUES(?,?,?,?,?,?,?,?)")
    .run(jobId, "discovery-profile", technologyId, "running", "补充发现资料", null, now(), now());
  try {
    const rows = db.prepare("SELECT title,url,publisher,disclosed_at,content_excerpt,source_kind FROM evidence WHERE technology_id=? AND review_state<>'rejected' ORDER BY collected_at DESC LIMIT 8")
      .all(technologyId) as Row[];
    const known = rows.map((row) => ({
      title: String(row.title), url: String(row.url), publisher: String(row.publisher || ""),
      date: String(row.disclosed_at || ""), summary: String(row.content_excerpt || "").slice(0, 1000),
      content: row.source_kind === "deepseek_fetch" ? String(row.content_excerpt || "").slice(0, 3000) : "",
    }));
    const profile = loadProfile(db);
    const query = `${technology.name} ${technology.domain_name} 牵头企业 研发 客户验证 量产 官方公告`.slice(0, 128);
    let additional: Awaited<ReturnType<typeof collect>> = [];
    try { additional = await collect(db, profile, [query], jobId); }
    catch { /* use already stored sources if the additional search is unavailable */ }
    addCitedEvidence(db, technologyId, additional, profile);
    const items = [...new Map([...known, ...additional].map((item) => [item.url, item])).values()].slice(0, 8);
    if (!items.length) throw new Error("尚无可用于补充初步资料的来源");
    progress(db, jobId, "判断技术介绍、阶段与牵头企业");
    const response = await askModel(db, profile, "discovery-profile", `技术：${technology.name}；领域：${technology.domain_name}。只依据以下资料，为候选池补充技术介绍、阶段和牵头企业；缺少依据时留空，不能推测。definition 只写技术原理、架构、解决的问题和应用。阶段定义：${stageGuide}。stageProposal 只依据整项技术的直接证据研判，不能以单个公司或部署代替；技术介绍与阶段在有对应来源时直接写入。leaderHints 只列来源直接显示牵头研发、主导架构或产业化的企业，不能把提及的公司直接视作牵头企业。返回 JSON：{"definition":"","stageProposal":"A-K或null","stageReason":"","stageSourceUrls":[],"leaderHints":[{"name":"","sourceUrls":[]}]}。引用只能来自给定 URL。\n${evidenceBlock(items)}`, jobId, true);
    const preview = discoveryCandidateProfile(response, sourceUrls(items), true);
    if (!preview) throw new Error("已入库来源不足以确认技术介绍和牵头企业，未补写未知信息");
    saveDiscoveryProfile(db, {
      technologyId, definition: preview.definition, stage: preview.stage,
      stageReason: preview.stageReason, leaders: preview.leaders, sourceUrls: preview.sourceUrls,
      clearStage: true,
    });
    applyTechnologyAiAssessment(db, {
      technologyId, definition: preview.definition,
      definitionSourceUrls: preview.sourceUrls,
      stage: preview.stage, stageReason: preview.stageReason,
      stageSourceUrls: preview.stageSourceUrls,
      leaderHints: preview.leaderHints,
    });
    db.prepare("UPDATE ai_jobs SET status='success',progress='初步资料已补全',updated_at=? WHERE id=?").run(now(), jobId);
    return preview;
  } catch (error) {
    db.prepare("UPDATE ai_jobs SET status='error',error=?,updated_at=? WHERE id=?")
      .run(error instanceof Error ? error.message : String(error), now(), jobId);
    throw error;
  }
}

export function isSystemicTechnologyCandidate(candidate: Row) {
  if (candidate.isSystemic !== true || candidate.isRoutineIteration !== false)
    return false;
  const scope = String(candidate.impactScope || "");
  const segments = Array.isArray(candidate.affectedSegments)
    ? candidate.affectedSegments.map(String).filter(Boolean)
    : [];
  if (!(["architecture", "value_chain"].includes(scope))) return false;
  if (scope === "value_chain" && segments.length < 2) return false;
  if (scope === "architecture" && segments.length < 1) return false;
  return compact(candidate.impactRationale, 2000).length >= 12;
}

export function activeDomainScanJobs(db: DatabaseSync, domainId: string) {
  return (db.prepare("SELECT j.id FROM ai_jobs j JOIN domain_leaders dl ON dl.leader_id=j.subject_id WHERE dl.domain_id=? AND j.kind='leader-discovery' AND j.status IN ('queued','running') ORDER BY j.created_at").all(domainId) as Row[])
    .map((job) => String(job.id));
}

export function startDomainScan(db: DatabaseSync, domainId: string) {
  if (!db.prepare("SELECT 1 FROM domains WHERE id=?").get(domainId)) throw new Error("一级领域不存在");
  const rows = db.prepare("SELECT l.id FROM leader_watch l JOIN domain_leaders dl ON dl.leader_id=l.id WHERE dl.domain_id=? AND l.enabled=1 ORDER BY l.region,l.name").all(domainId) as Row[];
  if (!rows.length) throw new Error("请先为该一级领域填写核心企业名单");
  loadProfile(db);
  const active = activeDomainScanJobs(db, domainId);
  if (active.length) return active;
  return rows.map((row) => startLeaderScan(db, String(row.id), domainId));
}


