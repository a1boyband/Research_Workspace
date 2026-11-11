/** V6.5: model-scored node capability with an explicit neutral fallback. */
export const FACTOR_VERSION = "opportunity-factor-v6.6";
export type ResearchMode = "technology" | "mature";
// V6.6 added the mature-industry branch; the technology calculation stayed at V6.5.
export const compatibleFactorVersion = (version: string, mode: ResearchMode) =>
  version === FACTOR_VERSION || (mode === "technology" && version === "opportunity-factor-v6.5");
export type OpportunitySettings = { technologyId: string; expectation: number; windowDays: number; updatedAt: string; researchMode?: ResearchMode };
export type DailyPrice = { date: string; close: number };
export type Association = { date: string; description: string; sourceUrl: string; quote: string };
export type FactorPricing = { baselineStart: string; baselineEnd: string; asOf: string; sampleCount: number;
  basePrice: number; latestPrice: number; stockReturn: number; marketReturn: number;
  industryReturn: number | null; marketExcess: number; industryExcess: number | null;
  benchmarkName: string | null; benchmarkId: string | null; sourceUrls: string[]; eventAgeDays: number;
  benchmarkIds?: string[]; benchmarkMode?: "single" | "average";
  benchmarkAsOfDates?: string[];
  baselineDates?: {stock:string;market:string;industry:string[]};
  requestedStartDate?: string; benchmarkFirstDate?: string | null; startDateMode?: "manual" | "index-first" | "stock-first" | "association-window" };
export type StageReference = { factor: number; count: number; calibrated: boolean; sampleIds: string[] };
export type FactorRecord = { version: typeof FACTOR_VERSION; profileId: string; technologyId: string; ticker: string;
  researchMode?: ResearchMode;
  companyName: string; product: string; stage: string | null; stageAssumption?: "A" | null; importance: "L1" | "L2" | "L3" | "L4" | null;
  breadth: number | null; criticality: number | null; criticalitySource?: "model" | "default"; chainExplanation: string; chainNodes: string[];
  association: Association | null; pricing: FactorPricing | null;
  stageReference: StageReference; gaps: string[]; sourceUrls: string[]; updatedAt: string;
  inputFingerprint: string; windowDays: number; startDateOverride?: string | null; model: string; contextChanged?: boolean; ruleChanged?: boolean; skillHash?: string };
export const neutralStage: StageReference = { factor: 1, count: 0, calibrated: false, sampleIds: [] };
export const defaultOpportunitySettings = (technologyId: string, researchMode: ResearchMode = "technology"): OpportunitySettings => ({ technologyId, expectation: researchMode === "mature" ? 30 : 50, windowDays: researchMode === "mature" ? 730 : 365, updatedAt: "", researchMode });
export function validateOpportunitySettings(a: unknown, x: unknown) {
  if (typeof a !== "number" || !Number.isFinite(a) || a < 0 || a > 100 ||
    typeof x !== "number" || !Number.isInteger(x) || x < 20 || x > 3653)
    throw new Error("产业预期须为 0–100 分，历史窗口须为 20–3653 个自然日");
  return { expectation: a, windowDays: x };
}
export const median = (values: number[]) => { const sorted = [...values].sort((a,b)=>a-b); const m = Math.floor(sorted.length / 2);
  return sorted.length ? sorted.length % 2 ? sorted[m] : (sorted[m-1]+sorted[m])/2 : 0; };
export const relativeReturn = (stock: number, benchmark: number) => (1 + stock) / (1 + benchmark) - 1;
export function validateStartDate(value: unknown): string | null {
  if(value == null || value === "")return null;
  if(typeof value!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0,10)!==value || value>new Date().toISOString().slice(0,10))
    throw new Error("起始日须为不晚于今天的有效日期");
  return value;
}
export class StartDateBeforeIndustryError extends Error {}
const validPrices = (rows: DailyPrice[]) => [...new Map(rows.filter(r=> /^\d{4}-\d{2}-\d{2}$/.test(r.date) && Number.isFinite(r.close) && r.close > 0)
  .map(r=>[r.date,r])).values()].sort((a,b)=>a.date.localeCompare(b.date));

