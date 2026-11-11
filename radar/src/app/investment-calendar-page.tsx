"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarDays, ExternalLink, RefreshCw } from "lucide-react";
import type { CalendarEvent } from "@/lib/v2/investment-calendar";
import { AppPagination } from "./app-pagination";
import "./investment-calendar.css";

type CalendarResponse = { items: CalendarEvent[]; lastSyncAt: string | null; changes: {added:number;changed:number} | null; warning: string | null; error?:string };
type Kind = "all" | CalendarEvent["kind"];
const todayInChina = () => new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const displayDate = (date:string) => `${Number(date.slice(5,7))}月${Number(date.slice(8,10))}日`;
const kindLabel:Record<CalendarEvent["kind"],string> = {event:"已安排事件",economic:"经济数据",holiday:"节假日"};
const statusLabel:Record<CalendarEvent["status"],string> = {upcoming:"待发生",today:"今日",past:"已过日期"};
const pageSize = 20;

export function InvestmentCalendarPage() {
  const [data,setData] = useState<CalendarResponse | null>(null);
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState("");
  const [month,setMonth] = useState(todayInChina().slice(0,7));
  const [selectedDate,setSelectedDate] = useState<string | null>(null);
  const [kind,setKind] = useState<Kind>("all");
  const [query,setQuery] = useState("");
  const [page,setPage] = useState(1);
  const load = useCallback(async (method:"GET"|"POST"="GET") => {
    setLoading(true);setError("");
    try {
      const response = await fetch("/api/v2/investment-calendar",{method,cache:"no-store"});
      const body = await response.json() as CalendarResponse;
      if (!response.ok) throw new Error(body.error || "投资日历读取失败");
      setData(body);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setLoading(false); }
  },[]);
  useEffect(() => { void load(); },[load]);
  const moveMonth = (offset:number) => {
    const [year,number] = month.split("-").map(Number);
    const next = new Date(Date.UTC(year,number - 1 + offset,1)).toISOString().slice(0,7);
    setMonth(next);setSelectedDate(null);setPage(1);
  };
  const monthItems = useMemo(() => (data?.items || []).filter(item => item.date.startsWith(month)),[data,month]);
  const counts = useMemo(() => {
    const result = new Map<string,number>();
    for (const item of monthItems) result.set(item.date,(result.get(item.date)||0)+1);
    return result;
  },[monthItems]);
  const visible = useMemo(() => monthItems.filter(item =>
    (!selectedDate || item.date === selectedDate) && (kind === "all" || item.kind === kind) &&
    (!query.trim() || item.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  ),[monthItems,selectedDate,kind,query]);
  const [year,number] = month.split("-").map(Number);
  const firstDay = (new Date(Date.UTC(year,number-1,1)).getUTCDay()+6)%7;
  const daysInMonth = new Date(Date.UTC(year,number,0)).getUTCDate();
  const cells = Array.from({length:firstDay+daysInMonth},(_,index) => index<firstDay?null:`${month}-${String(index-firstDay+1).padStart(2,"0")}`);
  const currentPage = Math.min(page,Math.max(1,Math.ceil(visible.length/pageSize)));
  const shown = visible.slice((currentPage-1)*pageSize,currentPage*pageSize);
  const today = todayInChina();
  return <section className="panel investment-calendar-page">
    <div className="panel-title"><div><h2>投资日历</h2><p>查看未来已知事件与经济数据；事件日期和采集时间分别记录。</p></div><button type="button" className="app-winner-refresh-button calendar-refresh" onClick={() => void load("POST")} disabled={loading}><RefreshCw size={15} aria-hidden="true" />{loading?"更新中…":"更新日历"}</button></div>
    <div className="calendar-summary"><span>来源：财联社投资日历</span><span>{data?.lastSyncAt?`最近同步：${new Date(data.lastSyncAt).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai"})}`:"尚未同步"}</span>{data?.changes&&<span>本轮新增 {data.changes.added} 条 · 变更 {data.changes.changed} 条</span>}<a href="https://www.cls.cn/investkalendar" target="_blank" rel="noopener noreferrer">查看来源 <ExternalLink size={13} /></a></div>
    {data?.warning&&<p className="calendar-notice" role="status">本轮同步未成功，当前显示已保存的日历：{data.warning}</p>}
    {error&&<p className="calendar-notice error" role="alert">{error}</p>}
    <div className="calendar-layout"><div className="calendar-board"><div className="calendar-board-head"><div><CalendarDays size={18} aria-hidden="true"/><strong>{year} 年 {number} 月</strong></div><div className="calendar-month-actions"><button type="button" onClick={() => moveMonth(-1)} aria-label="上个月">‹</button><button type="button" onClick={() => {setMonth(today.slice(0,7));setSelectedDate(null);setPage(1);}}>本月</button><button type="button" onClick={() => moveMonth(1)} aria-label="下个月">›</button></div></div><div className="calendar-weekdays">{["一","二","三","四","五","六","日"].map(day=><span key={day}>周{day}</span>)}</div><div className="calendar-days">{cells.map((date,index)=>date?<button type="button" key={date} className={`${date===today?"today ":""}${date===selectedDate?"selected":""}`} onClick={() => {setSelectedDate(current=>current===date?null:date);setPage(1);}} aria-pressed={date===selectedDate} aria-label={`${date}，${counts.get(date)||0} 条事件`}><span>{Number(date.slice(-2))}</span>{counts.has(date)&&<small>{counts.get(date)} 条</small>}</button>:<span key={`blank-${index}`} />)}</div><div className="calendar-board-foot">点选日期查看当天事件；再次点击可返回整月。</div></div>
    <div className="calendar-agenda"><div className="calendar-agenda-head"><div><h3>{selectedDate?`${displayDate(selectedDate)}的事件`:`${number} 月事件`}</h3><p>{visible.length} 条 · {data?.items.length||0} 条已归档</p></div>{selectedDate&&<button type="button" onClick={() => {setSelectedDate(null);setPage(1);}}>查看整月</button>}</div><div className="calendar-filters"><div role="group" aria-label="事件类型">{([ ["all","全部"],["event","已安排事件"],["economic","经济数据"],["holiday","节假日"] ] as const).map(([value,label])=><button type="button" key={value} aria-pressed={kind===value} onClick={() => {setKind(value);setPage(1);}}>{label}</button>)}</div><input value={query} onChange={event=>{setQuery(event.target.value);setPage(1);}} aria-label="搜索日历事件" placeholder="搜索事件标题" /></div><div className="calendar-event-list">{shown.map(item=><article className="calendar-event" key={item.id}><div className="calendar-event-date"><strong>{displayDate(item.date)}</strong><span>{item.time||"全天"}</span></div><div className="calendar-event-body"><div className="calendar-event-tags"><span>{kindLabel[item.kind]}</span><span className={`calendar-status ${item.status}`}>{statusLabel[item.status]}</span>{item.changedAt&&<span className="calendar-changed">日程有更新</span>}{item.importance&&<span>重要度 {item.importance}/5</span>}</div><h4>{item.title}</h4><p>{item.country&&`${item.country} · `}首次发现 {new Date(item.firstSeenAt).toLocaleDateString("zh-CN",{timeZone:"Asia/Shanghai"})}{item.changedAt&&` · 最近变更 ${new Date(item.changedAt).toLocaleDateString("zh-CN",{timeZone:"Asia/Shanghai"})}`}</p></div></article>)}{!shown.length&&<div className="calendar-empty">{loading?"正在读取投资日历…":!data?.items.length?"暂未取得日历事件，请更新后重试。":"该月份或筛选条件下没有已收录事件。"}</div>}</div><AppPagination page={currentPage} count={visible.length} pageSize={pageSize} onPage={setPage} label="投资日历分页" /></div></div>
    <p className="calendar-source-note">日程由来源滚动更新；未出现在本轮接口中的事件不会自动标为取消。活动是否如期举行，请以主办方公告为准。</p>
  </section>;
}
