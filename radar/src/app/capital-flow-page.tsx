"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { HeatMetric, HeatPeriod } from "@/lib/v2/market-treemap";
import "./market-treemap.css";

type Kind="industry"|"stock";
type Area="float"|"turnover"|"equal";
type Item={code:string;name:string;group:string;value:number;change:number|null;netFlow:number|null;turnover:number|null;marketCap:number|null;floatCap:number|null};
type Result={items:Item[];total:number;failed:number;errorPreview:string[];fetchedAt:string;start:string;end:string};
const periods:[HeatPeriod,string][]=[["day","日"],["week","周"],["month","月"],["quarter","季"],["year","年"]];
const metrics:[HeatMetric,string][]=[["change","涨跌幅"],["inflow","资金流入"],["outflow","资金流出"]];
const money=(n:number|null)=>n===null?"暂无数据":`${(n/1e8).toFixed(2)} 亿元`;
const label=(x:Item,m:HeatMetric)=>m==="change"?(x.change===null?"暂无数据":`${x.change>0?"+":""}${x.change.toFixed(2)}%`):money(x.value);
function useHeat(kind:Kind,period:HeatPeriod,metric:HeatMetric,refresh:number,sector="",top=120,category="industry"){
 const [data,setData]=useState<Result|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState("");
 useEffect(()=>{const c=new AbortController();setLoading(true);setError("");setData(null);const q=new URLSearchParams({kind,period,metric,refresh:String(refresh),top:String(top),category});if(sector)q.set("sector",sector);
 fetch(`/api/v2/market-treemap?${q}`,{cache:"no-store",signal:c.signal}).then(async r=>{const b=await r.json();if(!r.ok)throw new Error(b.error||"行情获取失败");return b as Result;}).then(setData).catch(e=>{if(!c.signal.aborted)setError(String(e));}).finally(()=>{if(!c.signal.aborted)setLoading(false);});
 return()=>c.abort();},[kind,period,metric,refresh,sector,top,category]);return {data,loading,error};
}
function HeatChart({items,kind,metric,area,onSelect}:{items:Item[];kind:Kind;metric:HeatMetric;area:Area;onSelect:(x:Item)=>void}){
 const host=useRef<HTMLDivElement>(null),select=useRef(onSelect);select.current=onSelect;
 useEffect(()=>{let dead=false,chart:import("echarts").ECharts|undefined,observer:ResizeObserver|undefined;
 void import("echarts").then(e=>{if(dead||!host.current)return;chart=e.init(host.current);
 const color=(x:Item)=>{const v=metric==="change"?x.change:x.netFlow;if(v===null)return "#87979b";if(v===0||metric!=="change"&&x.value===0)return "#a8b4b6";
 const alpha=Math.min(.95,Math.max(.5,Math.abs(metric==="change"?v:x.value)/(metric==="change"?8:5e9)));
 return (metric==="outflow"?false:metric==="inflow"?true:v>0)?`rgba(190,45,47,${alpha})`:`rgba(36,131,82,${alpha})`;};
 const leaf=(x:Item)=>({name:x.name,value:area==="equal"?1:Math.max(1,area==="turnover"?x.turnover||1:x.floatCap||x.marketCap||1),raw:x,itemStyle:{color:color(x)}});
 const groups=new Map<string,Item[]>();for(const x of items){const a=groups.get(x.group)||[];a.push(x);groups.set(x.group,a);}
 const nodes=kind==="industry"?items.map(leaf):[...groups].map(([name,rows])=>({name,children:rows.map(leaf)}));
 chart.setOption({animation:false,tooltip:{formatter:(p:unknown)=>{const x=(p as {data?:{raw?:Item}}).data?.raw;return x?`${x.name}<br/>涨跌幅：${x.change===null?"暂无数据":x.change.toFixed(2)+"%"}<br/>主力净流入：${money(x.netFlow)}`:"";}},series:[{type:"treemap",data:nodes,roam:false,nodeClick:false,breadcrumb:{show:false},label:{show:true,formatter:(p:{data:{raw?:Item};name:string})=>p.data.raw?`${p.name}\n${label(p.data.raw,metric)}`:p.name,fontSize:12,color:"#fff",fontWeight:600,overflow:"truncate"},upperLabel:{show:kind==="stock",height:22,color:"#fff"},itemStyle:{borderColor:"#fff",borderWidth:2,gapWidth:2}}]});
 chart.on("click",(p:unknown)=>{const x=(p as {data?:{raw?:Item}}).data?.raw;if(x)select.current(x);});observer=new ResizeObserver(()=>chart?.resize());observer.observe(host.current!);});
 return()=>{dead=true;observer?.disconnect();chart?.dispose();};},[items,kind,metric,area]);
 return <div ref={host} className="market-treemap-canvas" role="img" aria-label={kind==="industry"?"产业热力图":"个股热力图"}/>;
}
function Choice<T extends string>({name,options,value,onChange}:{name:string;options:readonly (readonly [T,string])[];value:T;onChange:(v:T)=>void}){return <div className="market-heat-choice" role="group" aria-label={name}>{options.map(([v,s])=><button type="button" key={v} aria-pressed={v===value} onClick={()=>onChange(v)}>{s}</button>)}</div>;}
type Trend={points:{date:string;close:number|null;netFlow:number|null}[];priceAvailable:boolean;flowAvailable:boolean};
function TrendChart({kind,code}:{kind:Kind;code:string}){
 const [data,setData]=useState<Trend|null>(null),[error,setError]=useState(""),host=useRef<HTMLDivElement>(null);
 useEffect(()=>{const c=new AbortController();setData(null);setError("");fetch(`/api/v2/market-treemap/trend?kind=${kind}&code=${code}`,{signal:c.signal}).then(async r=>{const b=await r.json();if(!r.ok)throw new Error(b.error);return b as Trend;}).then(setData).catch(e=>{if(!c.signal.aborted)setError(String(e));});return()=>c.abort();},[kind,code]);
 useEffect(()=>{if(!data||!host.current)return;let dead=false,chart:import("echarts").ECharts|undefined,observer:ResizeObserver|undefined;void import("echarts").then(e=>{if(dead||!host.current)return;chart=e.init(host.current);chart.setOption({animation:false,tooltip:{trigger:"axis"},legend:{data:["收盘价","主力净流入（亿元）"]},grid:{left:50,right:50,bottom:30,top:35},xAxis:{type:"category",data:data.points.map(x=>x.date),axisLabel:{hideOverlap:true}},yAxis:[{type:"value",scale:true},{type:"value",scale:true}],series:[{name:"收盘价",type:"line",smooth:true,data:data.points.map(x=>x.close),lineStyle:{color:"#cb4346"},itemStyle:{color:"#cb4346"}},{name:"主力净流入（亿元）",type:"bar",yAxisIndex:1,data:data.points.map(x=>x.netFlow===null?null:Number((x.netFlow/1e8).toFixed(2))),itemStyle:{color:(p:{value:number})=>p.value>=0?"#c8494d":"#3c966b"}}]});observer=new ResizeObserver(()=>chart?.resize());observer.observe(host.current!);});return()=>{dead=true;observer?.disconnect();chart?.dispose();};},[data]);
 return <article className="market-heat-trend"><h3>最近 60 个交易日 · 价格与资金趋势</h3>{error?<p role="alert">{error}</p>:data?.points.length?<><div ref={host} className="market-heat-trend-canvas"/><small>{!data.priceAvailable?"价格历史未取得。":""}{!data.flowAvailable?"资金历史未取得。":""}</small></>:<p>正在获取历史数据…</p>}</article>;
}
export function CapitalFlowPage(){
 const [metric,setMetric]=useState<HeatMetric>("change"),[industryPeriod,setIndustryPeriod]=useState<HeatPeriod>("day"),[stockPeriod,setStockPeriod]=useState<HeatPeriod>("day"),[sync,setSync]=useState(true);
 const [area,setArea]=useState<Area>("float"),[category,setCategory]=useState("industry"),[top,setTop]=useState(120),[search,setSearch]=useState(""),[sector,setSector]=useState<Item|null>(null),[stock,setStock]=useState<Item|null>(null),[refresh,setRefresh]=useState(0);
 const industry=useHeat("industry",industryPeriod,metric,refresh,"",200,category),stocks=useHeat("stock",stockPeriod,metric,refresh,sector?.code||"",top,category);
 const ii=useMemo(()=>industry.data?.items.filter(x=>x.name.toLowerCase().includes(search.toLowerCase()))||[],[industry.data,search]);
 const si=useMemo(()=>stocks.data?.items.filter(x=>x.name.toLowerCase().includes(search.toLowerCase())||x.code.includes(search))||[],[stocks.data,search]);
 const list=industry.data?.items||[],rising=list.filter(x=>(x.change||0)>0).length,incoming=list.filter(x=>(x.netFlow||0)>0).length;
 const strongest=[...list].filter(x=>x.change!==null).sort((a,b)=>(b.change||0)-(a.change||0))[0];
 const changePeriod=(p:HeatPeriod)=>{setIndustryPeriod(p);if(sync)setStockPeriod(p);};
 return <section className="panel market-treemap-page">
 <div className="panel-title"><div><h2>市场热力图 · Market Heatmap</h2><p>产业与个股双图联动，观察价格强弱和主力资金净流向。</p></div><button type="button" className="primary" onClick={()=>setRefresh(n=>n+1)}><RefreshCw size={15}/> 更新行情</button></div>
 <div className="market-heat-toolbar"><div className="market-heat-row"><span>指标</span><Choice name="指标" options={metrics} value={metric} onChange={setMetric}/><span className="market-heat-spacer"/><span>周期</span><Choice name="产业周期" options={periods} value={industryPeriod} onChange={changePeriod}/><label><input type="checkbox" checked={sync} onChange={e=>{setSync(e.target.checked);if(e.target.checked)setStockPeriod(industryPeriod);}}/> 同步</label>{!sync&&<><span>个股</span><Choice name="个股周期" options={periods} value={stockPeriod} onChange={setStockPeriod}/></>}</div>
 <div className="market-heat-row"><label>产业分类 <select value={category} onChange={e=>{setCategory(e.target.value);setSector(null);}}><option value="industry">东方财富行业板块</option><option value="concept">东方财富概念板块</option></select></label><label>矩形面积 <select value={area} onChange={e=>setArea(e.target.value as Area)}><option value="float">流通市值</option><option value="turnover">成交额</option><option value="equal">等面积</option></select></label><label>个股范围 <select value={top} onChange={e=>setTop(Number(e.target.value))}><option value={60}>前 60 只</option><option value={120}>前 120 只</option><option value={240}>前 240 只</option></select></label><input aria-label="搜索产业或股票" value={search} onChange={e=>setSearch(e.target.value)} placeholder="搜索产业或股票…"/><button type="button" onClick={()=>{setSearch("");setSector(null);setStock(null);}}>清除选择</button></div></div>
 <div className="market-heat-kpis"><div><small>上涨产业数</small><strong>{industry.data?`${rising}/${list.length}`:"—"}</strong></div><div><small>主力净流入产业数</small><strong>{industry.data?`${incoming}/${list.length}`:"—"}</strong></div><div><small>最大涨幅产业</small><strong>{strongest?`${strongest.name} ${label(strongest,"change")}`:"—"}</strong></div><div><small>本次展示股票</small><strong>{stocks.data?`${si.length} 只`:"—"}</strong></div></div>
 <div className="market-heat-grid"><article className="market-heat-panel"><header><div><h3>01 产业指数 Treemap</h3><p>{category==="industry"?"行业":"概念"}板块 · {periods.find(x=>x[0]===industryPeriod)?.[1]} · {metrics.find(x=>x[0]===metric)?.[1]}</p></div><small>{ii.length} 个板块</small></header>{industry.error&&<p role="alert">{industry.error}</p>}{industry.loading&&<p className="market-treemap-loading">正在获取产业行情…</p>}{industry.data&&ii.length>0&&<HeatChart items={ii} kind="industry" metric={metric} area={area} onSelect={x=>{setSector(x);setStock(null);}}/>}{industry.data&&ii.length===0&&<p className="empty">没有匹配的产业数据。</p>}<footer>点击产业筛选右侧个股 →</footer></article>
 <article className="market-heat-panel"><header><div><h3>02 个股 Treemap</h3><p>{sector?`${sector.name}成分股`:"全市场市值领先个股"} · {periods.find(x=>x[0]===stockPeriod)?.[1]} · {metrics.find(x=>x[0]===metric)?.[1]}</p></div>{sector&&<button type="button" onClick={()=>{setSector(null);setStock(null);}}>全市场</button>}</header>{stocks.error&&<p role="alert">{stocks.error}</p>}{stocks.loading&&<p className="market-treemap-loading">正在获取个股行情…</p>}{stocks.data&&si.length>0&&<HeatChart items={si} kind="stock" metric={metric} area={area} onSelect={setStock}/ >}{stocks.data&&si.length===0&&<p className="empty">没有匹配的个股数据。</p>}<footer>点击股票查看详情 ↓</footer></article></div>
 <div className="market-heat-detail"><article><h3>{sector?.name||"选择产业查看详情"}</h3>{sector?<><p>周期涨跌幅 <strong>{label(sector,"change")}</strong></p><p>主力净流入 <strong>{money(sector.netFlow)}</strong></p><p>成交额 <strong>{money(sector.turnover)}</strong></p></>:<p>点击左侧色块，查看产业表现与成分股。</p>}</article><article><h3>{stock?`${stock.name} · ${stock.code}`:"选择个股查看详情"}</h3>{stock?<><p>周期涨跌幅 <strong>{label(stock,"change")}</strong></p><p>主力净流入 <strong>{money(stock.netFlow)}</strong></p><p>流通市值 <strong>{money(stock.floatCap)}</strong></p><a href={`https://quote.eastmoney.com/${stock.code.startsWith("6")?"sh":"sz"}${stock.code}.html`} target="_blank" rel="noopener noreferrer">查看个股行情 ↗</a></>:<p>点击右侧色块，查看股价与资金表现。</p>}</article></div>
 {(stock||sector)&&<TrendChart kind={stock?"stock":"industry"} code={(stock||sector)!.code}/>}
 <p className="market-treemap-note">数据源：东方财富公开行情。流入、流出分别为主力净流入的正值与负值绝对值；灰色为零值，缺失项不绘图。{industry.data?.failed||stocks.data?.failed?`历史数据获取失败：产业 ${industry.data?.failed||0} 项，个股 ${stocks.data?.failed||0} 项。`:""}全市场个股按市值排序取前 {top} 只。</p>
 </section>;
}



