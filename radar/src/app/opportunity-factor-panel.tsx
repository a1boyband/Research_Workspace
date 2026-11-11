"use client";
import { useUrlTab } from "./use-url-tab";
import { AccessibleTabBar } from "./accessible-tab-bar";

import { useEffect, useId, useState } from "react";
import type { StockProfile } from "@/lib/stock/store";
import type { StockQuote } from "@/lib/stock/stock-market";
import { defaultOpportunitySettings, factorPriceScenario, opportunityPointX, opportunityPointY, type FactorRecord, type OpportunitySettings } from "@/lib/stock/opportunity-factor";
import { layoutRadarLabels } from "@/lib/stock/radar-label-layout";
import { QUADRANT_WIDTH as W, QUADRANT_HEIGHT as H, QUADRANT_PLOT as P, QUADRANT_CENTER as C, QUADRANT_POINT_RADIUS, quadrantStockName } from "@/lib/stock/quadrant-chart";
import { technicalBuyPoints, type OpportunityTechnical } from "@/lib/stock/opportunity-technical";
import { xueqiuStockUrl } from "@/lib/stock/a-share";
import { opportunityQuadrantColors, opportunityQuadrantTextColors } from "@/lib/stock/quadrant-palette";
import { ExternalLink } from "lucide-react";

export type FactorData = { opportunityActivatedAt: string; opportunityResults: FactorRecord[]; opportunitySettings: OpportunitySettings[];
  opportunityStartDates: {profileId:string;startDate:string}[]; technicals?:Record<string,OpportunityTechnical> };
const usableStage=(record:FactorRecord)=>Boolean((record.stage&&/^[A-K]$/.test(record.stage))||record.stageAssumption==="A");
const stageOrder=(record:FactorRecord)=>record.stage||record.stageAssumption||"";
export function chosenFactor(data: FactorData, profileId: string) {
  return data.opportunityResults.filter(r=>r.profileId===profileId&&!r.contextChanged&&usableStage(r))
    .sort((a,b)=>stageOrder(b).localeCompare(stageOrder(a))||b.updatedAt.localeCompare(a.updatedAt)||a.product.localeCompare(b.product,"zh-CN"))[0];
}
function latestFactor(data: FactorData, profileId: string) {
  return data.opportunityResults.filter(r=>r.profileId===profileId&&usableStage(r))
    .sort((a,b)=>stageOrder(b).localeCompare(stageOrder(a))||b.updatedAt.localeCompare(a.updatedAt))[0];
}
const percent=(n:number|null|undefined)=>n==null?"待补充":`${n>=0?"+":""}${(n*100).toFixed(1)}%`;
const pointRadius=QUADRANT_POINT_RADIUS;

