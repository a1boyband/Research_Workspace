import { analyzeFactorOpportunity } from "./opportunity-factor-research";
import { assertJobActive, withProgressScope } from "../v2/ai-runtime";
import { companyConcurrency, mapConcurrent, withOpportunityMarketData } from "../v2/concurrency";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { directFetch } from "../server/direct-fetch";
import { MX_URL } from "../server/miaoxiang.mjs";
import { westockEnabled, westockCode, westockPrices } from "../server/westock";
import { fetchTencentQuotes, fetchTencentAdjustedPrices, TENCENT_QUOTE_URL, TENCENT_KLINE_URL } from "../server/tencent-quote";
import { askModel, loadProfile } from "../v2/ai";
import { candidateDecisionSummary, type CandidateLeader } from "../v2/candidate-summary";
import { buildParticipantTiers } from "../v2/industry-participants";
import { participantAdditions, mergeConfirmedChain, type ChainLayout, type ParticipantLayout } from "../v2/industry-map-edits";
import { buildDemandMapView } from "../v2/demand-map";
import { buildIndustryChainScenes } from "../v2/industry-chain";
import { analysisFingerprint, readAnalysisCache, writeAnalysisCache } from "../v2/incremental-cache";
import { collect, completeJobStep, enqueue, evidenceBlock, planJobSteps, portraitCitations, progress } from "../v2/research";
import { normalizeAShareTicker } from "./a-share";
import { participantEvidenceHash, readIdentityCheck, saveIdentityCheck } from "./identity-cache";
import { resolveStockIdentity, selectParticipantStocks, stockPortraitCompanyNames, type StockCandidate } from "./participant-selection";
import { matureIdentityHints, selectMatureStocks } from "./mature-stock-candidates";
import { parseStockMarketResponse, stockDataUrls, type StockQuote } from "./stock-market";
import { MarketConnectionError } from "./opportunity-factor-market";
import { parseWinnerFactors, reconcileWinnerFactors, scoreWinnerFactors, winnerFactorKeys, type WinnerFactors } from "./winner-scoring";
import { markQuoteError, saveQuote, upsertStockProfile, type StockProfile } from "./store";
import { refreshResearchRsshub, researchContext } from "../v2/research-context";
import { intakeInformation } from "../v2/information-intake";

type Row = Record<string, any>;
const now = () => new Date().toISOString();
export function saveMatureStockCandidate(db: DatabaseSync, technologyId: string, candidate: StockCandidate) {
  const existing=db.prepare("SELECT id FROM stock_profiles WHERE technology_id=? AND ticker=?").get(technologyId,candidate.ticker) as {id:string}|undefined;
  db.prepare(`INSERT INTO stock_profiles(id,technology_id,ticker,company_name,quadrant,x,y,summary,rationale,factors_json,source_urls_json,model,updated_at,active)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1) ON CONFLICT(technology_id,ticker) DO UPDATE SET company_name=excluded.company_name,active=1,
    source_urls_json=CASE WHEN excluded.source_urls_json='[]' THEN stock_profiles.source_urls_json ELSE excluded.source_urls_json END,
    updated_at=excluded.updated_at`)
    .run(existing?.id||randomUUID(),technologyId,candidate.ticker,candidate.name,"低相关",0,0,"成熟行业股票候选","技术赢家四象限不适用","{}",JSON.stringify(candidate.identitySourceUrls||[]),"identity-only",now());
}
const compact = (value: unknown, max = 500) => String(value ?? "").trim().slice(0, max);
const proofUrls = (value: Row, sources: Awaited<ReturnType<typeof collect>>) => portraitCitations(value, sources);

