"use client";

import { useEffect, useId, useState } from "react";
import type { StockProfile } from "@/lib/stock/store";
import type { StockQuote } from "@/lib/stock/stock-market";
import { assessFactor, defaultOpportunitySettings, type FactorRecord, type OpportunitySettings } from "@/lib/stock/opportunity-factor";
import { layoutRadarLabels } from "@/lib/stock/radar-label-layout";
import { QUADRANT_WIDTH as W, QUADRANT_HEIGHT as H, QUADRANT_PLOT as P, QUADRANT_CENTER as C } from "@/lib/stock/quadrant-chart";

export type FactorData = { opportunityActivatedAt: string; opportunityResults: FactorRecord[]; opportunitySettings: OpportunitySettings[];
  opportunityStartDates: {profileId:string;startDate:string}[] };
export function chosenFactor(data: FactorData, profileId: string) {
  return data.opportunityResults.filter(r=>r.profileId===profileId&&!r.contextChanged&&r.stage&&/^[A-K]$/.test(r.stage))
    .sort((a,b)=>b.stage!.localeCompare(a.stage!)||b.updatedAt.localeCompare(a.updatedAt)||a.product.localeCompare(b.product,"zh-CN"))[0];
}
function latestFactor(data: FactorData, profileId: string) {
  return data.opportunityResults.filter(r=>r.profileId===profileId&&r.stage&&/^[A-K]$/.test(r.stage))
    .sort((a,b)=>b.stage!.localeCompare(a.stage!)||b.updatedAt.localeCompare(a.updatedAt))[0];
}
const percent=(n:number|null|undefined)=>n==null?"待补充":`${n>=0?"+":""}${(n*100).toFixed(1)}%`;
const colors:Record<string,string>={"黄金机会区":"#247d66","赢家/等待区":"#b57820","潜伏观察区":"#387ba7","预期透支区":"#b74646"};
const pointRadius=8;

