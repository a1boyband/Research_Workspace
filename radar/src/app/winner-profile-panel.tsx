"use client";

import { useEffect, useState } from "react";
import { Activity, ChevronDown, ExternalLink, Eye, EyeOff, FileText, Link2 } from "lucide-react";
import type { StockProfile as AiCompanyProfile } from "@/lib/stock/store";
import type { StockQuote } from "@/lib/stock/stock-market";
import { winnerFactorKeys, winnerFactorLabels, type WinnerFactorKey } from "@/lib/stock/winner-scoring";
import { xueqiuStockUrl } from "@/lib/stock/a-share";

export function WinnerProfilePanel({
  profile,
  quote,
  watched,
  onWatch,
}: {
  profile: AiCompanyProfile;
  quote: StockQuote | undefined;
  watched: boolean;
  onWatch: () => void;
}) {
  const [tab, setTab] = useState<"overview" | "evidence" | "sources">(
    "overview",
  );
  const [expandedFactors, setExpandedFactors] = useState<Partial<Record<WinnerFactorKey, boolean>>>({});
  useEffect(() => { setTab("overview"); setExpandedFactors({}); }, [profile.id]);
  const stockUrl = xueqiuStockUrl(profile.ticker);
  const name = quote?.name || profile.companyName;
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
          className={tab === "evidence" ? "active" : ""}
          aria-current={tab === "evidence" ? "page" : undefined}
          onClick={() => setTab("evidence")}
        >
          <Link2 size={15} aria-hidden="true" />
          证据链
        </button>
        <button
          type="button"
          className={tab === "sources" ? "active" : ""}
          aria-current={tab === "sources" ? "page" : undefined}
          onClick={() => setTab("sources")}
        >
          <FileText size={15} aria-hidden="true" />
          参考来源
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
          </div>
          <h5>画像摘要</h5>
          <p>{profile.summary || "暂无摘要"}</p>
          <h5>判断依据</h5>
          <p>{profile.rationale || "暂无判断依据"}</p>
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
      {tab === "sources" && (
        <div className="app-investment-tab-panel">
          <h5>参考来源</h5>
          <div className="app-investment-source-list">
            {profile.sourceUrls.map((url) => (
              <a
                key={url}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
              >
                <span>查看原文</span>
                <ExternalLink size={14} aria-hidden="true" />
              </a>
            ))}
            {!profile.sourceUrls.length && (
              <p className="app-investment-context">暂无参考来源。</p>
            )}
          </div>
        </div>
      )}
      <p className="app-investment-drawer-foot">
        规则 winner-v4 · 更新{" "}
        {new Date(profile.updatedAt).toLocaleString("zh-CN")}
      </p>
    </section>
  );
}
