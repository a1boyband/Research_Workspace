import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  addEvidence,
  applyCandidateL1Assessment,
  applyCandidateOutlook,
  applyForecastInstitutionResults,
  applyTechnologyAiAssessment,
  audit,
  getStore,
  recordDiscoveredTechnology,
  saveDiscoveryProfile,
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
import { forecastEstimateUsable } from "./forecast";
import { analysisFingerprint, cachedAnalysis, readAnalysisCache, writeAnalysisCache } from "./incremental-cache";
import { historicalParticipants, mergePortraitActors, mergePortraitRoutes, portraitCompanyBatches, portraitRouteKey, selectPortraitCompanies } from "./portrait-incremental";
import { collectLocalResearchSources } from "./local-sources";
import { refreshResearchRsshub, researchContext } from "./research-context";
import { classifyInformation, intakeInformation } from "./information-intake";
import { checkPublicInformationUrl } from "./public-source";
import { researchExcerpt } from "./research-excerpt";
import { TaskQueue } from "./task-queue";
import { assertJobActive, withJobBudget, withJobBudgetSegment, metric, jobProgressLabel, withProgressScope } from "./ai-runtime";
import { companyConcurrency, searchConcurrency, mapConcurrent, InFlightRequests } from "./concurrency";
import { confirmedMapPrompt, parseMapEdit, validatedChainPlacements, type ChainLayout, type DemandLayout, type MapEditRow, type ParticipantLayout } from "./industry-map-edits";
import { companyIdentityKey, distinctCompanyNames } from "./company-identity";

type Row = Record<string, any>;
const now = () => new Date().toISOString();
const compact = (value: unknown, max = 1000) =>
  String(value ?? "")
    .trim()
    .slice(0, max);
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const stageGuide = "A 科学发现；B 实验室验证；C 工程样机；D 产业链跟进；E 客户送样/认证；F 首批商业订单/出货；G 小批量生产；H 多客户导入；I 大规模量产；J 产业爆发；K 渗透率成熟";
const queue = new TaskQueue(2);
const researchRequests = new InFlightRequests();

export function enqueue(
  db: DatabaseSync,
  kind: string,
  subjectId: string,
  worker: (id: string) => Promise<void | "insufficient" | "partial">,
  resume: Record<string, string> = {},
) {
  const running = db
    .prepare(
      "SELECT id FROM ai_jobs WHERE kind=? AND subject_id=? AND status IN ('queued','running')",
    )
    .get(kind, subjectId) as Row | undefined;
  if (running) return String(running.id);
  const id = randomUUID();
  db.exec("CREATE TABLE IF NOT EXISTS ai_job_resume(job_id TEXT PRIMARY KEY, payload TEXT NOT NULL, resumed_job_id TEXT)");
  db.prepare("INSERT INTO ai_job_resume(job_id,payload) VALUES(?,?)").run(id, JSON.stringify({ kind, subjectId, ...resume }));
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
  queue.add(resume.lockKey || subjectId.split(":")[0], async () => {
      db.prepare(
        "UPDATE ai_jobs SET status='running',progress='开始检索',updated_at=? WHERE id=?",
      ).run(now(), id);
      try {
        const outcome = await withJobBudget(db, id, async () => { const result = await worker(id); assertJobActive(); return result; });
        if (outcome === "partial")
          db.prepare("UPDATE ai_jobs SET status='partial',updated_at=? WHERE id=?").run(now(), id);
        else if (outcome === "insufficient")
          db.prepare("UPDATE ai_jobs SET status='insufficient',progress='关键证据不足，已保存可得分项；请查看股票右侧栏',updated_at=? WHERE id=?")
            .run(now(), id);
        else db.prepare(
          "UPDATE ai_jobs SET status='success',progress=CASE WHEN progress LIKE '完成：%' THEN progress ELSE '完成' END,updated_at=? WHERE id=?",
        ).run(now(), id);
      } catch (error) {
        const lastProgress = (db.prepare("SELECT progress FROM ai_jobs WHERE id=?").get(id) as Row | undefined)?.progress;
        db.prepare(
          "UPDATE ai_jobs SET status=?,progress=?,error=?,updated_at=? WHERE id=?",
        ).run(
          "error",
          `未完成：${String(lastProgress || "分析")}；已完成结果保留`,
          error instanceof Error ? error.message : String(error),
          now(),
          id,
        );
      }
    });
  return id;
}
export function progress(db: DatabaseSync, id: string, value: string) {
  assertJobActive();
  const label = jobProgressLabel();
  if (label) value = `${label} · ${value}`;
  db.prepare("UPDATE ai_jobs SET progress=?,updated_at=? WHERE id=?").run(
    value,
    now(),
    id,
  );
}

/** Count completed research units, not unpredictable low-level search/fetch HTTP calls. */
export function planJobSteps(db: DatabaseSync, id: string, total: number) {
  if (!Number.isSafeInteger(total) || total < 1) throw new Error("画像步骤总数无效");
  db.prepare(`INSERT INTO ai_job_steps(job_id,completed,total) VALUES(?,0,?)
    ON CONFLICT(job_id) DO UPDATE SET total=excluded.total WHERE completed<=excluded.total`).run(id, total);
}

export function completeJobStep(db: DatabaseSync, id: string) {
  assertJobActive();
  const changed = db.prepare(`UPDATE ai_job_steps SET completed=completed+1
    WHERE job_id=? AND completed<total`).run(id);
  if (!changed.changes) throw new Error("画像步骤进度超出计划总数");
  db.prepare("UPDATE ai_jobs SET updated_at=? WHERE id=?").run(now(), id);
}

async function cachedSearch(db: DatabaseSync, profile: Profile, query: string, jobId: string) {
  const key = `search:${profile.id}:${sha(`${profile.baseUrl}:${profile.taskModel}:${query}`)}`;
  return researchRequests.run(db, `${key}:${sha(profile.apiKey)}`, async () => {
  assertJobActive();
  const cached = db
    .prepare("SELECT result_json,created_at FROM research_cache WHERE key=?")
    .get(key) as Row | undefined;
  if (cached && Date.now() - Date.parse(String(cached.created_at)) < 86400000)
    { metric("search",{cacheHit:true}); return JSON.parse(String(cached.result_json)) as Row[]; }
  const results = isOfficialDeepSeek(profile)
    ? await loggedToolCall(db,jobId,"deepseek-search",{query,count:5},()=>searchWeb(profile, query, 5))
    : await searchWithResponses(db, profile, query, jobId);
  db.prepare("INSERT OR REPLACE INTO research_cache VALUES(?,?,?)").run(
    key,
    JSON.stringify(results),
    now(),
  );
  return results;
  }, () => metric("search", { cacheHit: true, status: "inflight" }));
}
export async function cachedFetch(db: DatabaseSync, profile: Profile, url: string, jobId: string) {
  const key = `fetch:v4:${isOfficialDeepSeek(profile) ? profile.baseUrl : "public"}:${sha(url)}`;
  return researchRequests.run(db, `${key}:${isOfficialDeepSeek(profile) ? sha(profile.apiKey) : "public"}`, async () => {
  assertJobActive();
  const cached = db
    .prepare("SELECT result_json,created_at FROM research_cache WHERE key=?")
    .get(key) as Row | undefined;
  if (cached && Date.now() - Date.parse(String(cached.created_at)) < 86400000 &&
    String((JSON.parse(String(cached.result_json)) as Row).content || "").length >= 80)
    return JSON.parse(String(cached.result_json)) as {
      title: string;
      content: string;
    };
  const result = isOfficialDeepSeek(profile)
    ? await loggedToolCall(db,jobId,"deepseek-fetch",{url},()=>fetchPage(profile, url))
    : await checkPublicInformationUrl(url);
  if (result.content.length < 80) throw new Error("URL 未取得可用正文");
  db.prepare("INSERT OR REPLACE INTO research_cache VALUES(?,?,?)").run(
    key,
    JSON.stringify(result),
    now(),
  );
  return result;
  }, () => metric("fetch", { cacheHit: true, status: "inflight" }));
}
export async function collect(
  db: DatabaseSync,
  profile: Profile,
  queries: string[],
  jobId: string,
  perQueryLimit = 3,
  maxItems = 8,
  sourceFetcher: typeof cachedFetch = cachedFetch,
) {
  const primary = new Map<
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
  const fallback = new Map<string, (typeof primary extends Map<string, infer T> ? T : never)>();
  const searched = await mapConcurrent(queries, searchConcurrency,
    (query) => cachedSearch(db, profile, query, jobId),
    (_result, _index, completed) => progress(db, jobId,
      `${isOfficialDeepSeek(profile) ? "检索原文" : "联网检索"} 已完成 ${completed}/${queries.length}`));
  // Merge in query/rank order, never in network completion order.
  for (let i = 0; i < queries.length; i++) {
    const results = searched[i];
    for (const [rank, item] of results.slice(0, Math.max(perQueryLimit, 5)).entries()) {
      const url = compact(item.url, 2000);
      if (!url || primary.has(url) || fallback.has(url)) continue;
      (rank < perQueryLimit ? primary : fallback).set(url, {
        title: String(item.title || "").includes("\uFFFD") ? "" : compact(item.title, 300),
        url,
        summary: String(item.summary || item.snippet || "").includes("\uFFFD") ? "" : compact(item.summary || item.snippet, 1000),
        content: "",
        publisher: compact(item.site_name, 120),
        date: compact(item.date, 30),
      });
    }
  }
  // Try the next ranked URLs when the first few are PDF scans, blocked, or empty.
  const selected = [...primary.values(), ...fallback.values()].slice(0, maxItems);
  const targetOriginals = Math.min(maxItems, perQueryLimit * queries.length);
  let originalCount = 0;
  for (const item of selected) {
    if (originalCount >= targetOriginals) break;
    try {
      const page = await sourceFetcher(db, profile, item.url, jobId);
      if (page.content.includes("\uFFFD")) throw new Error("网页正文包含解码替换字符");
      item.content = page.content.slice(0,200000);
      item.title = page.title && !page.title.includes("\uFFFD") ? page.title : item.title;
      if (item.content.length >= 80) originalCount++;
    } catch (error) {
      audit(db, "ai_job", jobId, "source_fetch_failed", { url: item.url, error: String(error) });
    }
  }
  return selected.sort((a, b) => Number(Boolean(b.content)) - Number(Boolean(a.content)));
}

