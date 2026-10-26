/** V6.2 evidence schema; V6.3 scoring removes broker forecasts and uses stage rules. */
export const FACTOR_VERSION = "opportunity-factor-v6.2";
export type OpportunitySettings = { technologyId: string; expectation: number; windowDays: number; updatedAt: string };
export type DailyPrice = { date: string; close: number };
export type Association = { date: string; description: string; sourceUrl: string; quote: string };
export type FactorPricing = { baselineStart: string; baselineEnd: string; asOf: string; sampleCount: number;
  basePrice: number; latestPrice: number; stockReturn: number; marketReturn: number;
  industryReturn: number | null; marketExcess: number; industryExcess: number | null;
  benchmarkName: string | null; benchmarkId: string | null; sourceUrls: string[]; eventAgeDays: number;
  requestedStartDate?: string; benchmarkFirstDate?: string | null; startDateMode?: "manual" | "index-first" | "association-window" };
export type StageReference = { factor: number; count: number; calibrated: boolean; sampleIds: string[] };
export type FactorRecord = { version: typeof FACTOR_VERSION; profileId: string; technologyId: string; ticker: string;
  companyName: string; product: string; stage: string | null; importance: "L1" | "L2" | "L3" | null;
  breadth: number | null; criticality: number | null; chainExplanation: string; chainNodes: string[];
  association: Association | null; pricing: FactorPricing | null;
  stageReference: StageReference; gaps: string[]; sourceUrls: string[]; updatedAt: string;
  inputFingerprint: string; windowDays: number; startDateOverride?: string | null; model: string; contextChanged?: boolean; skillHash?: string };
export const neutralStage: StageReference = { factor: 1, count: 0, calibrated: false, sampleIds: [] };
export const defaultOpportunitySettings = (technologyId: string): OpportunitySettings => ({ technologyId, expectation: 50, windowDays: 365, updatedAt: "" });
export function validateOpportunitySettings(a: unknown, x: unknown) {
  if (typeof a !== "number" || !Number.isFinite(a) || a < 0 || a > 100 ||
    typeof x !== "number" || !Number.isInteger(x) || x < 20 || x > 730)
    throw new Error("产业预期须为 0–100 分，历史窗口须为 20–730 个自然日");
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

/** Compare the same baseline trading date and latest trading date across price series. */
export function priceComparison(stock: DailyPrice[], market: DailyPrice[], industry: DailyPrice[], associationDate: string,
  windowDays: number, benchmark: { id: string; name: string } | null, sourceUrls: string[], today = new Date(), startDateOverride: string | null = null): FactorPricing {
  validateOpportunitySettings(50, windowDays);
  const bars = validPrices(stock).filter(r=>r.date<=today.toISOString().slice(0,10));
  const marketBars=validPrices(market),industryBars=validPrices(industry);
  const start=new Date(`${associationDate}T00:00:00Z`);
  if(Number.isNaN(start.getTime()))throw new Error("关联日期无效");
  start.setUTCDate(start.getUTCDate()-windowDays);
  const indexFirst=benchmark?industryBars[0]?.date||null:null;
  const manual=validateStartDate(startDateOverride);
  if(manual && benchmark && !indexFirst)throw new Error("产业指数行情未取得，无法校验自定义起始日");
  if(manual && indexFirst && manual<indexFirst)
    throw new StartDateBeforeIndustryError(`自定义起始日 ${manual} 早于产业指数首日 ${indexFirst}，请调整起始日`);
  const mode=manual?"manual":indexFirst && indexFirst>associationDate?"index-first":"association-window";
  const startDate=manual || (mode==="index-first"?indexFirst!:start.toISOString().slice(0,10));
  const marketDates=new Set(marketBars.map(r=>r.date));
  const industryDates=new Set(industryBars.map(r=>r.date));
  const baseline=bars.find(r=>r.date>=startDate && marketDates.has(r.date) && (!benchmark || industryDates.has(r.date)));
  if(!baseline || (Date.parse(baseline.date)-Date.parse(startDate))/86400000>14)
    throw new Error(`起始日 ${startDate} 后 14 天内缺少股票、沪深300与产业指数的共同交易日行情`);
  const end = bars.at(-1);
  if (!end || end.date<associationDate || (today.getTime()-Date.parse(end.date))/86400000>7) throw new Error("历史行情未更新到最近 7 天");
  const stockReturn = end.close/baseline.close-1;
  const benchmarkReturn = (rows: DailyPrice[]) => {
    const byDate = new Map(rows.map(r=>[r.date,r.close]));
    const latest = byDate.get(end.date),base=byDate.get(baseline.date);
    if (!latest || !base) return null;
    return latest/base-1;
  };
  const marketReturn=benchmarkReturn(marketBars); if (marketReturn==null) throw new Error("宽基指数缺少与股票一致的交易日行情");
  const industryReturn=benchmark ? benchmarkReturn(industryBars) : null;
  return { baselineStart: baseline.date, baselineEnd: baseline.date, asOf:end.date, sampleCount:1,
    basePrice:baseline.close, latestPrice:end.close,
    stockReturn, marketReturn, industryReturn, marketExcess:relativeReturn(stockReturn,marketReturn),
    industryExcess:industryReturn==null?null:relativeReturn(stockReturn,industryReturn),
    benchmarkName:benchmark?.name||null,benchmarkId:benchmark?.id||null,sourceUrls,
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
  const b=record.importance?{L1:90,L2:65,L3:40}[record.importance]:50;
  const c=0.3*(record.breadth??50)+0.7*(record.criticality??50);
  const score=(0.3*settings.expectation+0.2*b+0.35*c)/0.85;
  const stage=stageReference(record.stage);
  const gaps=[...record.gaps];
  if(!record.importance)gaps.push("企业重要性未明确，b 暂用中性 50 分");
  if(!record.stage)gaps.push("当前产品产业化阶段尚未明确");
  if(record.breadth==null||record.criticality==null)gaps.push("产业链能力存在缺项，缺项暂用中性 50 分");
  const stale=!!record.pricing && (today.getTime()-Date.parse(record.pricing.asOf))/86400000>7;
  if(stale)gaps.push("行情已超过 7 天，请重新分析");
  if(record.windowDays!==settings.windowDays)gaps.push("历史窗口已改变，请重新分析");
  if(record.pricing && record.pricing.industryExcess==null)gaps.push("缺少有效产业基准，仅展示相对宽基收益");
  if(record.contextChanged)gaps.push("产业画像、起始日或计算规则已更新，请重新分析");
  const q=record.pricing?.industryExcess!=null&&!stale&&!record.contextChanged&&record.windowDays===settings.windowDays
    ?(1+record.pricing.industryExcess)/stage.factor-1:null;
  const spaceKnown=record.importance!=null && record.breadth!=null && record.criticality!=null;
  const zone=q==null||!spaceKnown?null:score>=60?(q>0?"赢家/等待区":"黄金机会区"):(q>0?"预期透支区":"潜伏观察区");
  const confidence=zone==null?"不足":"有限";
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
