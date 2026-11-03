"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MarketNote } from "@/lib/v2/market-journal";
import { normalizeIndexBars, parseIndexCsv, type IndexBar } from "@/lib/v2/market-index";
import "./market-journal-page.css";
import { MarketJournalChart } from "./market-journal-chart";

const kinds = ["随笔", "领涨观察", "行情异动", "重要消息", "买入", "卖出"];
const isTradeKind=(value:string)=>value==="买入"||value==="卖出";
const tradeTitle=(kind:string,stock:string,shares:string)=>[kind,stock.trim(),shares?`${shares}股`:""].filter(Boolean).join(" ");
const validStockText=(value:string)=>Array.from(value).length<=5||/^\d{6}$/.test(value);
type IndexCode="000001.SH"|"399006.SZ";
const indexNames:Record<IndexCode,string>={"000001.SH":"上证指数","399006.SZ":"创业板指"};
type IndexData={bars:IndexBar[];source:string};
const emptyBars:IndexBar[]=[];
const today = () => { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; };
const numberOf = (date:string) => Date.parse(`${date}T00:00:00Z`)/86400000;
const fromNumber = (n:number) => new Date(n*86400000).toISOString().slice(0,10);
const shift = (date:string,n:number) => fromNumber(numberOf(date)+n);
const request = async (method:string,body?:unknown) => {
  const response=await fetch("/api/v2/market-journal",{method,headers:body?{"Content-Type":"application/json"}:undefined,body:body?JSON.stringify(body):undefined,cache:"no-store"});
  const result=await response.json();
  if(!response.ok) throw new Error(result.error||"操作失败");
  return result;
};

