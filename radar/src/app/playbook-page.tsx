"use client";
import { useCallback, useEffect, useState } from "react";
import { BookOpen, Plus, Target, History, BarChart3 } from "lucide-react";
import type { Result, Tactic } from "@/lib/v2/playbook";
import type { MarketNote } from "@/lib/v2/market-journal";
import "./playbook-page.css";

type Evaluation={id:string;tacticId:string;version:number;target:string;asOf:string;results:Result[];conclusion:string;createdAt:string};
type Link={tacticId:string;noteId:string;review:string;date:string;kind:string;cycle:string;title:string;content:string};
type Data={tactics:Tactic[];evaluations:Evaluation[];notes:MarketNote[];links:Link[]};
const blank=():Partial<Tactic>=>({name:"",category:"买入",status:"草稿",original:"",environment:"",risk:"",positionRule:""});
const tabs=[{id:"overview",label:"概览",icon:Target},{id:"library",label:"我的战术库",icon:BookOpen},{id:"review",label:"交易复盘",icon:History},{id:"stats",label:"表现统计",icon:BarChart3}] as const;
type Tab=typeof tabs[number]["id"];

export function PlaybookPage(){
  const [data,setData]=useState<Data>({tactics:[],evaluations:[],notes:[],links:[]});
  const [tab,setTab]=useState<Tab>("overview"),[draft,setDraft]=useState<Partial<Tactic>>(blank());
  const [selected,setSelected]=useState("");
  const [noteId,setNoteId]=useState(""),[review,setReview]=useState("");
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState("");
  const [saveMenuOpen,setSaveMenuOpen]=useState(false);
  const load=useCallback(async()=>{const r=await fetch("/api/v2/playbook",{cache:"no-store"});const j=await r.json();if(!r.ok)throw new Error(j.error||"加载失败");setData(j);},[]);
  useEffect(()=>{load().catch(e=>setError(e.message));},[load]);
  const enabled=data.tactics.filter(t=>t.status==="启用");
  async function post(body:unknown,success:string){setBusy(true);setError("");setMessage("");try{const r=await fetch("/api/v2/playbook",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const j=await r.json();if(!r.ok)throw new Error(j.error||"保存失败");await load();setMessage(success);return true;}catch(e){setError(e instanceof Error?e.message:String(e));return false;}finally{setBusy(false);}}
  const edit=(t:Tactic)=>{setDraft(t);setTab("library");};
  async function saveDraft(status:string){
    setSaveMenuOpen(false);
    if(await post({action:"save",tactic:{...draft,status}},"战术版本已保存"))setDraft(blank());
  }
  async function removeDraft(){
    if(!draft.id || !window.confirm(`确定删除战术“${draft.name}”吗？该战术的所有版本、核验快照和交易关联也会删除。`))return;
    setSaveMenuOpen(false);setBusy(true);setError("");setMessage("");
    try {
      const response=await fetch("/api/v2/playbook",{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:draft.id})});
      const result=await response.json();
      if(!response.ok)throw new Error(result.error||"删除失败");
      await load();setDraft(blank());setMessage("战术已删除");
    } catch(error) {setError(error instanceof Error?error.message:String(error));}
    finally {setBusy(false);}
  }
  const field=(label:string,key:keyof Tactic,placeholder="")=><label className="pb-field"><span>{label}</span><input value={String(draft[key]||"")} placeholder={placeholder} onChange={e=>setDraft(d=>({...d,[key]:e.target.value}))}/></label>;
  return <div className="pb">
    <header className="pb-header"><div className="pb-heading"><span className="pb-heading-icon"><BookOpen size={28}/></span><div><h2>战术手册 <small>Tactical Playbook</small></h2><p>记录个人投资方法，关联交易并持续复盘。</p></div></div><button className="pb-primary" onClick={()=>{setDraft(blank());setTab("library");}}><Plus size={17}/> 新建战术</button></header>
    <div className="pb-tabs" role="tablist" aria-label="战术手册页面">{tabs.map(item=>{const Icon=item.icon;return <button key={item.id} role="tab" aria-selected={tab===item.id} className={tab===item.id?"active":""} onClick={()=>setTab(item.id)}><Icon size={16}/>{item.label}</button>;})}</div>
    {error&&<p className="pb-alert" role="alert">{error}</p>}{message&&<p className="pb-success" role="status">{message}</p>}
    {tab==="overview"&&<><div className="pb-flow"><strong>战术手册工作流</strong>{["录入战术","启用战术","执行记录","交易复盘","优化版本"].map((x,i)=><span key={x}><b>{i+1}</b>{x}</span>)}</div><div className="pb-grid"><section className="pb-card"><h3>我的战术库</h3><div className="pb-metrics"><span><b>{data.tactics.length}</b>总战术</span><span><b>{enabled.length}</b>启用中</span><span><b>{data.tactics.filter(t=>t.status==="草稿").length}</b>草稿</span></div><h4>最近更新</h4>{data.tactics.length?data.tactics.slice(0,5).map(t=><button className="pb-list-row" key={t.id} onClick={()=>edit(t)}><span><b>{t.name||"未命名草稿"}</b><small>{t.category} · V{t.version} · {t.status}</small></span><span>编辑 ›</span></button>):<p className="pb-muted">还没有战术。先把自己的方法和纪律录入手册。</p>}</section><section className="pb-card"><h3>最近条件核验</h3>{data.evaluations.length?data.evaluations.slice(0,6).map(e=><div className="pb-list-row" key={e.id}><span><b>{e.target}</b><small>{data.tactics.find(t=>t.id===e.tacticId)?.name||"历史战术"} · V{e.version} · {e.asOf}</small></span><strong className="pb-state">{e.conclusion}</strong></div>):<p className="pb-muted">尚无历史核验快照。</p>}<div className="pb-principle">历史核验结果仅供复盘参考，不构成交易指令。</div></section></div></>}
    {tab==="library"&&<div className="pb-grid pb-editor-layout"><section className="pb-card"><h3>战术列表</h3>{data.tactics.map(t=><button className="pb-list-row" key={t.id} onClick={()=>edit(t)}><span><b>{t.name||"未命名草稿"}</b><small>{t.category} · V{t.version} · {t.status}</small></span><span>›</span></button>)}{!data.tactics.length&&<p className="pb-muted">暂无战术</p>}</section><section className="pb-card"><h3>{draft.id?`编辑战术 · V${draft.version}`:"新建投资战术"}</h3><p className="pb-muted">保留原文。每次保存产生新版本；启用表示用户已确认当前战术。</p><form onSubmit={e=>{e.preventDefault();void saveDraft(draft.status||"草稿");}} className="pb-form"><div className="pb-two">{field("战术名称","name","例如：缩量回踩后的趋势延续")}<label className="pb-field"><span>战术类别</span><select value={draft.category} onChange={e=>setDraft(d=>({...d,category:e.target.value}))}>{["买入","持仓","卖出","风控"].map(x=><option key={x}>{x}</option>)}</select></label></div><label className="pb-field"><span>我的原始战术描述</span><textarea rows={4} value={draft.original||""} onChange={e=>setDraft(d=>({...d,original:e.target.value}))} placeholder="记录使用经验、判断依据与反例；这段原文不会被自动覆盖。"/></label><div className="pb-two">{field("适用市场环境","environment","趋势、震荡、退潮等")}{field("仓位规则","positionRule","单笔上限、分批方式")}</div>{field("风险与失效条件","risk","逻辑证伪、价格失效等")}<div className="pb-form-footer"><div className="pb-save-control" onKeyDown={e=>{if(e.key==="Escape")setSaveMenuOpen(false);}} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setSaveMenuOpen(false);}}><button type="button" className="pb-primary pb-save-trigger" disabled={busy} aria-expanded={saveMenuOpen} aria-haspopup="menu" onClick={()=>setSaveMenuOpen(open=>!open)}>{busy?"保存中…":`保存新版本 · ${draft.status||"草稿"}`}<span aria-hidden="true">⌄</span></button>{saveMenuOpen&&<div className="pb-save-menu" role="menu" aria-label="保存战术状态">{["草稿","启用","停用"].map(status=><button type="button" role="menuitem" key={status} onClick={()=>void saveDraft(status)}>保存为{status}</button>)}</div>}</div>{draft.id&&<button type="button" className="pb-danger" disabled={busy} onClick={()=>void removeDraft()}>删除战术</button>}</div></form></section></div>}
    {tab==="review"&&<div className="pb-grid"><section className="pb-card"><h3>关联买卖手记</h3><p className="pb-muted">同一笔交易可以关联多条战术。复盘时分别判断战术逻辑与执行纪律。</p><label className="pb-field"><span>战术</span><select value={selected} onChange={e=>setSelected(e.target.value)}><option value="">请选择</option>{data.tactics.map(t=><option value={t.id} key={t.id}>{t.name||"未命名草稿"} · V{t.version}</option>)}</select></label><label className="pb-field"><span>交易手记</span><select value={noteId} onChange={e=>setNoteId(e.target.value)}><option value="">请选择</option>{data.notes.map(n=><option key={n.id} value={n.id}>{n.date} · {n.kind} {n.cycle} · {n.title}</option>)}</select></label><label className="pb-field"><span>复盘记录</span><textarea rows={5} value={review} onChange={e=>setReview(e.target.value)} placeholder="当时如何判断？是否遵守纪律？事后结果与判断分开记录。"/></label><button className="pb-primary" disabled={busy||!selected||!noteId} onClick={async()=>{if(await post({action:"link",link:{tacticId:selected,noteId,review}},"交易复盘已关联"))setReview("");}}>保存关联</button></section><section className="pb-card"><h3>已关联记录</h3>{data.links.map(l=><div className="pb-review" key={`${l.tacticId}-${l.noteId}`}><b>{l.date} · {l.kind} {l.cycle}</b><small>{data.tactics.find(t=>t.id===l.tacticId)?.name||"历史战术"}</small><p>{l.review||"暂无复盘记录"}</p></div>)}{!data.links.length&&<p className="pb-muted">暂无关联。先在行情手记中记录买入或卖出。</p>}</section></div>}
    {tab==="stats"&&<div className="pb-grid"><section className="pb-card"><h3>战术使用概况</h3><div className="pb-metrics"><span><b>{data.evaluations.length}</b>核验快照</span><span><b>{data.links.length}</b>交易关联</span><span><b>{new Set(data.evaluations.map(e=>e.target)).size}</b>分析对象</span></div><p className="pb-muted">真实成交、模拟交易、回测信号应分开统计；现有手记缺少完整收益和费用口径，因此暂不计算胜率或期望收益。</p></section><section className="pb-card"><h3>版本与结果分布</h3>{["条件满足","待核验","不满足","否决"].map(x=><div className="pb-list-row" key={x}><span>{x}</span><b>{data.evaluations.filter(e=>e.conclusion===x).length}</b></div>)}<p className="pb-muted">每份核验快照保留所用战术版本，后续修改不会改写旧判断。</p></section></div>}
  </div>;
}