export function evidenceBlock(items: Awaited<ReturnType<typeof collect>>, limit = 6, focus = "需求 瓶颈 产品 技术 客户") {
  return items
    .slice(0, limit)
    .map(
      (item, index) =>
        `[${index + 1}] ${item.title}\nURL: ${item.url}\n来源: ${item.publisher} 日期: ${item.date}\n原文: ${item.content ? researchExcerpt(item.content,focus) : `仅搜索摘要：${item.summary}`}`,
    )
    .join("\n\n");
}
function sourceUrls(items: Awaited<ReturnType<typeof collect>>) {
  return new Set(items.map((item) => item.url));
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
    if (!item.title || item.title.includes("\uFFFD")) continue;
    try {
      if (classifyInformation(item.title) !== "important") {
        intakeInformation(db, { technologyId, title: item.title, url: item.url,
          summary: item.content || item.summary, publishedAt: item.date }, "ai");
        continue;
      }
      if (db.prepare("SELECT 1 FROM evidence WHERE technology_id=? AND url=? AND source_kind IN ('manual_url','rsshub_verified','rsshub_article','rsshub_event')").get(technologyId, item.url)) continue;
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
  if (items.length && db.prepare("SELECT 1 FROM industry_chain_edits WHERE technology_id=? AND confirmed=1").get(technologyId) &&
    db.prepare("SELECT 1 FROM industry_portraits WHERE technology_id=? LIMIT 1").get(technologyId)) {
    void import("./company-stage-research").then(({ startCompanyStageResearch }) =>
      startCompanyStageResearch(db, technologyId)).catch((error) => {
        try { audit(db, "company_stage", technologyId, "enqueue_failed", { error: String(error) }); } catch { /* Database may have closed. */ }
      });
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
    if (technology.research_mode === "mature") {
      planJobSteps(db, jobId, 4);
      const context = await refreshResearchRsshub(db, technologyId);
      completeJobStep(db, jobId);
      const local = await collectLocalResearchSources(db, profile, technologyId, name, jobId, 8);
      completeJobStep(db, jobId);
      const searched = await collect(db, profile, [
        `${name} 行业主要企业 市场地位 官方资料`,
        `${name} 行业定义 主要业务 产业结构 官方资料`,
        ...context.coreCompanies.slice(0, 8).map((company) => `${name} ${company} 主营业务 市场地位`),
      ], jobId);
      completeJobStep(db, jobId);
      const items = [...new Map([...local, ...searched].map((item) => [item.url, item])).values()].slice(0, 12);
      if (!items.length) throw new Error("未取得成熟行业的可追溯资料，原有介绍与企业保留");
      addCitedEvidence(db, technologyId, items, profile);
      progress(db, jobId, "补充成熟行业介绍与核心企业");
      const result = await askModel(db, profile, "mature-industry-profile",
        `研究成熟行业「${name}」，所属领域「${technology.domain_name}」。只补充行业方向介绍与核心企业，不研判 A–K 技术阶段，不预测未来市场规模或市值。一级领域企业名单仅作检索线索：${context.coreCompanies.join("、") || "无"}。介绍说明行业业务范围、产业结构和主要作用，不把行业类别写成单项技术。核心企业须有本轮原文直接支持其行业角色，不能仅因出现在检索词中就列入。所有引用必须逐字匹配给定 URL；证据不足留空。返回 JSON：{"definition":"","definitionSourceUrls":[],"coreLeaders":[{"name":"","influence":"demand|architecture|specification|procurement|route_choice","scope":"在该行业的具体角色","basis":"资料支持的核心地位","sourceUrls":[]}]}。\n${evidenceBlock(items)}`, jobId);
      const available = sourceUrls(items);
      const definitionUrls = (Array.isArray(result.definitionSourceUrls) ? result.definitionSourceUrls : []).map(String).filter((url: string) => available.has(url));
      const leaders = (Array.isArray(result.coreLeaders) ? result.coreLeaders : []).slice(0, 20)
        .map((leader: Row) => ({ ...leader, sourceUrls: candidateL1SourceUrls(leader, items) }))
        .filter((leader: Row) => leader.sourceUrls.length);
      if (!definitionUrls.length && !leaders.length)
        throw new Error("本轮未形成有原文依据的行业介绍或核心企业，原有结果保留");
      applyTechnologyAiAssessment(db, { technologyId, definition: result.definition, definitionSourceUrls: definitionUrls,
        leaderHints: leaders });
      const coreCount = applyCandidateL1Assessment(db, technologyId, leaders);
      completeJobStep(db, jobId);
      audit(db, "technology", technologyId, "mature_industry_research", { definitionUrls, coreCount });
      return;
    }
    const contextBeforeRefresh = researchContext(db, technologyId);
    const historicalLeads = (() => { try { return JSON.parse(String(technology.leaders_json || "[]")) as string[]; } catch { return []; } })();
    const leaderBatches = Math.max(1, Math.ceil(new Set([...contextBeforeRefresh.coreCompanies, ...historicalLeads]).size / 4));
    // RSSHub, local sources, web search, profile, each L1 batch, three institutions, outlook.
    planJobSteps(db, jobId, 8 + leaderBatches);
    const context = await refreshResearchRsshub(db, technologyId);
    completeJobStep(db, jobId);
    const tags = context.mediaTags;
    const queries = [
      `${name} 技术瓶颈 商业化 龙头企业 原文`,
      `${name} 客户验证 订单 量产 延期 竞争技术 ${tags.slice(0, 4).join(" ")}`,
      ...Array.from({ length: Math.ceil(context.coreCompanies.length / 4) }, (_, index) =>
        `${name} ${context.coreCompanies.slice(index * 4, index * 4 + 4).join(" ")} 技术进展`),
      ...Array.from({ length: Math.ceil(tags.length / 4) }, (_, index) =>
        `${name} ${tags.slice(index * 4, index * 4 + 4).join(" ")} 产业分析`),
    ].map((query) => query.slice(0, 128));
    const localSources = await collectLocalResearchSources(db, profile, technologyId, name, jobId, 8);
    completeJobStep(db, jobId);
    const searched = await collect(db, profile, queries, jobId);
    completeJobStep(db, jobId);
    const items = [...new Map([...localSources, ...searched].map((item) => [item.url, item])).values()].slice(0, 8);
    if (!items.length) throw new Error("未找到可追溯原文，保留原画像");
    addCitedEvidence(db, technologyId, items, profile);
    progress(db, jobId, "研判牵头企业、阶段和技术介绍");
    const result = await askModel(
      db,
      profile,
      "technology-profile",
      `只分析当前这一项二级技术：${name}；领域：${technology.domain_name}。一级领域核心企业检索线索：${context.coreCompanies.join("、") || "无"}；媒体标签：${tags.join("、") || "无"}。这些只是检索线索，不是事实。本次只更新牵头企业、技术阶段、技术介绍。只依据给定资料，不确定留空或 null，引用只能来自给定 URL。definition 只写技术原理、架构、解决的问题和应用，不写最新新闻或订单；definitionSourceUrls 必须直接支持它。阶段定义：${stageGuide}。stageProposal 必须描述整项技术，不能把单家公司、产品或部署的进展当作整项技术阶段；stageReason 与 stageSourceUrls 给出直接依据。leaderHints 只列来源明确显示牵头研发、主导架构或产业化的企业，各自列 URL；一般客户、供应商或检索词企业不能自动算牵头企业。返回 JSON：{"definition":"","definitionSourceUrls":[],"stageProposal":null,"stageReason":"","stageSourceUrls":[],"leaderHints":[{"name":"","sourceUrls":[]}],"sourceUrls":[]}。\n${evidenceBlock(items)}`,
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
    completeJobStep(db, jobId);
    // Keep the historical discovery leads; L1 is assessed in a focused request.
    const { coreLeaders, coreCount } = await assessCoreLeaders(db, technology, profile, jobId, () => completeJobStep(db, jobId));
    const institutionResults = await assessForecastInstitutions(db, technology, profile, jobId, () => completeJobStep(db, jobId));
    progress(db, jobId, "研判关键催化与下一验证节点");
    const outlookItems = await collect(db, profile, [
      `${name} 客户认证 订单 量产 下一节点 时间 原文`,
    ], jobId);
    addCitedEvidence(db, technologyId, outlookItems, profile);
    const outlook = await askModel(db, profile, "technology-candidate-outlook", `只依据资料为「${name}」提取最多3项关键催化和下一验证门禁；市场预估由三家预测机构分别分析，不在这里推断。催化是尚待发生或近期可检验的事件；门禁写可观察的客户验证、订单或量产判据，不得填推测日期。每项 sourceUrls 只能取给定 URL。返回 JSON：{"catalysts":[{"title":"","sourceUrls":[]}],"nextGate":{"criterion":"","sourceUrls":[]}}。\n${evidenceBlock(outlookItems)}`, jobId);
    applyCandidateOutlook(db, technologyId, outlook);
    completeJobStep(db, jobId);
    audit(db, "technology", technologyId, "ai_research", {
      leaderHints: leaderHints.map((hint: {name:string}) => hint.name),
      coreLeaders: coreLeaders.map((hint: Row) => hint.name), coreCount,
      forecastInstitutions: institutionResults.map((item) => item.institution),
      cited,
      stageProposal: stage,
    });
  });
}

export function candidateL1SourceUrls(value: Row, items: ResearchItem[]) {
  const available = sourceUrls(items);
  return [...new Set((Array.isArray(value?.sourceUrls) ? value.sourceUrls : []).map(String)
    .filter((url: string) => available.has(url)))].slice(0, 5);
}

async function assessCoreLeaders(db: DatabaseSync, technology: Row, profile: Profile, jobId: string, onBatchComplete?: () => void) {
  const technologyId = String(technology.id);
  const name = String(technology.name);
  progress(db, jobId, "按需求与架构影响力筛选核心企业");
  const domainLeads = researchContext(db, technologyId).coreCompanies;
  const historicalLeads = (() => { try { return JSON.parse(String(technology.leaders_json || "[]")) as string[]; } catch { return []; } })();
  const companyLeads = [...new Set([...domainLeads, ...historicalLeads])];
  const batches = Array.from({ length: Math.max(1, Math.ceil(companyLeads.length / 4)) },
    (_, index) => companyLeads.slice(index * 4, index * 4 + 4));
  const searchedUrls = new Set<string>();
  const findings: Row[] = [];
  for (const [index, companies] of batches.entries()) {
    progress(db, jobId, `核心企业 L1 核查 ${index + 1}/${batches.length}`);
    const queries = [
      ...companies.map((company) => `${name} ${company} 下游需求 产品架构 技术路线 采用`),
      ...(index === 0 ? [`${name} 下游客户 产品架构 规格 技术路线 采购 采用`] : []),
    ].map((query) => query.slice(0, 128));
    const items = await collect(db, profile, queries, jobId, 1, 6);
    if (!items.length) { onBatchComplete?.(); continue; }
    items.forEach((item) => searchedUrls.add(item.url));
    addCitedEvidence(db, technologyId, items, profile);
    const result = await askModel(db, profile, "technology-l1-screen", `只筛选「${name}」具体技术路线或应用的 L1 需求与架构牵头企业，不做 L2-L4 分级。本批检索企业：${companies.join("、") || "无"}；也可发现本批来源明确支持的名单外企业。企业名称只是检索线索，不是参与证据。根据有来源 URL 的本批搜索结果做初步 L1 判断，并在 basis 中写明不确定性。L1 应能影响下游是否采用目标技术，或对产品架构、规格、采购、路线选择有重大影响。研发投资、试验线、材料/设备供应、一般关联、媒体提及和市值大小不足以单独成为 L1。身份须绑定具体路线/应用；AI 算力需求不等于已决定采用玻璃基板；竞争路线不能冒充目标路线已采用方。只引用本批给定 URL。adoptionConfirmed 只有搜索结果明确称已采用目标路线才填 true；企业别名归并为一家。返回 JSON：{"coreLeaders":[{"name":"","influence":"demand|architecture|specification|procurement|route_choice","scope":"具体路线与应用","basis":"搜索结果支持的影响力和仍未证实的事项","adoptionConfirmed":false,"sourceUrls":[""]}]}。最多 4 家。\n${evidenceBlock(items, 6)}`, jobId);
    findings.push(...(Array.isArray(result.coreLeaders) ? result.coreLeaders : []).slice(0, 4)
      .map((hint: Row) => ({ ...hint, sourceUrls: candidateL1SourceUrls(hint, items) }))
      .filter((hint: Row) => hint.sourceUrls.length));
    onBatchComplete?.();
  }
  const coreLeaders = [...new Map(findings.map((hint) => [String(hint.name).normalize("NFKC").trim().toLocaleLowerCase(), hint])).values()].slice(0, 20);
  const coreCount = applyCandidateL1Assessment(db, technologyId, coreLeaders);
  audit(db, "technology", technologyId, "l1_search_screen", { searchedUrls: [...searchedUrls], coreCount, batches: batches.length });
  return { coreLeaders, coreCount };
}

export function startCoreLeaderResearch(db: DatabaseSync, technologyId: string) {
  return enqueue(db, "technology", technologyId, async (jobId) => {
    const technology = db.prepare("SELECT t.*,d.name AS domain_name FROM technologies t JOIN domains d ON d.id=t.domain_id WHERE t.id=?")
      .get(technologyId) as Row | undefined;
    if (!technology) throw new Error("产业方向不存在");
    await refreshResearchRsshub(db, technologyId);
    await assessCoreLeaders(db, technology, loadProfile(db), jobId);
  }, { operation: "core" });
}

export function matchingForecastInstitutions(technologyName: string, rules: Row[]) {
  const normalize = (value: unknown) => String(value || "").normalize("NFKC").toLocaleLowerCase();
  const name = normalize(technologyName);
  const ranked = rules.map((rule) => {
    const topics = (() => { try { return JSON.parse(String(rule.topics_json || "[]")) as string[]; } catch { return []; } })();
    const institutions = (() => { try { return JSON.parse(String(rule.institutions_json || "[]")) as string[]; } catch { return []; } })();
    return { score: Math.max(0, ...topics.map((topic) => name.includes(normalize(topic)) ? normalize(topic).length : 0)), institutions };
  }).filter((rule) => rule.score > 0).sort((a, b) => b.score - a.score);
  return [...new Set(ranked.flatMap((rule) => rule.institutions))].slice(0, 3);
}

function forecastSourceUrls(institution: string, urls: unknown, items: ResearchItem[]) {
  const normalize = (value: unknown) => String(value || "").normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const needle = normalize(institution).replace(/group$/, "");
  const available = new Map(items.filter((item) => normalize(`${item.title} ${item.summary} ${item.publisher} ${item.url}`).includes(needle))
    .map((item) => [item.url, item]));
  return [...new Set((Array.isArray(urls) ? urls : []).map(String).filter((url) => available.has(url)))].slice(0, 3);
}

async function assessForecastInstitutions(db: DatabaseSync, technology: Row, profile: Profile, jobId: string, onInstitutionComplete?: () => void) {
  const rules = db.prepare("SELECT * FROM forecast_institution_rules ORDER BY created_at").all() as Row[];
  const name = String(technology.name);
  let institutions = matchingForecastInstitutions(name, rules);
  if (institutions.length < 3) {
    const allowed = [...new Set(rules.flatMap((rule) => {
      try { return JSON.parse(String(rule.institutions_json || "[]")) as string[]; } catch { return []; }
    }))];
    if (allowed.length < 3) throw new Error("请先在标签管理中至少配置 3 家预测机构");
    const selection = await askModel(db, profile, "technology-forecast-selection", `产业方向：${name}；一级领域：${technology.domain_name}。从下列已配置机构中选择最适合研究此方向市场空间的 3 家，不得增添名单外机构。可参考适用方向映射：${rules.map((rule) => `${JSON.parse(String(rule.topics_json || "[]")).join("/")}→${JSON.parse(String(rule.institutions_json || "[]")).join("、")}`).join("；")}。只输出 JSON：{"institutions":["机构1","机构2","机构3"]}。`, jobId);
    const selected = Array.isArray(selection.institutions) ? selection.institutions.map(String).filter((item: string) => allowed.includes(item)) : [];
    institutions = [...new Set([...institutions, ...selected])].slice(0, 3);
    if (institutions.length < 3) throw new Error("AI 未能从预测机构标签中选出 3 家机构");
  }
  let completed = 0;
  const results = await Promise.all(institutions.map(async (institution): Promise<Row> => {
    try {
      const sources = (await collect(db, profile, [`${name} ${institution} 市场规模 预测 增长 研究报告`.slice(0, 128)], jobId, 3, 3))
        .filter((item) => forecastSourceUrls(institution, [item.url], [item]).length);
      if (!sources.length) return { institution, status: "no_result", sourceUrls: [] };
      addCitedEvidence(db, String(technology.id), sources, profile);
      const analysis = await askModel(db, profile, "technology-forecast-institution", `只分析「${institution}」关于「${name}」的本轮检索结果。不得把其他机构的预测混入本机构结果，也不得把整个上游市场当作该技术的市场。用不超过 180 字写该机构的主要预测或判断，说明资料只涉及相邻市场时的口径差异。没有明确数字时 estimate、scope、period 均留空，不编造。sourceUrls 只能取给定 URL；若无该机构相关结果则返回空值。返回 JSON：{"summary":"","estimate":"数字与单位或空","scope":"统计口径或空","period":"预测期间或空","caveat":"","sourceUrls":[]}。\n${evidenceBlock(sources, 3)}`, jobId);
      const sourceUrls = forecastSourceUrls(institution, analysis.sourceUrls, sources);
      return { institution, status: sourceUrls.length ? "found" : "no_result", summary: analysis.summary,
        estimate: analysis.estimate, scope: analysis.scope, period: analysis.period, caveat: analysis.caveat, sourceUrls };
    } catch (error) {
      audit(db, "technology", String(technology.id), "forecast_institution_error", { institution, error: error instanceof Error ? error.message : String(error) });
      return { institution, status: "error", sourceUrls: [] };
    } finally {
      completed++;
      progress(db, jobId, `预测机构分析 ${completed}/${institutions.length} 完成`);
      onInstitutionComplete?.();
    }
  }));
  const stored = applyForecastInstitutionResults(db, String(technology.id), results);
  const market = stored.find((result) => result.status === "found" && forecastEstimateUsable(result));
  if (market) applyCandidateOutlook(db, String(technology.id), { market: { scope: `${market.institution}：${market.scope}`, period: market.period,
    estimate: market.estimate, caveat: market.caveat, sourceUrls: market.sourceUrls } });
  return stored;
}

export function startForecastInstitutionResearch(db: DatabaseSync, technologyId: string) {
  return enqueue(db, "technology", technologyId, async (jobId) => {
    const technology = db.prepare("SELECT t.*,d.name AS domain_name FROM technologies t JOIN domains d ON d.id=t.domain_id WHERE t.id=?")
      .get(technologyId) as Row | undefined;
    if (!technology) throw new Error("产业方向不存在");
    if (technology.research_mode === "mature") throw new Error("成熟行业不进行未来市场预估");
    await assessForecastInstitutions(db, technology, loadProfile(db), jobId);
  }, { operation: "forecast" });
}

type ResearchItem = Awaited<ReturnType<typeof collect>>[number];
type CompanyEvidenceLead = Pick<ResearchItem, "title" | "url" | "publisher" | "date"> & { excerpt: string; reviewState: string };

function publishedAt(value: string, asOf = Date.now()) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed <= asOf + 86400000 ? parsed : Number.NEGATIVE_INFINITY;
}

