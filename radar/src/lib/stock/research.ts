import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { directFetch } from "../server/direct-fetch";
import { askModel, loadProfile } from "../v2/ai";
import { candidateDecisionSummary, type CandidateLeader } from "../v2/candidate-summary";
import { buildParticipantTiers } from "../v2/industry-participants";
import { analysisFingerprint, readAnalysisCache, writeAnalysisCache } from "../v2/incremental-cache";
import { collect, completeJobStep, enqueue, evidenceBlock, planJobSteps, portraitCitations, progress } from "../v2/research";
import { normalizeAShareTicker } from "./a-share";
import { participantEvidenceHash, readIdentityCheck, saveIdentityCheck } from "./identity-cache";
import { resolveStockIdentity, selectParticipantStocks, type StockCandidate } from "./participant-selection";
import { parseStockMarketResponse, stockDataUrls, type StockQuote } from "./stock-market";
import { parseWinnerFactors, reconcileWinnerFactors, scoreWinnerFactors, winnerFactorKeys, type WinnerFactors } from "./winner-scoring";
import { everWatchedTickers, markQuoteError, saveQuote, saveStockValuation, saveValuationGap, upsertStockProfile, type StockProfile } from "./store";
import type { InvestmentValueAssumptions } from "./investment-value";
import { refreshResearchRsshub, researchContext } from "../v2/research-context";
import { intakeInformation } from "../v2/information-intake";

type Row = Record<string, any>;
const now = () => new Date().toISOString();
const compact = (value: unknown, max = 500) => String(value ?? "").trim().slice(0, max);
const proofUrls = (value: Row, sources: Awaited<ReturnType<typeof collect>>) => portraitCitations(value, sources);

async function quoteJson(url: string): Promise<Row> {
  const options: RequestInit = { signal: AbortSignal.timeout(20_000), redirect: "manual", cache: "no-store",
    headers: { Accept: "application/json", "User-Agent": "TechnologyRadar/2.0 (local research)" } };
  let response = await directFetch(url, options);
  if ([301, 302, 307, 308].includes(response.status)) {
    const location = response.headers.get("location");
    const target = location ? new URL(location, url) : null;
    const original = new URL(url);
    if (!target || original.hostname !== "push2.eastmoney.com" || target.protocol !== "https:" ||
      target.hostname !== "push2delay.eastmoney.com" || target.pathname !== original.pathname ||
      target.search !== original.search || target.username || target.password || target.port || target.hash)
      throw new Error("行情源跳转到未授权地址");
    await response.body?.cancel();
    response = await directFetch(target.toString(), { ...options, redirect: "error" });
  }
  if (!response.ok) throw new Error(`行情源返回 HTTP ${response.status}`);
  const body = await response.text();
  if (body.length > 3_000_000) throw new Error("行情源响应过大");
  try { return JSON.parse(body) as Row; } catch { throw new Error("行情源返回非 JSON 数据"); }
}

export async function fetchStockQuote(ticker: string): Promise<StockQuote> {
  const urls = stockDataUrls(ticker);
  const [quote, history] = await Promise.all([quoteJson(urls.quoteUrl), quoteJson(urls.historyUrl)]);
  return parseStockMarketResponse(urls.code, quote, history, urls);
}

export function startStockQuoteRefresh(db: DatabaseSync) {
  const tickers = everWatchedTickers(db).slice(0, 100);
  if (!tickers.length) throw new Error("暂无曾经观察的 A 股股票");
  return enqueue(db, "stock-quotes", "all", async (jobId) => {
    const failed: string[] = [];
    for (const [index, ticker] of tickers.entries()) {
      progress(db, jobId, `更新行情 ${index + 1}/${tickers.length}：${ticker}`);
      try { saveQuote(db, await fetchStockQuote(ticker)); }
      catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        markQuoteError(db, ticker, reason);
        failed.push(`${ticker}：${reason}`);
      }
    }
    if (failed.length) throw new Error(`行情更新失败 ${failed.length}/${tickers.length} 项：${failed.slice(0, 3).join("；")}`);
  });
}

