import { currentInvestmentValue, investmentValueZone, valuationCredibility, type InvestmentValueAssumptions, type InvestmentValueZone } from "./investment-value";
import type { StockQuote } from "./stock-market";

const zones: InvestmentValueZone[] = ["黄金机会区", "赢家/等待区", "潜伏观察区", "预期透支区"];
const clamp = (value: number) => Math.max(0, Math.min(100, value));
const coordinateX = (market: number, fair: number) => fair > 0 ? clamp(50 + 50 * Math.log2(market / fair)) : 100;
const coordinateY = (increment: number, market: number) => clamp(increment / market / 0.6 * 100);

/** Scenario weights are research assumptions, not calibrated outcome probabilities. */
export function assessOpportunity(model: InvestmentValueAssumptions | undefined, quote: StockQuote | undefined, today = new Date()) {
  const result = currentInvestmentValue(model, quote, today);
  if (!result || !model) return null;
  const weights = Object.fromEntries(zones.map((zone) => [zone, 0])) as Record<InvestmentValueZone, number>;
  const coordinates = (["bear", "base", "bull"] as const).map((key) => {
    const fair = result.scenarioPresentEquityValuesCny100m[key];
    const x = coordinateX(result.marketCapCny100m, fair);
    const y = coordinateY(Math.max(0, fair - result.baseEquityValueCny100m), result.marketCapCny100m);
    const zone = investmentValueZone(x, y);
    weights[zone] += model.scenarios[key].probabilityPct;
    return { key, x, y, zone };
  });
  const primary = zones.reduce((best, zone) => weights[zone] > weights[best] ? zone : best);
  const credibility = valuationCredibility(model);
  const hasIndependentWeights = model.method !== "opportunity-v4" || !["assumed", "unknown"].includes(model.inputBasis?.scenarioWeights.sourceType || "unknown");
  const status = weights[primary] >= 70 && credibility.level === "较高" && hasIndependentWeights
    ? "正式落位" : weights[primary] >= 40 ? "暂定落位" : "跨象限待判";
  return {
    result, weights, coordinates, primary, status, credibility,
    range: {
      x: { low: Math.min(...coordinates.map((item) => item.x)), high: Math.max(...coordinates.map((item) => item.x)) },
      y: { low: Math.min(...coordinates.map((item) => item.y)), high: Math.max(...coordinates.map((item) => item.y)) },
    },
  };
}
