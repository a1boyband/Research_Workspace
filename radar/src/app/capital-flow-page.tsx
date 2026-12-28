"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { rankHeatmapSides, type HeatMetric, type HeatPeriod } from "@/lib/v2/market-treemap";
import { RotationMatrix as RotationMatrixV2 } from "./rotation-matrix";
import { StockRotationMatrix } from "./stock-rotation-matrix";
import "./market-treemap.css";
import { loadHeatTrend, loadHeatResult } from "./heat-data";
import { formatHeatValue } from "@/lib/v2/heat-chart-values";
import { observeHeatResize } from "./heat-resize";

type Kind="industry"|"stock";
type Area="float"|"turnover"|"equal";
type Item={code:string;name:string;group:string;value:number;change:number|null;netFlow:number|null;turnover:number|null;marketCap:number|null;floatCap:number|null};
type Result={items:Item[];total:number;failed:number;errorPreview:string[];fetchedAt:string;start:string|null;end:string|null;source?:string};
const periods:[HeatPeriod,string][]=[["day","日"],["week","周"],["month","月"],["quarter","季"],["year","年"]];
const metrics:[HeatMetric,string][]=[["change","涨跌幅"],["flow","资金流入/流出"]];
const money=(n:number|null)=>n===null?"暂无数据":`${(n/1e8).toFixed(2)} 亿元`;
const label=(x:Item,m:HeatMetric)=>m==="change"?(x.change===null?"暂无数据":`${x.change>0?"+":""}${x.change.toFixed(2)}%`):`${x.value>0?"+":""}${money(x.value)}`;
function heatQuery(kind:Kind,period:HeatPeriod,metric:HeatMetric,sector:string,category:string){
 const q=new URLSearchParams({kind,period,metric,top:kind==="industry"?"200":"240",category});
 if(sector)q.set("sector",sector);
 return q;
}
function useHeat(kind:Kind,period:HeatPeriod,metric:HeatMetric,refresh:number,sector="",category="industry"){
 const [data,setData]=useState<Result|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState("");
 useEffect(()=>{const c=new AbortController();setLoading(true);setData(null);setError("");const q=heatQuery(kind,period,metric,sector,category);q.set("local","1");
 loadHeatResult<Result>(q,refresh).then(value=>{if(!c.signal.aborted)setData(value);}).catch(e=>{if(!c.signal.aborted)setError(String(e));}).finally(()=>{if(!c.signal.aborted)setLoading(false);});
 return()=>c.abort();},[kind,period,metric,refresh,sector,category]);return {data,loading,error};
}
export function HeatChart({items,kind,metric,area,onSelect,showFloatCap=false}:{items:Item[];kind:Kind;metric:HeatMetric;area:Area;onSelect:(x:Item)=>void;showFloatCap?:boolean}){
 const host=useRef<HTMLDivElement>(null),select=useRef(onSelect),instance=useRef<import("echarts").ECharts|undefined>(undefined);select.current=onSelect;
 useEffect(()=>()=>{instance.current?.dispose();instance.current=undefined;},[]);
 useEffect(()=>{let dead=false,chart:import("echarts").ECharts|undefined,stopResize:(()=>void)|undefined;
 void import("echarts").then(e=>{if(dead||!host.current)return;chart=instance.current??=e.init(host.current);
 const maxFlow=Math.max(1,...items.map(x=>Math.abs(x.netFlow||0)));
 const color=(x:Item)=>{const v=metric==="change"?x.change:x.netFlow;if(v===null)return "#555862";if(v===0)return "#414650";
 const ratio=Math.min(1,Math.abs(v)/(metric==="change"?3:maxFlow));const level=ratio<.34?0:ratio<.67?1:2;
 return v>0?["#9e4448","#cf4747","#f44336"][level]:["#365c4b","#219c54","#2fcb60"][level];};
 const weight=(x:Item)=>area==="equal"?1:Math.max(1,area==="turnover"?x.turnover||1:x.floatCap||x.marketCap||1);
 const total=items.reduce((sum,item)=>sum+weight(item),0);
 const areaOf=(x:Item)=>host.current!.clientWidth*host.current!.clientHeight*weight(x)/Math.max(total,1);
 const caption=(x:Item)=>`${x.name}\n${label(x,metric)}${showFloatCap?`\n流通市值 ${money(x.floatCap)}`:""}`;
 const leaf=(x:Item)=>({name:x.name,value:weight(x),raw:x,label:{show:areaOf(x)>1500,formatter:areaOf(x)>(showFloatCap?3400:4200)?caption(x):x.name},itemStyle:{color:color(x)}});
 const common={type:"treemap",roam:false,nodeClick:false,breadcrumb:{show:false},label:{show:true,formatter:(p:{data:{raw?:Item};name:string})=>p.data.raw?caption(p.data.raw):p.name,fontSize:12,color:"#fff",fontWeight:600,overflow:"truncate"},itemStyle:{borderColor:"#171b1e",borderWidth:1,gapWidth:1}};
 const series=[{...common,data:items.map(leaf),left:"0%",top:"0%",width:"100%",height:"100%"}];
 chart.setOption({backgroundColor:"#171b1e",animation:false,tooltip:{renderMode:"richText",confine:true,formatter:(p:unknown)=>{const x=(p as {data?:{raw?:Item}}).data?.raw;return x?`${x.name}\n涨跌幅：${x.change===null?"暂无数据":x.change.toFixed(2)+"%"}\n主力净流入：${money(x.netFlow)}`:"";}},series});
 chart.off("click");chart.on("click",(p:unknown)=>{const x=(p as {data?:{raw?:Item}}).data?.raw;if(x)select.current(x);});stopResize=observeHeatResize(host.current!,()=>{chart?.resize();chart?.setOption({series:[{data:items.map(leaf)}]});});});
 return()=>{dead=true;stopResize?.();};},[items,kind,metric,area,showFloatCap]);
 return <div ref={host} className="market-treemap-canvas" role="img" aria-label={kind==="industry"?"产业热力图":"个股热力图"}/>;
}
function Choice<T extends string>({name,options,value,onChange}:{name:string;options:readonly (readonly [T,string])[];value:T;onChange:(v:T)=>void}){return <div className="market-heat-choice" role="group" aria-label={name}>{options.map(([v,s])=><button type="button" key={v} aria-pressed={v===value} onClick={()=>onChange(v)}>{s}</button>)}</div>;}
type Trend={points:{date:string;close:number|null;netFlow:number|null}[];priceAvailable:boolean;flowAvailable:boolean;source?:string};
type MatrixPeriod=HeatPeriod;
function periodBucket(date:string,period:MatrixPeriod){const d=new Date(`${date}T00:00:00Z`),year=d.getUTCFullYear();if(period==="day")return date;if(period==="year")return String(year);if(period==="month")return `${year}-${String(d.getUTCMonth()+1).padStart(2,"0")}`;if(period==="quarter")return `${year} Q${Math.floor(d.getUTCMonth()/3)+1}`;d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);return d.toISOString().slice(0,10);}
function FlowChart({item,kind,period,onPeriodChange,refresh}:{item:Item;kind:Kind;period:HeatPeriod;onPeriodChange:(value:HeatPeriod)=>void;refresh:number}){
 const [data,setData]=useState<Trend|null>(null),[error,setError]=useState(""),host=useRef<HTMLDivElement>(null),instance=useRef<import("echarts").ECharts|undefined>(undefined);
 useEffect(()=>()=>{instance.current?.dispose();instance.current=undefined;},[]);
 useEffect(()=>{const c=new AbortController();setData(null);setError("");loadHeatTrend(kind,item.code,refresh).then(value=>{if(!c.signal.aborted)setData(value);}).catch(e=>{if(!c.signal.aborted)setError(String(e));});return()=>c.abort();},[kind,item.code,refresh]);
 const recent=useMemo(()=>{const buckets=new Map<string,{flow:number;hasFlow:boolean;close:number|null}>();
 for(const point of data?.points||[]){const key=periodBucket(point.date,period),row=buckets.get(key)||{flow:0,hasFlow:false,close:null};if(point.netFlow!==null){row.flow+=point.netFlow;row.hasFlow=true;}if(point.close!==null)row.close=point.close;buckets.set(key,row);}
 let previousClose:number|null=null;
 const endDates=new Map<string,string>();
 for(const point of data?.points||[]){
   if(point.netFlow===null && point.close===null)continue;
   const key=periodBucket(point.date,period);
   if(point.date>(endDates.get(key)??""))endDates.set(key,point.date);
 }
 const periodsWithChange=[...buckets].sort(([a],[b])=>a.localeCompare(b)).map(([key,row])=>{const change=previousClose!==null&&row.close!==null&&previousClose>0?(row.close/previousClose-1)*100:null;previousClose=row.close;return {key:endDates.get(key),flow:row.hasFlow?row.flow:null,change};});
 return periodsWithChange.filter(row=>row.key).slice(-8);},[data,period]);
 const latest=recent.at(-1),changeLabel=kind==="industry"?"产业指数涨跌幅":"股票涨跌幅";
 useEffect(()=>{if(!data||!host.current)return;let dead=false,chart:import("echarts").ECharts|undefined,stopResize:(()=>void)|undefined;void import("echarts").then(e=>{if(dead||!host.current)return;chart=instance.current??=e.init(host.current);chart.setOption({animation:false,grid:{left:65,right:58,top:42,bottom:42},tooltip:{trigger:"axis",confine:true,transitionDuration:0,enterable:false},legend:{data:["主力净流入",changeLabel],top:4,textStyle:{color:"#596e61"}},xAxis:{type:"category",data:recent.map(row=>row.key),axisLabel:{color:"#66776d",hideOverlap:true}},yAxis:[{type:"value",axisLabel:{formatter:(value:number)=>`${value}亿`},splitLine:{lineStyle:{type:"dashed",color:"#e5eae7"}}},{type:"value",axisLabel:{formatter:(value:number)=>`${value}%`},splitLine:{show:false}}],series:[{name:"主力净流入",type:"bar",barMaxWidth:54,data:recent.map(row=>row.flow===null?null:Number((row.flow/1e8).toFixed(2))),itemStyle:{color:(p:{value:number})=>p.value>=0?"#d84d4d":"#2a9c70",borderRadius:[6,6,0,0]},tooltip:{valueFormatter:(value:unknown)=>formatHeatValue(value," 亿元")}},{name:changeLabel,type:"line",yAxisIndex:1,smooth:true,connectNulls:false,data:recent.map(row=>row.change===null?null:Number(row.change.toFixed(2))),lineStyle:{color:"#e2a02f",width:2},itemStyle:{color:"#e2a02f"},tooltip:{valueFormatter:(value:unknown)=>formatHeatValue(value,"%")}}]});stopResize=observeHeatResize(host.current!,()=>chart?.resize());});return()=>{dead=true;stopResize?.();};},[data,period,changeLabel]);
 return <article className={`market-heat-panel market-rotation-panel${kind==="stock"?" stock-rotation-panel":""}`}><header><div><h3>{item.name}</h3><p>{latest?latest.key:"最近周期"} · 主力净流入{data?.source?` · ${data.source}`:""}</p></div><strong className="market-sector-flow-total" style={{color:latest?.flow!=null&&latest.flow<0?"#2a9c70":undefined}}>{latest?money(latest.flow):"—"}</strong></header><Choice name={kind==="industry"?"产业资金周期":"个股资金周期"} options={periods} value={period} onChange={onPeriodChange}/>{error&&<p role="alert">{error}</p>}<div ref={host} className="market-sector-flow-canvas" style={{display:data?.points.length?"block":"none"}}/>{data?.points.length===0&&!error&&<p className="empty">当前范围暂无历史资金或价格数据。</p>}{!data&&!error&&<p className="market-treemap-loading">正在获取历史资金数据…</p>}</article>;
}
export function CapitalFlowPage(){
 const [metric,setMetric]=useState<HeatMetric>("change"),[industryPeriod,setIndustryPeriod]=useState<HeatPeriod>("week"),[stockPeriod,setStockPeriod]=useState<HeatPeriod>("week"),[stockMatrixPeriod,setStockMatrixPeriod]=useState<HeatPeriod>("week"),[matrixPeriod,setMatrixPeriod]=useState<MatrixPeriod>("week"),[industrySide,setIndustrySide]=useState<"up"|"down">("up");
 const [area,setArea]=useState<Area>("turnover"),[category,setCategory]=useState("auto"),[top,setTop]=useState(20),[sector,setSector]=useState<Item|null>(null),[stock,setStock]=useState<Item|null>(null),[refresh,setRefresh]=useState(0);
 const [updating,setUpdating]=useState(false),[updateStatus,setUpdateStatus]=useState(""),[updateRun,setUpdateRun]=useState<{id:string;status:string;step:string;done:number;total:number;error:string|null}|null>(null);
 const updatePending=useRef(false);
 const observedRun=useRef("");
 useEffect(()=>{let active=true;const poll=async()=>{try{
  const response=await fetch("/api/v2/market-treemap/refresh",{cache:"no-store"});
  if(!response.ok)return;
  const body=await response.json() as {run:typeof updateRun};
  if(!active)return;
  const run=body.run;
  setUpdateRun(run);setUpdating(run?.status==="queued"||run?.status==="running");
  if(run&&["success","partial","error","interrupted"].includes(run.status)&&observedRun.current!==run.id){
   if(observedRun.current===`${run.id}:active`)setRefresh(Date.now());
   setUpdateStatus(run.status==="success"?"":run.step+(run.error?" · "+run.error:""));
   observedRun.current=run.id;
  }else if(run&&["queued","running"].includes(run.status))observedRun.current=`${run.id}:active`;
 }catch{}};void poll();const timer=window.setInterval(()=>void poll(),2000);
 return()=>{active=false;window.clearInterval(timer);};},[]);
 const industry=useHeat("industry",industryPeriod,metric,refresh,"",category),stocks=useHeat("stock",stockPeriod,metric,refresh,sector?.code||"",category);
 const ii=useMemo(()=>rankHeatmapSides(industry.data?.items||[],x=>x.value,top),[industry.data,top]);
 const si=useMemo(()=>rankHeatmapSides(stocks.data?.items||[],x=>x.value,top),[stocks.data,top]);
 const [industryUp,industryDown]=useMemo(()=>[ii.filter(x=>x.value>0),ii.filter(x=>x.value<0)],[ii]);
 const [stockUp,stockDown]=useMemo(()=>[si.filter(x=>x.value>0),si.filter(x=>x.value<0)],[si]);
 const changePeriod=(p:HeatPeriod)=>{setIndustryPeriod(p);setStockPeriod(p);setStockMatrixPeriod(p);setMatrixPeriod(p);};
 const changeStockPeriod=(p:HeatPeriod)=>{setStockPeriod(p);setStockMatrixPeriod(p);};
 const update=async()=>{
  if(updatePending.current)return;
  updatePending.current=true;setUpdating(true);setUpdateStatus("");
  try{
   const response=await fetch("/api/v2/market-treemap/refresh",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({industryPeriod,stockPeriod,metric,category,sector:sector?.code||""})});
   const body=await response.json() as {run:typeof updateRun;error?:string};
   if(!response.ok||!body.run)throw new Error(body.error||"热力图更新未启动");
   setUpdateRun(body.run);observedRun.current=`${body.run.id}:active`;
  }catch(error){setUpdating(false);setUpdateStatus(error instanceof Error?error.message:String(error));}
  finally{updatePending.current=false;}
 };
 const panels=[{key:"industry",kind:"industry" as const,title:"产业指数",items:industrySide==="up"?industryUp:industryDown,result:industry},{key:"stock",kind:"stock" as const,title:"个股",items:industrySide==="up"?stockUp:stockDown,result:stocks}];
 return <section className="panel market-treemap-page">
 <div className="panel-title"><div><h2>市场热力图 · Market Heatmap</h2><p>产业与个股双图联动，观察价格强弱和主力资金净流向。</p></div><button type="button" className="app-update-button" disabled={updating} aria-busy={updating} onClick={()=>void update()}><RefreshCw size={15} aria-hidden="true"/> {updating?"更新中":"更新数据"}</button></div>
 {updating&&<div className="market-heat-update-progress" role="status" aria-live="polite"><div><strong>热力图更新进度</strong><span>已完成 {updateRun?.done||0}/{updateRun?.total||2} 项 · {updateRun?.step||"正在提交更新任务"}</span></div><progress value={updateRun?.done||0} max={updateRun?.total||2} aria-label="热力图行情更新进度"/></div>}
 {updateStatus&&<p role="status">{updateStatus}</p>}
 <div className="market-heat-toolbar"><div className="market-heat-row"><span>指标</span><Choice name="指标" options={metrics} value={metric} onChange={setMetric}/><label>产业分类 <select value={category} onChange={e=>{setCategory(e.target.value);setSector(null);setStock(null);}}><option value="auto">腾讯行业板块（默认）</option><option value="tencent-industry">腾讯行业板块</option><option value="tencent-concept">腾讯概念板块</option></select></label><label>矩形面积 <select value={area} onChange={e=>setArea(e.target.value as Area)}><option value="float">流通市值</option><option value="turnover">成交额</option><option value="equal">等面积</option></select></label><label>展示数量 <select value={top} onChange={e=>setTop(Number(e.target.value))}><option value={20}>Top 20</option><option value={40}>Top 40</option><option value={60}>Top 60</option></select></label><button type="button" onClick={()=>{setSector(null);setStock(null);}}>清除选择</button></div></div>
 <div className="market-heat-grid">{panels.map(panel=><article className="market-heat-panel" data-panel={panel.key} key={panel.key}><header><div><h3>{panel.title}</h3>{panel.result.data?.source&&<p>{panel.result.data.source}</p>}{panel.kind==="stock"&&<p>{sector?`${sector.name}成分股`:"全市场个股"}</p>}</div>{panel.kind==="industry"&&<label className="market-heat-switch">{metric==="change"?"涨幅":"流入"} <input type="checkbox" role="switch" checked={industrySide==="down"} onChange={e=>setIndustrySide(e.target.checked?"down":"up")}/> {metric==="change"?"跌幅":"流出"}</label>}</header><Choice name={panel.kind==="industry"?"产业周期":"个股周期"} options={periods} value={panel.kind==="industry"?industryPeriod:stockPeriod} onChange={panel.kind==="industry"?changePeriod:changeStockPeriod}/><span className="market-heat-date-range" aria-live="polite">{panel.result.data?.start?`统计区间：${panel.result.data.start}${panel.result.data.start===panel.result.data.end?"":` 至 ${panel.result.data.end}`}`:panel.result.loading?"统计区间加载中…":"统计区间未取得"}</span>{panel.result.error&&<p role="alert">{panel.result.error}</p>}<div style={{position:"relative"}}><HeatChart items={panel.items} kind={panel.kind} metric={metric} area={area} onSelect={x=>{if(panel.kind==="industry"){setSector(current=>current?.code===x.code?null:x);setStock(null);}else setStock(current=>current?.code===x.code?null:x);}}/>{(panel.result.loading||panel.items.length===0)&&<p className="market-treemap-loading" style={{position:"absolute",inset:0,margin:0,background:"var(--app-surface)"}}>{panel.result.loading?"正在获取行情…":"当前范围暂无本机数据，可点击「更新数据」。"}</p>}</div></article>)}{!sector?<RotationMatrixV2 items={industry.data?.items||[]} refresh={refresh} period={matrixPeriod} onPeriodChange={setMatrixPeriod} onSelect={index=>setSector(current=>current?.code===index.code?null:industry.data?.items.find(item=>item.code===index.code)||{...index,group:"行业板块",value:0,change:null,netFlow:null,turnover:null,marketCap:null,floatCap:null})}/>:<FlowChart refresh={refresh} key={sector.code} item={sector} kind="industry" period={matrixPeriod} onPeriodChange={setMatrixPeriod}/>}{stock?<FlowChart refresh={refresh} key={stock.code} item={stock} kind="stock" period={stockMatrixPeriod} onPeriodChange={setStockMatrixPeriod}/>:<StockRotationMatrix items={stocks.data?.items||[]} period={stockMatrixPeriod} onPeriodChange={setStockMatrixPeriod} refresh={refresh} onSelect={item=>setStock(stocks.data?.items.find(stockItem=>stockItem.code===item.code)||null)}/> }</div>
 </section>;
}