async function quoteJson(url: string): Promise<Row> {
  const options: RequestInit = { signal: AbortSignal.timeout(20_000), redirect: "manual", cache: "no-store",
    headers: { Accept: "application/json", "User-Agent": "TechnologyRadar/2.0 (local research)" } };
  let response:Response;
  try { response=await directFetch(url, options); }
  catch(error) { throw new MarketConnectionError(new URL(url).hostname,error); }
  if ([301, 302, 307, 308].includes(response.status)) {
    const location = response.headers.get("location");
    const target = location ? new URL(location, url) : null;
    const original = new URL(url);
    if (!target || original.hostname !== "push2.eastmoney.com" || target.protocol !== "https:" ||
      target.hostname !== "push2delay.eastmoney.com" || target.pathname !== original.pathname ||
      target.search !== original.search || target.username || target.password || target.port || target.hash)
      throw new Error("行情源跳转到未授权地址");
    await response.body?.cancel();
    try { response = await directFetch(target.toString(), { ...options, redirect: "error" }); }
    catch(error) { throw new MarketConnectionError(target.hostname,error); }
  }
  if (!response.ok) throw new Error(`行情源返回 HTTP ${response.status}`);
  const body = await response.text();
  if (body.length > 3_000_000) throw new Error("行情源响应过大");
  try { return JSON.parse(body) as Row; } catch { throw new Error("行情源返回非 JSON 数据"); }
}

export async function fetchStockQuote(ticker: string): Promise<StockQuote> {
  const urls = stockDataUrls(ticker);
  if(westockEnabled()){
    const code=westockCode(new URL(urls.quoteUrl).searchParams.get("secid")!)!;
    const history=new URL(urls.historyUrl);
    const date=(value:string)=>value.replace(/^(\d{4})(\d{2})(\d{2})$/,"$1-$2-$3");
    const [quotes,bars]=await Promise.all([fetchTencentQuotes([code]),fetchTencentAdjustedPrices(code,date(history.searchParams.get("beg")!),date(history.searchParams.get("end")!)).catch(()=>westockPrices(code,date(history.searchParams.get("beg")!),date(history.searchParams.get("end")!),"qfq"))]);
    const q=quotes[0],scaled=(value:number|null)=>value===null?null:value*100;
    return parseStockMarketResponse(urls.code,{rc:0,data:{f57:urls.code,f58:q.name,f43:q.price*100,f60:scaled(q.previousClose),f170:scaled(q.change),f116:q.marketCap,f162:scaled(q.pe),f167:scaled(q.pb)}},{rc:0,data:{code:urls.code,klines:bars}},{quoteUrl:`${TENCENT_QUOTE_URL}q=${code}`,historyUrl:TENCENT_KLINE_URL});
  }
  const [quote, history] = await Promise.all([quoteJson(urls.quoteUrl), quoteJson(urls.historyUrl)]);
  return parseStockMarketResponse(urls.code, quote, history, { quoteUrl: MX_URL, historyUrl: MX_URL });
}

export async function refreshOpportunityQuote(db: DatabaseSync, ticker: string,
  load: (ticker: string) => Promise<StockQuote> = fetchStockQuote) {
  try { saveQuote(db, await load(ticker)); }
  catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    markQuoteError(db, ticker, reason);
    throw new Error(`股票 ${ticker} 行情更新失败：${reason}`);
  }
}

/** Use the price already shown in the app while it is still a recent trading close. */
export async function ensureOpportunityQuote(db: DatabaseSync, ticker: string,
  load: (ticker: string) => Promise<StockQuote> = fetchStockQuote, now=new Date()) {
  const stored=db.prepare("SELECT payload_json FROM stock_quotes WHERE ticker=?").get(ticker) as {payload_json:string}|undefined;
  if(stored)try {
    const quote=JSON.parse(stored.payload_json) as StockQuote;
    const age=(now.getTime()-Date.parse(`${quote.asOf}T00:00:00Z`))/86400000;
    if(quote.ticker===ticker&&quote.priceCny!=null&&Number.isFinite(quote.priceCny)&&quote.priceCny>0&&age>=0&&age<=7) {
      db.prepare("UPDATE stock_quotes SET last_error=NULL WHERE ticker=?").run(ticker);
      return quote;
    }
  }catch {/* Invalid saved quote requires a fresh fetch. */}
  await withOpportunityMarketData(() => { assertJobActive(); return refreshOpportunityQuote(db,ticker,load); });
  return JSON.parse((db.prepare("SELECT payload_json FROM stock_quotes WHERE ticker=?").get(ticker) as {payload_json:string}).payload_json) as StockQuote;
}