export function FactorQuadrantMap({profiles,quotes,industryNames,data,technologyId,simulatedPrices,selectedId,onSelect,selectedIds,onToggleBatch}:{profiles:StockProfile[];quotes:StockQuote[];industryNames:string[];data:FactorData;technologyId:string;simulatedPrices:Record<string,string>;selectedId:string;onSelect:(id:string)=>void;selectedIds:string[];onToggleBatch:(id:string)=>void}) {
  const clip=useId().replaceAll(":","");
  const settings=data.opportunitySettings.find(s=>s.technologyId===technologyId)||defaultOpportunitySettings(technologyId);
  const points=profiles.flatMap(profile=>{
    const record=chosenFactor(data,profile.id);if(!record)return [];
    const entered=simulatedPrices[profile.id];
    const simulated=entered && Number.isFinite(Number(entered)) && Number(entered)>0 ? Number(entered) : null;
    const quote=quotes.find(item=>item.ticker===profile.ticker);
    const assessment=factorPriceScenario(record,settings,quote?.priceCny??null,simulated).assessment;
    if(!assessment.zone)return [];
    const x=opportunityPointX(assessment.q!);
    const score=Math.max(0,Math.min(100,assessment.score));
    const y=opportunityPointY(score);
    return [{profile,record,assessment,x:P.x+x/100*P.width,y:P.y+(100-y)/100*P.height}];
  });
  const labels=layoutRadarLabels(points.map(p=>({id:p.profile.id,label:`${quadrantStockName(p.profile,quotes,industryNames)}${p.record.ruleChanged?" · 旧版分析":""}`,x:p.x,y:p.y,radius:pointRadius,priority:p.assessment.score+(p.profile.id===selectedId?10000:0)})),P,16);
  const hiddenCount=labels.filter(label=>label.hidden).length;
  const pending=profiles.filter(p=>!points.some(point=>point.profile.id===p.id));
  const hasSelection=points.some(point=>point.profile.id===selectedId);
  const orderedPoints=[...points].sort((a,b)=>Number(a.profile.id===selectedId)-Number(b.profile.id===selectedId));
  const orderedLabels=[...labels].sort((a,b)=>Number(a.id===selectedId)-Number(b.id===selectedId));
  const selectionClass=(id:string)=>hasSelection?(id===selectedId?" is-selected":" is-dimmed"):"";
  return <div className="investment-map-wrap">
    <p className="app-quadrant-axis">纵轴：产业机会空间 ↑　横轴：阶段调整后的相对溢价 →</p>
    <div className="app-winner-quadrant investment-quadrant"><svg className={`app-winner-map-svg investment-map-svg${hasSelection?" has-selection":""}`} viewBox={`0 0 ${W} ${H}`} aria-label="投资机会四象限；选择数据点或名称可查看公司判断">
      <defs><clipPath id={clip}><rect {...P} rx="10"/></clipPath></defs>
      <rect className="winner-map-plot" {...P} rx="10"/>
      <line className="winner-map-divider" x1={C.x} x2={C.x} y1={P.y} y2={P.y+P.height}/>
      <line className="winner-map-divider" x1={P.x} x2={P.x+P.width} y1={C.y} y2={C.y}/>
      {[{title:"黄金机会区",x:P.x+18,y:P.y+25,end:false,sub:"空间较大 · 相对溢价较低"},
        {title:"赢家/等待区",x:P.x+P.width-18,y:P.y+25,end:true,sub:"空间较大 · 相对溢价较高"},
        {title:"潜伏观察区",x:P.x+18,y:P.y+P.height-18,end:false,sub:"空间有限 · 相对溢价较低"},
        {title:"预期透支区",x:P.x+P.width-18,y:P.y+P.height-18,end:true,sub:"空间有限 · 相对溢价较高"}].map(z=><g key={z.title}>
          <text x={z.x} y={z.y} textAnchor={z.end?"end":"start"} className="winner-map-quadrant-label" style={{fill:opportunityQuadrantTextColors[z.title]}}>{z.title}</text>
          <text x={z.x} y={z.y<P.y+50?z.y+23:z.y-23} textAnchor={z.end?"end":"start"} className="investment-zone-subtitle">{z.sub}</text>
        </g>)}
      <g clipPath={`url(#${clip})`}>
        {orderedLabels.filter(l=>!l.hidden).map(l=><line key={`line-${l.id}`} className={`winner-map-leader-line${selectionClass(l.id)}`} x1={l.x} y1={l.y} x2={l.labelX+l.width/2} y2={l.labelY+l.height/2}/>)}
        {orderedPoints.map(p=><g className={`winner-map-company-point${selectionClass(p.profile.id)}`} key={p.profile.id} transform={`translate(${p.x}, ${p.y})`} role="button" tabIndex={0} aria-pressed={p.profile.id===selectedId} aria-label={`${quadrantStockName(p.profile,quotes,industryNames)}，${p.assessment.zone}，查看投资机会判断`} onClick={()=>onSelect(p.profile.id)} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();onSelect(p.profile.id);}}}>
          <circle className="winner-map-hit-area" r="20"/>
          <circle className="winner-map-point" r={pointRadius} fill={opportunityQuadrantColors[p.assessment.zone!]}/>
          <title>{p.profile.companyName} · {p.record.product} · {p.assessment.zone} · 置信度{p.assessment.confidence}</title>
        </g>)}
        {orderedLabels.filter(l=>!l.hidden).map(l=><g className={`winner-map-name-label${selectionClass(l.id)}`} key={`label-${l.id}`} role="button" tabIndex={0} aria-pressed={l.id===selectedId} aria-label={`查看${l.label}投资机会判断`} onClick={()=>onSelect(l.id)} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();onSelect(l.id);}}}>
          <rect x={l.labelX} y={l.labelY} width={l.width} height={l.height} rx="6"/>
          <text x={l.labelX+7} y={l.labelY+l.height/2} dominantBaseline="central">{l.displayLabel}</text>
        </g>)}
      </g>
      <text className="winner-map-axis-label" x={P.x} y={H-27}>相对溢价较低</text><text className="winner-map-axis-label" x={P.x+P.width} y={H-27} textAnchor="end">相对溢价较高</text>
    </svg></div>
    {hiddenCount>0&&<p className="winner-map-density-note">密集区域已隐藏 {hiddenCount} 个名称无法避让；仍可点击数据点查看判断。</p>}
    <small>{points.length} 家暂定落位 · {pending.length} 家待补充。纵向位置随空间分数变化，横向位置随 Q 的正负和幅度变化；阶段参考溢价 y 未经市场样本校准。</small>
    <div className="opportunity-stock-list" role="group" aria-label="选择要逐个分析的股票">{profiles.map(p=><label className={`opportunity-stock-choice${selectedIds.includes(p.id)?" selected":""}`} key={p.id}>
      <input type="checkbox" checked={selectedIds.includes(p.id)} aria-label={`选择${quadrantStockName(p,quotes,industryNames)}进行投资机会分析`} onChange={()=>{onToggleBatch(p.id);if(selectedId!==p.id)onSelect(p.id);}} />
      <span>{quadrantStockName(p,quotes,industryNames)} · {p.ticker}{pending.some(v=>v.id===p.id)?" · 待分析/补充":""}</span>
    </label>)}</div>
  </div>;
}