export function MarketJournalPage({watchedIndustries}:{watchedIndustries:{id:string;name:string}[]}) {
  const [notes,setNotes]=useState<MarketNote[]>([]);
  const [selected,setSelected]=useState(today);
  const [anchor,setAnchor]=useState(today);
  const [editing,setEditing]=useState("");
  const [popupOpen,setPopupOpen]=useState(false);
  const [composing,setComposing]=useState(false);
  const chartWrap=useRef<HTMLDivElement>(null);
  const popupRef=useRef<HTMLElement>(null);
  const dragStart=useRef<{pointerId:number;clientX:number;clientY:number;left:number;top:number}|null>(null);
  const [popupPosition,setPopupPosition]=useState<{left:number;top:number}|null>(null);
  const [kind,setKind]=useState("随笔");
  const [cycle,setCycle]=useState("");
  const [title,setTitle]=useState("");
  const [price,setPrice]=useState("");
  const [shares,setShares]=useState("");
  const [autoTitle,setAutoTitle]=useState(false);
  const [content,setContent]=useState("");
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [loading,setLoading]=useState(true);
  const [indexCode,setIndexCode]=useState<IndexCode>("000001.SH");
  const [indexData,setIndexData]=useState<Partial<Record<IndexCode,IndexData>>>({});
  const bars=indexData[indexCode]?.bars||emptyBars;
  const indexSource=indexData[indexCode]?.source||"";
  const [showIndex,setShowIndex]=useState(true);
  const [showNotes,setShowNotes]=useState(true);
  const [chartMode,setChartMode]=useState<"line"|"candle">("candle");
  const [ma,setMa]=useState<number[]>([5,10,20,30,60]);
  const [indexBusy,setIndexBusy]=useState(false);
  const [indexMessage,setIndexMessage]=useState("");
  useEffect(()=>{const restored:Partial<Record<IndexCode,IndexData>>={};for(const code of ["000001.SH","399006.SZ"] as const){try{const key=`radar-market-index-v2:${code}`;const saved=JSON.parse(localStorage.getItem(key)|| (code==="000001.SH"?localStorage.getItem("radar-market-index-v1"):null)||"null");if(saved?.source&&Array.isArray(saved.bars)){const next=normalizeIndexBars(saved.bars);if(next.length)restored[code]={bars:next,source:saved.source};}}catch{}}setIndexData(restored);void fetchIndices(["000001.SH","399006.SZ"]);},[]);
  const setIndex=(next:IndexBar[],source:string,code:IndexCode)=>{setIndexData(current=>({...current,[code]:{bars:next,source}}));setShowIndex(true);try{localStorage.setItem(`radar-market-index-v2:${code}`,JSON.stringify({bars:next,source}));}catch{setIndexMessage("行情已载入，但浏览器存储空间不足，刷新后需重新载入。");}};
  const fetchIndices=async(codes:IndexCode[])=>{setIndexBusy(true);setIndexMessage("");const start="2021-01-01",end=today();const results=await Promise.allSettled(codes.map(async code=>{const response=await fetch(`/api/v2/market-index?code=${code}&start=${start}&end=${end}`,{cache:"no-store"});const data=await response.json();if(!response.ok)throw new Error(data.error||"获取失败");if(!Array.isArray(data.bars)||!data.bars.length)throw new Error("所选区间没有行情数据");return {code,bars:data.bars as IndexBar[],source:String(data.source)};}));const errors:string[]=[];results.forEach((result,i)=>{if(result.status==="fulfilled")setIndex(result.value.bars,`${result.value.source} · ${result.value.code}`,result.value.code);else errors.push(`${indexNames[codes[i]]}：${result.reason instanceof Error?result.reason.message:String(result.reason)}`);});setIndexMessage(errors.join("；"));setIndexBusy(false);};
  const switchIndex=(code:IndexCode)=>{setIndexCode(code);setIndexMessage("");if(!indexData[code]?.bars.some(bar=>bar.volume!==null)&&!indexBusy)void fetchIndices([code]);};
  const importCsv=async(file:File|undefined)=>{if(!file)return;try{const next=parseIndexCsv(await file.text());setIndex(next,`CSV · ${file.name}`,indexCode);setAnchor(next.at(-1)!.date);setSelected(next.at(-1)!.date);setChartMode("line");setIndexMessage("");}catch(error){setIndexMessage(error instanceof Error?error.message:String(error));}};
  const refresh=useCallback(async()=>{try{const result=await request("GET");setNotes(result.items);}catch(error){setMessage(error instanceof Error?error.message:String(error));}finally{setLoading(false);}},[]);
  useEffect(()=>{void refresh();},[refresh]);
  const clear=()=>{setEditing("");setKind("随笔");setCycle("");setTitle("");setPrice("");setShares("");setAutoTitle(false);setContent("");};
  const select=(date:string)=>{if(popupOpen&&date===selected)return;if(popupOpen&&composing&&(title||cycle||content||price||shares)){setMessage("请先保存或关闭当前手记，再切换日期。");return;}setSelected(date);setAnchor(date);clear();setComposing(!notes.some(note=>note.date===date));setMessage("");setPopupOpen(true);};
  const edit=(note:MarketNote)=>{setSelected(note.date);setAnchor(note.date);setEditing(note.id);setKind(note.kind);setCycle(note.cycle);setTitle(note.title);setPrice(note.price===null?"":String(note.price));setShares(note.shares===null?"":String(note.shares));setAutoTitle(isTradeKind(note.kind)&&note.title===tradeTitle(note.kind,note.cycle,note.shares===null?"":String(note.shares)));setContent(note.content);setComposing(true);setMessage("");setPopupOpen(true);};
  const startDrag=(event:React.PointerEvent<HTMLHeadingElement>)=>{if(event.button!==0||!popupRef.current||!chartWrap.current)return;const popup=popupRef.current.getBoundingClientRect();const wrap=chartWrap.current.getBoundingClientRect();dragStart.current={pointerId:event.pointerId,clientX:event.clientX,clientY:event.clientY,left:popup.left-wrap.left,top:popup.top-wrap.top};event.currentTarget.setPointerCapture(event.pointerId);event.preventDefault();};
  const moveDrag=(event:React.PointerEvent<HTMLHeadingElement>)=>{const start=dragStart.current;if(!start||start.pointerId!==event.pointerId||!popupRef.current||!chartWrap.current)return;const popup=popupRef.current.getBoundingClientRect();const wrap=chartWrap.current.getBoundingClientRect();const left=start.left+event.clientX-start.clientX;const top=start.top+event.clientY-start.clientY;setPopupPosition({left:Math.max(12-wrap.left,Math.min(left,window.innerWidth-popup.width-12-wrap.left)),top:Math.max(12-wrap.top,Math.min(top,window.innerHeight-popup.height-12-wrap.top))});};
  const stopDrag=(event:React.PointerEvent<HTMLHeadingElement>)=>{if(dragStart.current?.pointerId===event.pointerId)dragStart.current=null;if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);};
  const dayNotes=notes.filter(n=>n.date===selected);
  const previousIndustry=notes.find(note=>note.id===editing&&!isTradeKind(note.kind))?.cycle;
  const unavailableIndustry=previousIndustry&&cycle===previousIndustry&&!watchedIndustries.some(industry=>industry.name===cycle);
  const save=async(event:React.FormEvent)=>{event.preventDefault();setBusy(true);setMessage("");try{await request("POST",{id:editing||undefined,date:selected,kind,cycle,title:isTradeKind(kind)&&autoTitle?tradeTitle(kind,cycle,shares):title,content,price:isTradeKind(kind)?Number(price):null,shares:isTradeKind(kind)?Number(shares):null});await refresh();clear();setComposing(false);setMessage("记录已保存");}catch(error){setMessage(error instanceof Error?error.message:String(error));}finally{setBusy(false);}};
  const remove=async()=>{if(!editing||!window.confirm("确认删除这条记录？"))return;setBusy(true);try{await request("DELETE",{id:editing});await refresh();clear();setMessage("记录已删除");}catch(error){setMessage(error instanceof Error?error.message:String(error));}finally{setBusy(false);}};
  return <section className="panel market-journal">
    <div className="panel-title"><div><h2>行情手记 · {indexNames[indexCode]}</h2></div><span>{notes.length} 条记录</span></div>
    <div className="journal-tools"><strong>{indexNames[indexCode]} {indexCode} · 2021-01-01 至今</strong><label>查找日期 <input type="date" min="2021-01-01" max={today()} value={selected} onChange={e=>e.target.value&&select(e.target.value)}/></label><button type="button" onClick={()=>select(today())}>今天</button></div>
    <div className="journal-index-tools"><div className="journal-index-switch" role="group" aria-label="选择指数">{(["000001.SH","399006.SZ"] as const).map(code=><button type="button" key={code} className={indexCode===code?"active":""} aria-pressed={indexCode===code} onClick={()=>switchIndex(code)}>{indexNames[code]}</button>)}</div><label><input type="checkbox" checked={showIndex} onChange={e=>setShowIndex(e.target.checked)}/> 显示指数</label><button className={chartMode==="line"?"active":""} onClick={()=>setChartMode("line")}>收盘曲线</button><button className={chartMode==="candle"?"active":""} disabled={!bars.length||bars.some(b=>b.open===null||b.high===null||b.low===null)} title="日K需要完整的开盘、最高、最低和收盘数据" onClick={()=>setChartMode("candle")}>日K</button><button type="button" className={showNotes?"active":""} aria-pressed={showNotes} onClick={()=>setShowNotes(value=>!value)}>手记</button><button onClick={()=>void fetchIndices(["000001.SH","399006.SZ"])} disabled={indexBusy}>{indexBusy?"获取中…":"获取真实日线"}</button><label className="journal-file">导入日线 CSV<input type="file" accept=".csv,text/csv" onChange={e=>{void importCsv(e.target.files?.[0]);e.target.value="";}}/></label><span>{indexSource||"暂无行情数据"}</span></div>
    <div className="journal-ma-tools" aria-label="均线显示">{[5,10,20,30,60].map(period=><label key={period}><input type="checkbox" checked={ma.includes(period)} onChange={e=>setMa(current=>e.target.checked?[...current,period].sort((a,b)=>a-b):current.filter(item=>item!==period))}/>MA{period}</label>)}</div>
    {indexMessage&&<p className="journal-index-message" role="status">{indexMessage}</p>}
    <div className="journal-layout journal-chart-wrap" ref={chartWrap}>{showIndex?<MarketJournalChart bars={bars} notes={notes} showNotes={showNotes} mode={chartMode} showIndex={showIndex} ma={ma} selected={selected} onSelect={date=>select(date)}/>:<div className="journal-notes-only">{showNotes?(notes.length?notes.slice().reverse().map(note=><button key={note.id} onClick={()=>edit(note)}><small>{note.date} · {note.kind}</small><strong>{note.title||"随手记"}</strong><span>{note.content}</span></button>):<p>还没有笔记。</p>):null}</div>}
    {popupOpen&&<aside ref={popupRef} className="journal-editor journal-popup" style={popupPosition?{left:popupPosition.left,top:popupPosition.top,right:"auto"}:undefined} onClick={e=>e.stopPropagation()}>
      <button type="button" className="journal-popup-close" onClick={()=>setPopupOpen(false)} aria-label="关闭手记窗口">×</button>
      <h3 className="journal-popup-drag-handle" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={stopDrag} onPointerCancel={stopDrag} onLostPointerCapture={()=>{dragStart.current=null;}} title="拖动手记窗口">{selected} 的手记</h3>
      <div className="journal-selected-index"><strong>{indexNames[indexCode]} · {selected}</strong><span>{bars.find(b=>b.date===selected)?.close.toLocaleString("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:2})||"当日无行情数据"}</span></div>
      {message&&<p role="status">{message}</p>}
      {loading?<p>加载中…</p>:dayNotes.length?<div className="journal-day-notes">{dayNotes.map(n=><button className="journal-list-item" key={n.id} onClick={()=>edit(n)}><strong>{n.title||"随手记"}</strong><small>{n.kind}{n.cycle?` · ${n.cycle}`:""}{isTradeKind(n.kind)&&n.price!==null&&n.shares!==null?` · ${n.price}元 × ${n.shares}股`:""}</small><span>{n.content}</span></button>)}</div>:<p>当天还没有记录。</p>}
      {!composing?<button type="button" className="journal-compose-button" onClick={()=>{clear();setComposing(true);}}>新增手记</button>:<>
        <div className="journal-compose-heading"><h4>{editing?"编辑记录":"写一条记录"}</h4>{dayNotes.length>0&&<button type="button" onClick={()=>{clear();setComposing(false);}}>收起</button>}</div>
        <form className="journal-note-form" onSubmit={save}>
          <label className="journal-form-full">标题（选填）<input value={isTradeKind(kind)&&autoTitle?tradeTitle(kind,cycle,shares):title} onChange={e=>{setAutoTitle(false);setTitle(e.target.value);}} maxLength={80}/></label>
          <label>类型<select value={kind} onChange={e=>{const next=e.target.value;if(isTradeKind(next)!==isTradeKind(kind))setCycle("");setKind(next);if(isTradeKind(next))setAutoTitle(true);else {setAutoTitle(false);setTitle("");}}}>{kinds.map(k=><option key={k}>{k}</option>)}</select></label>
          <label>日期<input type="date" value={selected} onChange={e=>{if(e.target.value){setSelected(e.target.value);setAnchor(e.target.value);}}} required /></label>
          {isTradeKind(kind)?<div className="journal-trade-fields"><label>股票<input value={cycle} onChange={e=>{if(validStockText(e.target.value))setCycle(e.target.value);}} maxLength={6} placeholder="名称或代码" title="股票名称最多 5 个字，股票代码可输入 6 位" required /></label><label>价格（元）<input type="number" min="0.0001" max="99999" step="any" inputMode="decimal" value={price} onChange={e=>setPrice(e.target.value)} required /></label><label>多少股<input type="number" min="1" step="1" inputMode="numeric" value={shares} onChange={e=>setShares(e.target.value)} required /></label></div>:<label className="journal-form-full">产业<select value={cycle} onChange={e=>setCycle(e.target.value)}><option value="">不关联产业</option>{watchedIndustries.map(industry=><option key={industry.id} value={industry.name}>{industry.name}</option>)}{unavailableIndustry&&<option value={cycle}>{cycle}（已取消关注）</option>}</select></label>}
          <label className="journal-form-full">碎碎念<textarea value={content} onChange={e=>setContent(e.target.value)} maxLength={10000} rows={6} required={!isTradeKind(kind)} placeholder="当天谁先上涨？发生了什么？还有哪些疑问？" /></label>
          <div className="journal-actions"><button type="submit" disabled={busy}>{busy?"保存中…":"保存记录"}</button><button type="button" disabled={busy} onClick={clear}>清空</button>{editing&&<button type="button" disabled={busy} onClick={remove}>删除</button>}</div>
        </form>
      </>}
    </aside>}</div>
  </section>;
}