export function factorBaselineDate(associationDate: string, windowDays: number, indexFirstDates: string[], startDateOverride: string | null = null, researchMode: ResearchMode = "technology") {
  validateOpportunitySettings(50,windowDays);
  const start=new Date(`${associationDate}T00:00:00Z`);
  if(Number.isNaN(start.getTime()))throw new Error("关联日期无效");
  if (researchMode === "mature" && windowDays === 730) {
    const month=start.getUTCMonth();
    start.setUTCFullYear(start.getUTCFullYear()-2);
    if(start.getUTCMonth()!==month)start.setUTCDate(0);
  } else start.setUTCDate(start.getUTCDate()-windowDays);
  const windowStart=start.toISOString().slice(0,10);
  const indexFirst=indexFirstDates.reduce<string|null>((latest,value)=>value && (!latest||value>latest)?value:latest,null);
  const manual=validateStartDate(startDateOverride);
  if(manual && indexFirst && manual<indexFirst)
    throw new StartDateBeforeIndustryError(`自定义起始日 ${manual} 早于产业指数首日 ${indexFirst}，请调整起始日`);
  const mode: "manual" | "index-first" | "association-window"=manual?"manual":indexFirst && indexFirst>windowStart?"index-first":"association-window";
  return {startDate:manual || (mode==="index-first"?indexFirst!:windowStart),indexFirst,mode};
}

