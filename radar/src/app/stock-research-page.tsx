"use client";
import { useUrlTab } from "./use-url-tab";
import { AccessibleTabBar } from "./accessible-tab-bar";

import { useEffect, useMemo, useState } from "react";
import { ChartNoAxesCombined, CircleAlert, MapPinned, RefreshCw } from "lucide-react";
import { WinnerQuadrantMap } from "./winner-quadrant-map";
import { FactorQuadrantMap, FactorDetail, type FactorData } from "./opportunity-factor-panel";
import { WinnerProfilePanel } from "./winner-profile-panel";
import type { StockQuote } from "@/lib/stock/stock-market";
import { sortStockQuotes, type QuoteSortKey } from "@/lib/stock/quote-sort";
import type { StockProfile } from "@/lib/stock/store";
import { chooseProfile, investmentCandidates as selectInvestmentCandidates } from "@/lib/stock/profile-selection";
import { portraitGeneratedTime } from "@/lib/v2/portrait-time";
import { buildDemandMapView } from "@/lib/v2/demand-map";
import { buildIndustryChainScenes } from "@/lib/v2/industry-chain";
import { mergeConfirmedChain, parseMapEdit, type ChainLayout, type MapEditRow } from "@/lib/v2/industry-map-edits";
import { timelineSourceDates } from "@/lib/stock/product-timeline";

type Row = Record<string, any>;
export type StockData = FactorData & { profiles: StockProfile[]; quotes: StockQuote[];
  revisions: { id: string; profileId: string; proposed: StockProfile; reason: string; createdAt: string }[];
  watches: { technologyId: string; ticker: string; watched: boolean }[] };
const blank: StockData = { opportunityActivatedAt: "", opportunitySettings: [], opportunityStartDates: [], opportunityResults: [], profiles: [], quotes: [], revisions: [], watches: [] };
const stockRequests=new Map<string,Promise<StockData>>();
function readStockData(revision:string) {
  const pending=stockRequests.get(revision);
  if(pending)return pending;
  const request=fetch("/api/v2/stocks",{cache:"no-store"}).then(async response=>{
    const result=await response.json();
    if(!response.ok)throw new Error(result.error||"股票研究数据获取失败");
    return result as StockData;
  });
  stockRequests.set(revision,request);
  void request.then(()=>stockRequests.delete(revision),()=>stockRequests.delete(revision));
  return request;
}
const errorMessage = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
const lastClickedKey = (technologyId: string, map: "winner" | "investment") =>
  `radar-v2-last-clicked-stock:${technologyId}:${map}`;

