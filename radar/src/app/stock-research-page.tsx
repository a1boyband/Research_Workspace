"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChartNoAxesCombined, CircleAlert, MapPinned, RefreshCw, Sparkles } from "lucide-react";
import { WinnerQuadrantMap } from "./winner-quadrant-map";
import { InvestmentQuadrantMap } from "./investment-quadrant-map";
import { OpportunityJudgmentCard } from "./opportunity-judgment-card";
import { WinnerProfilePanel } from "./winner-profile-panel";
import { InvestmentValuePanel } from "./investment-value-panel";
import type { InvestmentValueAssumptions, InvestmentValueHistoryPoint } from "@/lib/stock/investment-value";
import type { StockQuote } from "@/lib/stock/stock-market";
import type { StockProfile } from "@/lib/stock/store";
import { chooseProfile } from "@/lib/stock/profile-selection";

type Row = Record<string, any>;
type StockData = { profiles: StockProfile[]; quotes: StockQuote[]; valuations: InvestmentValueAssumptions[];
  valuationHistory: InvestmentValueHistoryPoint[];
  valuationGaps: { profileId: string; missing: string[]; updatedAt: string }[];
  revisions: { id: string; profileId: string; proposed: StockProfile; reason: string; createdAt: string }[];
  watches: { technologyId: string; ticker: string; watched: boolean }[] };
const blank: StockData = { profiles: [], quotes: [], valuations: [], valuationHistory: [], valuationGaps: [], revisions: [], watches: [] };
const errorMessage = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
const lastClickedKey = (technologyId: string, map: "winner" | "investment") =>
  `radar-v2-last-clicked-stock:${technologyId}:${map}`;