function existingFactors(db: DatabaseSync, technologyId: string, ticker: string) {
  const old = db.prepare("SELECT factors_json FROM stock_profiles WHERE technology_id=? AND ticker=?").get(technologyId, ticker) as Row | undefined;
  try { return old ? JSON.parse(String(old.factors_json)) as WinnerFactors : null; } catch { return null; }
}

async function analyzeCompany(db: DatabaseSync, jobId: string, technology: Row, query: string, tickerHint = "", verifiedIdentityUrls: string[] = []) {
  const profile = loadProfile(db);
  const name = compact(query, 100);
  const context = researchContext(db, String(technology.id));
  const companyRss = (technologyScoped: boolean) => db.prepare(`SELECT a.title,a.url,a.summary,a.published_at
    FROM rsshub_articles a JOIN rsshub_routes r ON r.id=a.route_id WHERE r.domain_id=?
    AND ${technologyScoped ? "a.technology_id=?" : "a.technology_id IS NULL AND r.technology_id IS NULL"}
    AND (a.title LIKE ? OR a.summary LIKE ?) ORDER BY a.published_at DESC LIMIT 3`)
    .all(...(technologyScoped ? [context.domainId, technology.id, `%${name}%`, `%${name}%`] :
      [context.domainId, `%${name}%`, `%${name}%`])) as Row[];
  const directRss = companyRss(true);
  const rss = (directRss.length ? directRss : companyRss(false))
    .map((item) => ({ title: String(item.title), url: String(item.url), summary: String(item.summary || ""),
      content: "", publisher: "RSSHub 文章", date: String(item.published_at || "") }));
  const searched = await collect(db, profile, [`${name} ${tickerHint} ${technology.name} A股 公司公告 产品 客户 验证 量产 订单 ${context.mediaTags.slice(0, 2).join(" ")}`.slice(0, 128)], jobId, 4, 4);
  for (const item of searched) {
    try { intakeInformation(db, { technologyId: String(technology.id), title: item.title, url: item.url,
      summary: item.content || item.summary, publishedAt: item.date }, "ai"); }
    catch { /* A malformed search lead cannot block company analysis. */ }
  }
  const sources = [...new Map([...rss, ...searched].map((item) => [item.url, item])).values()].slice(0, 6);
  if (!sources.length) return { applied: false, reason: "未取得公司资料来源" };
  const cacheKey = `stock-winner-company:${technology.id}:${tickerHint || name.normalize("NFKC").toLocaleLowerCase()}`;
  const fingerprint = analysisFingerprint(profile, "stock-winner-company-result", {
    name, technologyName: technology.name, tickerHint, verifiedIdentityUrls, sources,
  });
  const cached = readAnalysisCache<{ ticker: string }>(db, cacheKey, fingerprint);
  if (cached?.ticker && db.prepare("SELECT 1 FROM stock_profiles WHERE technology_id=? AND ticker=?")
    .get(technology.id, cached.ticker)) return { applied: true, reason: "沿用未变化证据" };
  const raw = await askModel(db, profile, "stock-winner-company",
    `只核查「${name}」是否为「${technology.name}」相关 A 股上市公司，逐项评估六维能力与直接业务关联。一级领域核心企业名单仅作为间接检索线索，不作为股票入选名单：${context.coreCompanies.join("、") || "无"}。媒体标签：${context.mediaTags.join("、") || "无"}。股票代码须有给定来源支持；不要把同行、题材概念或产业链推断当作已实际经营。每个大于 0 的分数都须有给定 URL 的逐字引文，引用通过 sourceQuotes 给出 url、quote。未知维度填 0，不因搜索稀疏推翻历史事实。量表 0–100。维度：technicalReadiness 技术与工艺成熟度、customerValidation 客户验证、deliveryCapability 稳定交付、themeRelevance 当前技术直接关联、committedCapacity 专属投入、signedDemand 已签订单。返回 JSON：{"companyName":"","ticker":"六位A股代码或空","summary":"","rationale":"","tickerEvidence":{"sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]},"factors":{"technicalReadiness":{"value":0,"reason":"","sourceUrls":[],"sourceQuotes":[]},"customerValidation":{},"deliveryCapability":{},"themeRelevance":{},"committedCapacity":{},"signedDemand":{}}}。股票线索：${tickerHint || "无"}。\n${evidenceBlock(sources, 6)}`, jobId);
  const identity = resolveStockIdentity(raw.ticker, tickerHint, proofUrls(raw.tickerEvidence || {}, sources), verifiedIdentityUrls);
  if (!identity) return { applied: false, reason: "A 股代码证据不足或代码不一致" };
  const ticker = identity.ticker;
  const rawFactors = raw.factors as Row | undefined;
  if (!rawFactors) return { applied: false, reason: "六维评分缺失" };
  const checked: Row = {};
  for (const key of winnerFactorKeys) {
    const factor = rawFactors[key] as Row | undefined;
    if (!factor) return { applied: false, reason: `${key} 评分缺失` };
    checked[key] = { ...factor, sourceUrls: Number(factor.value) > 0 ? proofUrls(factor, sources) : [] };
  }
  const allowed = new Set(sources.map((item) => item.url));
  const parsed = parseWinnerFactors(checked, allowed, (url) => url);
  if (!parsed) return { applied: false, reason: "六维评分或引文不完整" };
  const previous = existingFactors(db, String(technology.id), ticker);
  const factors = previous ? reconcileWinnerFactors(previous, parsed, (url) => url).factors : parsed;
  const score = scoreWinnerFactors(factors);
  const sourceUrls = [...new Set([identity.sourceUrls, ...winnerFactorKeys.map((key) => factors[key].sourceUrls)].flat())];
  const item: StockProfile = { id: randomUUID(), technologyId: String(technology.id), ticker,
    companyName: compact(raw.companyName || name, 100), quadrant: score.quadrant, x: score.x, y: score.y,
    summary: compact(raw.summary, 800), rationale: compact(raw.rationale, 1000), factors, sourceUrls,
    model: profile.model, updatedAt: now() };
  upsertStockProfile(db, item);
  writeAnalysisCache(db, cacheKey, fingerprint, { ticker });
  return { applied: true, reason: "" };
}

