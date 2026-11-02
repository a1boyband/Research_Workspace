"use client";

import { useMemo, useState } from "react";
import { mergedMonitoringRows } from "./information-center";
import { informationDate, informationDateLabel } from "@/lib/v2/information-date";
import { informationUrlKey } from "@/lib/v2/information-url";

type Row = Record<string, any>;
const stages = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K"];
const stageNames = ["基础研究", "原理验证", "工程样机", "初步产业验证", "早期商业化", "规模化验证", "规模应用", "产业扩散", "成熟增长", "成熟稳定", "衰退或替代"];
const stageKey = (value: unknown) => stages.includes(String(value)) ? String(value) : "?";
const validUrl = (value: unknown) => { try { const url = new URL(String(value)); return ["http:", "https:"].includes(url.protocol) ? url.href : ""; } catch { return ""; } };

export function V2Overview({ data, onNavigate, onTechnology }: {
  data: { domains: Row[]; technologies: Row[]; evidence: Row[]; legacyInformation: Row[]; events: Row[]; legacyDecisionAlerts: Row[]; rsshubPublicationDates?: Row[] };
  onNavigate: (view: string) => void;
  onTechnology: (id: string) => void;
}) {
  const [domainId, setDomainId] = useState("");
  const [stageFilter, setStageFilter] = useState("");
  const watched = data.technologies.filter((item) => item.watch_state === "watched");
  const watchedIds = new Set(watched.map((item) => item.id));
  const nameById = new Map(data.technologies.map((item) => [item.id, item.name]));
  const information = useMemo(() => {
    const rows = [...data.legacyInformation.filter((item) => item.is_key), ...data.evidence.filter((item) => item.review_state === "verified")]
      .filter((item) => watchedIds.has(item.technology_id));
    const unique = new Map<string, Row>();
    for (const item of rows) {
      const key = String(item.url || item.id);
      if (!unique.has(key)) unique.set(key, item);
    }
    const rssDates = new Map((data.rsshubPublicationDates || []).map((item) =>
      [`${item.technology_id}|${informationUrlKey(item.url)}`, item.published_at]));
    return [...unique.values()].map((item): Row => ({ ...item, information_date: informationDate({
      eventAt: item.event_at,
      rssPublishedAt: rssDates.get(`${item.technology_id}|${informationUrlKey(item.url)}`),
      legacyPublishedAt: item.published_at,
      disclosedAt: item.disclosed_at,
      ingestedAt: item.collected_at || item.created_at,
    }) })).sort((a, b) => b.information_date.value.localeCompare(a.information_date.value));
  }, [data.evidence, data.legacyInformation, data.rsshubPublicationDates, watchedIds]);
  const infoCount = (id: string) => information.filter((item) => item.technology_id === id).length;
  const topWatched = [...watched].sort((a, b) => infoCount(b.id) - infoCount(a.id) || a.name.localeCompare(b.name)).slice(0, 5);
  const alerts = mergedMonitoringRows(data)
    .filter((item) => !item.read_at && watchedIds.has(item.technology_id))
    .sort((a, b) => String(b.information_date.value).localeCompare(String(a.information_date.value)));
  const catalystCount = alerts.filter((item) => item.kind === "catalyst").length;
  const filtered = data.technologies.filter((item) => (!domainId || item.domain_id === domainId) && (!stageFilter || stageKey(item.stage) === stageFilter));
  const points = filtered.map((item) => {
    const index = stages.indexOf(stageKey(item.stage));
    const count = infoCount(item.id);
    const hash = [...String(item.id)].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 0);
    return { item, count, x: Math.max(70, Math.min(580, 70 + (Math.max(0, index) / 10) * 510 + (hash % 7 - 3) * 3)),
      y: Math.max(55, Math.min(316, 316 - Math.min(count, 10) * 25 + (Math.floor(hash / 7) % 7 - 3) * 4)),
      radius: item.watch_state === "watched" ? 12 : 9 };
  });
  const openTechnology = (id: string) => { onTechnology(id); onNavigate("产业候选池"); };
  const metrics: Array<[string, number, string]> = [
    ["观察池", watched.length, "产业候选池"],
    ["E / F 窗口", watched.filter((item) => ["E", "F"].includes(item.stage)).length, "产业候选池"],
    ["重点论证", information.length, "信息库"],
    ["催化剂", catalystCount, "催化剂监控"],
  ];
  return <div className="v2-overview">
    <div className="stats">{metrics.map(([label, count, target]) => <div className="stat" key={label}><span>{label}</span>
      <button type="button" className="stat-value" onClick={() => onNavigate(target)}><strong>{count}<small>{label === "催化剂" ? "条" : "项"}</small></strong></button></div>)}</div>
    <div className="overview-grid">
      <section className="panel global-radar-panel"><div className="panel-title"><div><h2>全局技术雷达</h2><p>横轴：生命周期 A–K · 纵轴：已关注方向的重点论证资料数 · 气泡：观察状态</p></div><span>{points.length} 项技术</span></div>
        <div className="radar-toolbar"><div className="radar-filters"><select aria-label="雷达领域筛选" value={domainId} onChange={(event) => setDomainId(event.target.value)}><option value="">全部领域</option>{data.domains.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select>
          <select aria-label="雷达阶段筛选" value={stageFilter} onChange={(event) => setStageFilter(event.target.value)}><option value="">全部阶段</option><option value="?">待判断</option>{stages.map((item) => <option key={item}>{item}</option>)}</select></div></div>
        <div className="radar-canvas"><svg className="radar-svg" viewBox="0 0 640 390" role="img" aria-label="产业方向生命周期与重点论证资料数分布">
          <rect className="radar-plot-bg" x="58" y="27" width="532" height="311" rx="8" />
          {[70,172,274,376,478,580].map((x) => <line key={x} className="radar-grid-line" x1={x} x2={x} y1="36" y2="330" />)}
          {[66,141,216,291].map((y) => <line key={y} className="radar-grid-line" x1="64" x2="586" y1={y} y2={y} />)}
          <text className="radar-zone-label" x="82" y="52">重点信息多 · 早期研究</text><text className="radar-zone-label" x="400" y="52">重点信息多 · 规模应用</text>
          <text className="radar-axis-label" x="64" y="365">A · 早期</text><text className="radar-axis-label" x="510" y="365">K · 后期</text>
          {points.map(({item,x,y,radius,count}) => <g key={item.id} className="radar-bubble" role="button" tabIndex={0} aria-label={`${item.name}，${item.stage || "待判断"}阶段，重点论证${count}项，查看产业方向`}
            onClick={() => openTechnology(item.id)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openTechnology(item.id); } }}>
            <circle cx={x} cy={y} r={radius + 5} fill="transparent" /><circle cx={x} cy={y} r={radius} fill={item.watch_state === "watched" ? "#287d65" : "#9caaa4"} /><text x={x} y={y} textAnchor="middle" dominantBaseline="central">{stageKey(item.stage)}</text><title>{item.name} · {count} 项重点论证</title></g>)}</svg>
          {!points.length && <p className="radar-empty">当前筛选下没有产业方向。</p>}</div>
        <p className="v2-overview-note">v2 尚无 v1 的市场空间评分；纵轴改用当前已关注方向的可追溯重点资料数，未关注方向显示在底部。</p>
      </section>
      <section className="panel"><div className="panel-title"><h2>关注技术窗口</h2><span>已关注 {watched.length} 项 · 论证资料 Top 5</span></div>
        {topWatched.map((item) => <button type="button" className="opportunity" key={item.id} onClick={() => openTechnology(item.id)}><span className={`rank stage-${item.stage || "unknown"}`}>{item.stage || "?"}</span><div><h3>{item.name}</h3><p>{(() => { try { return JSON.parse(item.candidate_outlook_json || "{}").nextGate?.criterion || "等待下一阶段可核验进展"; } catch { return "等待下一阶段可核验进展"; } })()}</p></div><strong>{infoCount(item.id)}<small>项资料</small></strong></button>)}
        {!topWatched.length && <p className="empty">尚未关注产业方向，请在产业候选池选择观察。</p>}</section>
    </div>
    <section className="panel"><div className="panel-title"><div><h2>A–K 技术生命周期</h2><p>当前产业方向的最新阶段判断</p></div><span>{data.technologies.length} 项产业方向</span></div>
      <div className="stage-grid">{["?", ...stages].map((stage, index) => <div className={`stage-card ${["E", "F"].includes(stage) ? "highlight" : ""}`} key={stage}><strong>{stage}</strong><h3>{stage === "?" ? "待判断" : stageNames[index - 1]}</h3>
        {data.technologies.filter((item) => stageKey(item.stage) === stage).map((item) => <button type="button" key={item.id} onClick={() => openTechnology(item.id)}>{item.name} ↗</button>)}</div>)}</div></section>
    <div className="overview-news-grid"><section className="panel industry-news"><div className="panel-title"><div><h2>产业链新闻 Top 10</h2><p>观察池产业方向的最新重点信息</p></div><button type="button" className="text-button" onClick={() => onNavigate("信息库")}>查看全部 ↗</button></div>
      {information.slice(0, 10).map((item) => <article className="news-item" key={item.id}><div className="news-main"><div className="news-meta"><strong>{nameById.get(item.technology_id) || "未知产业"}</strong><span>{item.source_type || item.source_kind || "公开资料"}</span><time>{informationDateLabel(item.information_date)}</time></div><h3>{validUrl(item.url) ? <a href={validUrl(item.url)} target="_blank" rel="noopener noreferrer">{item.title} ↗</a> : item.title}</h3></div><span className="news-kind">{item.stage_impact || "重点论证"}</span></article>)}
      {!information.length && <p className="empty">观察产业方向后，重要论证信息会显示在这里。</p>}</section>
      <section className="panel overview-alerts"><div className="panel-title"><div><h2>未读监控消息 Top 10</h2><p>催化剂监控与退出再评估 · 共 {alerts.length} 条未读</p></div></div>
        {alerts.slice(0, 10).map((item) => <button type="button" className="overview-alert-item" key={item.id} onClick={() => onNavigate(item.kind === "catalyst" ? "催化剂监控" : "退出与再评估")}><span className="overview-alert-meta"><strong>{item.kind === "catalyst" ? "催化剂" : "退出与再评估"}</strong><span>{nameById.get(item.technology_id) || item.technology_name || "未知产业"}</span><time>{informationDateLabel(item.information_date)}</time></span><strong className="overview-alert-title">{item.title}</strong></button>)}
        {!alerts.length && <p className="empty">当前没有未读的催化剂或退出再评估消息。</p>}</section></div>
  </div>;
}