/** Use each series' nearest available baseline and latest available close. */
export function priceComparison(stock: DailyPrice[], market: DailyPrice[], industry: DailyPrice[] | DailyPrice[][], associationDate: string,
  windowDays: number, benchmark: { id: string; name: string } | { id: string; name: string }[] | null, sourceUrls: string[], today = new Date(), startDateOverride: string | null = null, researchMode: ResearchMode = "technology"): FactorPricing {
  validateOpportunitySettings(50, windowDays);
  const bars = validPrices(stock).filter(r=>r.date<=today.toISOString().slice(0,10));
  const marketBars=validPrices(market);
  const benchmarks=benchmark ? Array.isArray(benchmark)?benchmark:[benchmark] : [];
  const industrySeries=benchmarks.map((_,i)=>validPrices(Array.isArray(industry[0])?(industry as DailyPrice[][])[i]||[]:industry as DailyPrice[]));
  const planned=factorBaselineDate(associationDate,windowDays,industrySeries.map(rows=>rows[0]?.date||""),startDateOverride,researchMode);
  const indexFirst=planned.indexFirst;
  const stockFirst=bars[0]?.date;
  if(startDateOverride && stockFirst && planned.startDate<stockFirst)
    throw new Error(`自定义起始日 ${planned.startDate} 早于股票首个交易日 ${stockFirst}，请调整起始日`);
  const startDate=!startDateOverride && stockFirst && stockFirst>planned.startDate?stockFirst:planned.startDate;
  const mode=startDate===stockFirst && startDate!==planned.startDate?"stock-first":planned.mode;
  if(startDateOverride && benchmark && !indexFirst)throw new Error("产业指数行情未取得，无法校验自定义起始日");
  const nearest=(rows:DailyPrice[],label:string)=>{
    const chosen=rows.filter(r=>r.date<=today.toISOString().slice(0,10))
      .reduce<DailyPrice|null>((best,row)=>!best || Math.abs(Date.parse(row.date)-Date.parse(startDate))<
        Math.abs(Date.parse(best.date)-Date.parse(startDate))?row:best,null);
    if(!chosen)throw new Error(`${label}缺少有效历史行情`);
    return chosen;
  };
  const baseline=nearest(bars,"股票");
  const marketBaseline=nearest(marketBars,"沪深300");
  const industryBaselines=industrySeries.map((rows,i)=>nearest(rows,benchmarks[i].name));
  const end = bars.at(-1);
  if (!end || end.date<associationDate || (today.getTime()-Date.parse(end.date))/86400000>7) throw new Error("历史行情未更新到最近 7 天");
  const stockReturn = end.close/baseline.close-1;
  const benchmarkReturn = (rows: DailyPrice[], base:DailyPrice) => {
    const latest = rows.filter(r=>r.date<=today.toISOString().slice(0,10)).at(-1)?.close;
    const price=base.close;
    if (!latest || !price) return null;
    return latest/price-1;
  };
  const marketReturn=benchmarkReturn(marketBars,marketBaseline); if (marketReturn==null) throw new Error("宽基指数缺少有效历史行情");
  const industryReturns=industrySeries.map((rows,i)=>benchmarkReturn(rows,industryBaselines[i]));
  const industryReturn=industryReturns.length&&industryReturns.every((value):value is number=>value!=null)
    ?industryReturns.reduce((sum,value)=>sum+value!,0)/industryReturns.length:null;
  const baselineDates=[baseline.date,marketBaseline.date,...industryBaselines.map(r=>r.date)];
  return { baselineStart: baselineDates.reduce((a,b)=>a<b?a:b), baselineEnd:baselineDates.reduce((a,b)=>a>b?a:b), asOf:end.date, sampleCount:1,
    basePrice:baseline.close, latestPrice:end.close,
    stockReturn, marketReturn, industryReturn, marketExcess:relativeReturn(stockReturn,marketReturn),
    industryExcess:industryReturn==null?null:relativeReturn(stockReturn,industryReturn),
    benchmarkName:benchmarks.length>1?`等权平均：${benchmarks.map(item=>item.name).join(" / ")}`:benchmarks[0]?.name||null,
    benchmarkId:benchmarks.length===1?benchmarks[0].id:null,benchmarkIds:benchmarks.map(item=>item.id),
    benchmarkMode:benchmarks.length>1?"average":benchmarks.length===1?"single":undefined,sourceUrls,
    benchmarkAsOfDates:industrySeries.map(rows=>rows.filter(r=>r.date<=today.toISOString().slice(0,10)).at(-1)?.date||""),
    baselineDates:{stock:baseline.date,market:marketBaseline.date,industry:industryBaselines.map(r=>r.date)},
    requestedStartDate:startDate,benchmarkFirstDate:indexFirst,startDateMode:mode,
    eventAgeDays:Math.round((Date.parse(end.date)-Date.parse(associationDate))/86400000) };
}

/** Linear illustrative stage premiums, not fair-value multiples or measured market statistics. */
export function stageReference(stage: string | null): StageReference {
  const index=stage && /^[A-K]$/.test(stage) ? stage.charCodeAt(0)-65 : -1;
  const factor=index<0?1:Number((1+index*0.05).toFixed(2));
  return {factor,count:0,calibrated:false,sampleIds:[]};
}