export function startStockCompanyProfile(db: DatabaseSync, technologyId: string, query: string) {
  const technology = db.prepare("SELECT * FROM technologies WHERE id=? AND watch_state='watched'").get(technologyId) as Row | undefined;
  if (!technology) throw new Error("请选择已观察的产业方向");
  if (!compact(query, 100)) throw new Error("请输入 A 股公司名称或代码");
  return enqueue(db, "stock-company", `${technologyId}:${compact(query, 100)}`, async (jobId) => {
    const result = await analyzeCompany(db, jobId, technology, query, normalizeAShareTicker(query) || "");
    if (!result.applied) throw new Error(result.reason);
  });
}

export function startStockPortrait(db: DatabaseSync, technologyId: string) {
  const technology = db.prepare("SELECT * FROM technologies WHERE id=? AND watch_state='watched'").get(technologyId) as Row | undefined;
  if (!technology) throw new Error("请选择已观察的产业方向");
  const saved = db.prepare("SELECT portrait_json FROM industry_portraits WHERE technology_id=? ORDER BY version DESC LIMIT 1")
    .get(technologyId) as Row | undefined;
  if (!saved) throw new Error("请先在产业链研究生成画像，建立产业参与者名单");
  let portrait: Row;
  try { portrait = JSON.parse(String(saved.portrait_json)); }
  catch { throw new Error("产业参与者画像无法读取，请先重新生成产业链画像"); }
  const summary = candidateDecisionSummary(technology);
  let aiLeaders: CandidateLeader[] = [];
  try { const parsed = JSON.parse(String(technology.core_leaders_json || "[]")); if (Array.isArray(parsed)) aiLeaders = parsed.filter((item) => typeof item?.name === "string") as CandidateLeader[]; }
  catch { /* Retain actors from the saved portrait. */ }
  const tiers = buildParticipantTiers(String(technology.name), summary.leaders, aiLeaders,
    Array.isArray(portrait.actors) ? portrait.actors : []);
  const participants = [...new Map(tiers.flatMap((tier) => tier.companies)
    .sort((a, b) => Number(b.status !== "candidate") - Number(a.status !== "candidate"))
    .map((item) => [item.name.normalize("NFKC").trim().toLocaleLowerCase(), item.name])).values()];
  if (!participants.length) throw new Error("当前产业画像尚无产业参与者，请先补充产业链画像");
  return enqueue(db, "stock-portrait", technologyId, async (jobId) => {
    await refreshResearchRsshub(db, technologyId);
    const profile = loadProfile(db);
    const current = (db.prepare("SELECT ticker,company_name,source_urls_json FROM stock_profiles WHERE technology_id=?")
      .all(technologyId) as Row[]).map((row) => {
        let identitySourceUrls: string[] = [];
        try { const urls = JSON.parse(String(row.source_urls_json)); if (Array.isArray(urls)) identitySourceUrls = urls.filter((url) => typeof url === "string" && /^https:\/\//i.test(url)); }
        catch { /* A malformed old row must not become an identity proof. */ }
        return { name: String(row.company_name), ticker: String(row.ticker), identitySourceUrls };
      });
    const watched = (db.prepare("SELECT ticker FROM stock_watch_history WHERE technology_id=? AND watched=1")
      .all(technologyId) as Row[]).map((row) => String(row.ticker));
    const discovered: StockCandidate[] = [];
    const knownNames = new Set(selectParticipantStocks(participants, [], current, watched, participants.length).map((item) => item.name));
    const unknown = participants.filter((name) => !knownNames.has(name));
    const needsScreen: string[] = [];
    const actors = Array.isArray(portrait.actors) ? portrait.actors : [];
    for (const name of unknown) {
      const check = readIdentityCheck(db, technologyId, name, participantEvidenceHash(name, actors));
      if (check?.status === "confirmed") discovered.push(check.candidate);
      else if (!check) needsScreen.push(name);
    }
    const screeningBatches = Math.ceil(needsScreen.length / 6);
    planJobSteps(db, jobId, screeningBatches + 1);
    for (let offset = 0; offset < needsScreen.length; offset += 6) {
      const batch = needsScreen.slice(offset, offset + 6);
      progress(db, jobId, `核实产业参与者 A 股身份 ${Math.min(offset + 6, needsScreen.length)}/${needsScreen.length}`);
      const queries = Array.from({ length: Math.ceil(batch.length / 2) }, (_, index) =>
        `${batch.slice(index * 2, index * 2 + 2).join(" ")} A股 上市公司 股票代码 证券交易所`);
      const sources = await collect(db, profile, queries, jobId, 2, 6);
      if (!sources.length) { completeJobStep(db, jobId); continue; }
      const raw = await askModel(db, profile, "stock-participant-screen",
        `只核实以下产业参与者是否为沪深 A 股上市公司；不得新增名单外公司，也不要把同名境外上市公司认作 A 股。name 必须逐字使用名单原名，股票代码须有给定来源支持；无法确认时不要返回。名单：${batch.join("、")}。返回 JSON：{"companies":[{"name":"名单原名","ticker":"六位A股代码","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}]}。\n${evidenceBlock(sources, 6)}`, jobId);
      const confirmed = new Map<string, StockCandidate>();
      for (const row of Array.isArray(raw.companies) ? raw.companies : []) {
        const identitySourceUrls = proofUrls(row, sources);
        if (batch.includes(String(row?.name)) && normalizeAShareTicker(row?.ticker) && identitySourceUrls.length)
          confirmed.set(String(row.name), { name: String(row.name), ticker: normalizeAShareTicker(row.ticker)!, identitySourceUrls });
      }
      for (const name of batch) {
        const candidate = confirmed.get(name);
        saveIdentityCheck(db, technologyId, name, participantEvidenceHash(name, actors), candidate);
        if (candidate) discovered.push(candidate);
      }
      completeJobStep(db, jobId);
    }
    const selected = selectParticipantStocks(participants, discovered, current, watched, 20);
    if (!selected.length) throw new Error("产业参与者中尚未核实 A 股上市公司，保留当前画像");
    planJobSteps(db, jobId, screeningBatches + 1 + selected.length);
    completeJobStep(db, jobId);
    let updated = 0;
    const skipped: string[] = [];
    for (const [index, candidate] of selected.entries()) {
      progress(db, jobId, `逐家公司核查 ${index + 1}/${selected.length}：${candidate.name}`);
      try {
        const result = await analyzeCompany(db, jobId, technology, candidate.name, candidate.ticker, candidate.identitySourceUrls || []);
        if (result.applied) updated++;
        else skipped.push(`${candidate.name}（${result.reason}）`);
      } catch (error) {
        skipped.push(`${candidate.name}（${error instanceof Error ? error.message : String(error)}）`);
        console.error("股票画像核查失败", candidate.name, error);
      } finally {
        completeJobStep(db, jobId);
      }
    }
    if (!updated) throw new Error(`本轮 ${selected.length} 家均未形成可入图画像：${skipped.slice(0, 6).join("；")}`);
    const selectedTickers = new Set(selected.map((item) => item.ticker));
    const eligible = (db.prepare(`SELECT p.id,p.ticker FROM stock_profiles p JOIN stock_watch_history w
      ON w.technology_id=p.technology_id AND w.ticker=p.ticker
      JOIN stock_quotes q ON q.ticker=p.ticker WHERE p.technology_id=? AND p.quadrant='核心赢家' AND w.watched=1
      ORDER BY p.updated_at DESC`).all(technologyId) as Row[])
      .filter((item) => selectedTickers.has(String(item.ticker))).slice(0, 20);
    planJobSteps(db, jobId, screeningBatches + 1 + selected.length + eligible.length);
    for (const [index, item] of eligible.entries()) {
      progress(db, jobId, `逐家公司估值核查 ${index + 1}/${eligible.length}`);
      try { await analyzeValuation(db, jobId, String(item.id)); }
      catch (error) { saveValuationGap(db, String(item.id), [error instanceof Error ? error.message : String(error)]); }
      finally { completeJobStep(db, jobId); }
    }
    progress(db, jobId, "完成");
  });
}

async function analyzeValuation(db: DatabaseSync, jobId: string, profileId: string) {
  const row = db.prepare(`SELECT p.*,t.name AS technology_name,q.payload_json AS quote_json FROM stock_profiles p
    JOIN technologies t ON t.id=p.technology_id LEFT JOIN stock_quotes q ON q.ticker=p.ticker WHERE p.id=?`).get(profileId) as Row | undefined;
  if (!row) throw new Error("公司画像不存在");
  const quote = row.quote_json ? JSON.parse(String(row.quote_json)) as StockQuote : null;
  const quoteAge = quote ? (Date.now() - Date.parse(`${quote.asOf}T00:00:00Z`)) / 86400000 : Infinity;
  if (!quote?.marketCapCny100m || quoteAge < -2 || quoteAge > 7) {
    saveValuationGap(db, profileId, ["缺少最近 7 天有效市值，请先在股票信息更新行情"]);
    return;
  }
  const profile = loadProfile(db);
  const sources = await collect(db, profile, [
    `${row.company_name} ${row.ticker} 年报 归母净资产 净利润 现金流 负债 原文`,
    `${row.company_name} ${row.technology_name} 具体产品 工艺 客户认证 订单 产能 公开披露`,
    `${row.technology_name} ${row.company_name} 可服务市场 产业链环节 可比公司 盈利能力`,
  ], jobId, 3, 6);
  if (!sources.length) { saveValuationGap(db, profileId, ["未取得可追溯的公司财务与新业务原文"]); return; }
  const portraitRow = db.prepare("SELECT portrait_json FROM industry_portraits WHERE technology_id=? ORDER BY version DESC LIMIT 1").get(row.technology_id) as Row | undefined;
  let chainHint = "当前产业链画像没有该公司的可用位置线索";
  try {
    const portrait = portraitRow ? JSON.parse(String(portraitRow.portrait_json)) as Row : null;
    const actors = Array.isArray(portrait?.actors) ? portrait.actors as Row[] : [];
    const sameName = (name: unknown) => String(name || "").replace(/股份有限公司|有限公司|集团|\s/g, "").toLowerCase() === String(row.company_name).replace(/股份有限公司|有限公司|集团|\s/g, "").toLowerCase();
    const matches = actors.filter((actor) => sameName(actor.company)).slice(0, 4);
    if (matches.length) chainHint = matches.map((actor) => [actor.segment, actor.product, actor.role, Array.isArray(actor.chainStages) ? actor.chainStages.join("/") : ""].filter(Boolean).join(" · ")).join("；").slice(0, 500);
  } catch { /* Portrait hints never replace cited evidence. */ }
  const raw = await askModel(db, profile, "stock-valuation",
    `研究「${row.company_name}」（${row.ticker}）在「${row.technology_name}」的有条件投资机会，单位人民币亿元。产业链画像位置线索：${chainHint}（仅作检索方向，不等于公司已获得订单或供货关系）。当前市值 ${quote.marketCapCny100m} 亿元仅用于反推市场要求，不得作为现有业务估值。先识别公司具体产品/工艺与产业的真实关联，再独立估算现有业务权益价值，明确剔除新机会以避免重复计量。若这两个事实锚点任一缺少可追溯来源，返回 {"valuation":null,"missingEvidence":["具体缺项"]}。不要求新业务已有订单或单独披露利润；可依据直接相关的可服务市场、工艺价值传导和可比参数建立悲观/中性/乐观条件性情景。不得把客户资本开支当公司订单、理论产能当实际出货、产业总TAM当公司收入。新业务利润、PE、情景权重若是推断或假设，必须在 inputBasis 标出来源类型、引用URL和假设边界；不允许无来源的精确预测或伪称统计概率。返回 {"valuation":{"baseEquityValueCny100m":0,"horizonYears":5,"discountRatePct":12,"failureLossCny100m":0,"dilutionPct":0,"netMarginPct":null,"addressableMarketCny100m":null,"scenarios":{"bear":{"profitCny100m":0,"pe":10,"probabilityPct":30},"base":{"profitCny100m":0,"pe":20,"probabilityPct":50},"bull":{"profitCny100m":0,"pe":30,"probabilityPct":20}},"rationale":"价值传导路径和关键假设","valueTransmission":{"role":"公司在产业链中的产品角色","revenueDriver":"直接相关的数量 × 单位价值 × 有效份额，不可照搬产业总额","marketScope":"可服务的具体市场口径","excludes":"已计入主营价值的业务与不属于公司环节的收入"},"goldenTrigger":"进入黄金机会区所需的可验证变化","invalidation":"推翻当前判断的具体事实","nextVerification":"下一条最值得核实的证据","inputBasis":{"existingBusiness":{"sourceType":"derived","sourceUrls":[],"explanation":""},"companyAnchor":{"sourceType":"observed","sourceUrls":[],"explanation":""},"serviceableMarket":{"sourceType":"inferred","sourceUrls":[],"explanation":""},"profitability":{"sourceType":"inferred","sourceUrls":[],"explanation":""},"multiple":{"sourceType":"inferred","sourceUrls":[],"explanation":""},"scenarioWeights":{"sourceType":"assumed","sourceUrls":[],"explanation":""}}},"evidence":{"baseFinancials":{"sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]},"orders":{},"margin":{},"capacity":{},"balanceSheet":{},"companyAnchor":{"sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}}}。inputBasis 的 sourceType 只能是 observed、derived、inferred、assumed、unknown；现有业务与公司产品关联必须有来源，其他未知项可标 unknown 并说明，不可拿缺失值冒充事实。悲观≤中性≤乐观，概率权重合计100；所有引用仅限给定 URL。\n${evidenceBlock(sources, 6)}`, jobId);
  if (!raw.valuation || typeof raw.valuation !== "object") {
    saveValuationGap(db, profileId, Array.isArray(raw.missingEvidence) && raw.missingEvidence.length
      ? raw.missingEvidence.map((item: unknown) => compact(item, 120)) : ["估值证据不足"]);
    return;
  }
  const categories = ["baseFinancials", "orders", "margin", "capacity", "balanceSheet"] as const;
  const evidenceRefs = Object.fromEntries(categories.map((key) => [key, proofUrls((raw.evidence || {})[key] || {}, sources)])) as NonNullable<InvestmentValueAssumptions["evidenceRefs"]>;
  const allowedUrls = new Set(sources.map((source) => source.url));
  const anchorUrls = proofUrls(raw.evidence?.companyAnchor || {}, sources);
  const basisKeys = ["existingBusiness", "companyAnchor", "serviceableMarket", "profitability", "multiple", "scenarioWeights"] as const;
  const inputBasis = Object.fromEntries(basisKeys.map((key) => {
    const item = raw.valuation.inputBasis?.[key] || {};
    return [key, { sourceType: item.sourceType, sourceUrls: [...new Set((Array.isArray(item.sourceUrls) ? item.sourceUrls : []).filter((url: unknown) => typeof url === "string" && allowedUrls.has(url)))], explanation: compact(item.explanation, 300) }];
  })) as NonNullable<InvestmentValueAssumptions["inputBasis"]>;
  if (!evidenceRefs.baseFinancials.length || !anchorUrls.length ||
      !inputBasis.existingBusiness.sourceUrls.some((url) => evidenceRefs.baseFinancials.includes(url)) ||
      !inputBasis.companyAnchor.sourceUrls.some((url) => anchorUrls.includes(url)) ||
      !["observed", "derived"].includes(inputBasis.existingBusiness.sourceType) || !["observed", "derived"].includes(inputBasis.companyAnchor.sourceType)) {
    saveValuationGap(db, profileId, ["现有业务独立价值或公司与该产品的关联缺少可追溯依据"]);
    return;
  }
  const sourceUrls = [...new Set([...categories.flatMap((key) => evidenceRefs[key] || []), ...basisKeys.flatMap((key) => inputBasis[key].sourceUrls)])];
  const valuation = { ...raw.valuation, method: "opportunity-v4", profileId, origin: "ai", generatedByModel: profile.model,
    inputBasis,
    evidenceRefs, sourceUrls, updatedAt: now() } as InvestmentValueAssumptions;
  try { saveStockValuation(db, valuation); }
  catch (error) { saveValuationGap(db, profileId, [error instanceof Error ? error.message : String(error)]); }
}

export function startStockValuation(db: DatabaseSync, profileId: string) {
  if (!db.prepare("SELECT 1 FROM stock_profiles WHERE id=?").get(profileId)) throw new Error("公司画像不存在");
  return enqueue(db, "stock-valuation", profileId, async (jobId) => {
    progress(db, jobId, "核查估值原文与财务口径");
    await analyzeValuation(db, jobId, profileId);
  });
}
