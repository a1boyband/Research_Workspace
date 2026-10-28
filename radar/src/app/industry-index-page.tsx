"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import { RefreshCw } from "lucide-react";
import "./industry-index-page.css";

type Industry = {id:string;name:string;domain_id:string};
type Domain = {id:string;name:string};
type Index = {id:string;name:string;kind:"concept"|"industry";fetchedAt:string};
type Result = {items:Index[];total:number;latest:string|null;page:number;pageSize:number;
  links:{technologyId:string;indexId:string}[];error?:string};

export function IndustryIndexPage({technologies,domains}:{technologies:Industry[];domains:Domain[]}) {
  const [result,setResult]=useState<Result|null>(null);
  const [page,setPage]=useState(1);
  const [kind,setKind]=useState("all");
  const [draft,setDraft]=useState("");
  const [search,setSearch]=useState("");
  const [industryId,setIndustryId]=useState("");
  const [busy,setBusy]=useState("");
  const [error,setError]=useState("");
  const request=useRef<AbortController|null>(null);
  const [loading,setLoading]=useState(true);
  const load=useCallback(async()=>{
    request.current?.abort();const controller=new AbortController();request.current=controller;setLoading(true);
    try {
      const query=new URLSearchParams({page:String(page),kind,search});
      const response=await fetch(`/api/v2/industry-indices?${query}`,{cache:"no-store",signal:controller.signal});
      const body=await response.json() as Result;
      if(!response.ok)throw new Error(body.error||"读取产业指数失败");
      if(!controller.signal.aborted){setResult(body);setError("");}
    } catch(cause) {if(!controller.signal.aborted){setResult(null);setError(cause instanceof Error?cause.message:"读取产业指数失败");}}
    finally{if(!controller.signal.aborted)setLoading(false);}
  },[page,kind,search]);
  useEffect(()=>{void load();return ()=>request.current?.abort();},[load]);
  const post=async(body:Record<string,unknown>)=>{
    const response=await fetch("/api/v2/industry-indices",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    const payload=await response.json() as {error?:string;count?:number};
    if(!response.ok)throw new Error(payload.error||"操作失败");
    return payload;
  };
  const pages=Math.max(1,Math.ceil((result?.total||0)/40));
  return <section className="panel topic-plaza-page industry-index-page">
    <div className="panel-title"><div><h2>产业指数</h2><p>收录行情源的概念与行业板块指数，过滤财报、宽基、地域及“其他”类标签；可关联到二级产业供投资机会分析使用。</p></div>
      <button className="app-action-button" type="button" disabled={Boolean(busy)} onClick={async()=>{
        setBusy("refresh");setError("");try{await post({action:"refresh"});if(page===1)await load();else setPage(1);}catch(cause){setError(cause instanceof Error?cause.message:"更新失败");}finally{setBusy("");}
      }}><RefreshCw size={15} aria-hidden="true" />{busy==="refresh"?"抓取中…":"抓取全部指数"}</button></div>
    {error&&<p className="notice error-banner" role="alert">{error} <button type="button" disabled={loading} onClick={()=>void load()}>重新读取</button></p>}
    <p className="topic-sync-status">已收录 {result?.total??0} 个指数{result?.latest?` · 最近抓取 ${new Date(result.latest).toLocaleString("zh-CN")}`:" · 尚未抓取"}</p>
    <div className="topic-plaza-controls">
      <label className="topic-plaza-sort">类别<select value={kind} onChange={e=>{setKind(e.target.value);setPage(1);}}><option value="all">全部指数</option><option value="concept">概念板块</option><option value="industry">行业板块</option></select></label>
      <label className="topic-plaza-sort">关联到二级产业<select value={industryId} onChange={e=>setIndustryId(e.target.value)}><option value="">选择产业方向</option>{domains.map(domain=><optgroup key={domain.id} label={domain.name}>{technologies.filter(t=>t.domain_id===domain.id).map(t=><option value={t.id} key={t.id}>{t.name}</option>)}</optgroup>)}</select></label>
      <form className="topic-plaza-search" onSubmit={e=>{e.preventDefault();setPage(1);setSearch(draft.trim());}}><input aria-label="搜索指数名称或代码" placeholder="搜索指数名称或代码" value={draft} onChange={e=>setDraft(e.target.value)} /><button type="submit">查询</button></form>
    </div>
    {loading&&<p role="status">正在读取产业指数…</p>}
    <div className="topic-cloud industry-index-cloud" aria-busy={loading}>{!loading&&result?.items.map((item,index)=>{
      const linked=!!industryId&&result.links.some(link=>link.technologyId===industryId&&link.indexId===item.id);
      const linkedNames=result.links.filter(link=>link.indexId===item.id).map(link=>technologies.find(t=>t.id===link.technologyId)?.name).filter(Boolean);
      return <article className={`topic-cloud-card topic-cloud-tone-${index%5} industry-index-card`} key={item.id}>
        <div className="topic-cloud-top"><span className="topic-cloud-name">{item.name}</span></div>
        <small>{item.kind==="concept"?"概念板块":"行业板块"} · {item.id}</small>
        <small>最近收录 {new Date(item.fetchedAt).toLocaleDateString("zh-CN")}</small>
        <div className="industry-index-tags" aria-label={`${item.name}已关联的产业方向`}>
          {linkedNames.length ? linkedNames.map(name=><span className="topic-plate-label" key={name}>产业：{name}</span>) : <span className="industry-index-unlinked">尚未关联产业</span>}
        </div>
        <div className="topic-cloud-actions"><span className="industry-index-code">指数 {item.id}</span>
        <button type="button" className={linked?"linked":""} disabled={!industryId||Boolean(busy)} aria-pressed={linked} title={!industryId?"请先在上方选择二级产业":undefined} onClick={async()=>{
          setBusy(item.id);setError("");try{await post({action:"link",technologyId:industryId,indexId:item.id,linked:!linked});await load();}catch(cause){setError(cause instanceof Error?cause.message:"关联失败");}finally{setBusy("");}
        }}>{busy===item.id?"保存中…":linked?"取消关联":"关联产业"}</button></div>
      </article>;
    })}</div>
    {!loading&&result?.items.length===0&&<p className="empty">{search?"没有匹配的产业指数":"暂无指数，请点击抓取全部指数"}</p>}
    <div className="industry-index-pager"><span>第 {page}/{pages} 页</span><button type="button" disabled={loading||page<=1} onClick={()=>setPage(page-1)}>上一页</button><button type="button" disabled={loading||page>=pages} onClick={()=>setPage(page+1)}>下一页</button></div>
  </section>;
}