export function assessFactor(record: FactorRecord, settings: OpportunitySettings, today = new Date()) {
  const mature=(settings.researchMode||record.researchMode)==="mature";
  const b=({L1:90,L2:65,L3:40,L4:25} as const)[record.importance || "L4"];
  const c=0.3*(record.breadth??50)+0.7*(record.criticality??50);
  const score=mature?(0.3*settings.expectation+0.2*b)/0.5:(0.3*settings.expectation+0.2*b+0.35*c)/0.85;
  const stage=stageReference(record.stage||record.stageAssumption||null);
  const gaps=[...record.gaps];
  if(!record.importance||record.importance==="L4")gaps.push("企业重要性无法研判，按 L4 默认分 25 计算");
  if(!mature&&!record.stage)gaps.push(record.stageAssumption==="A"
    ?"当前节点的产业化阶段尚未确认；投资机会计算暂用 A 档 y=1.00，不代表已达到 A 阶段"
    :"当前产品产业化阶段尚未明确");
  if(!mature&&(record.breadth==null||record.criticality==null))gaps.push("产业链能力存在缺项，缺项暂用中性 50 分");
  if(!mature&&record.criticalitySource==="default")gaps.push("节点核心瓶颈能力缺少可核对的 AI 评分，本轮暂用中性 50 分计算");
  const stale=!!record.pricing && (today.getTime()-Date.parse(record.pricing.asOf))/86400000>7;
  if(stale)gaps.push("行情已超过 7 天，请重新分析");
  if(record.windowDays!==settings.windowDays)gaps.push("历史窗口已改变，请重新分析");
  if(record.pricing && record.pricing.industryExcess==null)gaps.push("缺少有效产业基准，仅展示相对宽基收益");
  if(record.contextChanged)gaps.push("产业画像、起始日或计算规则已更新，请重新分析");
  if(record.ruleChanged)gaps.push("分析规则已有更新；当前展示保存时的历史判断，重新分析后更新计算口径");
  const q=(record.stage||record.stageAssumption==="A")&&record.pricing?.industryExcess!=null&&!stale&&!record.contextChanged&&record.windowDays===settings.windowDays
    ?(1+record.pricing.industryExcess)/stage.factor-1:null;
  const spaceKnown=record.importance!=null && (mature || record.breadth!=null && record.criticality!=null);
  const zone=q==null||!spaceKnown?null:score>=60?(q>0?"赢家/等待区":"黄金机会区"):(q>0?"预期透支区":"潜伏观察区");
  const confidence=zone==null?"不足":(!mature&&record.criticalitySource==="default")||(!mature&&record.stageAssumption==="A"&&!record.stage)?"低":"有限";
  return {a:settings.expectation,b,c,stageReference:stage,score,q,zone,confidence,
    boundary:Math.abs(score-60)<=5||(q!=null&&Math.abs(q)<=0.05),gaps:[...new Set(gaps)]};
}

/** Replace only the stock's latest price. The index, baseline and stage remain fixed. */
export function factorPriceScenario(record: FactorRecord, settings: OpportunitySettings,
  currentPrice: number | null, simulatedPrice: number | null, today = new Date()) {
  const pricing = record.pricing;
  const valid = (value: number | null | undefined): value is number =>
    value != null && Number.isFinite(value) && value > 0;
  const quotePrice = valid(currentPrice) ? currentPrice : pricing?.latestPrice;
  const hasSimulation = valid(simulatedPrice) && valid(quotePrice) && !!pricing;
  const comparablePrice = hasSimulation ? pricing!.latestPrice * simulatedPrice! / quotePrice! : pricing?.latestPrice ?? null;
  const validBaseline = !!pricing && valid(pricing.basePrice);
  const stockReturn = validBaseline && valid(comparablePrice) ? comparablePrice / pricing.basePrice - 1 : null;
  const industryExcess = stockReturn != null && pricing?.industryReturn != null && 1 + pricing.industryReturn > 0
    ? relativeReturn(stockReturn, pricing.industryReturn) : null;
  const adjusted = hasSimulation && pricing && stockReturn != null
    ? {...record, pricing: {...pricing, latestPrice: comparablePrice!, stockReturn,
      marketExcess: 1 + pricing.marketReturn > 0 ? relativeReturn(stockReturn, pricing.marketReturn) : pricing.marketExcess,
      industryExcess}} : record;
  const assessment = assessFactor(adjusted, settings, today);
  return {assessment, comparablePrice, stockReturn, industryExcess, quotePrice};
}

/** Keep the axis qualitative while allowing an in-place price scenario to move its point. */
export function opportunityPointX(q: number) {
  return q > 0 ? 62 + Math.min(q, 1) * 26 : 38 - Math.min(-q, 1) * 26;
}

/** Percent from the bottom of the plotted quadrant. */
export function opportunityPointY(score: number) {
  return score >= 60 ? 62 + (score - 60) / 40 * 26 : 12 + score / 60 * 26;
}