/** Keep the most recent accepted originals; node relevance breaks date ties. */
export function selectCompanyEvidenceLeads(rows: CompanyEvidenceLead[], company: string, nodeDescriptions: string[], limit = 2) {
  const key = company.normalize("NFKC").toLocaleLowerCase();
  const terms = [...new Set(nodeDescriptions.flatMap((description) =>
    (description.normalize("NFKC").match(/[A-Za-z][A-Za-z0-9.+-]{1,}|[\u3400-\u9fff]{3,}/g) || [])
      .map((term) => term.toLocaleLowerCase()).filter((term) => term.length >= 3)))];
  const ranked = rows.filter((row) => {
    const text = `${row.title} ${row.excerpt.slice(0, 1500)}`.normalize("NFKC").toLocaleLowerCase();
    return row.url.startsWith("https://") && text.includes(key) && terms.some((term) => text.includes(term));
  }).sort((left, right) => {
    const score = (row: CompanyEvidenceLead) => {
      const text = `${row.title} ${row.excerpt.slice(0, 1500)}`.normalize("NFKC").toLocaleLowerCase();
      const titleNamesCompany = row.title.normalize("NFKC").toLocaleLowerCase().includes(key);
      return Number(titleNamesCompany) * 10 + Number(row.reviewState === "verified") * 3 +
        Math.min(4, terms.filter((term) => text.includes(term)).length);
    };
    return publishedAt(right.date) - publishedAt(left.date) || score(right) - score(left);
  });
  const seen = new Set<string>();
  return ranked.filter((row) => {
    if (seen.has(row.url)) return false;
    seen.add(row.url);
    return true;
  }).slice(0, limit);
}

