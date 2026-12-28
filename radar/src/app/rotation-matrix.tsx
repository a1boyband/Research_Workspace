"use client";
import { useEffect, useMemo, useState } from "react";
import type { HeatPeriod } from "@/lib/v2/market-treemap";
import { AppPagination } from "./app-pagination";
import { loadHeatTrend } from "./heat-data";
import { flowCoverage, flowEndDates, flowDisplayTotals } from "@/lib/v2/heat-chart-values";
import { classifyRotation, type FlowPeriod, type RotationState } from "@/lib/v2/rotation-state";
type Index={code:string;name:string;turnover:number|null};
type Point={date:string;netFlow:number|null;turnover:number|null;close:number|null};
type State=RotationState;
const periods:[HeatPeriod,string][]=[["day","日"],["week","周"],["month","月"],["quarter","季"],["year","年"]];
function bucket(date:string,period:HeatPeriod){const d=new Date(date+"T00:00:00Z"),y=d.getUTCFullYear();if(period==="day")return date;if(period==="year")return String(y);if(period==="month")return date.slice(0,7);if(period==="quarter")return `${y} Q${Math.floor(d.getUTCMonth()/3)+1}`;d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);return d.toISOString().slice(0,10);}
export function RotationMatrix({items,period,onPeriodChange,onSelect,refresh=0}:{items:Index[];period:HeatPeriod;onPeriodChange:(v:HeatPeriod)=>void;onSelect:(item:Index)=>void;refresh?:number}){
 const [mode,setMode]=useState<"watch"|"discover">("watch"),[filter,setFilter]=useState<State>("加速流入"),[watch,setWatch]=useState<Index[]>([]),[page,setPage]=useState(1);
 const [history,setHistory]=useState<Record<string,Point[]>>({}),[error,setError]=useState(""),[loading,setLoading]=useState(false);
 useEffect(()=>{const c=new AbortController();fetch("/api/v2/industry-indices?watched=1",{signal:c.signal}).then(r=>r.json()).then((r:{items?:{id:string;name:string}[]})=>{if(!c.signal.aborted)setWatch((r.items||[]).map(x=>({code:x.id.replace(/^90\./,""),name:x.name,turnover:null})));}).catch(()=>{if(!c.signal.aborted)setError("关注指数读取失败");});return()=>c.abort();},[]);
 const candidates=useMemo(()=>mode==="watch"?watch:[...items].sort((a,b)=>(b.turnover||0)-(a.turnover||0)).slice(0,40),[mode,watch,items]);
 const pageSize=10,watchPage=Math.min(page,Math.max(1,Math.ceil(candidates.length/pageSize)));
 const display=useMemo(()=>mode==="watch"?candidates.slice((watchPage-1)*pageSize,watchPage*pageSize):candidates,[mode,candidates,watchPage]);
 const requested=mode==="watch"?display:[...items].sort((a,b)=>(b.turnover||0)-(a.turnover||0)).slice(0,40);
 const key=requested.map(x=>x.code).join(",");
 useEffect(()=>{if(!key){setHistory({});setLoading(false);setError("");return;}const c=new AbortController();setLoading(true);setError("");let cursor=0,failed=0;const next:Record<string,Point[]>={};Promise.all(Array.from({length:Math.min(6,requested.length)},async()=>{while(cursor<requested.length&&!c.signal.aborted){const x=requested[cursor++];try{const body=await loadHeatTrend("industry",x.code,refresh,mode==="watch");next[x.code]=body.points as Point[];}catch{if(!c.signal.aborted)failed++;}}})).then(()=>{if(c.signal.aborted)return;setHistory(next);if(failed)setError(`${failed} 个产业指数历史数据未取得`);}).finally(()=>{if(!c.signal.aborted)setLoading(false);});return()=>c.abort();},[key,refresh,mode]);
 const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
 const cutoff=bucket(today,period);
 const rows=useMemo(()=>display.map(index=>{const byPeriod=new Map<string,FlowPeriod>();for(const p of history[index.code]||[]){const b=bucket(p.date,period);const row=byPeriod.get(b)||{key:b,netFlow:0,turnover:0,days:0,complete:true};row.days++;if(p.netFlow===null||p.turnover===null||p.close===null){row.complete=false;}else{row.netFlow+=p.netFlow;row.turnover+=p.turnover;}byPeriod.set(b,row);}const entries=[...byPeriod.values()].sort((a,b)=>a.key.localeCompare(b.key));const totals=flowDisplayTotals(history[index.code]||[],date=>bucket(date,period));return {index,days:flowCoverage(history[index.code]||[],date=>bucket(date,period)),dates:flowEndDates(history[index.code]||[],date=>bucket(date,period)),totals,result:classifyRotation(entries.filter(x=>x.key<cutoff),period)};}),[display,history,period,cutoff]);
 const matching=mode==="discover"?rows.filter(r=>r.result.state===filter):rows;
 const count=mode==="discover"?matching.length:candidates.length;
 const currentPage=Math.min(page,Math.max(1,Math.ceil(count/pageSize)));
 const shown=mode==="discover"?matching.slice((currentPage-1)*pageSize,currentPage*pageSize):matching;
 const coverage=useMemo(()=>flowCoverage(rows.flatMap(row=>history[row.index.code]||[]),date=>bucket(date,period)),[rows,history,period]);
 const columnDates=new Map<string,string>();
 for(const row of rows){
   for(const [key,date] of row.dates){
     if(date>(columnDates.get(key)??""))columnDates.set(key,date);
   }
 }
  const buckets=[...new Set(shown.flatMap(r=>[...r.totals.keys()]))].sort().slice(-8);
 const strengths=matching.flatMap(r=>[...r.totals.values()].map(Math.abs)).filter(v=>v>0).sort((a,b)=>a-b);
 const reference=strengths[Math.floor(strengths.length*.85)]||1;
 return <article className="market-heat-panel market-rotation-panel industry-rotation-matrix"><header><h3>产业资金轮动矩阵</h3><div className="market-matrix-mode" role="radiogroup" aria-label="矩阵范围"><label><input type="radio" name="matrixMode" checked={mode==="watch"} onChange={()=>{setMode("watch");setPage(1);}}/> 我关注</label><label><input type="radio" name="matrixMode" checked={mode==="discover"} onChange={()=>{setMode("discover");setPage(1);}}/> 动态发现</label></div></header><div className="market-matrix-period"><div className="market-heat-choice" role="group" aria-label="轮动矩阵周期">{periods.map(([v,n])=><button type="button" key={v} aria-pressed={period===v} onClick={()=>{onPeriodChange(v);setPage(1);}}>{n}</button>)}</div></div>{mode==="discover"&&<div className="market-matrix-filters">{(["持续流入","加速流入","反转回流","资金退潮","震荡/弱势"] as const).map(v=><button key={v} type="button" aria-pressed={filter===v} onClick={()=>{setFilter(v);setPage(1);}}>{v}</button>)}</div>}{!loading&&shown.some(row=>buckets.some(key=>row.days.has(key)&&row.days.get(key)?.size!==coverage.get(key)?.size))&&<small>虚线框表示部分交易日缺少资金数据，悬停可查看覆盖天数。</small>}{loading?<p className="market-matrix-loading">正在获取完整周期资金数据…</p>:<div className="market-rotation-grid" style={{gridTemplateColumns:`108px repeat(${buckets.length||8},minmax(0,1fr))`}}><span>产业 / 周期</span>{buckets.map(b=><span key={b}>{columnDates.get(b)}{b===cutoff?" · 本期":""}</span>)}{shown.map(({index,days,dates,totals,result})=><div className="market-rotation-row" key={index.code} style={{gridColumn:`1 / span ${buckets.length+1}`,gridTemplateColumns:`108px repeat(${buckets.length},minmax(0,1fr))`}}><button type="button" title={`${index.name} · ${result.state||result.detail} · ${result.reason||result.detail}`} onClick={()=>onSelect(index)}>{index.name}</button>{buckets.map(b=>{const v=totals.get(b),alpha=v===undefined?0:Math.min(1,Math.abs(v)/reference);const count=days.get(b)?.size??0;
 const expected=coverage.get(b)?.size??0;
 return <span key={b} title={v===undefined?"暂无数据":`${v>0?"流入":v<0?"流出":"净额"} ${(v/1e8).toFixed(2)} 亿元 · 有数据 ${count}/${expected} 个交易日 · 截至 ${dates.get(b)}${b===cutoff?" · 本期已有数据":""}`} style={{outline:count>0&&count<expected?"2px dashed #915900":undefined,outlineOffset:-2,background:v===undefined?"#dce4e0":v>=0?alpha<.34?"#d76469":alpha<.67?"#e9484d":"#b91c22":alpha<.34?"#69bc8d":alpha<.67?"#2fa96c":"#167a51"}}/>;})}</div>)}</div>}{!loading&&!shown.length&&<p className="empty">{mode==="watch"?"已观察的产业尚未关联产业指数。":"当前状态暂无可核对的产业。"}</p>}{error&&<p role="status">{error}</p>}{count>pageSize&&<AppPagination page={currentPage} count={count} pageSize={pageSize} onPage={setPage} disabled={loading} label={mode==="watch"?"关注产业指数分页":"动态发现分页"}/>}</article>;
}




