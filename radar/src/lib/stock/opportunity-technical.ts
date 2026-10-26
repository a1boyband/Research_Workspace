import { factorPriceScenario, type DailyPrice, type FactorRecord, type OpportunitySettings } from "./opportunity-factor";

export type TechnicalLevel = { horizon: "周" | "月" | "季"; price: number; closeLow: number;
  volatility: number | null; method: string };
export type OpportunityTechnical = { asOf: string; latestClose: number; rsi14: number;
  levels: TechnicalLevel[]; sourceUrl: string; fetchedAt: string };

function returnVolatility(bars: DailyPrice[]) {
  const returns = bars.slice(1).map((bar, index) => bar.close / bars[index].close - 1);
  if (returns.length < 4) return null;
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  return Math.sqrt(returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / returns.length);
}

/** Wilder's 14-session RSI from successive adjusted daily closes. */
export function rsi14(bars: DailyPrice[]) {
  if (bars.length < 15) return null;
  let gain = 0, loss = 0;
  for (let index = 1; index <= 14; index++) {
    const change = bars[index].close - bars[index - 1].close;
    gain += Math.max(change, 0);
    loss += Math.max(-change, 0);
  }
  gain /= 14; loss /= 14;
  for (let index = 15; index < bars.length; index++) {
    const change = bars[index].close - bars[index - 1].close;
    gain = (gain * 13 + Math.max(change, 0)) / 14;
    loss = (loss * 13 + Math.max(-change, 0)) / 14;
  }
  return gain === 0 && loss === 0 ? 50 : loss === 0 ? 100 : gain === 0 ? 0 : 100 - 100 / (1 + gain / loss);
}

/** Closing-price scenarios only: 5-day low; 20/60-day low or a volatility drawdown, whichever is lower. */
export function technicalBuyLevels(bars: DailyPrice[], sourceUrl: string, fetchedAt: string): OpportunityTechnical | null {
  const prices = [...new Map(bars.filter((bar) => /^\d{4}-\d{2}-\d{2}$/.test(bar.date) &&
    Number.isFinite(bar.close) && bar.close > 0).map((bar) => [bar.date, bar])).values()]
    .sort((a, b) => a.date.localeCompare(b.date));
  if (prices.length < 60) return null;
  const latest = prices.at(-1)!;
  const weekly = prices.slice(-5), monthly = prices.slice(-20), quarterly = prices.slice(-60);
  const monthlyVol = returnVolatility(monthly), quarterlyVol = returnVolatility(quarterly);
  if (monthlyVol == null || quarterlyVol == null) return null;
  const low = (items: DailyPrice[]) => Math.min(...items.map((item) => item.close));
  return {asOf: latest.date, latestClose: latest.close, rsi14: rsi14(prices) ?? 50, sourceUrl, fetchedAt,
    levels: [
      {horizon: "周", price: low(weekly), closeLow: low(weekly), volatility: null, method: "近 5 个交易日收盘低位"},
      {horizon: "月", price: Math.min(low(monthly), latest.close * (1 - monthlyVol)),
        closeLow: low(monthly), volatility: monthlyVol, method: "近 20 日收盘低位与 1 倍日波动回撤，取较低值"},
      {horizon: "季", price: Math.min(low(quarterly), latest.close * (1 - 2 * quarterlyVol)),
        closeLow: low(quarterly), volatility: quarterlyVol, method: "近 60 日收盘低位与 2 倍日波动回撤，取较低值"},
    ]};
}

/** Three observed-close / volatility scenarios, converted from the adjusted series to the real quoted price scale. */
export function technicalBuyPoints(technical: OpportunityTechnical | undefined, record: FactorRecord,
  settings: OpportunitySettings, realPrice: number | null, quoteAsOf: string | null, today = new Date()) {
  const assessment=factorPriceScenario(record,settings,realPrice,null,today).assessment;
  if (!technical || !realPrice || realPrice<=0 || !Number.isFinite(realPrice) ||
    !quoteAsOf || technical.asOf!==quoteAsOf || assessment.score<60 || assessment.q==null ||
    !assessment.zone || technical.levels.length!==3) return [];
  const momentum=technical.rsi14>=70 ? "RSI(14)处于超买区，等待回落确认" :
    technical.rsi14<=30 ? "RSI(14)处于超卖区，等待止跌确认" : "RSI(14)处于中性区，观察支撑是否有效";
  const sameBenchmarkDate=record.pricing?.asOf===quoteAsOf;
  return technical.levels.map((level) => {
    const price=level.price*realPrice/technical.latestClose;
    const q=sameBenchmarkDate?factorPriceScenario(record,settings,realPrice,price,today).assessment.q:null;
    return {horizon:level.horizon,price,q,method:level.method,momentum,
      inGoldenZone:q!=null&&q<=0,
      reason:`${level.method}；${momentum}。${!sameBenchmarkDate?"产业基准与真实行情不同日，Q 待重算。":q!=null&&q<=0?"同日产业基准下 Q 不高于 0。":"同日产业基准下 Q 仍高于 0，需继续等待。"}`};
  });
}