/** Article date comes first; matching historical evidence wins when dates tie. */
export function rankCompanyResearchSources<T extends Pick<ResearchItem, "url" | "date" | "content">>(
  sources: T[], historicalUrls: ReadonlySet<string>, limit = 5, asOf = Date.now(),
) {
  const seen = new Set<string>();
  return sources.filter((source) => {
    if (source.content.length < 80 || seen.has(source.url)) return false;
    seen.add(source.url);
    return true;
  }).sort((left, right) => publishedAt(right.date, asOf) - publishedAt(left.date, asOf) ||
    Number(historicalUrls.has(right.url)) - Number(historicalUrls.has(left.url))).slice(0, limit);
}

async function collectCompanySources(db: DatabaseSync, profile: Profile, technologyId: string, technologyName: string,
  company: string, nodeDescriptions: string[], jobId: string): Promise<ResearchItem[]> {
  const pattern = `%${company.replace(/[\\%_]/g, "\\$&")}%`;
  const rows = db.prepare(`SELECT title,url,publisher,COALESCE(disclosed_at,event_at,'') AS date,
    COALESCE(content_excerpt,'') || ' ' || COALESCE(claim,'') AS excerpt,review_state AS reviewState
    FROM evidence WHERE technology_id=? AND review_state IN ('verified','auto_accepted','ai_accepted')
    AND (title LIKE ? ESCAPE '\\' OR content_excerpt LIKE ? ESCAPE '\\' OR claim LIKE ? ESCAPE '\\')
    ORDER BY COALESCE(disclosed_at,event_at,'') DESC LIMIT 120`)
    .all(technologyId, pattern, pattern, pattern) as CompanyEvidenceLead[];
  const leads = selectCompanyEvidenceLeads(rows, company, nodeDescriptions);
  const historical: ResearchItem[] = [];
  for (const lead of leads) {
    try {
      const page = await cachedFetch(db, profile, lead.url, jobId);
      historical.push({ title: page.title || lead.title, url: lead.url, summary: lead.excerpt,
        content: page.content.slice(0, 200000), publisher: lead.publisher || "已入库论证信息", date: lead.date });
    } catch (error) {
      audit(db, "ai_job", jobId, "historical_source_fetch_failed", { company, url: lead.url, error: String(error) });
    }
  }
  const fresh = await collect(db, profile, [`${company} ${technologyName} 产品 工艺 应用 客户 产业链 公告`],
    jobId, 5, 8);
  return rankCompanyResearchSources([...historical, ...fresh], new Set(historical.map((source) => source.url)));
}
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
      Boolean(item?.content) && String(item?.content).replace(/\s+/g, "").includes(quote);
  }).map((proof) => String(proof.url)))].slice(0, 5);
}
function sourcedPortraitItems(value: unknown, items: ResearchItem[], mapper: (row: Row, urls: string[]) => Row, max = 8) {
  return (Array.isArray(value) ? value : []).slice(0, max).map((row: Row) => {
    const urls = portraitCitations(row, items);
    return urls.length ? mapper(row, urls) : null;
  }).filter(Boolean) as Row[];
}

