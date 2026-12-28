"use client";
import { useEffect, useMemo, useState } from "react";
import type { HeatPeriod } from "@/lib/v2/market-treemap";
import { classifyRotation, type FlowPeriod, type RotationState } from "@/lib/v2/rotation-state";
import { loadHeatTrend } from "./heat-data";
import { flowCoverage, flowEndDates, flowDisplayTotals } from "@/lib/v2/heat-chart-values";

type Stock = { code: string; name: string; turnover: number | null };
type Day = { date: string; close: number | null; netFlow: number | null; turnover: number | null };
const periods: [HeatPeriod,string][] = [["day","日"],["week","周"],["month","月"],["quarter","季"],["year","年"]];
const states: RotationState[] = ["持续流入","加速流入","反转回流","资金退潮","震荡/弱势"];
function bucket(date: string, period: HeatPeriod) {
  const day = new Date(`${date}T00:00:00Z`);
  if (period === "day") return date;
  if (period === "year") return date.slice(0,4);
  if (period === "month") return date.slice(0,7);
  if (period === "quarter") return `${date.slice(0,4)} Q${Math.floor(day.getUTCMonth()/3)+1}`;
  day.setUTCDate(day.getUTCDate()-(day.getUTCDay()+6)%7);
  return day.toISOString().slice(0,10);
}

export function StockRotationMatrix({items,period,onPeriodChange,onSelect,refresh=0}:{items:Stock[];period:HeatPeriod;onPeriodChange:(value:HeatPeriod)=>void;onSelect:(item:Stock)=>void;refresh?:number}) {
  const [filter,setFilter] = useState<RotationState|null>(null);
  const [history,setHistory] = useState<Record<string,Day[]>>({});
  const [loading,setLoading] = useState(false),[error,setError] = useState("");
  const candidates = useMemo(()=>[...items].sort((a,b)=>(b.turnover||0)-(a.turnover||0)).slice(0,40),[items]);
  const key = candidates.map(item=>item.code).join(",");
  useEffect(()=>{if(!key){setHistory({});setLoading(false);setError("");return;}const controller=new AbortController();let cursor=0,failed=0;const next:Record<string,Day[]>={};setLoading(true);setError("");
    void Promise.all(Array.from({length:Math.min(6,candidates.length)},async()=>{while(cursor<candidates.length&&!controller.signal.aborted){const item=candidates[cursor++];try{const body=await loadHeatTrend("stock",item.code,refresh);next[item.code]=body.points||[];}catch{if(!controller.signal.aborted)failed++;}}})).then(()=>{if(controller.signal.aborted)return;setHistory(next);if(failed)setError(`${failed} 只股票的历史资金数据未取得`);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return()=>controller.abort();},[key,refresh]);
  const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const cutoff=bucket(today,period);
  const rows=useMemo(()=>candidates.map(item=>{const periods=new Map<string,FlowPeriod>();for(const point of history[item.code]||[]){const label=bucket(point.date,period);const row=periods.get(label)||{key:label,netFlow:0,turnover:0,days:0,complete:true};row.days++;if(point.netFlow===null||point.turnover===null||point.close===null)row.complete=false;else{row.netFlow+=point.netFlow;row.turnover+=point.turnover;}periods.set(label,row);}const entries=[...periods.values()].sort((a,b)=>a.key.localeCompare(b.key));return {item,days:flowCoverage(history[item.code]||[],date=>bucket(date,period)),dates:flowEndDates(history[item.code]||[],date=>bucket(date,period)),totals:flowDisplayTotals(history[item.code]||[],date=>bucket(date,period)),result:classifyRotation(entries.filter(row=>row.key<cutoff),period)};}),[candidates,history,period,cutoff]);
  const filtered=filter?rows.filter(row=>row.result.state===filter):rows;
  const shown=filtered;
  const coverage=useMemo(()=>flowCoverage(rows.flatMap(row=>history[row.item.code]||[]),date=>bucket(date,period)),[rows,history,period]);
 const columnDates=new Map<string,string>();
 for(const row of rows){
   for(const [key,date] of row.dates){
     if(date>(columnDates.get(key)??""))columnDates.set(key,date);
   }
 }
  const buckets=[...new Set(shown.flatMap(row=>[...row.totals.keys()]))].sort().slice(-8);
  const values=shown.flatMap(row=>[...row.totals.values()].map(Math.abs)).filter(value=>value>0).sort((a,b)=>a-b);
  const reference=values[Math.floor(values.length*.85)]||1;
  return <article className="market-heat-panel market-rotation-panel stock-rotation-panel"><header><h3>个股资金轮动矩阵</h3></header>
    <div className="market-matrix-period"><div className="market-heat-choice" role="group" aria-label="个股资金周期">{periods.map(([value,name])=><button type="button" key={value} aria-pressed={period===value} onClick={()=>onPeriodChange(value)}>{name}</button>)}</div></div>
    <div className="market-matrix-filters"><button type="button" aria-pressed={filter===null} onClick={()=>setFilter(null)}>全部</button>{states.map(state=><button type="button" key={state} aria-pressed={filter===state} onClick={()=>setFilter(state)}>{state}</button>)}</div>
    {!loading&&shown.some(row=>buckets.some(key=>row.days.has(key)&&row.days.get(key)?.size!==coverage.get(key)?.size))&&<small>虚线框表示部分交易日缺少资金数据，悬停可查看覆盖天数。</small>}{loading?<p className="market-matrix-loading">正在获取个股资金数据…</p>:<div className="market-rotation-grid" style={{gridTemplateColumns:`108px repeat(${buckets.length||8},minmax(0,1fr))`}}><span>股票 / 周期</span>{buckets.map(label=><span key={label}>{columnDates.get(label)}{label===cutoff?" · 本期":""}</span>)}{shown.map(({item,days,dates,totals,result})=><div className="market-rotation-row" key={item.code} style={{gridColumn:`1 / span ${buckets.length+1}`,gridTemplateColumns:`108px repeat(${buckets.length},minmax(0,1fr))`}}><button type="button" title={`${item.name} · ${result.state||result.reason}`} onClick={()=>onSelect(item)}>{item.name}</button>{buckets.map(label=>{const value=totals.get(label),strength=value===undefined?0:Math.min(1,Math.abs(value)/reference);const count=days.get(label)?.size??0;
 const expected=coverage.get(label)?.size??0;
 return <span key={label} title={value===undefined?"暂无数据":`${value>0?"流入":value<0?"流出":"净额"} ${(value/1e8).toFixed(2)} 亿元 · 有数据 ${count}/${expected} 个交易日 · 截至 ${dates.get(label)}${label===cutoff?" · 本期已有数据":""}`} style={{outline:count>0&&count<expected?"2px dashed #915900":undefined,outlineOffset:-2,background:value===undefined?"#dce4e0":value>=0?strength<.34?"#d76469":strength<.67?"#e9484d":"#b91c22":strength<.34?"#69bc8d":strength<.67?"#2fa96c":"#167a51"}}/>;})}</div>)}</div>}
    {!loading&&!shown.length&&<p className="empty">当前范围暂无符合条件的个股。</p>}{error&&<p role="status">{error}</p>}
  </article>;
}
