"use client";

import { useEffect, useState } from "react";
import { Activity, ChevronDown, ExternalLink, Eye, EyeOff, Link2 } from "lucide-react";
import type { StockProfile as AiCompanyProfile } from "@/lib/stock/store";
import type { StockQuote } from "@/lib/stock/stock-market";
import { winnerFactorKeys, winnerFactorLabels, type WinnerFactorKey } from "@/lib/stock/winner-scoring";
import { xueqiuStockUrl } from "@/lib/stock/a-share";
import { companyCommercialScore } from "@/lib/stock/company-commercial";
import type { InvestmentValueAssumptions } from "@/lib/stock/investment-value";
import { actorStage, directionStage, groupProductDirections, productTimeline, sourcePublishedDate, type ProductActor } from "@/lib/stock/product-timeline";

type Actor = ProductActor & { routeNames?: string[]; role?: string };
const companyMatch = (a: string, b: string) => { const x = a.replace(/股份有限公司|有限公司|集团|\s/g, "").toLowerCase(); const y = b.replace(/股份有限公司|有限公司|集团|\s/g, "").toLowerCase(); return Boolean(x && y && (x.includes(y) || y.includes(x))); };
const hasProof = (urls?: string[]) => Boolean(urls?.some((url) => /^https:\/\//i.test(url)));
const stageNames: Record<string, string> = { A: "科学发现", B: "实验室验证", C: "工程样机", D: "产业链跟进", E: "客户送样/认证", F: "首批商业订单/出货", G: "小批量生产", H: "多客户导入", I: "大规模量产", J: "产业爆发", K: "渗透率成熟" };

export function WinnerProfilePanel({
  profile,
  quote,
  model,
  actors,
  watched,
  onWatch,
}: {
  profile: AiCompanyProfile;
  quote: StockQuote | undefined;
  model?: InvestmentValueAssumptions;
  actors: Actor[];
  watched: boolean;
  onWatch: () => void;
}) {
  const [tab, setTab] = useState<"overview" | "timeline" | "gates" | "evidence">(
    "overview",
  );
  const [route, setRoute] = useState("");
  const [expandedFactors, setExpandedFactors] = useState<Partial<Record<WinnerFactorKey, boolean>>>({});
  useEffect(() => { setTab("overview"); setRoute(""); setExpandedFactors({}); }, [profile.id]);
  const stockUrl = xueqiuStockUrl(profile.ticker);
  const name = quote?.name || profile.companyName;
  const companyActors = actors.filter((item) => companyMatch(String(item.company || ""), profile.companyName) && hasProof(item.sourceUrls));
  const directions = groupProductDirections(companyActors);
  const selectedDirection = directions.find((item) => item.name === route) || directions[0];
  const selectedStage = selectedDirection ? directionStage(selectedDirection.actors) : null;
  const timeline = productTimeline(selectedDirection?.actors || []);
  const lifecycle = directions.length === 1 ? selectedStage?.letter : null;
  const commercial = companyCommercialScore(profile.factors, model);
  const factors = profile.factors;
  const gates = [
    { title: "具体产品及应用边界明确", done: hasProof(factors?.themeRelevance?.sourceUrls) && factors.themeRelevance.value >= 50 },
    { title: "特定客户认证有可靠证据", done: hasProof(factors?.customerValidation?.sourceUrls) && factors.customerValidation.value >= 50 },
    { title: "重复批次的良率及可靠性可核实", done: hasProof(factors?.deliveryCapability?.sourceUrls) && factors.deliveryCapability.value >= 50 },
    { title: "持续订单或收入证据可核实", done: hasProof(factors?.signedDemand?.sourceUrls) && factors.signedDemand.value >= 50 },
  ];
  return (
    <section
      className="app-quadrant-detail app-winner-detail"
      aria-label={`${profile.companyName} 技术赢家详情`}
    >
      <div className="app-quadrant-detail-head">
        <div>
          <h4>
            {stockUrl ? (
              <a
                className="app-stock-name-link"
                href={stockUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`在雪球查看${name}行情`}
              >
                {name}
                <ExternalLink size={15} aria-hidden="true" />
              </a>
            ) : (
              name
            )}
          </h4>
          <p>
            {profile.ticker || "代码待核对"} · {profile.quadrant}
          </p>
        </div>
        <div className="app-stock-watch-controls"><button type="button" aria-pressed={watched} className={watched ? "watched" : ""} onClick={onWatch}>{watched ? <EyeOff size={16}/> : <Eye size={16}/>} {watched ? "取消观察" : "观察"}</button><span className="app-investment-zone">{profile.quadrant}</span></div>
      </div>
      <nav
        className="app-investment-tabs app-winner-tabs"
        aria-label="技术赢家详情模块"
      >
        <button
          type="button"
          className={tab === "overview" ? "active" : ""}
          aria-current={tab === "overview" ? "page" : undefined}
          onClick={() => setTab("overview")}
        >
          <Activity size={15} aria-hidden="true" />
          总览
        </button>
        <button
          type="button"
          className={tab === "timeline" ? "active" : ""}
          aria-current={tab === "timeline" ? "page" : undefined}
          onClick={() => setTab("timeline")}
        >
          产业化时间轴
        </button>
        <button
          type="button"
          className={tab === "gates" ? "active" : ""}
          aria-current={tab === "gates" ? "page" : undefined}
          onClick={() => setTab("gates")}
        >
          下一阶段门禁
        </button>
        <button
          type="button"
          className={tab === "evidence" ? "active" : ""}
          aria-current={tab === "evidence" ? "page" : undefined}
          onClick={() => setTab("evidence")}
        >
          <Link2 size={15} aria-hidden="true" />
          证据链
        </button>
      </nav>
      {tab === "overview" && (
        <div className="app-investment-tab-panel">
          <div className="app-investment-kpis app-winner-detail-kpis">
            <div>
              <span>技术能力储备</span>
              <strong>{profile.x}</strong>
              <small>/ 100</small>
            </div>
            <div>
              <span>题材映射度</span>
              <strong>{profile.y}</strong>
              <small>/ 100</small>
            </div>
            <div><span>商业逻辑闭环评分</span><strong>{commercial?.score ?? "—"}</strong><small>/ 100 · 公司级证据</small></div>
          </div>
          <small className="app-winner-score-note">六项证据覆盖评分；客户需求、方案优势或经济性未通过时最高 59 分。{commercial?.missingGates.length ? `待验证：${commercial.missingGates.join("、")}` : ""}</small>
          <dl className="app-winner-quote-summary">
            <div><dt>市值</dt><dd>{quote?.marketCapCny100m == null ? "暂无行情" : `${quote.marketCapCny100m.toFixed(1)} 亿元`}</dd></div>
            <div><dt>股价</dt><dd>{quote?.priceCny == null ? "暂无行情" : `${quote.priceCny.toFixed(2)} 元`}</dd></div>
            <div><dt>近 6 月涨幅</dt><dd>{quote?.return6mPct == null ? "暂无行情" : `${quote.return6mPct >= 0 ? "+" : ""}${quote.return6mPct.toFixed(1)}%`}</dd></div>
            <div><dt>生命周期</dt><dd>{directions.length > 1 ? "按产品方向查看" : lifecycle ? `${lifecycle} 阶段` : "产品阶段待判断"}</dd></div>
          </dl>
          {quote && <small className="app-winner-score-note">行情日期：{quote.asOf}</small>}
          <h5>画像摘要</h5>
          <p>{profile.summary || "暂无摘要"}</p>
          <h5>判断依据</h5>
          <p>{profile.rationale || "暂无判断依据"}</p>
        </div>
      )}
      {tab === "timeline" && (
        <div className="app-investment-tab-panel">
          <h5>产业化时间轴</h5>
          {directions.length > 1 ? <label className="app-winner-route-select">产品方向：<select value={selectedDirection?.name || ""} onChange={(event) => setRoute(event.target.value)}>{directions.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}</select></label>
            : selectedDirection && <p className="app-winner-product-name">产品方向：{selectedDirection.name}</p>}
          {selectedDirection ? <>
            <p className="app-winner-stage-status">当前技术阶段（该产品）：<strong>{selectedStage ? `${selectedStage.letter} · ${stageNames[selectedStage.letter]}` : "待判断"}</strong>{selectedStage?.inferred && <small>依据公开资料中的产品进展自动研判</small>}</p>
            <div className="app-winner-stage-rail" aria-label={selectedStage ? `${selectedDirection.name} ${selectedStage.letter} 阶段` : `${selectedDirection.name} 阶段待判断`}>{"ABCDEFGHIJK".split("").map((item) => <span key={item} className={item === selectedStage?.letter ? "active" : ""} title={`${item} · ${stageNames[item]}`}>{item}</span>)}</div>
            <ol className="app-winner-timeline">{timeline.map((item, index) => {
              const published = sourcePublishedDate(item.sourceUrls);
              const stage = actorStage(item);
              return <li key={`${item.product}-${index}`}><strong>{published ? `资料发布 ${published}` : "资料日期未知"}{stage ? ` · ${stage.letter} 阶段线索` : " · 产品进展"}</strong><p>{item.claim || item.product || "已收录有来源的产品信息"}</p><small>{item.reviewState === "carried_forward" ? "历史资料" : "本轮画像资料"}</small>{item.sourceUrls?.[0] && <a href={item.sourceUrls[0]} target="_blank" rel="noopener noreferrer">查看来源 <ExternalLink size={12} aria-hidden="true" /></a>}</li>;
            })}</ol>
            {!timeline.length && <p className="app-investment-context">该产品方向暂无可追溯的产业化进展。</p>}
          </> : <p className="app-investment-context">暂无可确认的公司产品方向；工艺和行业应用不会单独作为产品列出。</p>}
        </div>
      )}
      {tab === "gates" && (
        <div className="app-investment-tab-panel">
          <h5>下一阶段进入门禁 <small>{gates.filter((item) => item.done).length}/4</small></h5>
          <p className="app-winner-score-note">以下是下一次判断升级所需的公开证据，不代表公司内部未完成。</p>
          <ul className="app-winner-gates">{gates.map((item) => <li key={item.title}><input type="checkbox" checked={item.done} readOnly aria-label={item.title} />{item.title}</li>)}</ul>
          <p className="app-winner-next">下次重点观察：{gates.find((item) => !item.done)?.title || "复核已通过门禁的最新进展"}</p>
        </div>
      )}
      {tab === "evidence" && (
        <div className="app-investment-tab-panel">
          <h5>技术赢家证据链</h5>
          <p className="app-investment-context">
            按评分维度核对原文，判断技术能力与题材映射是否有直接证据。
          </p>
          {profile.factors ? (
            <div className="app-investment-evidence-list">
              {winnerFactorKeys.map((key) => {
                const factor = profile.factors?.[key];
                if (!factor) return null;
                const expanded = Boolean(expandedFactors[key]);
                return (
                <article key={key}>
                  <div className="app-winner-factor-head">
                    <strong>{winnerFactorLabels[key]}</strong>
                    <span>{factor.value}/100</span>
                    <button type="button" aria-label={`${expanded ? "收起" : "展开"}${winnerFactorLabels[key]}评分依据`} aria-expanded={expanded} onClick={() => setExpandedFactors((current) => ({ ...current, [key]: !current[key] }))}>
                      <ChevronDown size={17} className={expanded ? "expanded" : ""} aria-hidden="true" />
                    </button>
                  </div>
                  <div className="app-winner-factor-track" role="progressbar" aria-label={winnerFactorLabels[key]} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.max(0, Math.min(100, factor.value))}>
                    <span style={{ width: `${Math.max(0, Math.min(100, factor.value))}%` }} />
                  </div>
                  {expanded && <div className="app-winner-factor-detail"><p>{factor.reason || "未说明"}</p>
                  {factor.sourceUrls.length ? factor.sourceUrls.map((url) => (
                      <a
                        key={url}
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        查看原文
                        <ExternalLink size={14} aria-hidden="true" />
                      </a>
                    )) : <small>尚无直接来源</small>}</div>}
                </article>
              );
              })}
            </div>
          ) : (
            <p className="app-investment-context">旧版画像没有可逐项核对的因子，请重新生成。</p>
          )}
        </div>
      )}
      <p className="app-investment-drawer-foot">
        规则 winner-v4 · 更新{" "}
        {new Date(profile.updatedAt).toLocaleString("zh-CN")}
      </p>
    </section>
  );
}