export function validPortraitAnalysis(result: Row, sources: ResearchItem[]) {
  const claims: Row[] = [];
  for (const key of ["driver", "bottlenecks", "counterEvidence", "routes", "comparison", "taskSuccess", "deploymentCost", "buyer", "yield", "cost"]) {
    const value = result?.[key];
    for (const item of Array.isArray(value) ? value : value ? [value] : []) {
      if (item && typeof item === "object" && Object.keys(item).length) claims.push(item);
    }
  }
  return claims.length > 0 && claims.every((claim) => portraitCitations(claim,sources).length > 0);
}

export function startIndustryPortrait(db: DatabaseSync, technologyId: string) {
  const watch = db.prepare("SELECT watch_state FROM technologies WHERE id=?").get(technologyId) as Row | undefined;
  if (watch?.watch_state !== "watched") throw new Error("只有已观察的产业方向可以生成产业研究画像");
  const stageJob = db.prepare("SELECT id FROM ai_jobs WHERE kind='company-stage' AND subject_id=? AND status IN ('queued','running') LIMIT 1")
    .get(technologyId) as Row | undefined;
  if (stageJob) throw new Error("企业产业阶段逐篇研判尚未完成，请在当前产业的研判结束后重新生成画像");
  return enqueue(db, "industry-portrait", technologyId, async (jobId) => {
    const technology = db.prepare("SELECT t.*,d.name AS domain_name FROM technologies t JOIN domains d ON d.id=t.domain_id WHERE t.id=?")
      .get(technologyId) as Row | undefined;
    if (!technology) throw new Error("产业方向不存在");
    if (technology.watch_state !== "watched") throw new Error("只有已观察的产业方向可以生成产业研究画像");
    const profile = loadProfile(db);
    const name = String(technology.name);
    const context = await refreshResearchRsshub(db, technologyId);
    const mapEditRows = db.prepare("SELECT * FROM industry_map_edits WHERE technology_id=? UNION ALL SELECT * FROM industry_chain_edits WHERE technology_id=?").all(technologyId, technologyId) as MapEditRow[];
    const confirmedDemand = parseMapEdit<DemandLayout>(mapEditRows.find((row) => row.panel === "demand" && row.confirmed === 1));
    const confirmedParticipants = parseMapEdit<ParticipantLayout>(mapEditRows.find((row) => row.panel === "participants" && row.confirmed === 1));
    const confirmedChain = parseMapEdit<ChainLayout>(mapEditRows.find((row) => row.panel === "chain" && row.confirmed === 1));
    const chainContext = confirmedChain?.scenes.map((scene) => `${scene.title}：${scene.items.map((item) => `${item.stage}/${item.title}${item.companies.length ? `（${item.companies.slice(0, 5).join("、")}）` : ""}`).join("；")}`).join("\n").slice(0, 2500);
    const confirmedChainNodes = confirmedChain?.scenes.flatMap((scene) => scene.items.map((item) => ({
      sceneId: scene.id, sceneTitle: scene.title, nodeId: item.id, stage: item.stage,
      title: item.title, detail: item.detail,
    }))) || [];
    const chainNodeGuide = confirmedChainNodes.length ? `已人工确认的产业链节点（只能选择这些 sceneId/nodeId；产品或工艺有直接来源且符合节点内容时才挂载，同一企业可对应多个节点）：\n${confirmedChainNodes.map((node) =>
      `${node.sceneId} / ${node.nodeId}：${node.sceneTitle} → ${node.stage} / ${node.title}${node.detail ? `；${node.detail.slice(0, 100)}` : ""}`).join("\n")}` : "未人工确认产业链节点；chainPlacements 返回空数组。";
    const manualMapContext = [confirmedMapPrompt(confirmedDemand, confirmedParticipants), chainContext ? `人工已确认的产业链场景与环节（场景、环节和连线均不得新增或改动；只研究现有节点的新增参与企业）：\n${chainContext}` : ""].filter(Boolean).join("\n");
    const participantLevelGuidance = "participantLevel 填 L1、L2、L3 或 L4，前三者分别表示核心、重要、生态参与企业的重要性；证据不足无法研判时填 L4。重要性不代表产业参与者画像中第几层。";
    const tierDefinitions = confirmedParticipants?.tiers.map((tier, index) => `第${index + 1}层=${tier.title}（${tier.focus || "无补充解释"}）`)
      || ["第1层=需求与应用方", "第2层=整机与集成商或产业化方", "第3层=关键零部件与生态参与方"];
    const manualTierGuidance = `产业参与者位置层：${tierDefinitions.join("；")}。AI 应独立判断 displayTier（1–${tierDefinitions.length}），表示企业所在的展示层；无法判断填 null。企业可在多个位置分别记录。displayTier 与重要性 participantLevel 独立判断；人工已确认的位置与重要性在界面保留，AI 新发现只作增量补充。`;
    const confirmedCompanyNames = [...new Map((confirmedParticipants?.tiers || []).flatMap((tier) => tier.companies.map((company) => [companyIdentityKey(company.name), company.name] as const))).values()];
    const confirmedChainCompanyNames = distinctCompanyNames((confirmedChain?.scenes || []).flatMap((scene) => scene.items.flatMap((item) =>
      item.companies.filter((company) => !(item.dismissedCompanies || []).some((removed) => companyIdentityKey(removed) === companyIdentityKey(company))))));
    // A confirmed chain may contain more than twenty companies. Every current
    // node company needs an independent importance and display-tier review.
    const portraitCompanyLimit = Math.max(20, confirmedChainCompanyNames.length + confirmedCompanyNames.length);
    const physicalAi = /^物理\s*AI$/i.test(name);
    const humanoid = /^人形机器人$/.test(name);
    const physicalAiRouteGuidance = physicalAi ? "物理AI请分别研究模型/软件、机器人硬件、仿真/数据基础设施三条相互支撑的链；机器人基础模型、VLA、世界模型属于不同技术维度，不得写成互斥落地方案。下游应用必须是真实任务，机器人整机是产品，仿真训练和机器人开发是支撑流程。明确区分演示、试点、付费部署。" : "";
    const physicalAiCompanyGuidance = physicalAi ? "物理AI的 L1/L2/L3 表示参与深度，不表示上中下游位置。chainStages 在模型链中分别对应输入数据、算力或工具、模型/训练方法、可部署模型或平台、真实任务；公司名称不能代替产品或技术节点。一个企业可跨多链多环节，只有资料明确说明的集成/合作才建立关系。" : "";
    const humanoidRouteGuidance = humanoid ? "人形机器人先按组成和工程依赖识别材料、关键组件（电机、减速器、丝杠、灵巧手、传感器、控制器）、制造设备、运动与操作控制、整机产品、真实下游任务，再检索对应企业。产品形态、控制能力、VLA 模型不得列为同一级互斥路线；关节和传动部件不得写成下游应用。区分产品适用、演示、客户试点、付费部署。没有来源的环节保持待核验。" : "";
    const humanoidCompanyGuidance = humanoid ? "人形机器人逐项说明企业实际提供的产品或技术、所属组件/控制/整机/任务环节和商业化证据。电机、减速器、传感器、灵巧手、控制器属于上游组件，不因面向人形机器人而自动标为整机厂商。application 只能写客户实际作业或明确标为产品适用任务，不能写关节、传动等部件。参与深度 L1/L2/L3 不等于上下游位置；只有明确的供货、集成或客户来源才能建立企业之间的关系。" : "";
    const askPortrait = (kind: string, prompt: string, sources: ResearchItem[]) => {
      const withManual = manualMapContext ? `${prompt}\n${manualMapContext}\n人工确认的是展示结构和企业定位，沿用这些人工判断继续研究；不要要求用户为人工确认的节点再次提供证据。新增客观事实仍按原要求引用来源。` : prompt;
      return cachedAnalysis(db, profile, kind, technologyId, withManual, () => askModel(db, profile, kind, withManual, jobId), 7,
        (result) => validPortraitAnalysis(result, sources));
    };
    const manualCompanyContext = (company: string) => (confirmedParticipants?.tiers || [])
      .filter((tier) => tier.companies.some((item) => companyIdentityKey(item.name) === companyIdentityKey(company)))
      .map((tier) => { const item = tier.companies.find((entry) => companyIdentityKey(entry.name) === companyIdentityKey(company)); return `${tier.title}（人工层级，不代表重要性），重要性${item?.importance || "L3"}，角色${item?.role || "人工定位"}`; })
      .join("；").slice(0, 350);
    const priorRows = db.prepare(
      "SELECT version,created_at,portrait_json FROM industry_portraits WHERE technology_id=? ORDER BY version DESC",
    ).all(technologyId) as { version: number; created_at: string; portrait_json: string }[];
    const history = historicalParticipants(priorRows);
    const manualLeaders = JSON.parse(String(technology.manual_core_leaders_json || "[]"));
    const aiLeaders = JSON.parse(String(technology.leaders_json || "[]"));
    // Setup, one company per model request, two commercial checks, synthesis, and final save.
    planJobSteps(db, jobId, 9 + selectPortraitCompanies([...confirmedChainCompanyNames, ...confirmedCompanyNames, ...manualLeaders], aiLeaders, history, [], portraitCompanyLimit).length);
    const citedItems = new Map<string, ResearchItem>();
    const remember = (items: ResearchItem[]) => items.forEach((item) => citedItems.set(item.url, item));
    const localSources = await collectLocalResearchSources(db, profile, technologyId, name, jobId, 8);
    completeJobStep(db, jobId);
    const mapLocalSources = [...new Map([localSources.find((item) => item.origin === "manual"),
      localSources.find((item) => item.origin === "rsshub"),
      localSources.find((item) => item.origin === "legacy"), ...localSources]
      .filter((item): item is (typeof localSources)[number] => Boolean(item))
      .map((item) => [item.url, item])).values()].slice(0, 3);

    progress(db, jobId, "识别下游需求与工程瓶颈");
    const demandSearch = await collect(db, profile, [
      `${name} 下游需求 工程瓶颈 原始公告 技术报告 ${context.mediaTags.slice(0, 3).join(" ")}`,
      `${name} 替代路线 失败风险 成本 良率 客户验证`,
      ...(confirmedDemand ? [confirmedDemand.layers.flatMap((layer) => layer.nodes.map((node) => node.title)).slice(0, 6).join(" ").slice(0, 128)] : []),
    ], jobId);
    completeJobStep(db, jobId);
    const demandSources = [...new Map([...mapLocalSources, ...demandSearch].map((item) => [item.url, item])).values()].slice(0, 8);
    if (!demandSources.length) throw new Error("未找到可追溯来源，保留原有产业画像");
    const demandRaw = await askPortrait("industry-demand",
      `仅研究「${name}」的需求与瓶颈，不做公司评级。driver 是下游系统需求；bottlenecks 每项是具体工程约束；counterEvidence 是不利证据。每项必须引用给定 URL，且在 sourceQuotes 中提供与该 URL 一一对应、逐字来自给定资料的摘录（至少 8 字）；不能把同一市场中的其他技术等同本方向；资料不足留空。返回 JSON：{"driver":{"text":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]},"bottlenecks":[{"name":"","impact":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}],"counterEvidence":[{"claim":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}]}。\n${evidenceBlock(demandSources, 4)}`, demandSources);
    completeJobStep(db, jobId);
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
    const routeSearch = await collect(db, profile, humanoid ? [
      `${name} 材料 电机 减速器 丝杠 灵巧手 传感器 控制器 整机 官方 公告`,
      `${name} 物流 工厂 实际部署 传统自动化 成本 任务成功率 原文`,
    ] : [
      `${name} 技术路线 竞争方案 下游应用 对比 原文`,
      `${name} 产业链 材料 工艺 设备 封装 客户 参与企业 ${context.coreCompanies.slice(0, 3).join(" ")}`,
    ], jobId);
    completeJobStep(db, jobId);
    const routeSources = [...new Map([...mapLocalSources, ...routeSearch].map((item) => [item.url, item])).values()].slice(0, 8);
    const routeRaw = await askPortrait("industry-routes",
      `分析「${name}」所在产业的不同竞争技术路径，先识别方案级路径，再区分替代或竞争方案、材料与组件、制造加工工艺、设备与检测、下游应用；同类工艺归属同一方案，不得作为与方案平级的独立路径。一级领域核心企业检索名单：${context.coreCompanies.join("、") || "无"}；媒体标签：${context.mediaTags.join("、") || "无"}。名单和标签只是检索线索，不能据此直接认定企业参与。${physicalAiRouteGuidance}${humanoidRouteGuidance}给定瓶颈：${bottlenecks.map((item) => item.name).join("；") || "未知"}。routes 保留完整研究资料，每条用 category 标注上述六类之一、用 parentPath 标注所属方案级路径；写清应用、解决的瓶颈、相对优势与待验证风险；companies 只列来源明确提及的参与企业，不推断供应关系或客户关系。每项引用给定 URL 并在 sourceQuotes 中填写对应的逐字摘录，最多 8 条路线、20 家公司。返回 JSON：{"routes":[{"name":"","category":"","parentPath":"","application":"","description":"","solves":"","advantage":"","risk":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}],"companies":[{"name":"","sourceUrls":[]}]}。\n${evidenceBlock(routeSources, 6)}`, routeSources);
    completeJobStep(db, jobId);
    const freshRoutes = sourcedPortraitItems(routeRaw.routes, routeSources, (row, urls) => ({
      id: randomUUID(), name: portraitText(row.name, 120), application: portraitText(row.application, 160),
      category: portraitText(row.category, 30), parentPath: portraitText(row.parentPath, 120),
      description: portraitText(row.description), solves: portraitText(row.solves), advantage: portraitText(row.advantage),
      risk: portraitText(row.risk), sourceUrls: urls,
    }), 8).filter((row) => row.name && row.description);
    remember(routeSources);

    const routes = mergePortraitRoutes(freshRoutes, priorRows);
    const candidates = selectPortraitCompanies(
      [...confirmedChainCompanyNames, ...confirmedCompanyNames, ...manualLeaders],
      aiLeaders,
      history,
      routeRaw.companies,
      portraitCompanyLimit,
    );
    planJobSteps(db, jobId, 8 + candidates.length);
    const freshActors: Row[] = [];
    const failedParts: string[] = [];
    let reusedCompanies = 0;
    const priorPortrait = priorRows[0] ? JSON.parse(priorRows[0].portrait_json) as Row : {};
    const saveBatchCheckpoint = (batch: number) => {
      const actors = mergePortraitActors(freshActors, history, routes);
      const latest = db.prepare("SELECT coalesce(max(version),0) AS version FROM industry_portraits WHERE technology_id=?").get(technologyId) as Row;
      const id = randomUUID();
      db.prepare("INSERT INTO industry_portraits(id,technology_id,version,portrait_json,created_at) VALUES(?,?,?,?,?)")
        .run(id, technologyId, Number(latest.version) + 1, JSON.stringify({
          driver, bottlenecks, counterEvidence, routes, actors,
          commercialNecessity: technology.research_mode === "mature" ? {} : priorPortrait.commercialNecessity || {},
          coverage: { companiesConsidered: candidates.length, companiesLocated: new Set(freshActors.map((actor) => companyIdentityKey(String(actor.company)))).size,
            companiesCarriedForward: new Set(actors.filter((actor) => actor.reviewState === "carried_forward").map((actor) => companyIdentityKey(String(actor.company)))).size,
            companyLimitReached: candidates.length === portraitCompanyLimit, completedBatches: batch, totalBatches: candidates.length },
          sourceStatus: "分批研究中；已核验结果已保存",
        }), now());
      audit(db, "industry_portrait", id, "batch_checkpoint", { technologyId, batch, actorCount: actors.length });
    };
    const batches = portraitCompanyBatches(candidates);
    let completedCompanies = 0;
    const completedResults = new Map<number, { actors: Row[]; sources: ResearchItem[] }>();
    await mapConcurrent(batches, companyConcurrency, (group, batchIndex) => withProgressScope(
      () => `企业分析已完成 ${completedCompanies}/${batches.length} 家`, async () => {
      assertJobActive();
      const freshActors: Row[] = [];
      const companySources: ResearchItem[] = [];
      const remember = (items: ResearchItem[]) => companySources.push(...items);
      const batchNumber = batchIndex + 1;
      progress(db, jobId, `正在核查：${group[0]}`);
      try {
        await withJobBudgetSegment(async () => {
          const pending: {company: string; sources: ResearchItem[]; previousIds: Set<string>; cacheKey: string; fingerprint: string; context: string}[] = [];
          for (const company of group) {
            try {
              const previous = history.find((item) => companyIdentityKey(item.company) === companyIdentityKey(company));
              const previousPositions = (previous?.actors || []).slice(0, 8).map((actor) => ({
                id: actor.id, segment: actor.segment, role: actor.role, product: actor.product,
                application: actor.application, participantLevel: actor.participantLevel,
                chainStages: actor.chainStages, routeNames: actor.routeNames,
              }));
              const sources = await collectCompanySources(db, profile, technologyId, name, company,
                confirmedChainNodes.flatMap((node) => [node.title, node.detail]), jobId);
              progress(db, jobId, `${company} · 已收集原文`);
              const bodySources = sources.filter((source) => source.content.length >= 80).slice(0, 5);
              if (!bodySources.length) { failedParts.push(`${company}：未取得正文`); continue; }
              const context = manualCompanyContext(company);
              const cacheKey = `industry-company:${technologyId}:${company.normalize("NFKC").trim().toLocaleLowerCase()}`;
              const fingerprint = analysisFingerprint(profile, "industry-company-positions", {
                rulesVersion: "company-position-batch-v2", company, name, previousPositions, manualTierGuidance,
                physicalAiCompanyGuidance, humanoidCompanyGuidance, participantLevelGuidance,
                routeNames: routes.map((route) => route.name), sources: bodySources, manualContext: context, confirmedChainNodes,
              });
              const cached = readAnalysisCache<Row[]>(db, cacheKey, fingerprint);
              if (cached?.length) {
                metric("industry-company-positions", { cacheHit: true }); reusedCompanies++;
                freshActors.push(...cached.map((actor) => ({ ...actor,
                  routeIds: routes.filter((route) => (actor.routeNames || []).some((value: string) => portraitRouteKey(value) === portraitRouteKey(route.name))).map((route) => route.id),
                  reviewState: "current", analysisReusedAt: now() })));
              } else pending.push({ company, sources: bodySources, previousIds: new Set(previousPositions.map((item) => String(item.id || "")).filter(Boolean)), cacheKey, fingerprint,
                context: `企业：${company}\n历史位置（不是本轮证据）：${JSON.stringify(previousPositions)}\n人工确认定位：${context || "无"}\n${evidenceBlock(bodySources, 5, company)}` });
              remember(sources);
            } catch (error) {
              if (/token 预算/.test(String(error))) throw error;
              failedParts.push(`${company}：${String(error).slice(0, 160)}`);
              audit(db, "industry_portrait", technologyId, "company_research_failed", { company, error: String(error) });
            }
          }
          if (pending.length) {
            progress(db, jobId, `${group[0]} · 核验企业定位`);
            const prompt = `同一轮核查下列 ${pending.length} 家企业在「${name}」产业链的位置，但每家公司只能引用其自己资料段落中的 URL 和逐字摘录。不得跨公司借用来源；资料不足返回空 positions。可选技术路径：${routes.map((route) => route.name).join("、") || "暂无明确路径"}。${physicalAiCompanyGuidance}${humanoidCompanyGuidance}${participantLevelGuidance}${manualTierGuidance}${chainNodeGuide}一家公司可有多个环节，最多 6 项。chainStages 可多选 material、equipment、process、product、application。旧位置只有明确迁移或取代证据才填 supersedesIds；新增环节不取代旧环节。不得推断供货、客户或量产，stage 缺证据填 null。每个位置的 chainPlacements 仅填其产品或进展实际符合的已确认节点，不能因为产业上下游的泛泛关系挂载。返回 JSON：{"companies":[{"name":"","positions":[{"segment":"","role":"","participantLevel":"L2","displayTier":null,"chainStages":[],"routeNames":[],"product":"","application":"","stage":null,"claim":"","supersedesIds":[],"chainPlacements":[{"sceneId":"","nodeId":""}],"sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}]}]}。\n${pending.map((item) => item.context).join("\n\n--- 下一家公司 ---\n\n")}`;
            const raw = await askModel(db, profile, "industry-company-batch", prompt, jobId);
            for (const item of pending) {
              const response = (Array.isArray(raw.companies) ? raw.companies : []).find((row: Row) =>
                companyIdentityKey(String(row?.name || "")) === companyIdentityKey(item.company));
              const companyActors: Row[] = [];
              for (const position of (Array.isArray(response?.positions) ? response.positions : []).slice(0, 6)) {
                const urls = portraitCitations(position, item.sources).filter((url) => {
                  const source = item.sources.find((entry) => entry.url === url);
                  return `${source?.title || ""} ${source?.content || ""}`.toLocaleLowerCase().includes(item.company.toLocaleLowerCase());
                });
                if (!urls.length || !portraitText(position.claim)) continue;
                const routeNames = Array.isArray(position.routeNames) ? position.routeNames.map((value: unknown) => portraitText(value, 120)) : [];
                const chainPlacements = validatedChainPlacements(confirmedChain, position);
                companyActors.push({ id: randomUUID(), company: item.company, segment: portraitText(position.segment, 100), role: portraitText(position.role, 120),
                  participantLevel: ["L1", "L2", "L3"].includes(String(position.participantLevel)) ? position.participantLevel : "L4",
                  displayTier: Number.isInteger(Number(position.displayTier)) && Number(position.displayTier) >= 1 && Number(position.displayTier) <= (confirmedParticipants?.tiers.length || 3) ? Number(position.displayTier) : null,
                  chainStages: Array.isArray(position.chainStages) ? position.chainStages.filter((value: unknown) =>
                    ["material", "equipment", "process", "product", "application"].includes(String(value))) : [],
                  routeNames, routeIds: routes.filter((route) => routeNames.some((value: string) => portraitRouteKey(value) === portraitRouteKey(route.name))).map((route) => route.id), chainPlacements,
                  product: portraitText(position.product, 180), application: portraitText(position.application, 160),
                  stage: /^[A-K]$/.test(String(position.stage)) ? String(position.stage) : null,
                  claim: portraitText(position.claim, 500), sourceUrls: urls,
                  supersedesIds: Array.isArray(position.supersedesIds) ? position.supersedesIds.map(String).filter((id: string) => item.previousIds.has(id)) : [],
                  reviewState: "current", reviewedAt: now() });
              }
              freshActors.push(...companyActors);
              if (companyActors.length) writeAnalysisCache(db, item.cacheKey, item.fingerprint, companyActors);
              else { failedParts.push(`${item.company}：未形成有正文引用的企业定位`); metric("industry-company-batch-validation", {status: "error"}); }
            }
          }
        }, 80000);
      } catch (error) {
        failedParts.push(`${group[0]}：${String(error).slice(0, 160)}`);
        audit(db, "industry_portrait", technologyId, "company_batch_failed", {batchNumber, companies: group, error: String(error)});
      }
      return { actors: freshActors, sources: companySources };
    }), (result, index, completed) => {
      completedCompanies = completed;
      completedResults.set(index, result);
      // One synchronous writer merges completed companies in candidate order.
      // A later company can checkpoint immediately without dropping earlier results.
      freshActors.splice(0, freshActors.length, ...[...completedResults.entries()]
        .sort(([a], [b]) => a - b).flatMap(([, item]) => item.actors));
      completeJobStep(db, jobId);
      saveBatchCheckpoint(completed);
      progress(db, jobId, `企业分析已完成 ${completed}/${batches.length} 家`);
    });
    for (const [, result] of [...completedResults.entries()].sort(([a], [b]) => a - b)) remember(result.sources);
    if (!driver && !routes.length) throw new Error("AI 未形成带来源的需求或技术路径，保留原有产业画像");
    const actors = mergePortraitActors(freshActors, history, routes);
    const commercialNecessity: Row = {};
    // These two small, serial checks reuse material already fetched for the portrait.
    // Missing economic figures remain missing; a pilot or technical result is not profit.
    const comparisonSources = routeSources.slice(0, 4);
    if (technology.research_mode !== "mature" && comparisonSources.length) {
      try {
        progress(db, jobId, "核查新旧方案的可比指标");
        const raw = await askPortrait("industry-necessity-comparison",
          `只核查「${name}」与现有替代方案在同一应用、同一口径下的成本、性能或可靠性指标。只有给定资料直接提供双方可比数据时才填写；新闻预期和单方参数不能当比较结论。返回 JSON：{"comparison":{"metric":"","conclusion":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}}。资料不足返回空对象。\n${evidenceBlock(comparisonSources, 4, "替代 性能 可靠性 比较 成本")}`, comparisonSources);
        const item = raw.comparison as Row | undefined;
        const proof = item ? portraitCitations(item, comparisonSources) : [];
        if (proof.length && portraitText(item?.metric) && portraitText(item?.conclusion))
          commercialNecessity.comparison = {metric: portraitText(item?.metric), conclusion: portraitText(item?.conclusion), sourceUrls: proof};
      } catch (error) { failedParts.push("方案比较核查失败：" + String(error).slice(0,160)); audit(db, "industry_portrait", technologyId, "necessity_comparison_failed", {error: String(error)}); }
    }
    completeJobStep(db, jobId);
    const taskDeployment = humanoid || physicalAi;
    const economicSources = [...citedItems.values()].filter((item) =>
      /良率|成本|采购|订单|支付|量产|成功率|运行|故障|运维|yield|cost|purchase|order|uptime|deployment/i.test(`${item.title} ${item.content || item.summary}`)).slice(0, 4);
    if (technology.research_mode !== "mature" && economicSources.length) {
      try {
        progress(db, jobId, "核查量产经济性门禁");
        const raw = await askPortrait("industry-necessity-economics",
          taskDeployment
            ? `只核查「${name}」同一真实任务的任务成功率/连续运行表现、完整部署与运维成本、客户实际采购或付费。三个指标各自必须有给定资料的逐字引用和相同的 task；演示、产品适用、规划、投资额及市场预测不能替代。返回 JSON：{"taskSuccess":{"task":"","text":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]},"deploymentCost":{"task":"","text":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]},"buyer":{"task":"","text":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}}。证据不足的字段返回空对象。\n${evidenceBlock(economicSources, 4, "成本 良率 毛利 采购 付费 运维 投入")}`
            : `只核查「${name}」同一目标技术路线的量产良率、完整制造成本和客户实际采购/付费。三个指标各自必须有给定资料的逐字引用和相同的 route；样品、规划、投资额及市场预测不能替代。返回 JSON：{"yield":{"route":"","text":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]},"cost":{"route":"","text":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]},"buyer":{"route":"","text":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}}。证据不足的字段返回空对象。\n${evidenceBlock(economicSources, 4, "成本 良率 毛利 采购 付费 运维 投入")}`, economicSources);
        const measures = taskDeployment ? ["taskSuccess", "deploymentCost", "buyer"] as const : ["yield", "cost", "buyer"] as const;
        const verified = measures.map((key) => {
          const item = raw[key] as Row | undefined;
          return {route: portraitText(taskDeployment ? item?.task : item?.route, 120), text: portraitText(item?.text), urls: item ? portraitCitations(item, economicSources) : []};
        });
        if (verified.every((item) => item.route && item.route === verified[0].route && item.text && item.urls.length))
          commercialNecessity.economics = taskDeployment ? {
            task: verified[0].route, taskSuccessEvidence: verified[0].text,
            deploymentCostEvidence: verified[1].text, buyerEvidence: verified[2].text,
            sourceUrls: [...new Set(verified.flatMap((item) => item.urls))],
          } : {
            route: verified[0].route, yieldEvidence: verified[0].text,
            costEvidence: verified[1].text, buyerEvidence: verified[2].text,
            sourceUrls: [...new Set(verified.flatMap((item) => item.urls))],
          };
      } catch (error) { failedParts.push("商业经济性核查失败：" + String(error).slice(0,160)); audit(db, "industry_portrait", technologyId, "necessity_economics_failed", {error: String(error)}); }
    }
    completeJobStep(db, jobId);
    const portrait = { driver, bottlenecks, counterEvidence, routes, actors, commercialNecessity,
      coverage: {companiesConsidered: candidates.length, companiesLocated: new Set(freshActors.map((actor) => companyIdentityKey(String(actor.company)))).size,
        companiesCarriedForward: new Set(actors.filter((actor) => actor.reviewState === "carried_forward").map((actor) => companyIdentityKey(String(actor.company)))).size,
        companyLimitReached: candidates.length === 20},
      sourceStatus: "正向资料自动入库；反向线索待人工核验" };
    const citedUrls = new Set<string>([driver, ...bottlenecks, ...counterEvidence, ...routes, ...actors, commercialNecessity.comparison, commercialNecessity.economics]
      .flatMap((item) => item?.sourceUrls || []));
    const latest = db.prepare("SELECT coalesce(max(version),0) AS version FROM industry_portraits WHERE technology_id=?").get(technologyId) as Row;
    assertJobActive();
    const id = randomUUID();
    db.prepare("INSERT INTO industry_portraits(id,technology_id,version,portrait_json,created_at) VALUES(?,?,?,?,?)")
      .run(id, technologyId, Number(latest.version) + 1, JSON.stringify(portrait), now());
    for (const edit of mapEditRows.filter((row) => !row.confirmed)) {
      if (edit.panel === "chain") db.prepare("DELETE FROM industry_chain_edits WHERE technology_id=? AND confirmed=0 AND updated_at=?").run(technologyId, edit.updated_at);
      else db.prepare("DELETE FROM industry_map_edits WHERE technology_id=? AND panel=? AND confirmed=0 AND updated_at=?").run(technologyId, edit.panel, edit.updated_at);
    }
    const negativeUrls = new Set<string>(counterEvidence.flatMap((item) => item.sourceUrls || []));
    addCitedEvidence(db, technologyId, [...citedItems.values()].filter((item) => citedUrls.has(item.url)), profile, negativeUrls);
    audit(db, "industry_portrait", id, "generate", {technologyId, routeCount: routes.length, actorCount: actors.length});
    completeJobStep(db, jobId);
    void import("./company-stage-research").then(({ startCompanyStageResearch }) =>
      startCompanyStageResearch(db, technologyId)).catch((error) =>
      audit(db, "industry_portrait", id, "stage_research_enqueue_failed", { error: String(error) }));
    if (failedParts.length) {
      progress(db, jobId, `部分完成：${failedParts.length} 项待补充；复用 ${reusedCompanies} 家；已有成果已保存`);
      db.prepare("UPDATE ai_jobs SET error=? WHERE id=?").run(failedParts.join("；"), jobId);
      return "partial";
    }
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
      recordDiscoveredTechnology(db, {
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
    }
  }, { domainId });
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
    const response = await askModel(db, profile, "discovery-profile", `技术：${technology.name}；领域：${technology.domain_name}。只依据以下资料，为候选池补充技术介绍、阶段和牵头企业；缺少依据时留空，不能推测。definition 只写技术原理、架构、解决的问题和应用。阶段定义：${stageGuide}。stageProposal 只依据整项技术的直接证据研判，不能以单个公司或部署代替；技术介绍与阶段在有对应来源时直接写入。leaderHints 只列来源直接显示牵头研发、主导架构或产业化的企业，不能把提及的公司直接视作牵头企业。返回 JSON：{"definition":"","stageProposal":"A-K或null","stageReason":"","stageSourceUrls":[],"leaderHints":[{"name":"","sourceUrls":[]}]}。引用只能来自给定 URL。\n${evidenceBlock(items)}`, jobId);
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