export function StockResearchPage({ technologies, domains, jobs, portraitRuns, portraits, mapEdits, evidence, stockCache, onStockData, selectedIndustryId, onIndustrySelect, onJobsRefresh }: {
  technologies: Row[]; domains: Row[]; jobs: Row[]; portraitRuns: Row[]; portraits: Row[]; mapEdits: MapEditRow[]; evidence: Row[]; selectedIndustryId: string;
  stockCache: {data:StockData;revision:string}|null; onStockData: (data:StockData,revision:string)=>void;
  onIndustrySelect: (id: string) => void; onJobsRefresh: () => Promise<void>;
}) {
  const [tab,setTab]=useUrlTab('stockTab','winner',["winner","quotes"] as const);
  const data=stockCache?.data || blank;
  const [selectionRestored, setSelectionRestored] = useState(false);
  const [selectedWinnerId, setSelectedWinnerId] = useState("");
  const [selectedInvestmentId, setSelectedInvestmentId] = useState("");
  const [batchSelectedIds, setBatchSelectedIds] = useState<string[]>([]);
  const [simulatedPrices, setSimulatedPrices] = useState<Record<string, string>>({});
  const [submittedBatch, setSubmittedBatch] = useState<{profileIds:string[];jobIds:string[]}|null>(null);
  const [busy, setBusy] = useState("");
  const [quoteSortKey, setQuoteSortKey] = useState<QuoteSortKey>("priceCny");
  const [quoteSortDescending, setQuoteSortDescending] = useState(true);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const watchedTechnologies = technologies.filter((item) => item.watch_state === "watched");
  const selectedTechnology = watchedTechnologies.find((item) => item.id === selectedIndustryId) || watchedTechnologies[0];
  const currentId = String(selectedTechnology?.id || "");
  const industryActors = useMemo(() => {
    try { const row = portraits.find((item) => item.technology_id === currentId); const actors = JSON.parse(String(row?.portrait_json || "{}")).actors; return Array.isArray(actors) ? actors as Row[] : []; }
    catch { return []; }
  }, [portraits, currentId]);
  const industryNames = useMemo(() => [...new Set(industryActors.map((actor) =>
    String(actor.company || actor.companyName || actor.name || "").trim()).filter(Boolean))], [industryActors]);
  const sourceDates = useMemo(() => timelineSourceDates(evidence.filter((item) =>
    item.technology_id === currentId)), [evidence, currentId]);
  const chainScenes = useMemo(() => {
    const saved = portraits.find(item => item.technology_id === currentId);
    if (!saved || !selectedTechnology) return [];
    let portrait: Row;
    try { portrait = JSON.parse(String(saved.portrait_json || "{}")); } catch { portrait = {}; }
    const demand = buildDemandMapView(String(selectedTechnology.name), portrait,
      evidence.filter(item => item.technology_id === currentId));
    const generated = buildIndustryChainScenes(String(selectedTechnology.name), portrait, demand);
    const edit = mapEdits.find(item => item.technology_id === currentId && item.panel === "chain");
    const confirmed = edit?.confirmed === 1 ? parseMapEdit<ChainLayout>(edit) : null;
    return confirmed ? mergeConfirmedChain(confirmed, generated, Array.isArray(portrait.actors) ? portrait.actors : []) : generated;
  }, [portraits, mapEdits, evidence, currentId, selectedTechnology?.name]);
  const profiles = useMemo(() => data.profiles.filter((item) => item.technologyId === currentId), [data.profiles, currentId]);
  const investmentCandidates = useMemo(() => selectInvestmentCandidates(profiles, data.watches, currentId), [profiles, data.watches, currentId]);
  const selectedWinner = profiles.find((item) => item.id === selectedWinnerId);
  const selectedInvestment = investmentCandidates.find((item) => item.id === selectedInvestmentId);
  const historicalQuotes = useMemo(() => sortStockQuotes(
    data.quotes.filter((quote) => data.watches.some((item) => item.ticker === quote.ticker)),
    quoteSortKey, quoteSortDescending,
  ), [data.quotes, data.watches, quoteSortKey, quoteSortDescending]);
  const toggleQuoteSort = (key: QuoteSortKey) => {
    setQuoteSortDescending((current) => quoteSortKey === key ? !current : true);
    setQuoteSortKey(key);
  };
  const quoteSortButton = (label: string, key: QuoteSortKey) =>
    <button type="button" className="app-sort-button app-stock-sort-button"
      onClick={() => toggleQuoteSort(key)} aria-label={`按${label}排序，${quoteSortKey === key ? (quoteSortDescending ? "当前降序，点击升序" : "当前升序，点击降序") : "点击降序"}`}>
      {label} <span aria-hidden="true">{quoteSortKey === key ? (quoteSortDescending ? "↓" : "↑") : "↕"}</span>
    </button>;
  const quoteSortHeader = (label: string, key: QuoteSortKey) =>
    <th aria-sort={quoteSortKey === key ? (quoteSortDescending ? "descending" : "ascending") : "none"}>
      {quoteSortButton(label, key)}
    </th>;
  const activeJobs = jobs.filter((job) => ["queued", "running"].includes(String(job.status)) &&
    ((job.kind === "stock-portrait" && job.subject_id === currentId) ||
      (job.kind === "stock-opportunity" && profiles.some((profile) => profile.id === job.subject_id)) ||
      (job.kind === "stock-quotes" && job.subject_id === "all")));
  const portraitRunning = activeJobs.some((job) => job.kind === "stock-portrait");
  const portraitJob = activeJobs.find((job) => job.kind === "stock-portrait");
  const portraitStepTotal = Number(portraitJob?.steps_total || 0);
  const portraitStepCompleted = Math.min(portraitStepTotal, Math.max(0, Number(portraitJob?.steps_completed || 0)));
  const quoteRunning = activeJobs.some((job) => job.kind === "stock-quotes");
  const selectedValuationJob = activeJobs.find((job) => job.kind === "stock-opportunity" && job.subject_id === selectedInvestmentId);
  const opportunityRunning = activeJobs.some((job) => job.kind === "stock-opportunity");
  const batchJobs = submittedBatch?.jobIds.map((id) => jobs.find((job) => job.id === id)) || [];
  const batchCompleted = batchJobs.filter((job) => job && !["queued", "running"].includes(String(job.status))).length;
  const batchCurrent = batchJobs.find((job) => job && ["queued", "running"].includes(String(job.status)));
  const lastValuationJob = jobs.find((job) => job.kind === "stock-opportunity" && job.subject_id === selectedInvestmentId && data.opportunityActivatedAt && job.created_at >= data.opportunityActivatedAt);
  const lastOpportunityAnalysis = selectedInvestmentId
    ? portraitGeneratedTime(data.opportunityResults.filter((item) => item.profileId === selectedInvestmentId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.updatedAt)
    : null;
  const completedRevision = jobs.slice(0,30).filter((job) => String(job.kind).startsWith("stock-") &&
    !["queued","running"].includes(String(job.status))).map((job) => `${job.id}:${job.status}:${job.updated_at}`).join("|");
  useEffect(() => {
    if (stockCache?.revision === completedRevision) return;
    let active=true;
    void readStockData(completedRevision).then(result=>{if(active)onStockData(result,completedRevision)},
      cause=>{if(active)setError(errorMessage(cause))});
    return ()=>{active=false};
  }, [onStockData,stockCache?.revision,completedRevision]);
  useEffect(() => {
    if (!currentId) return;
    setSelectedWinnerId((previous) => profiles.some((item) => item.id === previous) ? previous :
      chooseProfile(profiles, data.watches, currentId,
        window.localStorage.getItem(lastClickedKey(currentId, "winner")))?.id || "");
    setSelectedInvestmentId((previous) => investmentCandidates.some((item) => item.id === previous) ? previous :
      chooseProfile(investmentCandidates, data.watches, currentId,
        window.localStorage.getItem(lastClickedKey(currentId, "investment")))?.id || "");
  }, [currentId, profiles, investmentCandidates, data.watches]);
  useEffect(() => { setBatchSelectedIds([]); setSubmittedBatch(null); }, [currentId]);
  useEffect(() => { setBatchSelectedIds((ids) => ids.filter((id) => investmentCandidates.some((item) => item.id === id))); }, [investmentCandidates]);
  useEffect(() => {
    if (selectionRestored || !watchedTechnologies.length) return;
    const lastId = new URL(window.location.href).searchParams.get("industry") || window.localStorage.getItem("radar-v2-last-watched-industry");
    const restored = watchedTechnologies.find((item) => item.id === lastId)
      || watchedTechnologies.find((item) => item.id === selectedIndustryId) || watchedTechnologies[0];
    if (selectedIndustryId !== restored.id) onIndustrySelect(restored.id);
    setSelectionRestored(true);
  }, [selectionRestored, watchedTechnologies, selectedIndustryId, onIndustrySelect]);
  useEffect(() => {
    const saved = window.sessionStorage.getItem("radar-v2-stock-tab");
    if (!new URL(window.location.href).searchParams.has("stockTab") && (saved === "quotes" || saved === "winner")) setTab(saved);
  }, []);
  useEffect(() => { window.sessionStorage.setItem("radar-v2-stock-tab", tab); }, [tab]);

  async function run(action: string, payload: Row, success: string) {
    if (busy) return false;
    setBusy(action); setError(""); setNotice("");
    try {
      const response = await fetch("/api/v2/stocks", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, payload }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "操作失败");
      if (result.snapshot) onStockData(result.snapshot as StockData,completedRevision);
      setNotice(success);
      await onJobsRefresh();
      return true;
    } catch (cause) { setError(errorMessage(cause)); return false; }
    finally { setBusy(""); }
  }
  const quoteFor = (profile: StockProfile) => data.quotes.find((item) => item.ticker === profile.ticker);
  const isWatched = (profile: StockProfile) => data.watches.some((item) => item.technologyId === profile.technologyId && item.ticker === profile.ticker && item.watched);
  const selectWinner = (id: string) => {
    const profile = profiles.find((item) => item.id === id);
    if (!profile) return;
    setSelectedWinnerId(id);
    window.localStorage.setItem(lastClickedKey(currentId, "winner"), profile.ticker);
  };
  const selectInvestment = (id: string) => {
    const profile = investmentCandidates.find((item) => item.id === id);
    if (!profile) return;
    setSelectedInvestmentId(id);
    window.localStorage.setItem(lastClickedKey(currentId, "investment"), profile.ticker);
  };
  const toggleBatch = (id: string) => setBatchSelectedIds((ids) => ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]);
  async function analyzeSelected() {
    if (busy || opportunityRunning || !batchSelectedIds.length) return;
    const ids = batchSelectedIds.filter((id) => investmentCandidates.some((item) => item.id === id));
    if (!ids.length) return;
    setBusy("opportunity.analyzeBatch"); setError(""); setNotice("");
    try {
      const response = await fetch("/api/v2/stocks", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "opportunity.analyzeBatch", payload: { technologyId: currentId, profileIds: ids } }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "批量分析提交失败");
      if (result.snapshot) onStockData(result.snapshot as StockData, completedRevision);
      setSubmittedBatch({ profileIds: ids, jobIds: result.result as string[] });
      setNotice(`已按选择顺序排队，逐只分析 ${ids.length} 家股票`);
      await onJobsRefresh();
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(""); }
  }
  const domainOf = (technology: Row) => domains.find((item) => item.id === technology?.domain_id)?.name || "";
  const latestJob = jobs.find((job) => job.kind === "stock-portrait" && job.subject_id === currentId);
  const visibleJobError = latestJob?.status === "partial"
    ? String(latestJob.error || "").split("；").filter((item) =>
      !/（六维评分或引文不完整）$|：机会分析数据待补充$/.test(item.trim())).join("；")
    : String(latestJob?.error || "");
  const lastGenerated = portraitGeneratedTime(portraitRuns.find((item) => item.kind === "stock-portrait" && item.subject_id === currentId)?.completed_at);

  return <div className="v2-stock-research">
    <AccessibleTabBar className="v2-stock-tabs" label="股票研究页面" panelId="stock-research-panel">
      <button type="button" className={tab === "winner" ? "active" : ""} aria-current={tab === "winner" ? "page" : undefined} onClick={() => setTab("winner")}>
        <MapPinned size={15} aria-hidden="true" /><span>赢家地图</span>
      </button>
      <button type="button" className={tab === "quotes" ? "active" : ""} aria-current={tab === "quotes" ? "page" : undefined} onClick={() => setTab("quotes")}>
        <ChartNoAxesCombined size={15} aria-hidden="true" /><span>股票信息</span>
      </button>
    </AccessibleTabBar><div id="stock-research-panel" role="tabpanel" aria-label="股票研究页面" tabIndex={0}>
    {error && <p className="notice error-banner" role="alert">{error}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {tab === "winner" ? <>
      <section className="panel">
        <div className="panel-title"><div><h2>赢家地图</h2><p>从当前产业画像的“产业参与者”中核查 A 股公司，最多逐家分析 20 家。</p></div>
          <div className="app-winner-header-actions"><label className="app-winner-technology-picker">当前产业
            <select aria-label="切换赢家地图产业方向" value={currentId} onChange={(event) => { onIndustrySelect(event.target.value); window.localStorage.setItem("radar-v2-last-watched-industry", event.target.value); setSelectedWinnerId(""); setSelectedInvestmentId(""); }}>
              {!watchedTechnologies.length && <option value="">请先观察产业方向</option>}
              {watchedTechnologies.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>
            <div className="app-winner-generate"><button type="button" className="app-action-button app-winner-refresh-button" disabled={Boolean(busy) || portraitRunning || !currentId} aria-busy={portraitRunning}
              onClick={() => void run("portrait.generate", { technologyId: currentId }, "赢家画像已排队，按产业参与者逐家分析 A 股公司") }>
              <RefreshCw size={16} aria-hidden="true" />{busy === "portrait.generate" ? "提交中…" : portraitRunning ? "画像生成中…" : "重新生成赢家画像"}</button><small>上次生成：{lastGenerated || "尚未生成"}</small></div>
          </div></div>
        {portraitJob && <div className="research-alert research-job-progress" role="status" aria-live="polite">
          <div className="research-job-progress-head"><strong>{portraitJob.status === "running" ? "赢家画像分析进度" : "赢家画像排队中"}</strong>
            <span>{portraitStepTotal > 0 ? `已完成 ${portraitStepCompleted}/${portraitStepTotal} · 剩余 ${portraitStepTotal - portraitStepCompleted} 项` : "开始后显示任务数"}</span></div>
          <progress value={portraitStepTotal > 0 ? portraitStepCompleted : undefined} max={portraitStepTotal || undefined} aria-label="赢家画像分析进度" />
          <small>按 A 股身份核实、逐家公司画像和估值核查统计；确定入选公司后，总数会更新。</small>
        </div>}
        {activeJobs.filter((job) => job.kind !== "stock-quotes" && job.kind !== "stock-portrait").map((job) => <p key={job.id} className="app-winner-job-status" role="status">{job.status === "queued" ? "排队中" : job.progress || "分析中"}</p>)}
        {!portraitJob && ["error", "partial", "interrupted"].includes(String(latestJob?.status)) && visibleJobError &&
          <p className="app-winner-job-status error" role="alert">{latestJob?.status === "partial" ? "上次生成部分完成" : "上次生成未完成"}：{visibleJobError}</p>}
      </section>
      {data.revisions.filter((item) => profiles.some((profile) => profile.id === item.profileId)).length > 0 && <section className="panel">
        <div className="panel-title"><div><h2>跨象限画像复核</h2><p>新证据建议改变象限时由你决定；同象限内位置变化自动更新。</p></div></div>
        {data.revisions.filter((item) => profiles.some((profile) => profile.id === item.profileId)).map((item) => <div key={item.id} className="v2-stock-revision">
          <strong>{item.proposed.companyName}</strong><span>{item.reason}：{profiles.find((profile) => profile.id === item.profileId)?.quadrant} → {item.proposed.quadrant}</span>
          <button type="button" disabled={Boolean(busy) || portraitRunning} onClick={() => void run("revision.review", { id: item.id, decision: "accept" }, "已采用新画像")}>采用建议</button>
          <button type="button" disabled={Boolean(busy) || portraitRunning} onClick={() => void run("revision.review", { id: item.id, decision: "reject" }, "已保留原画像")}>保留原画像</button>
        </div>)}</section>}
      <section className="panel"><div className="panel-title"><div><h2>{selectedTechnology?.name || "请选择产业方向"} · A 股赢家画像</h2>
        <p>左图展示技术能力与业务映射；右图按产业机会空间和阶段相对溢价判断，独立展示数据缺口与置信度。</p></div><span>{profiles.length}/20 家公司</span></div>
        <div className="app-dual-quadrants">
          <section className="app-quadrant-card"><div className="app-quadrant-card-heading"><div><h3>技术赢家四象限</h3><p>沪深主板 · 创业板 · 科创板</p></div><span>{profiles.length} 家</span></div>
            <div className="app-quadrant-content"><WinnerQuadrantMap profiles={profiles} quotes={data.quotes} industryNames={industryNames} onSelect={selectWinner} />
              {selectedWinner ? <WinnerProfilePanel profile={selectedWinner} quote={quoteFor(selectedWinner)} actors={industryActors} scenes={chainScenes} sourceDates={sourceDates} watched={isWatched(selectedWinner)}
                onWatch={() => void run("watch.set", { technologyId: currentId, ticker: selectedWinner.ticker, watched: !isWatched(selectedWinner) }, isWatched(selectedWinner) ? "已取消观察" : "已加入观察")} />
                : <div className="app-quadrant-detail app-quadrant-placeholder">点击股票点位或名称，查看六维评分、来源并设置观察。</div>}</div></section>
          <section className="app-quadrant-card"><div className="app-quadrant-card-heading"><div><h3>投资机会四象限</h3><p>产业机会空间 · 市场预期计入程度</p></div>
            <div className="app-winner-generate app-opportunity-generate"><button type="button" className="app-action-button app-winner-refresh-button" disabled={Boolean(busy) || opportunityRunning || !batchSelectedIds.length} aria-busy={opportunityRunning}
              onClick={() => void analyzeSelected()}>{busy === "opportunity.analyzeBatch" ? "提交中…" : opportunityRunning ? "逐只分析中…" : `投资机会分析${batchSelectedIds.length ? ` · ${batchSelectedIds.length} 家` : ""}`}</button>
              <small>上次分析：{lastOpportunityAnalysis || "尚未生成"}</small></div></div>
            {submittedBatch && <div className="research-job-progress" role="status" aria-live="polite"><span>本批已完成 {batchCompleted}/{submittedBatch.jobIds.length} 家{batchCurrent ? ` · 当前：${investmentCandidates.find((item) => item.id === batchCurrent.subject_id)?.companyName || "排队中"}` : ""}</span><progress aria-label="逐只投资机会分析进度" value={batchCompleted} max={submittedBatch.jobIds.length} /></div>}
            <div className="app-quadrant-content"><FactorQuadrantMap profiles={investmentCandidates} quotes={data.quotes} industryNames={industryNames} data={data} technologyId={currentId} simulatedPrices={simulatedPrices} onSelect={selectInvestment} selectedIds={batchSelectedIds} onToggleBatch={toggleBatch} />
              {selectedInvestment ? <div className="v2-stock-investment-detail">
                {lastValuationJob?.status === "error" && <small className="v2-stock-gap" role="alert">上次机会分析失败：{lastValuationJob.error}</small>}
                {selectedValuationJob && <div className="research-job-progress" role="status"><span>已完成 {Number(selectedValuationJob.steps_completed || 0)}/{Number(selectedValuationJob.steps_total || 6)}</span><progress aria-label="机会分析进度" value={Number(selectedValuationJob.steps_completed || 0)} max={Number(selectedValuationJob.steps_total || 6)} /><small>{selectedValuationJob.progress || "机会分析正在执行"}</small></div>}
                <FactorDetail profile={selectedInvestment} data={data} quote={quoteFor(selectedInvestment)} busy={Boolean(busy) || activeJobs.length > 0}
                  extraGaps={lastValuationJob?.status === "insufficient" && !selectedValuationJob ?
                    [lastValuationJob.error || "上轮未形成可入图结果；请重新运行分析，查看具体缺口。"] : []}
                  simulatedPrice={simulatedPrices[selectedInvestment.id] ?? ""}
                  onSimulatedPriceChange={(value)=>setSimulatedPrices((current)=>({...current,[selectedInvestment.id]:value}))}
                  onSaveSettings={(expectation,windowDays)=>run("opportunity.settings",{technologyId:currentId,expectation,windowDays},
                    windowDays === (data.opportunitySettings.find(item => item.technologyId === currentId)?.windowDays ?? 365)
                      ? "产业预期已保存，四象限已按新空间分数更新" : "历史窗口已保存，请重新运行投资机会分析")}
                  onSaveStartDate={(startDate)=>run("opportunity.startDate",{profileId:selectedInvestment.id,startDate},"起始日已保存；请重新运行投资机会分析")}
                  watched={isWatched(selectedInvestment)} onWatch={() => void run("watch.set", { technologyId: currentId,
                    ticker: selectedInvestment.ticker, watched: !isWatched(selectedInvestment) }, isWatched(selectedInvestment) ? "已取消观察" : "已加入观察")} />
              </div>
                : <div className="app-quadrant-detail app-quadrant-placeholder">点击股票点位或下方候选名称，查看机会判断及数据缺口。</div>}</div></section>
        </div>{!profiles.length && <p className="empty">当前产业方向尚无 A 股赢家画像。点击“重新生成赢家画像”开始分析。</p>}
      </section>
    </> : <section className="panel app-stock-panel"><div className="panel-title"><div><h2>股票信息</h2><p>展示并更新当前及曾经观察的 A 股行情。</p></div>
      <button type="button" className="app-action-button" disabled={Boolean(busy) || quoteRunning || !data.watches.length} aria-busy={quoteRunning}
        onClick={() => void run("quotes.refresh", {}, "行情更新已排队") }><RefreshCw size={15} />{busy === "quotes.refresh" ? "提交中…" : quoteRunning ? "拉取中…" : "更新股票行情"}</button></div>
      <p className="app-source-note"><CircleAlert size={15} aria-hidden="true" /> 请在网络直连情况下更新。PE/PB 为当前值，不能当作历史估值分位。</p>
      {activeJobs.filter((job) => job.kind === "stock-quotes").map((job) => <p key={job.id} role="status">{job.status === "queued" ? "排队中" : job.progress || "拉取中"}</p>)}
      <div className="table-scroll"><table className="app-source-table"><thead><tr><th>股票</th><th>一级领域 / 产业方向</th><th>板块</th>{quoteSortHeader("股价", "priceCny")}{quoteSortHeader("涨跌幅", "changePercent")}{quoteSortHeader("总市值", "marketCapCny100m")}<th aria-sort={quoteSortKey === "peTtm" || quoteSortKey === "pb" ? (quoteSortDescending ? "descending" : "ascending") : "none"}><span className="app-stock-sort-pair">{quoteSortButton("PE", "peTtm")}<span aria-hidden="true">/</span>{quoteSortButton("PB", "pb")}</span></th>{quoteSortHeader("近六月", "return6mPct")}<th>一年价格位置</th><th>交易日 / 状态</th></tr></thead>
        <tbody>{historicalQuotes.map((quote) => {
          const linked = data.profiles.filter((profile) => profile.ticker === quote.ticker);
          const paths = [...new Set(linked.map((profile) => { const tech = technologies.find((item) => item.id === profile.technologyId); return tech ? `${domainOf(tech)} / ${tech.name}` : ""; }).filter(Boolean))];
          return <tr key={quote.ticker}><td><strong>{quote.name}</strong><small>{quote.ticker}</small>
            {!data.watches.some((item) => item.ticker === quote.ticker && item.watched) && <small>已取消观察</small>}</td>
            <td>{paths.join("；") || "尚未关联产业方向"}</td><td>{quote.board}</td><td>{quote.priceCny.toFixed(2)} 元</td>
            <td>{quote.changePercent == null ? "—" : `${quote.changePercent.toFixed(2)}%`}</td>
            <td>{quote.marketCapCny100m == null ? "—" : `${quote.marketCapCny100m.toFixed(1)} 亿`}</td>
            <td>{quote.peTtm ?? "—"} / {quote.pb ?? "—"}</td><td>{quote.return6mPct == null ? "—" : `${quote.return6mPct}%`}</td>
            <td>{quote.pricePosition1y == null ? "—" : `${quote.pricePosition1y}%`}</td>
            <td><a href={quote.quoteUrl} target="_blank" rel="noopener noreferrer">{quote.asOf} ↗</a>{quote.error && <small>上次更新失败：{quote.error}</small>}</td></tr>;
        })}</tbody></table>{!historicalQuotes.length && <p className="empty">暂无曾观察股票的行情。先在赢家地图观察股票，再更新行情。</p>}</div>
    </section>}
</div>
  </div>;
}