export function StockResearchPage({ technologies, domains, jobs, portraits, selectedIndustryId, onIndustrySelect, onJobsRefresh }: {
  technologies: Row[]; domains: Row[]; jobs: Row[]; portraits: Row[]; selectedIndustryId: string;
  onIndustrySelect: (id: string) => void; onJobsRefresh: () => Promise<void>;
}) {
  const [tab, setTab] = useState<"winner" | "quotes">("winner");
  const [data, setData] = useState<StockData>(blank);
  const [selectionRestored, setSelectionRestored] = useState(false);
  const [selectedWinnerId, setSelectedWinnerId] = useState("");
  const [selectedInvestmentId, setSelectedInvestmentId] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const watchedTechnologies = technologies.filter((item) => item.watch_state === "watched");
  const selectedTechnology = watchedTechnologies.find((item) => item.id === selectedIndustryId) || watchedTechnologies[0];
  const currentId = String(selectedTechnology?.id || "");
  const industryActors = useMemo(() => {
    try { const row = portraits.find((item) => item.technology_id === currentId); const actors = JSON.parse(String(row?.portrait_json || "{}")).actors; return Array.isArray(actors) ? actors as Row[] : []; }
    catch { return []; }
  }, [portraits, currentId]);
  const profiles = useMemo(() => data.profiles.filter((item) => item.technologyId === currentId), [data.profiles, currentId]);
  const core = useMemo(() => profiles.filter((item) => item.quadrant === "核心赢家"), [profiles]);
  const investmentCandidates = core.length ? core : profiles;
  const selectedWinner = profiles.find((item) => item.id === selectedWinnerId);
  const selectedInvestment = investmentCandidates.find((item) => item.id === selectedInvestmentId);
  const activeJobs = jobs.filter((job) => ["queued", "running"].includes(String(job.status)) &&
    ((job.kind === "stock-portrait" && job.subject_id === currentId) ||
      (job.kind === "stock-company" && String(job.subject_id).startsWith(`${currentId}:`)) ||
      (job.kind === "stock-valuation" && profiles.some((profile) => profile.id === job.subject_id)) ||
      (job.kind === "stock-quotes" && job.subject_id === "all")));
  const portraitRunning = activeJobs.some((job) => job.kind === "stock-portrait" || job.kind === "stock-company");
  const portraitJob = activeJobs.find((job) => job.kind === "stock-portrait");
  const portraitStepTotal = Number(portraitJob?.steps_total || 0);
  const portraitStepCompleted = Math.min(portraitStepTotal, Math.max(0, Number(portraitJob?.steps_completed || 0)));
  const quoteRunning = activeJobs.some((job) => job.kind === "stock-quotes");
  const selectedValuationJob = activeJobs.find((job) => job.kind === "stock-valuation" && job.subject_id === selectedInvestmentId);
  const jobRevision = jobs.filter((job) => String(job.kind).startsWith("stock-")).map((job) => `${job.id}:${job.status}:${job.updated_at}`).join("|");
  const load = useCallback(async () => {
    const response = await fetch("/api/v2/stocks", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "股票研究数据获取失败");
    setData(result as StockData);
  }, []);
  useEffect(() => { void load().catch((cause) => setError(errorMessage(cause))); }, [load, jobRevision]);
  useEffect(() => {
    if (!currentId) return;
    setSelectedWinnerId((previous) => profiles.some((item) => item.id === previous) ? previous :
      chooseProfile(profiles, data.watches, currentId,
        window.localStorage.getItem(lastClickedKey(currentId, "winner")))?.id || "");
    setSelectedInvestmentId((previous) => investmentCandidates.some((item) => item.id === previous) ? previous :
      chooseProfile(investmentCandidates, data.watches, currentId,
        window.localStorage.getItem(lastClickedKey(currentId, "investment")))?.id || "");
  }, [currentId, profiles, core, data.watches]);
  useEffect(() => {
    if (selectionRestored || !watchedTechnologies.length) return;
    const lastId = window.localStorage.getItem("radar-v2-last-watched-industry");
    const restored = watchedTechnologies.find((item) => item.id === lastId)
      || watchedTechnologies.find((item) => item.id === selectedIndustryId) || watchedTechnologies[0];
    if (selectedIndustryId !== restored.id) onIndustrySelect(restored.id);
    setSelectionRestored(true);
  }, [selectionRestored, watchedTechnologies, selectedIndustryId, onIndustrySelect]);
  useEffect(() => {
    const saved = window.sessionStorage.getItem("radar-v2-stock-tab");
    if (saved === "quotes" || saved === "winner") setTab(saved);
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
      if (result.snapshot) setData(result.snapshot);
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
  const domainOf = (technology: Row) => domains.find((item) => item.id === technology?.domain_id)?.name || "";
  const latestJob = jobs.find((job) => job.kind === "stock-portrait" && job.subject_id === currentId);

  return <div className="v2-stock-research">
    <nav className="v2-stock-tabs" aria-label="股票研究页面">
      <button type="button" className={tab === "winner" ? "active" : ""} aria-current={tab === "winner" ? "page" : undefined} onClick={() => setTab("winner")}>
        <MapPinned size={15} aria-hidden="true" /><span>赢家地图</span>
      </button>
      <button type="button" className={tab === "quotes" ? "active" : ""} aria-current={tab === "quotes" ? "page" : undefined} onClick={() => setTab("quotes")}>
        <ChartNoAxesCombined size={15} aria-hidden="true" /><span>股票信息</span>
      </button>
    </nav>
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
            <button type="button" className="app-action-button" disabled={Boolean(busy) || portraitRunning || !currentId} aria-busy={portraitRunning}
              onClick={() => void run("portrait.generate", { technologyId: currentId }, "赢家画像已排队，按产业参与者逐家分析 A 股公司") }>
              <RefreshCw size={16} />{busy === "portrait.generate" ? "提交中…" : portraitRunning ? "画像生成中…" : "重新生成赢家画像"}</button>
          </div></div>
        <form className="app-inline-ai-form app-winner-form" onSubmit={async (event) => {
          event.preventDefault(); const form = event.currentTarget; const query = String(new FormData(form).get("query") || "");
          if (await run("company.analyze", { technologyId: currentId, query }, "单家公司画像已排队")) form.reset();
        }}><input name="query" aria-label="A 股公司名称或六位代码" placeholder="输入 A 股公司名称或六位股票代码" required />
          <button className="primary" disabled={Boolean(busy) || portraitRunning || !currentId}><Sparkles size={15} />{busy === "company.analyze" ? "提交中…" : portraitRunning ? "分析中…" : "补充公司画像"}</button></form>
        {portraitJob && <div className="research-alert research-job-progress" role="status" aria-live="polite">
          <div className="research-job-progress-head"><strong>{portraitJob.status === "running" ? "赢家画像分析进度" : "赢家画像排队中"}</strong>
            <span>{portraitStepTotal > 0 ? `已完成 ${portraitStepCompleted}/${portraitStepTotal} · 剩余 ${portraitStepTotal - portraitStepCompleted} 项` : "开始后显示任务数"}</span></div>
          <progress value={portraitStepTotal > 0 ? portraitStepCompleted : undefined} max={portraitStepTotal || undefined} aria-label="赢家画像分析进度" />
          <small>按 A 股身份核实、逐家公司画像和估值核查统计；确定入选公司后，总数会更新。</small>
        </div>}
        {activeJobs.filter((job) => job.kind !== "stock-quotes" && job.kind !== "stock-portrait").map((job) => <p key={job.id} className="app-winner-job-status" role="status">{job.status === "queued" ? "排队中" : job.progress || "分析中"}</p>)}
        {latestJob?.status === "error" && <p className="app-winner-job-status error" role="alert">上次生成失败：{latestJob.error}</p>}
      </section>
      {data.revisions.filter((item) => profiles.some((profile) => profile.id === item.profileId)).length > 0 && <section className="panel">
        <div className="panel-title"><div><h2>跨象限画像复核</h2><p>新证据建议改变象限时由你决定；同象限内位置变化自动更新。</p></div></div>
        {data.revisions.filter((item) => profiles.some((profile) => profile.id === item.profileId)).map((item) => <div key={item.id} className="v2-stock-revision">
          <strong>{item.proposed.companyName}</strong><span>{item.reason}：{profiles.find((profile) => profile.id === item.profileId)?.quadrant} → {item.proposed.quadrant}</span>
          <button type="button" disabled={Boolean(busy) || portraitRunning} onClick={() => void run("revision.review", { id: item.id, decision: "accept" }, "已采用新画像")}>采用建议</button>
          <button type="button" disabled={Boolean(busy) || portraitRunning} onClick={() => void run("revision.review", { id: item.id, decision: "reject" }, "已保留原画像")}>保留原画像</button>
        </div>)}</section>}
      <section className="panel"><div className="panel-title"><div><h2>{selectedTechnology?.name || "请选择产业方向"} · A 股赢家画像</h2>
        <p>左图展示技术能力与业务映射；右图按现有业务、增量机会和当前市值形成分层情景判断，并标明假设与可信度。</p></div><span>{profiles.length}/20 家公司</span></div>
        <div className="app-dual-quadrants">
          <section className="app-quadrant-card"><div className="app-quadrant-card-heading"><div><h3>技术赢家四象限</h3><p>沪深主板 · 创业板 · 科创板</p></div><span>{profiles.length} 家</span></div>
            <div className="app-quadrant-content"><WinnerQuadrantMap profiles={profiles} quotes={data.quotes} onSelect={selectWinner} />
              {selectedWinner ? <WinnerProfilePanel profile={selectedWinner} quote={quoteFor(selectedWinner)} model={data.valuations.find((item) => item.profileId === selectedWinner.id)} actors={industryActors} watched={isWatched(selectedWinner)}
                onWatch={() => void run("watch.set", { technologyId: currentId, ticker: selectedWinner.ticker, watched: !isWatched(selectedWinner) }, isWatched(selectedWinner) ? "已取消观察" : "已加入观察")} />
                : <div className="app-quadrant-detail app-quadrant-placeholder">点击股票点位或名称，查看六维评分、来源并设置观察。</div>}</div></section>
          <section className="app-quadrant-card"><div className="app-quadrant-card-heading"><div><h3>投资机会四象限</h3><p>增量经济价值 · 市场隐含预期 · 情景不确定性</p></div><span>{core.length} 家候选</span></div>
            <div className="app-quadrant-content"><InvestmentQuadrantMap profiles={core} quotes={data.quotes} models={data.valuations} onSelect={selectInvestment} />
              {selectedInvestment ? <div className="v2-stock-investment-detail">
                {selectedInvestment.quadrant !== "核心赢家" && <small className="v2-stock-gap">当前产业暂无核心赢家；此公司尚未进入投资机会四象限，先展示已有资料。</small>}
                <button type="button" className="app-action-button" disabled={Boolean(busy) || Boolean(selectedValuationJob)} aria-busy={Boolean(selectedValuationJob)}
                  onClick={() => void run("valuation.analyze", { profileId: selectedInvestment.id }, "估值证据核查已排队")}>{selectedValuationJob ? "估值分析中…" : "AI 估值分析"}</button>
                <OpportunityJudgmentCard model={data.valuations.find((item) => item.profileId === selectedInvestment.id)} quote={quoteFor(selectedInvestment)} missing={data.valuationGaps.find((item) => item.profileId === selectedInvestment.id)?.missing} />
                <InvestmentValuePanel profile={selectedInvestment} quote={quoteFor(selectedInvestment)} technologyName={selectedTechnology?.name || ""}
                  technologyStage={selectedTechnology?.stage || "待判断"} model={data.valuations.find((item) => item.profileId === selectedInvestment.id)}
                  valuationGap={data.valuationGaps.find((item) => item.profileId === selectedInvestment.id)
                    ? { missingEvidence: data.valuationGaps.find((item) => item.profileId === selectedInvestment.id)!.missing,
                      updatedAt: data.valuationGaps.find((item) => item.profileId === selectedInvestment.id)!.updatedAt } : undefined}
                  history={data.valuationHistory.filter((item) => item.profileId === selectedInvestment.id)} busy={Boolean(busy)}
                  onSave={(payload) => run("valuation.save", payload, "估值假设已保存")}
                  watched={isWatched(selectedInvestment)} onWatch={() => void run("watch.set", { technologyId: currentId,
                    ticker: selectedInvestment.ticker, watched: !isWatched(selectedInvestment) }, isWatched(selectedInvestment) ? "已取消观察" : "已加入观察")} />
              </div>
                : <div className="app-quadrant-detail app-quadrant-placeholder">点击股票点位或下方候选名称，查看情景判断及证据缺口。</div>}</div></section>
        </div>{!profiles.length && <p className="empty">当前产业方向尚无 A 股赢家画像。点击“重新生成赢家画像”或补充单家公司。</p>}
      </section>
    </> : <section className="panel app-stock-panel"><div className="panel-title"><div><h2>股票信息</h2><p>展示并更新当前及曾经观察的 A 股行情。</p></div>
      <button type="button" className="app-action-button" disabled={Boolean(busy) || quoteRunning || !data.watches.length} aria-busy={quoteRunning}
        onClick={() => void run("quotes.refresh", {}, "行情更新已排队") }><RefreshCw size={15} />{busy === "quotes.refresh" ? "提交中…" : quoteRunning ? "拉取中…" : "更新股票行情"}</button></div>
      <p className="app-source-note"><CircleAlert size={15} aria-hidden="true" /> 请在网络直连情况下更新。PE/PB 为当前值，不能当作历史估值分位。</p>
      {activeJobs.filter((job) => job.kind === "stock-quotes").map((job) => <p key={job.id} role="status">{job.status === "queued" ? "排队中" : job.progress || "拉取中"}</p>)}
      <div className="table-scroll"><table className="app-source-table"><thead><tr><th>股票</th><th>一级领域 / 产业方向</th><th>板块</th><th>股价</th><th>涨跌幅</th><th>总市值</th><th>PE / PB</th><th>近六月</th><th>一年价格位置</th><th>交易日 / 状态</th></tr></thead>
        <tbody>{data.quotes.map((quote) => {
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
        })}</tbody></table>{!data.quotes.length && <p className="empty">暂无曾观察股票的行情。先在赢家地图观察股票，再更新行情。</p>}</div>
    </section>}
  </div>;
}
