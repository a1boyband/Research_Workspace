"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MarketNote } from "@/lib/v2/market-journal";
import { normalizeIndexBars, parseIndexCsv, type IndexBar } from "@/lib/v2/market-index";
import "./market-journal-page.css";
import { MarketJournalChart } from "./market-journal-chart";

const kinds = ["随笔", "买入", "卖出"];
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
  const [activeNoteId,setActiveNoteId]=useState("");
  const [startDate,setStartDate]=useState("");
  const [endDate,setEndDate]=useState("");
  const [searchText,setSearchText]=useState("");
  const [timelineRows,setTimelineRows]=useState(3);
  const [timelineColumns,setTimelineColumns]=useState(1);
  const timelineTrackRef=useRef<HTMLDivElement>(null);
  const lastTimelineLoad=useRef(0);
  const [readerVisible,setReaderVisible]=useState(false);
  const [showMa,setShowMa]=useState(true);
  const [selected,setSelected]=useState(today);
  const [anchor,setAnchor]=useState(today);
  const [editing,setEditing]=useState("");
  const [popupOpen,setPopupOpen]=useState(false);
  const [composing,setComposing]=useState(false);
  const popupRef=useRef<HTMLElement>(null);
  const dragStart=useRef<{pointerId:number;clientX:number;clientY:number;left:number;top:number}|null>(null);
  const [popupPosition,setPopupPosition]=useState<{left:number;top:number}|null>(null);
  const [kind,setKind]=useState("随笔");
  const [cycle,setCycle]=useState("");
  const [title,setTitle]=useState("");
  const [price,setPrice]=useState("");
  const [shares,setShares]=useState("");
  const [tacticId,setTacticId]=useState("");
  const [tactics,setTactics]=useState<{id:string;name:string;category:string;status:string}[]>([]);
  const [autoTitle,setAutoTitle]=useState(false);
  const [content,setContent]=useState("");
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [loading,setLoading]=useState(true);
  const [indexCode,setIndexCode]=useState<IndexCode>("000001.SH");
  const [focusLatest,setFocusLatest]=useState(0);
  const [indexData,setIndexData]=useState<Partial<Record<IndexCode,IndexData>>>({});
  const bars=indexData[indexCode]?.bars||emptyBars;
  const [showNotes,setShowNotes]=useState(false);
  const [ma,setMa]=useState<number[]>([5,10,20,30,60]);
  const [indexBusy,setIndexBusy]=useState(false);
  const [indexMessage,setIndexMessage]=useState("");
  useEffect(()=>{const track=timelineTrackRef.current;if(!track)return;const update=()=>setTimelineColumns(Math.max(1,Math.floor((track.clientWidth+9)/161)));const observer=new ResizeObserver(update);observer.observe(track);update();return()=>observer.disconnect();},[]);
  useEffect(()=>{setTimelineRows(3);if(timelineTrackRef.current)timelineTrackRef.current.scrollTop=0;},[startDate,endDate,searchText]);
  useEffect(()=>{const restored:Partial<Record<IndexCode,IndexData>>={};for(const code of ["000001.SH","399006.SZ"] as const){try{const key=`radar-market-index-v2:${code}`;const saved=JSON.parse(localStorage.getItem(key)|| (code==="000001.SH"?localStorage.getItem("radar-market-index-v1"):null)||"null");if(saved?.source&&Array.isArray(saved.bars)){const next=normalizeIndexBars(saved.bars);if(next.length)restored[code]={bars:next,source:saved.source};}}catch{}}setIndexData(restored);void fetchIndices(["000001.SH","399006.SZ"]);},[]);
  const setIndex=(next:IndexBar[],source:string,code:IndexCode)=>{setIndexData(current=>({...current,[code]:{bars:next,source}}));try{localStorage.setItem(`radar-market-index-v2:${code}`,JSON.stringify({bars:next,source}));}catch{setIndexMessage("行情已载入，但浏览器存储空间不足，刷新后需重新载入。");}};
  const fetchIndices=async(codes:IndexCode[])=>{setIndexBusy(true);setIndexMessage("");const start="2021-01-01",end=today();const results=await Promise.allSettled(codes.map(async code=>{const response=await fetch(`/api/v2/market-index?code=${code}&start=${start}&end=${end}`,{cache:"no-store"});const data=await response.json();if(!response.ok)throw new Error(data.error||"获取失败");if(!Array.isArray(data.bars)||!data.bars.length)throw new Error("所选区间没有行情数据");return {code,bars:data.bars as IndexBar[],source:String(data.source)};}));const errors:string[]=[];results.forEach((result,i)=>{if(result.status==="fulfilled")setIndex(result.value.bars,`${result.value.source} · ${result.value.code}`,result.value.code);else errors.push(`${indexNames[codes[i]]}：${result.reason instanceof Error?result.reason.message:String(result.reason)}`);});setIndexMessage(errors.join("；"));setIndexBusy(false);};
  const switchIndex=(code:IndexCode)=>{setIndexCode(code);setIndexMessage("");if(!indexData[code]?.bars.some(bar=>bar.volume!==null)&&!indexBusy)void fetchIndices([code]);};
  const importCsv=async(file:File|undefined)=>{if(!file)return;try{const next=parseIndexCsv(await file.text());if(next.some(bar=>bar.open===null||bar.high===null||bar.low===null))throw new Error("日K CSV 需要包含开盘、最高、最低和收盘价");setIndex(next,`CSV · ${file.name}`,indexCode);setAnchor(next.at(-1)!.date);setSelected(next.at(-1)!.date);setIndexMessage("");}catch(error){setIndexMessage(error instanceof Error?error.message:String(error));}};
  const refresh=useCallback(async()=>{try{const result=await request("GET");setNotes(result.items);}catch(error){setMessage(error instanceof Error?error.message:String(error));}finally{setLoading(false);}},[]);
  useEffect(()=>{void refresh();},[refresh]);
  useEffect(()=>{let live=true;fetch("/api/v2/playbook",{cache:"no-store"}).then(response=>response.json()).then(body=>{if(live&&Array.isArray(body.tactics))setTactics(body.tactics);}).catch(()=>{});return()=>{live=false;};},[]);
  const clear=()=>{setEditing("");setKind("随笔");setCycle("");setTitle("");setPrice("");setShares("");setTacticId("");setAutoTitle(false);setContent("");};
  const select=(date:string)=>{if(popupOpen&&date===selected)return;if(popupOpen&&composing&&(title||cycle||content||price||shares)){setMessage("请先保存或关闭当前手记，再切换日期。");return;}setSelected(date);setAnchor(date);clear();setComposing(!notes.some(note=>note.date===date));setMessage("");setPopupOpen(true);};
  const edit=(note:MarketNote)=>{setSelected(note.date);setAnchor(note.date);setEditing(note.id);setKind(note.kind);setCycle(note.cycle);setTitle(note.title);setPrice(note.price===null?"":String(note.price));setShares(note.shares===null?"":String(note.shares));setTacticId(note.tacticId||"");setAutoTitle(isTradeKind(note.kind)&&note.title===tradeTitle(note.kind,note.cycle,note.shares===null?"":String(note.shares)));setContent(note.content);setComposing(true);setMessage("");setPopupOpen(true);};
  const startDrag=(event:React.PointerEvent<HTMLHeadingElement>)=>{if(event.button!==0||!popupRef.current)return;const popup=popupRef.current.getBoundingClientRect();dragStart.current={pointerId:event.pointerId,clientX:event.clientX,clientY:event.clientY,left:popup.left,top:popup.top};event.currentTarget.setPointerCapture(event.pointerId);event.preventDefault();};
  const moveDrag=(event:React.PointerEvent<HTMLHeadingElement>)=>{const start=dragStart.current;if(!start||start.pointerId!==event.pointerId||!popupRef.current)return;const popup=popupRef.current.getBoundingClientRect();const left=start.left+event.clientX-start.clientX;const top=start.top+event.clientY-start.clientY;setPopupPosition({left:Math.max(12,Math.min(left,window.innerWidth-popup.width-12)),top:Math.max(12,Math.min(top,window.innerHeight-popup.height-12))});};
  const stopDrag=(event:React.PointerEvent<HTMLHeadingElement>)=>{if(dragStart.current?.pointerId===event.pointerId)dragStart.current=null;if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);};
  const dayNotes=notes.filter(n=>n.date===selected);
  const timelineNotes=notes.slice().sort((a,b)=>b.date.localeCompare(a.date)||b.createdAt.localeCompare(a.createdAt));
  const query=searchText.trim().toLocaleLowerCase();
  const filteredTimeline=timelineNotes.filter(note=>!isTradeKind(note.kind)&&(!startDate||note.date>=startDate)&&(!endDate||note.date<=endDate)&&(!query||[note.date,note.kind,note.title,note.cycle,note.content,note.price,note.shares].some(value=>String(value??"").toLocaleLowerCase().includes(query))));
  const visibleTimeline=filteredTimeline.slice(0,timelineRows*timelineColumns);
  const loadTimelineRows=()=>{if(visibleTimeline.length>=filteredTimeline.length||Date.now()-lastTimelineLoad.current<300)return;lastTimelineLoad.current=Date.now();setTimelineRows(value=>value+3);};
  const activeNote=timelineNotes.find(note=>note.id===activeNoteId)||timelineNotes[0];
  const activePosition=activeNote?timelineNotes.findIndex(note=>note.id===activeNote.id):-1;
  const chartNotes=useMemo(()=>notes.filter(note=>!isTradeKind(note.kind)),[notes]);
  const visibleChartNotes=useMemo(()=>readerVisible?(activeNote&&!isTradeKind(activeNote.kind)?[activeNote]:[]):chartNotes,[readerVisible,activeNote,chartNotes]);
  const readNote=(note:MarketNote)=>{setActiveNoteId(note.id);setSelected(note.date);setAnchor(note.date);setReaderVisible(true);};
  const chooseChartDate=(date:string)=>{const found=timelineNotes.find(note=>note.date===date&&!isTradeKind(note.kind));if(found)readNote(found);else select(date);};
  const createAt=(date:string)=>{if(popupOpen&&composing&&(title||cycle||content||price||shares)){setMessage("请先保存或关闭当前手记，再切换日期。");return;}setSelected(date);setAnchor(date);clear();setComposing(true);setMessage("");setPopupOpen(true);};
  const previousIndustry=notes.find(note=>note.id===editing&&!isTradeKind(note.kind))?.cycle;
  const unavailableIndustry=previousIndustry&&cycle===previousIndustry&&!watchedIndustries.some(industry=>industry.name===cycle);
  const save=async(event:React.FormEvent)=>{event.preventDefault();setBusy(true);setMessage("");try{const result=await request("POST",{id:editing||undefined,date:selected,kind,cycle,title:isTradeKind(kind)&&autoTitle?tradeTitle(kind,cycle,shares):title,content,price:isTradeKind(kind)?Number(price):null,shares:isTradeKind(kind)?Number(shares):null,tacticId:isTradeKind(kind)?tacticId:null});setActiveNoteId(result.item.id);await refresh();clear();setComposing(false);setMessage("记录已保存");}catch(error){setMessage(error instanceof Error?error.message:String(error));}finally{setBusy(false);}};
  const removeNote=async(note:MarketNote)=>{if(busy||!window.confirm(`确认删除「${note.title||"随手记"}」？删除后无法恢复。`))return;setBusy(true);setMessage("");try{await request("DELETE",{id:note.id});if(activeNoteId===note.id)setActiveNoteId("");if(editing===note.id){clear();setComposing(false);}await refresh();setMessage("手记已删除");}catch(error){setMessage(error instanceof Error?error.message:String(error));}finally{setBusy(false);}};
  const remove=async()=>{const note=notes.find(item=>item.id===editing);if(note)await removeNote(note);};
  return <section className="panel market-journal">
    <div className="journal-workspace-controls"><div className="journal-controls-index"><strong>{indexNames[indexCode]}</strong><span>{indexCode} · 日K</span></div><div className="journal-index-tools"><div className="journal-index-switch" role="group" aria-label="选择指数">{(["000001.SH","399006.SZ"] as const).map(code=><button type="button" key={code} className={indexCode===code?"active":""} aria-pressed={indexCode===code} onClick={()=>switchIndex(code)}>{indexNames[code]}</button>)}</div><button type="button" className={showMa?"active":""} aria-pressed={showMa} onClick={()=>setShowMa(value=>!value)}>均线</button><button type="button" className={showNotes?"active":""} aria-pressed={showNotes} onClick={()=>setShowNotes(value=>!value)} disabled={readerVisible} title={readerVisible?"手记面板中仅显示当前手记":undefined}>手记</button><button type="button" onClick={()=>void fetchIndices(["000001.SH","399006.SZ"])} disabled={indexBusy}>{indexBusy?"获取中…":"获取真实日线"}</button><label className="journal-file">导入日线 CSV<input type="file" accept=".csv,text/csv" onChange={e=>{void importCsv(e.target.files?.[0]);e.target.value="";}}/></label><button type="button" onClick={()=>setFocusLatest(value=>value+1)}>今天</button></div><div className="journal-controls-actions"><button type="button" aria-pressed={readerVisible} onClick={()=>setReaderVisible(value=>!value)}>{readerVisible?"隐藏手记面板":"显示手记面板"}</button></div></div>
    <div className={`journal-workspace-body${readerVisible?"":" is-collapsed"}`}>
      <section className="journal-workspace-chart">
        {indexMessage&&<p className="journal-index-message" role="status">{indexMessage}</p>}
        <MarketJournalChart bars={bars} notes={visibleChartNotes} showNotes={readerVisible||showNotes} mode="candle" showIndex={true} ma={showMa?ma:[]} selected={activeNote?.date||selected} focusLatest={focusLatest} compact onSelect={chooseChartDate} onCreate={createAt}/>
      </section>
      {readerVisible&&<aside className="journal-workspace-reader"><div className="journal-reader-head"><strong>手记详情 / NOTES</strong><span>{activePosition>=0?`${String(activePosition+1).padStart(2,"0")} / ${String(timelineNotes.length).padStart(2,"0")}`:"00 / 00"}</span></div>{activeNote?<><div className="journal-reader-date">{activeNote.date} · {activeNote.kind}</div><h3>{activeNote.title||"随手记"}</h3><div className="journal-reader-tags"><span className={`journal-kind-tag journal-kind-${activeNote.kind}`}>{activeNote.kind}</span>{activeNote.cycle&&<span>{activeNote.cycle}</span>}{isTradeKind(activeNote.kind)&&activeNote.price!==null&&activeNote.shares!==null&&<span>{activeNote.price} 元 · {activeNote.shares} 股</span>}{isTradeKind(activeNote.kind)&&<span>战术：{activeNote.tacticName||"未选择"}</span>}</div><div className="journal-reader-content-label">完整研究记录</div><div className="journal-reader-content">{activeNote.content||"暂无碎碎念"}</div><div className="journal-reader-anchor">已关联 K 线日期<br/><small>{activeNote.date} · {indexNames[indexCode]} / 日K</small></div><div className="journal-reader-actions"><button type="button" disabled={activePosition<=0} onClick={()=>readNote(timelineNotes[activePosition-1])}>← 上一篇</button><button type="button" disabled={activePosition<0||activePosition>=timelineNotes.length-1} onClick={()=>readNote(timelineNotes[activePosition+1])}>下一篇 →</button><button type="button" onClick={()=>edit(activeNote)}>编辑手记</button></div></>:<p className="journal-reader-empty">还没有手记，可双击 K 线日期新增。</p>}</aside>}
    </div>
    <section className="journal-timeline">
      <div className="journal-timeline-head"><div><strong>手记时间轴</strong><span>按日期从近到远</span></div></div>
      <div className="journal-timeline-filters">
        <label>开始日期<input type="date" value={startDate} max={endDate||undefined} onChange={event=>setStartDate(event.target.value)}/></label>
        <label>结束日期<input type="date" value={endDate} min={startDate||undefined} onChange={event=>setEndDate(event.target.value)}/></label>
        <label className="journal-timeline-search">全文检索<input type="search" value={searchText} onChange={event=>setSearchText(event.target.value)} placeholder="搜索标题、产业、碎碎念…"/></label>
        <button type="button" className="journal-timeline-clear" disabled={!startDate&&!endDate&&!searchText} onClick={()=>{setStartDate("");setEndDate("");setSearchText("");}}>清空筛选</button>
      </div>
      <div ref={timelineTrackRef} className="journal-timeline-track" role="region" aria-label="手记时间轴，向下滚动加载更多" style={{gridTemplateColumns:`repeat(${timelineColumns}, minmax(0, 1fr))`}} onWheel={event=>{if(event.deltaY>0){const track=event.currentTarget;if(track.scrollTop+track.clientHeight>=track.scrollHeight-24)loadTimelineRows();}}} onScroll={event=>{const track=event.currentTarget;if(track.scrollTop+track.clientHeight>=track.scrollHeight-24)loadTimelineRows();}}>
        {filteredTimeline.length?visibleTimeline.map(note=><div key={note.id} className={`journal-timeline-card journal-kind-${note.kind}${activeNote?.id===note.id?" selected":""}`}><button type="button" className="journal-timeline-open" aria-pressed={activeNote?.id===note.id} onClick={()=>readNote(note)}><time dateTime={note.date}>{note.date}</time><strong>{note.title||"随手记"}</strong><span>{note.kind}{note.cycle?` · ${note.cycle}`:""}</span></button><button type="button" className="journal-timeline-delete" aria-label={`删除手记：${note.title||"随手记"}`} title="删除手记" disabled={busy} onClick={()=>void removeNote(note)}>×</button></div>):<p className="journal-timeline-empty">{notes.length?"没有符合筛选条件的手记。":"还没有手记。"}</p>}
      </div>
      <p>{visibleTimeline.length<filteredTimeline.length?`已显示 ${visibleTimeline.length} / ${filteredTimeline.length} 条，向下滚动加载更多。`:`共 ${filteredTimeline.length} 条；点击卡片可查看完整手记。`}</p>{message&&<p role="status">{message}</p>}
    </section>
    <div className="journal-layout journal-chart-wrap">
    {popupOpen&&<aside ref={popupRef} className="journal-editor journal-popup" style={popupPosition?{left:popupPosition.left,top:popupPosition.top,right:"auto"}:undefined} onClick={e=>e.stopPropagation()}>
      <button type="button" className="journal-popup-close" onClick={()=>setPopupOpen(false)} aria-label="关闭手记窗口">×</button>
      <h3 className="journal-popup-drag-handle" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={stopDrag} onPointerCancel={stopDrag} onLostPointerCapture={()=>{dragStart.current=null;}} title="拖动手记窗口">{selected} 的手记</h3>
      <div className="journal-selected-index"><strong>{indexNames[indexCode]} · {selected}</strong><span>{bars.find(b=>b.date===selected)?.close.toLocaleString("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:2})||"当日无行情数据"}</span></div>
      {message&&<p role="status">{message}</p>}
      {loading?<p>加载中…</p>:dayNotes.length?<div className="journal-day-notes">{dayNotes.map(n=><button className="journal-list-item" key={n.id} onClick={()=>edit(n)}><strong>{n.title||"随手记"}</strong><small>{n.kind}{n.cycle?` · ${n.cycle}`:""}{isTradeKind(n.kind)&&n.price!==null&&n.shares!==null?` · ${n.price}元 × ${n.shares}股`:""}</small><span>{n.content}</span></button>)}</div>:<p>当天还没有记录。</p>}
      {composing&&<>
        <div className="journal-compose-heading"><h4>{editing?"编辑记录":"写一条记录"}</h4>{dayNotes.length>0&&<button type="button" onClick={()=>{clear();setComposing(false);}}>收起</button>}</div>
        <form className="journal-note-form" onSubmit={save}>
          <label className="journal-form-full">标题（选填）<input value={isTradeKind(kind)&&autoTitle?tradeTitle(kind,cycle,shares):title} onChange={e=>{setAutoTitle(false);setTitle(e.target.value);}} maxLength={80}/></label>
          <label>类型<select value={kind} onChange={e=>{const next=e.target.value;if(isTradeKind(next)!==isTradeKind(kind))setCycle("");if(!isTradeKind(next)&&autoTitle)setTitle(tradeTitle(kind,cycle,shares));setKind(next);setAutoTitle(isTradeKind(next));}}>{kinds.map(k=><option key={k}>{k}</option>)}</select></label>
          <label>日期<input type="date" value={selected} onChange={e=>{if(e.target.value){setSelected(e.target.value);setAnchor(e.target.value);}}} required /></label>
          {isTradeKind(kind)?<div className="journal-trade-fields"><label>股票<input value={cycle} onChange={e=>{if(validStockText(e.target.value))setCycle(e.target.value);}} maxLength={6} placeholder="名称或代码" title="股票名称最多 5 个字，股票代码可输入 6 位" required /></label><label>价格（元）<input type="number" min="0.0001" max="99999" step="any" inputMode="decimal" value={price} onChange={e=>setPrice(e.target.value)} required /></label><label>多少股<input type="number" min="1" step="1" inputMode="numeric" value={shares} onChange={e=>setShares(e.target.value)} required /></label><label className="journal-tactic-field">选择战术<select value={tacticId} onChange={e=>setTacticId(e.target.value)} required={!editing}><option value="">{editing?"未选择（历史记录）":"请选择战术"}</option><option value="spontaneous">随意操作</option>{tactics.map(tactic=><option key={tactic.id} value={tactic.id}>{tactic.name} · {tactic.category} · {tactic.status}</option>)}{tacticId!=="spontaneous"&&tacticId&&!tactics.some(tactic=>tactic.id===tacticId)&&<option value={tacticId}>{notes.find(note=>note.id===editing)?.tacticName||"原战术"}（已删除）</option>}</select></label></div>:<label className="journal-form-full">产业<select value={cycle} onChange={e=>setCycle(e.target.value)}><option value="">不关联产业</option>{watchedIndustries.map(industry=><option key={industry.id} value={industry.name}>{industry.name}</option>)}{unavailableIndustry&&<option value={cycle}>{cycle}（已取消关注）</option>}</select></label>}
          <label className="journal-form-full">碎碎念<textarea value={content} onChange={e=>setContent(e.target.value)} maxLength={10000} rows={6} required={!isTradeKind(kind)} placeholder="当天谁先上涨？发生了什么？还有哪些疑问？" /></label>
          <div className="journal-actions"><button type="submit" disabled={busy}>{busy?"保存中…":"保存记录"}</button><button type="button" disabled={busy} onClick={clear}>清空</button>{editing&&<button type="button" disabled={busy} onClick={remove}>删除</button>}</div>
        </form>
      </>}
    </aside>}</div>
  </section>;
}



