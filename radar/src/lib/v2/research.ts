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
import { historicalParticipants, mergePortraitActors, mergePortraitRoutes, selectPortraitCompanies } from "./portrait-incremental";
import { collectLocalResearchSources } from "./local-sources";
import { refreshResearchRsshub, researchContext } from "./research-context";
import { classifyInformation, intakeInformation } from "./information-intake";
import { confirmedMapPrompt, parseMapEdit, type DemandLayout, type MapEditRow, type ParticipantLayout } from "./industry-map-edits";

type Row = Record<string, any>;
const now = () => new Date().toISOString();
const compact = (value: unknown, max = 1000) =>
  String(value ?? "")
    .trim()
    .slice(0, max);
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const stageGuide = "A 科学发现；B 实验室验证；C 工程样机；D 产业链跟进；E 客户送样/认证；F 首批商业订单/出货；G 小批量生产；H 多客户导入；I 大规模量产；J 产业爆发；K 渗透率成熟";
let queue = Promise.resolve();

export function enqueue(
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
          "UPDATE ai_jobs SET status='success',progress=CASE WHEN progress LIKE '完成：%' THEN progress ELSE '完成' END,updated_at=? WHERE id=?",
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
export function progress(db: DatabaseSync, id: string, value: string) {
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
  const changed = db.prepare(`UPDATE ai_job_steps SET completed=completed+1
    WHERE job_id=? AND completed<total`).run(id);
  if (!changed.changes) throw new Error("画像步骤进度超出计划总数");
  db.prepare("UPDATE ai_jobs SET updated_at=? WHERE id=?").run(now(), id);
}

async function cachedSearch(db: DatabaseSync, profile: Profile, query: string, jobId: string) {
  const key = `search:${profile.id}:${sha(`${profile.baseUrl}:${profile.taskModel}:${query}`)}`;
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
export async function collect(
  db: DatabaseSync,
  profile: Profile,
  queries: string[],
  jobId: string,
  perQueryLimit = 3,
  maxItems = 8,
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
    progress(db, jobId, `${isOfficialDeepSeek(profile) ? "检索原文" : "联网检索"} ${i + 1}/${queries.length}`);
    const results = await cachedSearch(db, profile, queries[i], jobId);
    for (const item of results.slice(0, perQueryLimit)) {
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
  const selected = [...found.values()].slice(0, maxItems);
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

export function evidenceBlock(items: Awaited<ReturnType<typeof collect>>, limit = 6) {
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
    const context = await refreshResearchRsshub(db, technologyId);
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
    const searched = await collect(db, profile, queries, jobId);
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
    // Keep the historical discovery leads; L1 is assessed in a focused request.
    const { coreLeaders, coreCount } = await assessCoreLeaders(db, technology, profile, jobId);
    const institutionResults = await assessForecastInstitutions(db, technology, profile, jobId);
    progress(db, jobId, "研判关键催化与下一验证节点");
    const outlookItems = await collect(db, profile, [
      `${name} 客户认证 订单 量产 下一节点 时间 原文`,
    ], jobId);
    addCitedEvidence(db, technologyId, outlookItems, profile);
    const outlook = await askModel(db, profile, "technology-candidate-outlook", `只依据资料为「${name}」提取最多3项关键催化和下一验证门禁；市场预估由三家预测机构分别分析，不在这里推断。催化是尚待发生或近期可检验的事件；门禁写可观察的客户验证、订单或量产判据，不得填推测日期。每项 sourceUrls 只能取给定 URL。返回 JSON：{"catalysts":[{"title":"","sourceUrls":[]}],"nextGate":{"criterion":"","sourceUrls":[]}}。\n${evidenceBlock(outlookItems)}`, jobId);
    applyCandidateOutlook(db, technologyId, outlook);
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

async function assessCoreLeaders(db: DatabaseSync, technology: Row, profile: Profile, jobId: string) {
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
    if (!items.length) continue;
    items.forEach((item) => searchedUrls.add(item.url));
    addCitedEvidence(db, technologyId, items, profile);
    const result = await askModel(db, profile, "technology-l1-screen", `只筛选「${name}」具体技术路线或应用的 L1 需求与架构牵头企业，不做 L2-L4 分级。本批检索企业：${companies.join("、") || "无"}；也可发现本批来源明确支持的名单外企业。企业名称只是检索线索，不是参与证据。根据有来源 URL 的本批搜索结果做初步 L1 判断，并在 basis 中写明不确定性。L1 应能影响下游是否采用目标技术，或对产品架构、规格、采购、路线选择有重大影响。研发投资、试验线、材料/设备供应、一般关联、媒体提及和市值大小不足以单独成为 L1。身份须绑定具体路线/应用；AI 算力需求不等于已决定采用玻璃基板；竞争路线不能冒充目标路线已采用方。只引用本批给定 URL。adoptionConfirmed 只有搜索结果明确称已采用目标路线才填 true；企业别名归并为一家。返回 JSON：{"coreLeaders":[{"name":"","influence":"demand|architecture|specification|procurement|route_choice","scope":"具体路线与应用","basis":"搜索结果支持的影响力和仍未证实的事项","adoptionConfirmed":false,"sourceUrls":[""]}]}。最多 4 家。\n${evidenceBlock(items, 6)}`, jobId);
    findings.push(...(Array.isArray(result.coreLeaders) ? result.coreLeaders : []).slice(0, 4)
      .map((hint: Row) => ({ ...hint, sourceUrls: candidateL1SourceUrls(hint, items) }))
      .filter((hint: Row) => hint.sourceUrls.length));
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
  });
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

async function assessForecastInstitutions(db: DatabaseSync, technology: Row, profile: Profile, jobId: string) {
  const rules = db.prepare("SELECT * FROM forecast_institution_rules ORDER BY created_at").all() as Row[];
  const name = String(technology.name);
  let institutions = matchingForecastInstitutions(name, rules);
  if (institutions.length < 3) {
    const allowed = [...new Set(rules.flatMap((rule) => {
      try { return JSON.parse(String(rule.institutions_json || "[]")) as string[]; } catch { return []; }
    }))];
    if (allowed.length < 3) throw new Error("请先在标签管理中至少配置 3 家预测机构");
    const selection = await askModel(db, profile, "technology-forecast-selection", `产业方向：${name}；一级领域：${technology.domain_name}。从下列已配置机构中选择最适合研究此方向市场空间的 3 家，不得增添名单外机构。可参考适用方向映射：${rules.map((rule) => `${JSON.parse(String(rule.topics_json || "[]")).join("/")}→${JSON.parse(String(rule.institutions_json || "[]")).join("、")}`).join("；")}。只输出 JSON：{"institutions":["机构1","机构2","机构3"]}。`, jobId, true);
    const selected = Array.isArray(selection.institutions) ? selection.institutions.map(String).filter((item: string) => allowed.includes(item)) : [];
    institutions = [...new Set([...institutions, ...selected])].slice(0, 3);
    if (institutions.length < 3) throw new Error("AI 未能从预测机构标签中选出 3 家机构");
  }
  const results: Row[] = [];
  for (const institution of institutions) {
    progress(db, jobId, `检索预测机构 ${results.length + 1}/3：${institution}`);
    try {
      const sources = (await collect(db, profile, [`${name} ${institution} 市场规模 预测 增长 研究报告`.slice(0, 128)], jobId, 3, 3))
        .filter((item) => forecastSourceUrls(institution, [item.url], [item]).length);
      if (!sources.length) { results.push({ institution, status: "no_result", sourceUrls: [] }); continue; }
      addCitedEvidence(db, String(technology.id), sources, profile);
      const analysis = await askModel(db, profile, "technology-forecast-institution", `只分析「${institution}」关于「${name}」的本轮检索结果。不得把其他机构的预测混入本机构结果，也不得把整个上游市场当作该技术的市场。用不超过 180 字写该机构的主要预测或判断，说明资料只涉及相邻市场时的口径差异。没有明确数字时 estimate、scope、period 均留空，不编造。sourceUrls 只能取给定 URL；若无该机构相关结果则返回空值。返回 JSON：{"summary":"","estimate":"数字与单位或空","scope":"统计口径或空","period":"预测期间或空","caveat":"","sourceUrls":[]}。\n${evidenceBlock(sources, 3)}`, jobId);
      const sourceUrls = forecastSourceUrls(institution, analysis.sourceUrls, sources);
      results.push({ institution, status: sourceUrls.length ? "found" : "no_result", summary: analysis.summary,
        estimate: analysis.estimate, scope: analysis.scope, period: analysis.period, caveat: analysis.caveat, sourceUrls });
    } catch (error) {
      audit(db, "technology", String(technology.id), "forecast_institution_error", { institution, error: error instanceof Error ? error.message : String(error) });
      results.push({ institution, status: "error", sourceUrls: [] });
    }
  }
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
    await assessForecastInstitutions(db, technology, loadProfile(db), jobId);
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
    const context = await refreshResearchRsshub(db, technologyId);
    const mapEditRows = db.prepare("SELECT * FROM industry_map_edits WHERE technology_id=?").all(technologyId) as MapEditRow[];
    const confirmedDemand = parseMapEdit<DemandLayout>(mapEditRows.find((row) => row.panel === "demand" && row.confirmed === 1));
    const confirmedParticipants = parseMapEdit<ParticipantLayout>(mapEditRows.find((row) => row.panel === "participants" && row.confirmed === 1));
    const manualMapContext = confirmedMapPrompt(confirmedDemand, confirmedParticipants);
    const participantLevelGuidance = "participantLevel 只能填 L1、L2 或 L3，分别表示核心、重要、生态参与企业的重要性；须依据企业对需求、技术路线及产业化的实际影响判断，不代表产业参与者画像中第几层。";
    const tierDefinitions = confirmedParticipants?.tiers.map((tier, index) => `第${index + 1}层=${tier.title}（${tier.focus || "无补充解释"}）`)
      || ["第1层=需求与应用方", "第2层=整机与集成商或产业化方", "第3层=关键零部件与生态参与方"];
    const manualTierGuidance = `产业参与者位置层：${tierDefinitions.join("；")}。AI 应独立判断 displayTier（1–${tierDefinitions.length}），表示企业所在的展示层；无法判断填 null。企业可在多个位置分别记录。displayTier 与重要性 participantLevel 独立判断；人工已确认的位置与重要性在界面保留，AI 新发现只作增量补充。`;
    const confirmedCompanyNames = [...new Set((confirmedParticipants?.tiers || []).flatMap((tier) => tier.companies.map((company) => company.name)))];
    const physicalAi = /^物理\s*AI$/i.test(name);
    const humanoid = /^人形机器人$/.test(name);
    const physicalAiRouteGuidance = physicalAi ? "物理AI请分别研究模型/软件、机器人硬件、仿真/数据基础设施三条相互支撑的链；机器人基础模型、VLA、世界模型属于不同技术维度，不得写成互斥落地方案。下游应用必须是真实任务，机器人整机是产品，仿真训练和机器人开发是支撑流程。明确区分演示、试点、付费部署。" : "";
    const physicalAiCompanyGuidance = physicalAi ? "物理AI的 L1/L2/L3 表示参与深度，不表示上中下游位置。chainStages 在模型链中分别对应输入数据、算力或工具、模型/训练方法、可部署模型或平台、真实任务；公司名称不能代替产品或技术节点。一个企业可跨多链多环节，只有资料明确说明的集成/合作才建立关系。" : "";
    const humanoidRouteGuidance = humanoid ? "人形机器人先按组成和工程依赖识别材料、关键组件（电机、减速器、丝杠、灵巧手、传感器、控制器）、制造设备、运动与操作控制、整机产品、真实下游任务，再检索对应企业。产品形态、控制能力、VLA 模型不得列为同一级互斥路线；关节和传动部件不得写成下游应用。区分产品适用、演示、客户试点、付费部署。没有来源的环节保持待核验。" : "";
    const humanoidCompanyGuidance = humanoid ? "人形机器人逐项说明企业实际提供的产品或技术、所属组件/控制/整机/任务环节和商业化证据。电机、减速器、传感器、灵巧手、控制器属于上游组件，不因面向人形机器人而自动标为整机厂商。application 只能写客户实际作业或明确标为产品适用任务，不能写关节、传动等部件。参与深度 L1/L2/L3 不等于上下游位置；只有明确的供货、集成或客户来源才能建立企业之间的关系。" : "";
    const askPortrait = (kind: string, prompt: string) => {
      const withManual = manualMapContext ? `${prompt}\n${manualMapContext}\n人工确认的是展示结构和企业定位，沿用这些人工判断继续研究；不要要求用户为人工确认的节点再次提供证据。新增客观事实仍按原要求引用来源。` : prompt;
      return cachedAnalysis(db, profile, kind, technologyId, withManual, () => askModel(db, profile, kind, withManual, jobId));
    };
    const manualCompanyContext = (company: string) => (confirmedParticipants?.tiers || [])
      .filter((tier) => tier.companies.some((item) => item.name.normalize("NFKC").toLocaleLowerCase() === company.normalize("NFKC").toLocaleLowerCase()))
      .map((tier) => { const item = tier.companies.find((entry) => entry.name.normalize("NFKC").toLocaleLowerCase() === company.normalize("NFKC").toLocaleLowerCase()); return `${tier.title}（人工层级，不代表重要性），重要性${item?.importance || "L3"}，角色${item?.role || "人工定位"}`; })
      .join("；").slice(0, 350);
    const askCompanyWithManual = (kind: string, prompt: string, _jobId?: string) => {
      const company = prompt.match(/^只核查「([^」]+)」/)?.[1] || "";
      const context = manualCompanyContext(company);
      return askModel(db, profile, kind, `${prompt}\n${manualTierGuidance}${context ? `该企业人工已确认定位：${context}。按此定位继续研究，无须重复核验人工布局；新增企业事实仍须引用来源。` : ""}`, jobId);
    };
    const priorRows = db.prepare(
      "SELECT version,created_at,portrait_json FROM industry_portraits WHERE technology_id=? ORDER BY version DESC",
    ).all(technologyId) as { version: number; created_at: string; portrait_json: string }[];
    const history = historicalParticipants(priorRows);
    const manualLeaders = JSON.parse(String(technology.manual_core_leaders_json || "[]"));
    const aiLeaders = JSON.parse(String(technology.leaders_json || "[]"));
    // Setup, one per company, two commercial checks, contrarian synthesis, and final save.
    planJobSteps(db, jobId, 9 + selectPortraitCompanies([...confirmedCompanyNames, ...manualLeaders], aiLeaders, history, []).length);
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
      `仅研究「${name}」的需求与瓶颈，不做公司评级。driver 是下游系统需求；bottlenecks 每项是具体工程约束；counterEvidence 是不利证据。每项必须引用给定 URL，且在 sourceQuotes 中提供与该 URL 一一对应、逐字来自给定资料的摘录（至少 8 字）；不能把同一市场中的其他技术等同本方向；资料不足留空。返回 JSON：{"driver":{"text":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]},"bottlenecks":[{"name":"","impact":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}],"counterEvidence":[{"claim":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}]}。\n${evidenceBlock(demandSources, 4)}`);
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
      `分析「${name}」所在产业的不同竞争技术路径，先识别方案级路径，再区分替代或竞争方案、材料与组件、制造加工工艺、设备与检测、下游应用；同类工艺归属同一方案，不得作为与方案平级的独立路径。一级领域核心企业检索名单：${context.coreCompanies.join("、") || "无"}；媒体标签：${context.mediaTags.join("、") || "无"}。名单和标签只是检索线索，不能据此直接认定企业参与。${physicalAiRouteGuidance}${humanoidRouteGuidance}给定瓶颈：${bottlenecks.map((item) => item.name).join("；") || "未知"}。routes 保留完整研究资料，每条用 category 标注上述六类之一、用 parentPath 标注所属方案级路径；写清应用、解决的瓶颈、相对优势与待验证风险；companies 只列来源明确提及的参与企业，不推断供应关系或客户关系。每项引用给定 URL 并在 sourceQuotes 中填写对应的逐字摘录，最多 8 条路线、20 家公司。返回 JSON：{"routes":[{"name":"","category":"","parentPath":"","application":"","description":"","solves":"","advantage":"","risk":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}],"companies":[{"name":"","sourceUrls":[]}]}。\n${evidenceBlock(routeSources, 6)}`);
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
      [...confirmedCompanyNames, ...manualLeaders],
      aiLeaders,
      history,
      routeRaw.companies,
    );
    planJobSteps(db, jobId, 9 + candidates.length);
    const freshActors: Row[] = [];
    for (const [index, company] of candidates.entries()) {
      progress(db, jobId, `逐家公司定位产业链位置 ${index + 1}/${candidates.length}：${company}`);
      try {
        const previous = history.find((item) => item.company.normalize("NFKC").toLocaleLowerCase() === company.normalize("NFKC").toLocaleLowerCase());
        const previousPositions = (previous?.actors || []).slice(0, 8).map((actor) => ({
          id: actor.id, segment: actor.segment, role: actor.role, product: actor.product,
          application: actor.application, participantLevel: actor.participantLevel,
          chainStages: actor.chainStages, routeNames: actor.routeNames,
        }));
        const previousIds = new Set(previousPositions.map((item) => String(item.id || "")).filter(Boolean));
        const sources = await collect(db, profile, [`${company} ${name} 产品 工艺 应用 客户 产业链 公告`], jobId);
        if (!sources.length) continue;
        const companyCacheKey = `industry-company:${technologyId}:${company.normalize("NFKC").trim().toLocaleLowerCase()}`;
        const companyFingerprint = analysisFingerprint(profile, "industry-company-positions", {
          company, name, routeNames: routes.map((route) => route.name), sources, manualContext: manualCompanyContext(company),
        });
        const cachedActors = readAnalysisCache<Row[]>(db, companyCacheKey, companyFingerprint);
        if (cachedActors?.length) {
          freshActors.push(...cachedActors.map((actor) => ({ ...actor,
            routeIds: routes.filter((route) => (actor.routeNames || []).includes(route.name)).map((route) => route.id),
            reviewState: "current", analysisReusedAt: now() })));
          remember(sources);
          continue;
        }
        const raw = await askCompanyWithManual("industry-company",
          `只核查「${company}」在「${name}」产业链的位置。可选技术路径：${routes.map((route) => route.name).join("、") || "暂无明确路径"}。${physicalAiCompanyGuidance}${humanoidCompanyGuidance}历史位置仅供比较，不自动当本轮证据：${JSON.stringify(previousPositions)}。一家公司可以同时有多个产品、路线和产业链环节；逐位置列出，最多 6 项。${participantLevelGuidance}chainStages 可多选 material、equipment、process、product、application。只有给定资料明确证明旧位置发生迁移或由新位置取代，才在新位置 supersedesIds 中填对应历史 id；新参与环节不取代旧环节，资料缺失也不表示旧位置退出。只能据给定材料描述实际披露的产品、工艺、应用与进度；不推断供货或客户。每个位置必须有逐字来源摘录。stage 缺少直接证据填 null。返回 JSON：{"positions":[{"segment":"","role":"","participantLevel":"L2","displayTier":null,"chainStages":[],"routeNames":[],"product":"","application":"","stage":null,"claim":"","supersedesIds":[],"sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}]}。\n${evidenceBlock(sources, 3)}`, jobId);
        const companyActors: Row[] = [];
        for (const position of (Array.isArray(raw.positions) ? raw.positions : []).slice(0, 6)) {
          const urls = portraitCitations(position, sources).filter((url) => {
            const item = sources.find((source) => source.url === url);
            return `${item?.title || ""} ${item?.content || item?.summary || ""}`.toLocaleLowerCase().includes(company.toLocaleLowerCase());
          });
          if (!urls.length || !portraitText(position.claim)) continue;
          const routeNames = Array.isArray(position.routeNames) ? position.routeNames.map((value: unknown) => portraitText(value, 120)) : [];
          companyActors.push({ id: randomUUID(), company, segment: portraitText(position.segment, 100), role: portraitText(position.role, 120),
            participantLevel: ["L1", "L2", "L3"].includes(String(position.participantLevel)) ? position.participantLevel : null,
            displayTier: Number.isInteger(Number(position.displayTier)) && Number(position.displayTier) >= 1 && Number(position.displayTier) <= (confirmedParticipants?.tiers.length || 3) ? Number(position.displayTier) : null,
            chainStages: Array.isArray(position.chainStages) ? position.chainStages.filter((value: unknown) =>
              ["material", "equipment", "process", "product", "application"].includes(String(value))) : [],
            routeNames, routeIds: routes.filter((route) => routeNames.includes(route.name)).map((route) => route.id),
            product: portraitText(position.product, 180), application: portraitText(position.application, 160),
            stage: /^[A-K]$/.test(String(position.stage)) ? String(position.stage) : null,
            claim: portraitText(position.claim, 500), sourceUrls: urls,
            supersedesIds: Array.isArray(position.supersedesIds) ? position.supersedesIds.map(String).filter((id: string) => previousIds.has(id)) : [],
            reviewState: "current", reviewedAt: now() });
        }
        freshActors.push(...companyActors);
        if (companyActors.length) writeAnalysisCache(db, companyCacheKey, companyFingerprint, companyActors);
        remember(sources);
      } catch (error) {
        audit(db, "industry_portrait", technologyId, "company_research_failed", {company, error: String(error)});
      } finally {
        completeJobStep(db, jobId);
      }
    }
    if (!driver && !routes.length) throw new Error("AI 未形成带来源的需求或技术路径，保留原有产业画像");
    const actors = mergePortraitActors(freshActors, history, routes);
    const commercialNecessity: Row = {};
    // These two small, serial checks reuse material already fetched for the portrait.
    // Missing economic figures remain missing; a pilot or technical result is not profit.
    const comparisonSources = routeSources.slice(0, 4);
    if (comparisonSources.length) {
      try {
        progress(db, jobId, "核查新旧方案的可比指标");
        const raw = await askPortrait("industry-necessity-comparison",
          `只核查「${name}」与现有替代方案在同一应用、同一口径下的成本、性能或可靠性指标。只有给定资料直接提供双方可比数据时才填写；新闻预期和单方参数不能当比较结论。返回 JSON：{"comparison":{"metric":"","conclusion":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}}。资料不足返回空对象。\n${evidenceBlock(comparisonSources, 4)}`);
        const item = raw.comparison as Row | undefined;
        const proof = item ? portraitCitations(item, comparisonSources) : [];
        if (proof.length && portraitText(item?.metric) && portraitText(item?.conclusion))
          commercialNecessity.comparison = {metric: portraitText(item?.metric), conclusion: portraitText(item?.conclusion), sourceUrls: proof};
      } catch (error) { audit(db, "industry_portrait", technologyId, "necessity_comparison_failed", {error: String(error)}); }
    }
    completeJobStep(db, jobId);
    const taskDeployment = humanoid || physicalAi;
    const economicSources = [...citedItems.values()].filter((item) =>
      /良率|成本|采购|订单|支付|量产|成功率|运行|故障|运维|yield|cost|purchase|order|uptime|deployment/i.test(`${item.title} ${item.content || item.summary}`)).slice(0, 4);
    if (economicSources.length) {
      try {
        progress(db, jobId, "核查量产经济性门禁");
        const raw = await askPortrait("industry-necessity-economics",
          taskDeployment
            ? `只核查「${name}」同一真实任务的任务成功率/连续运行表现、完整部署与运维成本、客户实际采购或付费。三个指标各自必须有给定资料的逐字引用和相同的 task；演示、产品适用、规划、投资额及市场预测不能替代。返回 JSON：{"taskSuccess":{"task":"","text":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]},"deploymentCost":{"task":"","text":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]},"buyer":{"task":"","text":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}}。证据不足的字段返回空对象。\n${evidenceBlock(economicSources, 4)}`
            : `只核查「${name}」同一目标技术路线的量产良率、完整制造成本和客户实际采购/付费。三个指标各自必须有给定资料的逐字引用和相同的 route；样品、规划、投资额及市场预测不能替代。返回 JSON：{"yield":{"route":"","text":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]},"cost":{"route":"","text":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]},"buyer":{"route":"","text":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}}。证据不足的字段返回空对象。\n${evidenceBlock(economicSources, 4)}`);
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
      } catch (error) { audit(db, "industry_portrait", technologyId, "necessity_economics_failed", {error: String(error)}); }
    }
    completeJobStep(db, jobId);
    const contrarianSources = [...new Map([...demandSources, ...routeSources, ...economicSources].map((item) => [item.url, item])).values()].slice(0, 6);
    let contrarian: Row[] = [];
    if (contrarianSources.length) {
      try {
        progress(db, jobId, "提炼最重要的反共识判断");
        const raw = await askPortrait("industry-contrarian",
          `针对「${name}」提出最多2条最重要、可证伪的反共识判断。先写普遍预期，再写公开资料支持的相反判断及会改变判断的验证条件。优先挑战商业化速度、替代方案、成本/良率或真实需求，不写泛泛风险，不把资料不足说成已证伪，不臆造市场共识。每条需有给定 URL 的逐字摘录；同质观点合并，证据不足可返回空数组。标题不超过24字，判断不超过90字。返回 JSON：{"contrarian":[{"title":"","consensus":"","thesis":"","test":"","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}]}。\n${evidenceBlock(contrarianSources, 4)}`);
        contrarian = sourcedPortraitItems(raw.contrarian, contrarianSources, (row, urls) => ({
          title: portraitText(row.title, 24), consensus: portraitText(row.consensus, 90),
          thesis: portraitText(row.thesis, 90), test: portraitText(row.test, 90), sourceUrls: urls,
        }), 2).filter((row) => row.title && row.consensus && row.thesis && row.test);
      } catch (error) { audit(db, "industry_portrait", technologyId, "contrarian_failed", {error: String(error)}); }
    }
    completeJobStep(db, jobId);
    const portrait = { driver, bottlenecks, counterEvidence, routes, actors, commercialNecessity, contrarian,
      coverage: {companiesConsidered: candidates.length, companiesLocated: new Set(freshActors.map((actor) => actor.company)).size,
        companiesCarriedForward: new Set(actors.filter((actor) => actor.reviewState === "carried_forward").map((actor) => actor.company)).size,
        companyLimitReached: candidates.length === 20},
      sourceStatus: "正向资料自动入库；反向线索待人工核验" };
    const citedUrls = new Set<string>([driver, ...bottlenecks, ...counterEvidence, ...routes, ...actors, ...contrarian, commercialNecessity.comparison, commercialNecessity.economics]
      .flatMap((item) => item?.sourceUrls || []));
    const latest = db.prepare("SELECT coalesce(max(version),0) AS version FROM industry_portraits WHERE technology_id=?").get(technologyId) as Row;
    const id = randomUUID();
    db.prepare("INSERT INTO industry_portraits(id,technology_id,version,portrait_json,created_at) VALUES(?,?,?,?,?)")
      .run(id, technologyId, Number(latest.version) + 1, JSON.stringify(portrait), now());
    for (const edit of mapEditRows.filter((row) => !row.confirmed))
      db.prepare("DELETE FROM industry_map_edits WHERE technology_id=? AND panel=? AND confirmed=0 AND updated_at=?")
        .run(technologyId, edit.panel, edit.updated_at);
    const negativeUrls = new Set<string>(counterEvidence.flatMap((item) => item.sourceUrls || []));
    addCitedEvidence(db, technologyId, [...citedItems.values()].filter((item) => citedUrls.has(item.url)), profile, negativeUrls);
    audit(db, "industry_portrait", id, "generate", {technologyId, routeCount: routes.length, actorCount: actors.length});
    completeJobStep(db, jobId);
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