export function startStockQuoteRefresh(db: DatabaseSync) {
  const tickers = (db.prepare("SELECT DISTINCT ticker FROM stock_profiles WHERE active=1 ORDER BY ticker").all() as Row[]).map((row) => String(row.ticker));
  if (!tickers.length) throw new Error("赢家地图暂无 A 股股票");
  return enqueue(db, "stock-quotes", "all", async (jobId) => {
    const failed: string[] = [];
    planJobSteps(db, jobId, tickers.length);
    for (const [index, ticker] of tickers.entries()) {
      progress(db, jobId, `更新行情 ${index + 1}/${tickers.length}：${ticker}`);
      try { saveQuote(db, await fetchStockQuote(ticker)); }
      catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        markQuoteError(db, ticker, reason);
        failed.push(`${ticker}：${reason}`);
      }
      completeJobStep(db, jobId);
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
  void import("../v2/company-stage-research").then(({startCompanyStageResearch}) =>
    startCompanyStageResearch(db,String(technology.id))).catch(() => { /* Winner research continues independently. */ });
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

export function startStockPortrait(db: DatabaseSync, technologyId: string) {
  const technology = db.prepare("SELECT * FROM technologies WHERE id=? AND watch_state='watched'").get(technologyId) as Row | undefined;
  if (!technology) throw new Error("请选择已观察的产业方向");
  const saved = db.prepare("SELECT portrait_json FROM industry_portraits WHERE technology_id=? ORDER BY version DESC LIMIT 1")
    .get(technologyId) as Row | undefined;
  const manual = db.prepare(`SELECT 1 FROM industry_map_edits WHERE technology_id=? AND panel='participants' AND confirmed=1
    UNION ALL SELECT 1 FROM industry_chain_edits WHERE technology_id=? AND confirmed=1 LIMIT 1`).get(technologyId,technologyId);
  if (!saved && !manual) throw new Error("请先在产业链研究建立产业参与者或产业链画像");
  let portrait: Row = {};
  if (saved) try { portrait = JSON.parse(String(saved.portrait_json)); }
  catch { throw new Error("产业画像无法读取，请先修正产业链画像"); }
  const summary = candidateDecisionSummary(technology);
  let aiLeaders: CandidateLeader[] = [];
  try { const parsed = JSON.parse(String(technology.core_leaders_json || "[]")); if (Array.isArray(parsed)) aiLeaders = parsed.filter((item) => typeof item?.name === "string") as CandidateLeader[]; }
  catch { /* Retain actors from the saved portrait. */ }
  const tiers = buildParticipantTiers(String(technology.name), summary.leaders, aiLeaders,
    Array.isArray(portrait.actors) ? portrait.actors : []);
  const generatedParticipants = [...new Map(tiers.flatMap((tier) => tier.companies)
    .sort((a, b) => Number(b.status !== "candidate") - Number(a.status !== "candidate"))
    .map((item) => [item.name.normalize("NFKC").trim().toLocaleLowerCase(), item.name])).values()];
  const actors = Array.isArray(portrait.actors) ? portrait.actors : [];
  const edit = db.prepare("SELECT data_json FROM industry_map_edits WHERE technology_id=? AND panel='participants' AND confirmed=1")
    .get(technologyId) as { data_json: string } | undefined;
  let confirmed: ParticipantLayout | null = null;
  if (edit) {
    try {
      const parsed = JSON.parse(edit.data_json) as ParticipantLayout;
      if (Array.isArray(parsed.tiers) && parsed.tiers.every((tier) => Array.isArray(tier.companies))) confirmed = parsed;
    } catch { /* Invalid old manual layout falls back to the generated portrait. */ }
  }
  const evidence = db.prepare("SELECT * FROM evidence WHERE technology_id=?").all(technologyId) as Row[];
  const demand = buildDemandMapView(String(technology.name), portrait, evidence);
  const generatedChain = buildIndustryChainScenes(String(technology.name), portrait, demand);
  const chainEdit = db.prepare("SELECT data_json FROM industry_chain_edits WHERE technology_id=? AND confirmed=1")
    .get(technologyId) as { data_json: string } | undefined;
  let chain = generatedChain;
  if (chainEdit) try { chain = mergeConfirmedChain(JSON.parse(chainEdit.data_json) as ChainLayout, generatedChain, actors); }
  catch { throw new Error("人工确认的产业链画像无法读取，请先修正产业链画像"); }
  const participants = stockPortraitCompanyNames(generatedParticipants, confirmed,
    confirmed ? participantAdditions(confirmed, actors).map((item) => item.company.name) : [], chain);
  if (!participants.length) throw new Error("当前产业画像尚无企业，请先补充产业参与者或产业链画像");
  const manualCandidates=technology.research_mode==="mature"?matureIdentityHints(String(technology.name)):[];
  if (technology.research_mode==="mature" && manualCandidates.length) {
    // Make the user-supplied A-share pool available for selection immediately;
    // a later search failure must not erase unanalysed candidates.
    db.prepare("UPDATE stock_profiles SET active=0 WHERE technology_id=?").run(technologyId);
    for (const candidate of selectMatureStocks(participants,manualCandidates,[],confirmed,actors))
      saveMatureStockCandidate(db,technologyId,candidate);
  }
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
    const discovered: StockCandidate[] = [...manualCandidates];
    const knownNames = new Set(selectParticipantStocks(participants, manualCandidates, current, participants.length).map((item) => item.name));
    const unknown = participants.filter((name) => !knownNames.has(name));
    const needsScreen: string[] = [];
    for (const name of unknown) {
      const check = readIdentityCheck(db, technologyId, name, participantEvidenceHash(name, actors));
      if (check?.status === "confirmed") discovered.push(check.candidate);
      else if (!check) needsScreen.push(name);
    }
    const screeningBatches = Math.ceil(needsScreen.length / 6);
    planJobSteps(db, jobId, screeningBatches + 1);
    for (let offset = 0; offset < needsScreen.length; offset += 6) {
      const batch = needsScreen.slice(offset, offset + 6);
      progress(db, jobId, `核实产业参与者与产业链企业的 A 股身份 ${Math.min(offset + 6, needsScreen.length)}/${needsScreen.length}`);
      const queries = Array.from({ length: Math.ceil(batch.length / 2) }, (_, index) =>
        `${batch.slice(index * 2, index * 2 + 2).join(" ")} A股 上市公司 股票代码 证券交易所`);
      const sources = await collect(db, profile, queries, jobId, 2, 6);
      if (!sources.length) { completeJobStep(db, jobId); continue; }
      const raw = await askModel(db, profile, "stock-participant-screen",
        `只核实以下产业参与者或产业链节点企业是否为沪深 A 股上市公司；不得新增名单外公司，也不要把同名境外上市公司认作 A 股。name 必须逐字使用名单原名，股票代码须有给定来源支持；无法确认时不要返回。名单：${batch.join("、")}。返回 JSON：{"companies":[{"name":"名单原名","ticker":"六位A股代码","sourceUrls":[],"sourceQuotes":[{"url":"","quote":""}]}]}。\n${evidenceBlock(sources, 6)}`, jobId);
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
    const selected = technology.research_mode==="mature"
      ? selectMatureStocks(participants,discovered,current,confirmed,actors)
      : selectParticipantStocks(participants, discovered, current, 20);
    if (!selected.length) throw new Error("产业参与者及产业链节点中尚未核实 A 股上市公司，保留当前画像");
    if (technology.research_mode==="mature") db.prepare("UPDATE stock_profiles SET active=0 WHERE technology_id=?").run(technologyId);
    planJobSteps(db, jobId, screeningBatches + 1 + selected.length);
    completeJobStep(db, jobId);
    let updated = 0;
    const skipped: string[] = [];
    let completedCompanies = 0;
    await mapConcurrent(selected, companyConcurrency, (candidate) => withProgressScope(
      () => `公司核查已完成 ${completedCompanies}/${selected.length} 家`, async () => {
      assertJobActive();
      progress(db, jobId, `正在核查：${candidate.name}`);
      try {
        if (technology.research_mode === "mature") {
          saveMatureStockCandidate(db,technologyId,candidate);
          updated++;
        } else {
          const result = await analyzeCompany(db, jobId, technology, candidate.name, candidate.ticker, candidate.identitySourceUrls || []);
          if (result.applied) updated++;
          else skipped.push(`${candidate.name}（${result.reason}）`);
        }
      } catch (error) {
        skipped.push(`${candidate.name}（${error instanceof Error ? error.message : String(error)}）`);
        console.error("股票画像核查失败", candidate.name, error);
      }
    }), (_result, _index, completed) => {
      completedCompanies = completed;
      completeJobStep(db, jobId);
      progress(db, jobId, `公司核查已完成 ${completed}/${selected.length} 家`);
    });
    if (!updated) throw new Error(`本轮 ${selected.length} 家均未形成可入图画像：${skipped.slice(0, 6).join("；")}`);
    const selectedTickers = new Set(selected.map((item) => item.ticker));
    const eligible = (db.prepare(`SELECT p.id,p.ticker FROM stock_profiles p
      WHERE p.technology_id=? AND p.active=1 ORDER BY p.updated_at DESC`).all(technologyId) as Row[])
      .filter((item) => selectedTickers.has(String(item.ticker))).slice(0, 20);
    planJobSteps(db, jobId, screeningBatches + 1 + selected.length + eligible.length);
    let completedOpportunities = 0;
    await mapConcurrent(eligible, companyConcurrency, (item) => withProgressScope(
      () => `机会分析已完成 ${completedOpportunities}/${eligible.length} 家`, async () => {
      assertJobActive();
      progress(db, jobId, `正在核查：${item.ticker}`);
      try {
        await ensureOpportunityQuote(db,String(item.ticker));
        if (!await analyzeFactorOpportunity(db, jobId, String(item.id), false)) skipped.push(`${item.ticker}：机会分析数据待补充`);
      }
      catch (error) { assertJobActive();skipped.push(`${item.ticker}：${error instanceof Error?error.message:String(error)}`); }
    }), (_result, _index, completed) => {
      completedOpportunities = completed;
      completeJobStep(db, jobId);
      progress(db, jobId, `机会分析已完成 ${completed}/${eligible.length} 家`);
    });
    if (skipped.length) {
      progress(db, jobId, `部分完成：已更新 ${updated} 家，${skipped.length} 项待补充`);
      db.prepare("UPDATE ai_jobs SET error=? WHERE id=?").run(skipped.join("；"), jobId);
      return "partial";
    }
    progress(db, jobId, "完成");
  });
}

export function startStockOpportunity(db: DatabaseSync, profileId: string) {
  const target = db.prepare("SELECT ticker,technology_id FROM stock_profiles WHERE id=? AND active=1").get(profileId) as Row | undefined;
  if (!target) throw new Error("公司画像不存在");
  const batch = db.prepare("SELECT id FROM ai_jobs WHERE kind='stock-opportunity-batch' AND subject_id=? AND status IN ('queued','running')")
    .get(String(target.technology_id)) as Row | undefined;
  if (batch) throw new Error("当前产业已有投资机会批量分析，请等待整批完成");
  return enqueue(db, "stock-opportunity", profileId, async (jobId) => {
    planJobSteps(db, jobId, 6);
    progress(db, jobId, `更新 ${target.ticker} 股票行情`);
    await ensureOpportunityQuote(db, String(target.ticker));
    completeJobStep(db, jobId);
    const saved = await analyzeFactorOpportunity(db, jobId, profileId, true);
    return saved ? undefined : "insufficient";
  }, { lockKey: String(target.technology_id) });
}

export function validateStockOpportunityBatch(db: DatabaseSync, technologyId: string, value: unknown): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20 ||
    value.some((id) => typeof id !== "string" || !id.trim()))
    throw new Error("请选择 1 至 20 家股票进行投资机会分析");
  const ids = value.map((id: string) => id.trim());
  if (new Set(ids).size !== ids.length) throw new Error("同一股票不能重复选择");
  const rows = db.prepare(`SELECT id,technology_id FROM stock_profiles WHERE active=1 AND id IN (${ids.map(() => "?").join(",")})`)
    .all(...ids) as Row[];
  if (rows.length !== ids.length || rows.some((row) => String(row.technology_id) !== technologyId))
    throw new Error("所选股票须属于当前产业的赢家画像");
  return ids;
}