export function FactorQuadrantMap({profiles,data,technologyId,onSelect}:{profiles:StockProfile[];data:FactorData;technologyId:string;onSelect:(id:string)=>void}) {
  const clip=useId().replaceAll(":","");
  const settings=data.opportunitySettings.find(s=>s.technologyId===technologyId)||defaultOpportunitySettings(technologyId);
  const points=profiles.flatMap(profile=>{
    const record=chosenFactor(data,profile.id);if(!record)return [];
    const assessment=assessFactor(record,settings);if(!assessment.zone)return [];
    let hash=0;for(const c of profile.ticker)hash=(Math.imul(hash,31)+c.charCodeAt(0))>>>0;
    const x=(assessment.q!>0?62:12)+(hash%997)/997*26;
    const score=Math.max(0,Math.min(100,assessment.score));
    const y=score>=60?62+(score-60)/40*26:12+score/60*26;
    return [{profile,record,assessment,x:P.x+x/100*P.width,y:P.y+(100-y)/100*P.height}];
  });
  const labels=layoutRadarLabels(points.map(p=>({id:p.profile.id,label:p.profile.companyName,x:p.x,y:p.y,radius:pointRadius,priority:p.assessment.score})),P,16);
  const pending=profiles.filter(p=>!points.some(point=>point.profile.id===p.id));
  return <div className="investment-map-wrap">
    <p className="app-quadrant-axis">纵轴：产业机会空间 ↑　横轴：阶段调整后的相对溢价 →</p>
    <div className="app-winner-quadrant investment-quadrant"><svg className="app-winner-map-svg investment-map-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="投资机会四象限；点位仅表示所属象限，可通过下方股票按钮查看详情">
      <defs><clipPath id={clip}><rect {...P} rx="10"/></clipPath></defs>
      <rect className="winner-map-plot" {...P} rx="10"/>
      <line className="winner-map-divider" x1={C.x} x2={C.x} y1={P.y} y2={P.y+P.height}/>
      <line className="winner-map-divider" x1={P.x} x2={P.x+P.width} y1={C.y} y2={C.y}/>
      {[{title:"黄金机会区",x:P.x+18,y:P.y+25,end:false,sub:"空间较大 · 相对溢价较低"},
        {title:"赢家/等待区",x:P.x+P.width-18,y:P.y+25,end:true,sub:"空间较大 · 相对溢价较高"},
        {title:"潜伏观察区",x:P.x+18,y:P.y+P.height-18,end:false,sub:"空间有限 · 相对溢价较低"},
        {title:"预期透支区",x:P.x+P.width-18,y:P.y+P.height-18,end:true,sub:"空间有限 · 相对溢价较高"}].map(z=><g key={z.title}>
          <text x={z.x} y={z.y} textAnchor={z.end?"end":"start"} className="winner-map-quadrant-label" fill={colors[z.title]}>{z.title}</text>
          <text x={z.x} y={z.y<P.y+50?z.y+23:z.y-23} textAnchor={z.end?"end":"start"} className="investment-zone-subtitle">{z.sub}</text>
        </g>)}
      <g clipPath={`url(#${clip})`}>
        {labels.filter(l=>!l.hidden).map(l=><line key={`line-${l.id}`} className="winner-map-leader-line" x1={l.x} y1={l.y} x2={l.labelX+l.width/2} y2={l.labelY+l.height/2}/>)}
        {points.map(p=><g key={p.profile.id} role="button" tabIndex={0} aria-label={`${p.profile.companyName}，${p.assessment.zone}`} onClick={()=>onSelect(p.profile.id)} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();onSelect(p.profile.id);}}}>
          <circle cx={p.x} cy={p.y} r={pointRadius} fill={colors[p.assessment.zone!]} stroke="white" strokeWidth="2"/>
          <title>{p.profile.companyName} · {p.record.product} · {p.assessment.zone} · 置信度{p.assessment.confidence}</title>
        </g>)}
        {labels.filter(l=>!l.hidden).map(l=><text key={l.id} x={l.labelX} y={l.labelY+l.height-3} className="winner-map-stock-label" onClick={()=>onSelect(l.id)}>{profiles.find(p=>p.id===l.id)?.companyName}</text>)}
      </g>
      <text className="winner-map-axis-label" x={P.x} y={H-27}>相对溢价较低</text><text className="winner-map-axis-label" x={P.x+P.width} y={H-27} textAnchor="end">相对溢价较高</text>
    </svg></div>
    <small>{points.length} 家暂定落位 · {pending.length} 家待补充。点位的纵向位置随空间分数变化，横向位置仅表示相对溢价所在半区；阶段参考溢价 y 未经市场样本校准。</small>
    <div className="opportunity-stock-list">{profiles.map(p=><button type="button" className="app-action-button" key={p.id} onClick={()=>onSelect(p.id)}>{p.companyName} · {p.ticker}{pending.some(v=>v.id===p.id)?" · 待分析/补充":""}</button>)}</div>
  </div>;
}

