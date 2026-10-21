"use client";

import { useEffect, useState } from "react";
import { Activity, BarChart3, ExternalLink, Eye, EyeOff, History } from "lucide-react";
import type { StockProfile as AiCompanyProfile } from "@/lib/stock/store";
import type { StockQuote } from "@/lib/stock/stock-market";
import type { InvestmentValueAssumptions, InvestmentValueHistoryPoint } from "@/lib/stock/investment-value";
import { assessConservativeBase } from "@/lib/stock/conservative-base-value";
import { xueqiuStockUrl } from "@/lib/stock/a-share";

const amount = (n: number | null | undefined, suffix = "") =>
  n == null || !Number.isFinite(n) ? "待核实" : n.toLocaleString("zh-CN", { maximumFractionDigits: 2 }) + suffix;
const range = (b: {low: number; high: number} | null | undefined, suffix = "亿元") =>
  b ? amount(b.low) + "–" + amount(b.high) + suffix : "暂无法确定";

export function ConservativeValuePanel({ profile, quote, model, history, technologyName, watched, onWatch }: {
  profile: AiCompanyProfile; quote?: StockQuote; model: InvestmentValueAssumptions;
  history: InvestmentValueHistoryPoint[]; technologyName: string; watched: boolean; onWatch: () => void;
}) {
  const [tab, setTab] = useState<"overview" | "valuation" | "history">("overview");
  useEffect(() => setTab("overview"), [profile.id]);
  const base = model.baseOnly!;
  const assessment = assessConservativeBase(base, quote);
  const stockUrl = xueqiuStockUrl(profile.ticker);
  const name = quote?.name || profile.companyName;
  return <section className="app-quadrant-detail app-investment-panel" aria-label={name + "现有业务局部估值"}>
    <div className="eyebrow">{technologyName} · 现有业务局部估值 V6</div>
    <div className="app-investment-drawer-head"><div><h2>{stockUrl ? <a className="app-stock-name-link" href={stockUrl} target="_blank" rel="noopener noreferrer">{name}<ExternalLink size={16}/></a> : name}</h2><p>{profile.ticker} · {base.scope}</p></div><div className="app-stock-watch-controls"><button type="button" aria-pressed={watched} onClick={onWatch}>{watched ? <EyeOff size={16}/> : <Eye size={16}/>} {watched ? "取消观察" : "观察"}</button><span className="app-investment-zone">仅现有业务 · 产业空间待判定</span></div></div>
    <nav className="app-investment-tabs" aria-label="局部估值模块">{[["overview","总览",Activity],["valuation","估值分析",BarChart3],["history","轨迹分析",History]].map(([key,label,Icon]) => { const I=Icon as typeof Activity; return <button key={String(key)} type="button" className={tab === key ? "active" : ""} onClick={() => setTab(key as typeof tab)}><I size={16}/>{String(label)}</button>; })}</nav>
    {tab === "overview" && <div className="app-investment-tab-panel"><div className="app-investment-kpis"><div><span>当前市值</span><strong>{amount(assessment.currentMarketCapCny100m, "亿元")}</strong></div><div><span>现有业务保守估值</span><strong>{range(assessment.conservativeEquityCny100m)}</strong></div><div><span>平台外账面权益代理</span><strong>{amount(assessment.bookProxyCny100m, "亿元")}</strong></div></div><div className="app-investment-conclusion"><strong>投资结论</strong><p>{base.conservativeEquityCny100m ? "现有业务已形成可解释的保守估值区间；新技术未来价值尚不能定量。当前结果不归入四个正式机会象限，也不表示价格安全。" : "当前仅能计算平台外账面权益代理，尚不能把它当成现有业务的市场估值；新技术未来价值也未确定。"}</p><strong>为什么这样判断</strong><p>{base.explanation}。{base.limitations}</p><strong>进入下一层的条件</strong><p>补充未来技术业务的可比较交易、可验证里程碑、资金需求与上市公司归属权益，再建立完整情景估值并判断正式象限。</p></div><p className="app-investment-context">“未分配市场溢价”不是已经验证的新技术价值；账面权益不是可兑现底价。缺少未来估值不会把其价值记为零。</p></div>}
    {tab === "valuation" && <div className="app-investment-tab-panel"><div className="app-investment-template-card"><div className="app-investment-template-title"><strong>Valuation Lab · 现有业务</strong><span>局部研究</span></div><div className="app-investment-template-head"><div><span>现有业务保守估值</span><strong>{range(assessment.conservativeEquityCny100m)}</strong></div><div><span>当前总市值</span><strong>{amount(assessment.currentMarketCapCny100m, "亿元")}</strong></div></div><div className="app-investment-metric-list"><div><span>平台外账面权益代理</span><strong>{amount(assessment.bookProxyCny100m, "亿元")}</strong></div><div><span>市值超过账面代理的金额</span><strong>{amount(assessment.bookGapCny100m, "亿元")}</strong></div><div><span>尚未分配的市场价值</span><strong>{range(assessment.unallocatedPremiumCny100m)}</strong></div><div><span>条件性价格参考（20%折让）</span><strong>{assessment.priceReferenceCny == null ? "暂无可靠价格边界" : amount(assessment.priceReferenceCny, "元/股")}</strong></div></div><small>条件性价格仅在有独立保守权益估值时计算；不是保本价。账面代理绝不用于计算买入价。</small></div><h3>资料口径</h3><p>{base.scope}；截至 {base.asOf}。方法：{base.method}。</p><p>{base.explanation}</p><p className="app-investment-context">{base.limitations}</p><h3>未来技术业务仍缺少</h3><ul>{base.missingFutureEvidence.map((item,i) => <li key={i}>{item}</li>)}</ul><h3>参考原文</h3>{base.sourceUrls.map((url) => <p key={url}><a href={url} target="_blank" rel="noopener noreferrer">{url} ↗</a></p>)}</div>}
    {tab === "history" && <div className="app-investment-tab-panel"><h3>估值轨迹</h3>{history.filter((item) => item.profileId === profile.id).map((item,i) => <p key={i}>{item.recordedAt} · {item.assumptions.method || "earnings-v3"} · 当时市值 {amount(item.marketCapCny100m, "亿元")}</p>)}<p className="app-investment-context">历史完整情景与局部估值口径不同，不能直接比较目标价。</p></div>}
  </section>;
}