type OpportunityBatchDependencies = {
  refreshRss: typeof refreshResearchRsshub;
  ensureQuote: typeof ensureOpportunityQuote;
  analyze: typeof analyzeFactorOpportunity;
};

/** One persisted job per user submission: one total progress and one completion event. */
export function startStockOpportunityBatch(db: DatabaseSync, technologyId: string, profileIds: unknown,
  overrides: Partial<OpportunityBatchDependencies> = {}): string[] {
  const ids = validateStockOpportunityBatch(db, technologyId, profileIds);
  const pendingSingle = db.prepare(`SELECT id FROM ai_jobs WHERE kind='stock-opportunity'
    AND subject_id IN (${ids.map(() => "?").join(",")}) AND status IN ('queued','running') LIMIT 1`).get(...ids);
  if (pendingSingle) throw new Error("所选股票已有投资机会分析，请等待完成后再提交批量分析");
  const io = { refreshRss: refreshResearchRsshub, ensureQuote: ensureOpportunityQuote, analyze: analyzeFactorOpportunity, ...overrides };
  const jobId = enqueue(db, "stock-opportunity-batch", technologyId, async (jobId) => {
    planJobSteps(db, jobId, ids.length);
    const gaps: string[] = [];
    const rssGaps: string[] = [];
    progress(db, jobId, `投资机会分析 · 已完成 0/${ids.length} 家 · 更新公共资料`);
    try { await io.refreshRss(db, technologyId); }
    catch (error) { assertJobActive(); rssGaps.push(`RSSHub 更新失败：${String(error).slice(0,180)}`); }
    let completed = 0;
    await mapConcurrent(ids, companyConcurrency, (profileId) => withProgressScope(
      () => `投资机会分析 · 已完成 ${completed}/${ids.length} 家`, async () => {
      assertJobActive();
      const target = db.prepare("SELECT ticker,company_name FROM stock_profiles WHERE id=? AND technology_id=? AND active=1")
        .get(profileId, technologyId) as Row | undefined;
      const name = String(target?.company_name || target?.ticker || profileId);
      try {
        if (!target) throw new Error("公司画像已失效");
        await io.ensureQuote(db, String(target.ticker));
        if (!await io.analyze(db, jobId, profileId, false, rssGaps)) gaps.push(`${name}：机会分析数据待补充`);
      } catch (error) { assertJobActive(); gaps.push(`${name}：${String(error).slice(0,240)}`); }
    }), (_result, _index, count) => {
      completed = count;
      completeJobStep(db, jobId);
      progress(db, jobId, `投资机会分析 · 已完成 ${completed}/${ids.length} 家`);
    });
    if (gaps.length || rssGaps.length) {
      db.prepare("UPDATE ai_jobs SET error=? WHERE id=?").run([...rssGaps, ...gaps].join("；"), jobId);
      progress(db, jobId, `完成：${ids.length} 家已分析，${gaps.length} 家待补充${rssGaps.length ? "；公共资料更新存在缺口" : ""}`);
      return "partial";
    }
    progress(db, jobId, `完成：${ids.length} 家投资机会分析`);
  }, { lockKey: technologyId, profileIds: JSON.stringify(ids) });
  // Keep the API response array compatible; it now contains the single batch job.
  return [jobId];
}