export function FactorDetail({profile,data,quote,busy,watched,onWatch,onSaveSettings,onSaveStartDate}:{profile:StockProfile;data:FactorData;quote:StockQuote|undefined;busy:boolean;
  watched:boolean;onWatch:()=>void;onSaveSettings:(a:number,x:number)=>Promise<boolean>;onSaveStartDate:(date:string|null)=>Promise<boolean>}) {
  const [tab,setTab]=useState<"overview"|"space"|"pricing">("overview");
  useEffect(()=>setTab("overview"),[profile.id]);
  const record=latestFactor(data,profile.id);
  const settings=data.opportunitySettings.find(s=>s.technologyId===profile.technologyId)||defaultOpportunitySettings(profile.technologyId);
  const [expectation,setExpectation]=useState(settings.expectation);
  const [windowDays,setWindowDays]=useState(settings.windowDays);
  const savedStartDate=data.opportunityStartDates.find(row=>row.profileId===profile.id)?.startDate||"";
  const [startDate,setStartDate]=useState(savedStartDate);
  useEffect(()=>{setExpectation(settings.expectation);setWindowDays(settings.windowDays);},[settings.technologyId,settings.expectation,settings.windowDays]);
  useEffect(()=>setStartDate(savedStartDate),[profile.id,savedStartDate]);
  const result=record?assessFactor(record,settings):null;
  return <div className="opportunity-factor-detail">
    <div className="panel-title"><div><h3>{profile.companyName}</h3><small>{profile.ticker}</small></div><button type="button" className="app-action-button" disabled={busy} onClick={onWatch}>{watched?"取消观察":"加入观察"}</button></div>
    <nav className="app-investment-tabs app-winner-tabs" aria-label="投资机会详情模块">
      {([ ["overview","总览"],["space","空间分析"],["pricing","股价分析"] ] as const).map(([id,label])=><button key={id} type="button" className={tab===id?"active":""} aria-current={tab===id?"page":undefined} onClick={()=>setTab(id)}>{label}</button>)}
    </nav>
    {tab==="overview"&&<div className="app-investment-tab-panel">
      <div className="app-investment-kpis">
        <div><span>当前股价</span><strong>{quote?.priceCny == null?"—":quote.priceCny.toFixed(2)}</strong><small>{quote?.priceCny == null?"暂无行情":"元"}</small></div>
        <div><span>当前市值</span><strong>{quote?.marketCapCny100m == null?"—":quote.marketCapCny100m.toFixed(1)}</strong><small>{quote?.marketCapCny100m == null?"暂无行情":"亿元"}</small></div>
        <div><span>置信度</span><strong>{result?.confidence||"待分析"}</strong><small>{result?.boundary?"边界附近":""}</small></div>
      </div>
      {quote&&<small className="opportunity-meta">当前行情截至 {quote.asOf}</small>}
      <div className="opportunity-verdict"><strong>{result?.zone||"待补充，暂不落位"}</strong></div>
      {record&&<p className="opportunity-selected-direction">阶段依据：{record.product} · {record.stage} 阶段。系统从该公司已有当前阶段的节点中取最靠后的阶段计算。</p>}
      {result?<>
        <details className="opportunity-factor-section" open><summary>数据缺口与计算口径（{result.gaps.length}）</summary>{result.gaps.length?<ul>{result.gaps.map(g=><li key={g}>{g}</li>)}</ul>:<p>暂无记录的缺口。</p>}</details>
        <details className="opportunity-factor-section"><summary>规则与依据</summary><p>空间分界 60 分，相对溢价分界 0；空间距分界 5 分或 Q 距分界 5 个百分点内标记边界附近。权重与阈值是研究参数，未经收益回测校准。</p><p>空间评分只使用 a、b、c，按原有 30:20:35 比例归一化；L1/L2/L3 为 90/65/40 分。横向覆盖按去重环节计分，1–4 个环节分别为 40/60/80/100 分。</p><p>y 是演示用阶段参考溢价：A=1.00，每升一级加 0.05，G=1.30，K=1.50。它不是市场统计或合理估值标准，后续需按技术类别、企业角色、市场环境及阶段迁移样本校准。</p>
          <div className="opportunity-source-links">{record!.sourceUrls.map((url,i)=><a key={url} href={url} target="_blank" rel="noreferrer">依据 {i+1} ↗</a>)}</div>
          {record!.skillHash&&<small>采集规则版本：{record!.skillHash.slice(0,12)}</small>}
        </details>
        <p className="opportunity-meta">上次分析：{new Date(record!.updatedAt).toLocaleString("zh-CN")} · 行情截至 {record!.pricing?.asOf||"待补充"}</p>
      </>:<p className="empty">点击投资机会分析，核查产业链能力、关联事件和行情。</p>}
    </div>}
    {tab==="space"&&<div className="app-investment-tab-panel">
      <form className="opportunity-settings opportunity-tab-setting" onSubmit={async e=>{e.preventDefault();await onSaveSettings(expectation,settings.windowDays);}}>
        <label>产业未来预期 <output>{expectation} / 100</output><input aria-label="产业未来预期" type="range" min="0" max="100" value={expectation} onChange={e=>setExpectation(Number(e.target.value))} disabled={busy}/></label>
        <button className="app-action-button primary" type="submit" disabled={busy||expectation===settings.expectation}>保存产业预期</button>
        <small>同一产业的股票共用该预期值；保存后立即重算空间分数并更新四象限。分数不是预期涨幅。</small>
      </form>
      {record&&result?<>
      <section className="opportunity-factor-section"><h4>产业机会空间 <strong>{result.score.toFixed(1)} / 100</strong></h4>
        <dl><div><dt>a 产业预期 · 30/85</dt><dd>{result.a}</dd></div><div><dt>b 企业重要性 · 20/85</dt><dd>{record.importance||"未知"} · {result.b}</dd></div>
          <div><dt>c 产业链能力 · 35/85</dt><dd>{result.c.toFixed(1)}</dd></div></dl>
        <p>横向覆盖：{record.breadth??"未知"}；核心瓶颈能力：{record.criticality??"未知"}。c = 30% 横向 + 70% 核心能力。</p>
        <p>{record.chainExplanation||"产品对应的核心瓶颈能力待补充。"}</p>
        {record.chainNodes.length>0&&<p>相关环节：{record.chainNodes.join("；")}</p>}
      </section>
    </>:<p className="empty">暂无产业机会空间分析。</p>}</div>}
    {tab==="pricing"&&<div className="app-investment-tab-panel">
      <form className="opportunity-settings opportunity-tab-setting" onSubmit={async e=>{e.preventDefault();await onSaveSettings(settings.expectation,windowDays);}}>
        <label>关联前历史窗口 x（自然日）<input aria-label="关联前历史窗口" type="number" min="20" max="730" step="1" required value={windowDays} onChange={e=>setWindowDays(e.target.valueAsNumber)} disabled={busy}/></label>
        <button className="app-action-button primary" type="submit" disabled={busy||!Number.isInteger(windowDays)||windowDays<20||windowDays>730||windowDays===settings.windowDays}>保存历史窗口</button>
        <small>默认回看 365 个自然日。同一产业的股票共用 x；若产业指数晚于关联日开始，默认改用指数首日。修改后需重新运行投资机会分析。</small>
      </form>
      <form className="opportunity-settings opportunity-tab-setting" onSubmit={async e=>{e.preventDefault();await onSaveStartDate(startDate||null);}}>
        <label>自定义起始日（当前股票）<input aria-label="自定义起始日" type="date" value={startDate} onChange={e=>setStartDate(e.target.value)} disabled={busy}/></label>
        <button className="app-action-button primary" type="submit" disabled={busy||startDate===savedStartDate}>保存起始日</button>
        <small>留空采用默认规则；手动日期早于产业指数首日时，投资机会分析会报错。日期按该日或之后首个三方共同交易日计算。</small>
      </form>
      {record&&result?<>
      <section className="opportunity-factor-section"><h4>市场预期计入程度</h4>
        {record.association?<p>最早找到的关联：<a href={record.association.sourceUrl} target="_blank" rel="noreferrer">{record.association.date} ↗</a><br/>{record.association.description}</p>:<p>关联起点待补充。</p>}
        <dl><div><dt>起始日股价（前复权）</dt><dd>{record.pricing?.basePrice.toFixed(2)??"待补充"}</dd></div>
          <div><dt>最新股价（日线收盘，前复权）</dt><dd>{record.pricing?.latestPrice?.toFixed(2)??"待补充"}</dd></div>
          <div><dt>股价相对基准涨幅</dt><dd>{percent(record.pricing?.stockReturn)}</dd></div>
          <div><dt>相对沪深300收益</dt><dd>{percent(record.pricing?.marketExcess)}</dd></div>
          <div><dt>产业指数同期涨幅</dt><dd>{percent(record.pricing?.industryReturn)}</dd></div>
          <div><dt>z 相对产业收益</dt><dd>{percent(record.pricing?.industryExcess)}</dd></div>
          <div><dt>y 阶段参考溢价（{record.stage||"阶段未知"}）</dt><dd>{result.stageReference.factor.toFixed(2)}× · 演示假设，未校准</dd></div>
          <div><dt>Q 阶段调整后的相对溢价</dt><dd>{percent(result.q)}</dd></div></dl>
        {record.pricing&&<p>请求起始日：{record.pricing.requestedStartDate||"待补充"}；实际共同交易日：{record.pricing.baselineStart}；产业指数首日：{record.pricing.benchmarkFirstDate||"待补充"}；最新交易日：{record.pricing.asOf}；产业基准：{record.pricing.benchmarkName||"待补充"}。</p>}
        <small>Q = (1 + z) ÷ y − 1。股价采用前复权日线收盘价；指数为价格指数，分红口径可能不同。相对表现不等于该产业的独立贡献，也不代表目标价或低估幅度。</small>
      </section>
    </>:<p className="empty">暂无市场预期分析。</p>}</div>}
  </div>;
}
