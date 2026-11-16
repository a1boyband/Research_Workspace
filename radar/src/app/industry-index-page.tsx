"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import { RefreshCw } from "lucide-react";
import { AppPagination } from "./app-pagination";
import "./industry-index-page.css";

type Industry = {id:string;name:string;domain_id:string};
type Domain = {id:string;name:string};
type Index = {id:string;name:string;kind:"concept"|"industry";firstSeenAt:string};
type Result = {items:Index[];total:number;allTotal:number;linkedTotal:number;lastRun:{status:"success";mode:"full";count:number;added:number;finishedAt:string}|null;page:number;pageSize:number;
  links:{technologyId:string;indexId:string}[];error?:string};

export function IndustryIndexPage({technologies,domains}:{technologies:Industry[];domains:Domain[]}) {
  const [result,setResult]=useState<Result|null>(null);
  const [page,setPage]=useState(1);
  const [kind,setKind]=useState<"concept"|"industry">("concept");
  const [draft,setDraft]=useState("");
  const [search,setSearch]=useState("");
  const [industryId,setIndustryId]=useState("");
  const [domainId,setDomainId]=useState("");
  const [pendingIndex,setPendingIndex]=useState<Index|null>(null);
  const dialogRef=useRef<HTMLDialogElement|null>(null);
  const [busy,setBusy]=useState("");
  const [error,setError]=useState("");
  const request=useRef<AbortController|null>(null);
  const [loading,setLoading]=useState(true);
  const load=useCallback(async()=>{
    request.current?.abort();const controller=new AbortController();request.current=controller;setLoading(true);
    try {
      const query=new URLSearchParams({page:String(page),kind,scope:"all",search});
      const response=await fetch(`/api/v2/industry-indices?${query}`,{cache:"no-store",signal:controller.signal});
      const body=await response.json() as Result;
      if(!response.ok)throw new Error(body.error||"读取产业指数失败");
      if(!controller.signal.aborted){setResult(body);setError("");}
    } catch(cause) {if(!controller.signal.aborted){setResult(null);setError(cause instanceof Error?cause.message:"读取产业指数失败");}}
    finally{if(!controller.signal.aborted)setLoading(false);}
  },[page,kind,search]);
  useEffect(()=>{void load();return ()=>request.current?.abort();},[load]);
  useEffect(()=>{if(pendingIndex)dialogRef.current?.showModal();else dialogRef.current?.close();},[pendingIndex]);
  const post=async(body:Record<string,unknown>)=>{
    const response=await fetch("/api/v2/industry-indices",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    const payload=await response.json() as {error?:string;count?:number};
    if(!response.ok)throw new Error(payload.error||"操作失败");
    return payload;
  };
  return <section className="panel topic-plaza-page industry-index-page">
    <div className="panel-title"><div><h2>产业指数</h2><p>收录行情源的概念与行业板块指数，过滤财报、宽基、地域及“其他”类标签；可关联到二级产业供投资机会分析使用。</p></div>
      <button className="app-update-button" type="button" disabled={Boolean(busy)} onClick={async()=>{
        setBusy("refresh");setError("");try{await post({action:"refresh"});if(page===1)await load();else setPage(1);}catch(cause){setError(cause instanceof Error?cause.message:"更新失败");}finally{setBusy("");}
      }}><RefreshCw size={15} aria-hidden="true" />{busy==="refresh"?"更新中":"更新数据"}</button></div>
    {error&&<p className="notice error-banner" role="alert">{error} <button type="button" disabled={loading} onClick={()=>void load()}>重新读取</button></p>}
    <p className="topic-sync-status">{result?.lastRun?`最近更新：成功 · 全量 · 成功 ${result.lastRun.count} 个 · 新增 ${result.lastRun.added} 个 · ${new Date(result.lastRun.finishedAt).toLocaleString("zh-CN")}`:"最近更新：暂无可核对的更新统计；下次抓取后显示成功数与新增数"}</p>
    <div className="topic-plaza-controls">
      <div className="topic-filter-switch" role="group" aria-label="指数类别"><button type="button" className={kind==="concept"?"active":""} aria-pressed={kind==="concept"} onClick={()=>{setKind("concept");setPage(1);}}>概念板块</button><button type="button" className={kind==="industry"?"active":""} aria-pressed={kind==="industry"} onClick={()=>{setKind("industry");setPage(1);}}>行业板块</button></div>
      <form className="topic-plaza-search" onSubmit={e=>{e.preventDefault();setPage(1);setSearch(draft.trim());}}><input aria-label="搜索指数名称或代码" placeholder="搜索指数名称或代码" value={draft} onChange={e=>setDraft(e.target.value)} /><button type="submit">查询</button></form>
    </div>
    {loading&&<p role="status">正在读取产业指数…</p>}
    <div className="topic-cloud industry-index-cloud" aria-busy={loading}>{!loading&&result?.items.map((item,index)=>{
      const linkedNames=result.links.filter(link=>link.indexId===item.id).map(link=>technologies.find(t=>t.id===link.technologyId)?.name).filter(Boolean);
      return <article className={`topic-cloud-card topic-cloud-tone-${index%5} industry-index-card`} key={item.id}>
        <div className="topic-cloud-top"><span className="topic-cloud-name">{item.name}</span></div>
        <small>{item.kind==="concept"?"概念板块":"行业板块"} · {item.id}</small>
        <small>首次入库 {new Date(item.firstSeenAt).toLocaleDateString("zh-CN")}</small>
        <div className="industry-index-tags" aria-label={`${item.name}已关联的产业方向`}>
          {linkedNames.length ? linkedNames.map(name=><span className="topic-plate-label" key={name}>产业：{name}</span>) : <span className="industry-index-unlinked">尚未关联产业</span>}
        </div>
        <div className="topic-cloud-actions"><span className="industry-index-code">指数 {item.id}</span>
        <button type="button" disabled={Boolean(busy)} onClick={()=>{setDomainId("");setIndustryId("");setPendingIndex(item);}}>关联产业</button></div>
      </article>;
    })}</div>
    {!loading&&result?.items.length===0&&<p className="empty">{search?"没有匹配的产业指数":"暂无指数，请点击更新数据"}</p>}
    <AppPagination page={page} count={result?.total || 0} pageSize={result?.pageSize || 40} onPage={setPage} disabled={loading} label="产业指数分页" />
    <dialog ref={dialogRef} className="topic-add-dialog" aria-labelledby="index-link-title" onClose={()=>setPendingIndex(null)}>
      <form onSubmit={async event=>{
        event.preventDefault();if(!pendingIndex||!industryId)return;
        setBusy("link");setError("");try{await post({action:"link",technologyId:industryId,indexId:pendingIndex.id,linked:true});await load();setIndustryId("");dialogRef.current?.close();}catch(cause){setError(cause instanceof Error?cause.message:"关联失败");}finally{setBusy("");}
      }}>
        <h3 id="index-link-title">关联到二级产业</h3>
        <p>{pendingIndex?.name}</p>
        <label htmlFor="index-link-domain">一级领域</label>
        <select id="index-link-domain" value={domainId} onChange={event=>{setDomainId(event.target.value);setIndustryId("");}} required disabled={Boolean(busy)}><option value="">请选择一级领域</option>{domains.map(domain=><option value={domain.id} key={domain.id}>{domain.name}</option>)}</select>
        <label htmlFor="index-link-industry">二级产业方向</label>
        <select id="index-link-industry" value={industryId} onChange={event=>setIndustryId(event.target.value)} required disabled={!domainId||Boolean(busy)}><option value="">请选择二级产业</option>{technologies.filter(item=>item.domain_id===domainId).map(item=><option value={item.id} key={item.id}>{item.name}</option>)}</select>
        <div className="industry-index-current-links">{result?.links.filter(link=>link.indexId===pendingIndex?.id).map(link=><div key={link.technologyId}><span>{technologies.find(item=>item.id===link.technologyId)?.name||"未知产业"}</span><button type="button" disabled={Boolean(busy)} onClick={async()=>{if(!pendingIndex)return;setBusy("unlink");try{await post({action:"link",technologyId:link.technologyId,indexId:pendingIndex.id,linked:false});await load();}catch(cause){setError(cause instanceof Error?cause.message:"取消关联失败");}finally{setBusy("");}}}>取消关联</button></div>)}</div>
        <div className="topic-add-dialog-actions"><button type="button" disabled={Boolean(busy)} onClick={()=>dialogRef.current?.close()}>取消</button><button type="submit" disabled={!industryId||Boolean(busy)}>{busy?"保存中…":"确认关联"}</button></div>
      </form>
    </dialog>
  </section>;
}