export function FactorDetail({profile,data,quote,busy,extraGaps,simulatedPrice,onSimulatedPriceChange,onSaveSettings,onSaveStartDate}:{profile:StockProfile;data:FactorData;quote:StockQuote|undefined;busy:boolean;
  extraGaps:string[];simulatedPrice:string;onSimulatedPriceChange:(value:string)=>void;onSaveSettings:(a:number,x:number)=>Promise<boolean>;onSaveStartDate:(date:string|null)=>Promise<boolean>}) {
  const [tab,setTab]=useUrlTab('opportunityTab','overview',["overview","space","pricing"] as const);

  const record=latestFactor(data,profile.id);
  const settings=data.opportunitySettings.find(s=>s.technologyId===profile.technologyId)||defaultOpportunitySettings(profile.technologyId);
  const [expectation,setExpectation]=useState(settings.expectation);
  const [windowDays,setWindowDays]=useState(settings.windowDays);
  const savedStartDate=data.opportunityStartDates.find(row=>row.profileId===profile.id)?.startDate||"";
  const [startDate,setStartDate]=useState(savedStartDate);
  useEffect(()=>{setExpectation(settings.expectation);setWindowDays(settings.windowDays);},[settings.technologyId,settings.expectation,settings.windowDays]);
  useEffect(()=>setStartDate(savedStartDate),[profile.id,savedStartDate]);
  const enteredPrice=simulatedPrice.trim();
  const parsedPrice=enteredPrice ? Number(enteredPrice) : null;
  const invalidPrice=enteredPrice !== "" && (parsedPrice==null || !Number.isFinite(parsedPrice) || parsedPrice<=0);
  const scenario=record?factorPriceScenario(record,settings,quote?.priceCny??null,invalidPrice?null:parsedPrice):null;
  const result=scenario?.assessment||null;
  const technical=data.technicals?.[profile.ticker];
  const buyPoints=record?technicalBuyPoints(technical,record,settings,quote?.priceCny??null,quote?.asOf??null):[];
  const quoteGaps=[
    !quote?.priceCny?"当前股票行情未取得；模拟股价只能参照上次分析的收盘价。":"",
    quote?.marketCapCny100m==null?"当前市值未取得；买入点只能展示参考股价。":"",
    record&&result&&result.score>=60&&result.q!=null&&buyPoints.length===0?
      "周/月/季买入参考点缺少至少 60 个交易日收盘价或有效计算参数；请重新运行投资机会分析更新行情。":"",
  ];
  const gaps=[...new Set([...(result?.gaps||[]),...extraGaps,...quoteGaps].filter(Boolean))];
  const stockName=quote?.name?.trim() || quadrantStockName(profile, []);
  const stockUrl=xueqiuStockUrl(profile.ticker);
  const currentMarketCap=quote?.marketCapCny100m??null;
  const simulatedMarketCap=parsedPrice!=null&&!invalidPrice&&quote?.priceCny&&currentMarketCap!=null
    ?currentMarketCap*parsedPrice/quote.priceCny:null;
  return <div className="opportunity-factor-detail">
    <div className="panel-title"><div><h3>{stockUrl?<a className="app-stock-name-link" href={stockUrl} target="_blank" rel="noopener noreferrer" aria-label={`在雪球查看${stockName}行情`}>{stockName}<ExternalLink size={15} aria-hidden="true" /></a>:stockName}</h3><small>{profile.ticker}</small></div></div>
    <AccessibleTabBar className="app-investment-tabs app-winner-tabs" label="投资机会详情模块" panelId="opportunity-detail-panel">
      {([ ["overview","总览"],["space","空间分析"],["pricing","股价分析"] ] as const).map(([id,label])=><button key={id} type="button" className={tab===id?"active":""} aria-current={tab===id?"page":undefined} onClick={()=>setTab(id)}>{label}</button>)}
    </AccessibleTabBar><div id="opportunity-detail-panel" role="tabpanel" aria-label="投资机会详情模块" tabIndex={0}>
    {tab==="overview"&&<div className="app-investment-tab-panel">
      <div className="app-investment-kpis">
        <div><span>当前股价</span><strong>{quote?.priceCny == null?"—":quote.priceCny.toFixed(2)}</strong><small>{quote?.priceCny == null?"暂无行情":"元 · 真实行情"}</small></div>
        <div><span>当前市值</span><strong>{currentMarketCap == null?"—":currentMarketCap.toFixed(1)}</strong><small>{currentMarketCap == null?"暂无行情":"亿元 · 真实行情"}</small></div>
        <div><span>置信度</span><strong>{result?.confidence||"待分析"}</strong><small>{result?.boundary?"边界附近":""}</small></div>
      </div>
      {quote&&<small className="opportunity-meta">当前行情截至 {quote.asOf}</small>}
      <div className="opportunity-simulation"><label htmlFor={`simulated-price-${profile.id}`}>模拟股价（元）</label>
        <div><input id={`simulated-price-${profile.id}`} type="number" min="0.01" step="0.01" inputMode="decimal" placeholder={quote?.priceCny?.toFixed(2)||record?.pricing?.latestPrice?.toFixed(2)||"输入价格"}
          value={simulatedPrice} onChange={event=>onSimulatedPriceChange(event.target.value)} aria-invalid={invalidPrice||undefined} />
          {enteredPrice&&<button type="button" className="app-action-button" onClick={()=>onSimulatedPriceChange("")}>恢复真实股价</button>}</div>
        <small>{invalidPrice?"请输入大于 0 的股价；当前仍显示真实行情计算结果。":enteredPrice?
          `按 ${parsedPrice!.toFixed(2)} 元试算；模拟市值 ${simulatedMarketCap==null?"缺少真实市值":`${simulatedMarketCap.toFixed(1)} 亿元`}。左图已同步；下方买入价位仍按真实行情计算。`:
          "输入后立即重算 Q 与左图点位；不修改真实行情或历史分析记录。"}</small>
      </div>
      <div className="opportunity-verdict" data-zone={result?.zone || ""}><strong>{result?.zone||"待补充，暂不落位"}</strong></div>
      {record&&<p className="opportunity-selected-direction">{settings.researchMode==="mature"?"成熟行业不使用 A–K 技术阶段；y 暂按 1.00 基准计算。":<>阶段依据：{record.product} · {record.stage?
        `${record.stage} 阶段。系统从该公司已有当前阶段的节点中取最靠后的阶段计算。`:
        "真实阶段待核验；仅本次机会计算暂用 A 档（y=1.00），不代表已达到 A 阶段。"}</>}</p>}
      {scenario&&result?.q!=null&&record?.pricing&&<div className="opportunity-calculation">
        <strong>计算公式与结果{enteredPrice&&!invalidPrice?" · 模拟股价":" · 真实股价"}</strong>
        <p>z = ({scenario.comparablePrice?.toFixed(2)} ÷ {record.pricing.basePrice.toFixed(2)}) ÷ (1 + {percent(record.pricing.industryReturn)}) − 1 = {percent(scenario.industryExcess)}</p>
        <p>Q = (1 + {percent(scenario.industryExcess)}) ÷ {result.stageReference.factor.toFixed(2)} − 1 = <b>{percent(result.q)}</b></p>
        <small>z 是中间值；Q={percent(result.q)} 将横轴放在{result.q<=0?"左":"右"}半区，图内横向位置约 {opportunityPointX(result.q).toFixed(1)}%。空间分数 {result.score.toFixed(1)} 将纵轴放在{result.score>=60?"上":"下"}半区，图内纵向位置约 {opportunityPointY(result.score).toFixed(1)}%；因此为{result.zone}。位置比例仅用于象限内可视化，不是收益预测。</small>
        <small>价格按关联前与最新前复权收盘价的可比口径计算；模拟时仅替换公司最新价格。</small>
      </div>}
      {scenario&&<div className="opportunity-buy-section"><h4>三个推荐买入点 <small>基于真实行情 · 周/月/季收盘价与 RSI</small></h4>
        {buyPoints.length===3?<><div className="opportunity-buy-points">{buyPoints.map((point)=><div className="opportunity-buy-card" key={point.horizon}>
          <span>{point.horizon}线参考股价</span><strong>{point.price.toFixed(2)} <small>元</small></strong>
        </div>)}</div><ul className="opportunity-buy-reasons">{buyPoints.map((point)=><li key={point.horizon}>{point.horizon}线：{point.reason}</li>)}</ul>
          <small>RSI(14)：{technical?.rsi14.toFixed(1)}；行情截至 {technical?.asOf}。仅使用真实行情，模拟股价不改变价位。<a href={technical?.sourceUrl} target="_blank" rel="noreferrer">查看日线来源 ↗</a></small>
          <small>收盘低位与历史波动区间是条件性研究参考；跌破低位或 RSI 超卖均不保证反弹，不代表目标价。</small></>:
          <p className="opportunity-meta">{result?.score!=null&&result.score<60?"产业机会空间尚未达到黄金区分界（60 分），暂不提供买入价位。":"缺少周/月/季价格数据或有效象限判断，暂无法给出三个价位。"}</p>}
      </div>}
      {result?<>
        <details className="opportunity-factor-section" open={gaps.length>0}><summary>数据缺口与计算口径（{gaps.length}）</summary>{gaps.length?<ul>{gaps.map(g=><li key={g}>{g}</li>)}</ul>:<p>暂无记录的缺口。</p>}</details>
        <details className="opportunity-factor-section"><summary>规则与依据</summary><p>空间分界 60 分，相对溢价分界 0；空间距分界 5 分或 Q 距分界 5 个百分点内标记边界附近。权重与阈值是研究参数，未经收益回测校准。</p><p>{settings.researchMode==="mature"?"成熟行业空间评分只使用产业预期与企业重要性，按 30:20 归一化；产业链能力不参与。":"空间评分使用产业预期、企业重要性与产业链能力，按 30:20:35 归一化。"}L1/L2/L3 为 90/65/40 分。</p><p>y 是演示用阶段参考溢价：A=1.00，每升一级加 0.05，G=1.30，K=1.50。它不是市场统计或合理估值标准，后续需按技术类别、企业角色、市场环境及阶段迁移样本校准。</p>
          <div className="opportunity-source-links">{record!.sourceUrls.map((url,i)=><a key={url} href={url} target="_blank" rel="noreferrer">依据 {i+1} ↗</a>)}</div>
          {record!.skillHash&&<small>采集规则版本：{record!.skillHash.slice(0,12)}</small>}
        </details>
        <p className="opportunity-meta">上次分析：{new Date(record!.updatedAt).toLocaleString("zh-CN")} · 行情截至 {record!.pricing?.asOf||"待补充"}</p>
      </>:<details className="opportunity-factor-section" open><summary>数据缺口与计算口径（{Math.max(1,gaps.length)}）</summary>
        <ul>{(gaps.length?gaps:["尚无可计算的机会分析结果，请运行投资机会分析。"]).map(g=><li key={g}>{g}</li>)}</ul></details>}
    </div>}
    {tab==="space"&&<div className="app-investment-tab-panel">
      <form className="opportunity-settings opportunity-tab-setting" onSubmit={async e=>{e.preventDefault();await onSaveSettings(expectation,settings.windowDays);}}>
        <label>产业未来预期 <output>{expectation} / 100</output><input aria-label="产业未来预期" type="range" min="0" max="100" value={expectation} onChange={e=>setExpectation(Number(e.target.value))} disabled={busy}/></label>
        <button className="app-action-button primary" type="submit" disabled={busy||expectation===settings.expectation}>保存产业预期</button>
        <small>同一产业的股票共用该预期值；保存后立即重算空间分数并更新四象限。分数不是预期涨幅。</small>
      </form>
      {record&&result?<>
      <section className="opportunity-factor-section"><h4>产业机会空间 <strong>{result.score.toFixed(1)} / 100</strong></h4>
        <dl><div><dt>产业预期 · {settings.researchMode==="mature"?"30/50":"30/85"}</dt><dd>{result.a}</dd></div><div><dt>企业重要性 · {settings.researchMode==="mature"?"20/50":"20/85"}</dt><dd>{record.importance||"未知"} · {result.b}</dd></div>
          {settings.researchMode!=="mature"&&<div><dt>产业链能力 · 35/85</dt><dd>{result.c.toFixed(1)}</dd></div>}</dl>
        {settings.researchMode!=="mature"&&<p>横向覆盖：{record.breadth??"未知"}；节点核心瓶颈能力：{record.criticality??"未知"}{record.criticalitySource==="default"?"（缺少有效 AI 评分，暂用 50）":record.criticalitySource==="model"?"（AI 判断）":""}。c = 30% 横向 + 70% 节点能力。</p>}
        <p>{record.chainExplanation||"当前产业画像中的节点与角色待补充。"}</p>
        {record.chainNodes.length>0&&<p>相关环节：{record.chainNodes.join("；")}</p>}
      </section>
    </>:<p className="empty">暂无产业机会空间分析。</p>}</div>}
    {tab==="pricing"&&<div className="app-investment-tab-panel">
      <form className="opportunity-settings opportunity-tab-setting" onSubmit={async e=>{e.preventDefault();await onSaveSettings(settings.expectation,windowDays);}}>
        <label>{settings.researchMode==="mature"?"历史窗口 x（自然日）":"关联前历史窗口 x（自然日）"}<input aria-label="历史窗口" type="number" min="20" max="3653" step="1" required value={windowDays} onChange={e=>setWindowDays(e.target.valueAsNumber)} disabled={busy}/></label>
        <button className="app-action-button primary" type="submit" disabled={busy||!Number.isInteger(windowDays)||windowDays<20||windowDays>3653||windowDays===settings.windowDays}>保存历史窗口</button>
        <small>{settings.researchMode==="mature"?"默认取两年前同日附近的交易价格；调整窗口后从最新行情日期向前回看。":"默认回看 365 个自然日。"}同一产业的股票共用 x；若产业指数晚于起点，默认改用指数首日。修改后需重新运行投资机会分析。</small>
      </form>
      <form className="opportunity-settings opportunity-tab-setting" onSubmit={async e=>{e.preventDefault();await onSaveStartDate(startDate||null);}}>
        <label>自定义起始日（当前股票）<input aria-label="自定义起始日" type="date" value={startDate} onChange={e=>setStartDate(e.target.value)} disabled={busy}/></label>
        <button className="app-action-button primary" type="submit" disabled={busy||startDate===savedStartDate}>保存起始日</button>
        <small>留空采用默认规则；手动日期早于产业指数首日时，投资机会分析会报错。各行情序列取起始日前后最近的可用日期。</small>
      </form>
      {record&&result?<>
      <section className="opportunity-factor-section"><h4>市场预期计入程度</h4>
        {settings.researchMode==="mature"?<p>默认基准日：最新行情日期的两年前同日，取附近有效交易日。</p>:record.association?<p>最早找到的关联：<a href={record.association.sourceUrl} target="_blank" rel="noreferrer">{record.association.date} ↗</a><br/>{record.association.description}</p>:<p>关联起点待补充。</p>}
        <dl><div><dt>起始日股价（前复权）</dt><dd>{record.pricing?.basePrice.toFixed(2)??"待补充"}</dd></div>
          <div><dt>最新股价（日线收盘，前复权）</dt><dd>{record.pricing?.latestPrice?.toFixed(2)??"待补充"}</dd></div>
          <div><dt>股价相对基准涨幅</dt><dd>{percent(record.pricing?.stockReturn)}</dd></div>
          <div><dt>相对沪深300收益</dt><dd>{percent(record.pricing?.marketExcess)}</dd></div>
          <div><dt>产业指数同期涨幅</dt><dd>{percent(record.pricing?.industryReturn)}</dd></div>
          <div><dt>z 相对产业收益</dt><dd>{percent(record.pricing?.industryExcess)}</dd></div>
          <div><dt>y 阶段参考溢价（{record.stage||"A 档计算默认，真实阶段未知"}）</dt><dd>{result.stageReference.factor.toFixed(2)}× · 演示假设，未校准</dd></div>
          <div><dt>Q 阶段调整后的相对溢价</dt><dd>{percent(result.q)}</dd></div></dl>
        {record.pricing&&<p>请求起始日：{record.pricing.requestedStartDate||"待补充"}；实际基准日期：{record.pricing.baselineStart}{record.pricing.baselineEnd!==record.pricing.baselineStart?` 至 ${record.pricing.baselineEnd}`:""}；产业指数首日：{record.pricing.benchmarkFirstDate||"待补充"}；最新交易日：{record.pricing.asOf}；产业基准：{record.pricing.benchmarkName||"待补充"}。</p>}
        <small>Q = (1 + z) ÷ y − 1。股价采用前复权日线收盘价；指数为价格指数，分红口径可能不同。相对表现不等于该产业的独立贡献，也不代表目标价或低估幅度。</small>
      </section>
    </>:<p className="empty">暂无市场预期分析。</p>}</div>}
</div>
  </div>;
}
