"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { emotionTemperature, type EmotionDay, type EmotionJob, type EmotionTemperature } from "@/lib/v2/market-emotion";
import { TableMultiSelectFilter } from "./table-multi-select-filter";
import { AppPagination } from "./app-pagination";

type SortKey = "date" | "limitUp" | "limitDown" | "failedLimit" | "chained" | "maxStreak";
const pageSize = 30;
const temperatureLabel: Record<EmotionTemperature, string> = { hot: "热点", ice: "冰点", neutral: "观察" };

export function MarketEmotionPage() {
  const [days, setDays] = useState<EmotionDay[]>([]);
  const [breadth, setBreadth] = useState<{date:string;upCount:number;downCount:number;flatCount:number;limitUpCount:number;limitDownCount:number}|null>(null);
  const [sort, setSort] = useState<SortKey>("date");
  const [descending, setDescending] = useState(true);
  const [temperatures, setTemperatures] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const [job, setJob] = useState<EmotionJob | null>(null);
  const [targetDate, setTargetDate] = useState("");
  const [current, setCurrent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const load = useCallback(async (method: "GET" | "POST" = "GET") => {
    const response = await fetch("/api/v2/market-emotion", { method, cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "数据读取失败");
    setDays(result.days);
    setBreadth(result.breadth || null);
    setJob(result.job || null);
    setTargetDate(result.targetDate || "");
    setCurrent(Boolean(result.current));
    return result;
  }, []);
  useEffect(() => {
    void load().catch(cause => setError(cause instanceof Error ? cause.message : String(cause)));
  }, [load]);
  useEffect(() => {
    if (job?.status !== "queued" && job?.status !== "running") return;
    const timer = window.setInterval(() => { void load().catch(cause => setError(cause instanceof Error ? cause.message : String(cause))); }, 2000);
    return () => window.clearInterval(timer);
  }, [job?.status, load]);
  const update = async () => {
    setSubmitting(true); setError("");
    try { await load("POST"); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setSubmitting(false); }
  };
  const sorted = useMemo(() => days.filter(day => !temperatures.length || temperatures.includes(temperatureLabel[emotionTemperature(day)]))
    .sort((a, b) => {
      const left = a[sort], right = b[sort];
      if (left == null || right == null) return left == null ? (right == null ? b.date.localeCompare(a.date) : 1) : -1;
      const result = typeof left === "string" && typeof right === "string" ? left.localeCompare(right) : Number(left) - Number(right);
      return (descending ? -result : result) || b.date.localeCompare(a.date);
    }), [days, sort, descending, temperatures]);
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const visible = sorted.slice((Math.min(page, pages) - 1) * pageSize, Math.min(page, pages) * pageSize);
  const sortBy = (key: SortKey) => { setDescending(current => sort === key ? !current : true); setSort(key); setPage(1); };
  const head = (label: string, key: SortKey) => <th aria-sort={sort === key ? (descending ? "descending" : "ascending") : "none"}><button type="button" className="app-sort-button" onClick={() => sortBy(key)}>{label} <span aria-hidden="true">{sort === key ? (descending ? "↓" : "↑") : "↕"}</span></button></th>;
  return <section className="panel app-market-emotion">
    <div className="panel-title"><div><h2>市场情绪</h2><p>按交易日记录 A 股涨跌停、炸板、连板与最高连板高度。</p></div><div className="emotion-refresh"><button type="button" className="app-update-button" disabled={submitting || job?.status === "queued" || job?.status === "running"} aria-busy={submitting || job?.status === "queued" || job?.status === "running"} onClick={() => void update()}><RefreshCw size={15} aria-hidden="true" />{submitting || job?.status === "queued" || job?.status === "running" ? "更新中" : "更新数据"}</button><small role="status">{job?.status === "error" && job.date === targetDate && !current ? `更新失败：${job.error || "请重试"}` : current ? `已获取 · 数据截至 ${days[0]?.date || targetDate}` : job?.status === "running" || job?.status === "queued" ? `正在采集 ${job.date}` : days.length ? `最近记录 ${days[0].date}` : "暂无采集记录"}</small></div></div>
    <p className="app-source-note">数据来源：{[...new Set(days.map(day => day.source))].join("、") || "暂无采集记录"}。排除 ST 和北交所。热/冰为本系统的观察标签：涨停≤30 或跌停≥涨停为冰点；涨停≥60、至少为跌停两倍、炸板不超过涨停一半且最高连板≥4 为热点；其余为观察。</p>
    {breadth&&<p className="app-source-note">腾讯自选股市场宽度 · {breadth.date} · 上涨 {breadth.upCount} 家 · 下跌 {breadth.downCount} 家 · 平盘 {breadth.flatCount} 家 · 涨停 {breadth.limitUpCount} 家 · 跌停 {breadth.limitDownCount} 家</p>}
    {error && <p role="alert" className="notice error-banner">{error}</p>}
    <div className="emotion-toolbar">共 {sorted.length} 个交易日 · 每页 {pageSize} 条</div>
    <div className="table-scroll"><table className="app-source-table"><thead><tr>{head("日期", "date")}{head("涨停", "limitUp")}{head("跌停", "limitDown")}{head("炸板", "failedLimit")}{head("连板", "chained")}{head("最高连板高度", "maxStreak")}<th><TableMultiSelectFilter label="热 / 冰" values={["热点", "冰点", "观察"]} selected={temperatures} onChange={value => {setTemperatures(value);setPage(1);}} /></th></tr></thead><tbody>{visible.map(day => <tr key={day.date}><td>{day.date}</td><td>{day.limitUp}</td><td>{day.limitDown}</td><td>{day.failedLimit}</td><td>{day.chained}</td><td>{day.maxStreak ?? "—"}</td><td><span className={`emotion-tag emotion-${emotionTemperature(day)}`}>{temperatureLabel[emotionTemperature(day)]}</span></td></tr>)}</tbody></table>{!visible.length && <p className="empty">{days.length ? "没有符合筛选条件的记录。" : "尚无采集记录。"}</p>}</div>
    <AppPagination page={page} count={sorted.length} pageSize={pageSize} onPage={setPage} label="市场情绪分页" />
    <style jsx>{`.emotion-toolbar{margin:16px 0;color:var(--app-muted)}.emotion-refresh{display:grid;justify-items:end;gap:5px}.emotion-refresh button{display:inline-flex;align-items:center;gap:7px;min-height:40px;padding:0 14px;background:#267861;border:1px solid #267861;border-radius:8px;color:#fff;font-weight:700;cursor:pointer}.emotion-refresh button:hover{background:#1d6652}.emotion-refresh button:disabled{opacity:.65;cursor:not-allowed}.emotion-refresh small{color:var(--app-muted);font-size:12px}.app-market-emotion .app-sort-button{font-size:inherit;cursor:pointer}.emotion-tag{display:inline-block;min-width:48px;text-align:center;padding:5px 10px;border:1px solid;border-radius:7px;font-weight:700}.emotion-hot{color:#783100;background:#ffd99b;border-color:#d78018}.emotion-ice{color:#083b77;background:#cde5ff;border-color:#4884c7}.emotion-neutral{color:#344b47;background:#e2ebe8;border-color:#8ba9a0}`}</style>
  </section>;
}
