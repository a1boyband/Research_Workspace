import type { WinnerFactors } from "./winner-scoring";
import type { InvestmentValueAssumptions } from "./investment-value";

/** Company-level evidence coverage, not an industry score or a profitability forecast. */
export function companyCommercialScore(factors: WinnerFactors | undefined, valuation?: InvestmentValueAssumptions) {
  if (!factors) return null;
  const supported = (key: keyof WinnerFactors) => Boolean(factors[key]?.sourceUrls?.length && factors[key].value >= 50);
  const partial = (key: keyof WinnerFactors) => Boolean(factors[key]?.sourceUrls?.length && factors[key].value > 0);
  const evidence = (key: keyof WinnerFactors) => supported(key) ? 1 : partial(key) ? 0.5 : 0;
  const refs = valuation?.evidenceRefs;
  const economics = refs && ["orders", "margin", "capacity"].every((key) => Array.isArray(refs[key as keyof typeof refs]) && refs[key as keyof typeof refs].length)
    ? 1 : refs && ["orders", "margin", "capacity"].some((key) => refs[key as keyof typeof refs]?.length) ? 0.5 : 0;
  const dimensions = [evidence("signedDemand"), evidence("customerValidation"),
    (evidence("technicalReadiness") + evidence("themeRelevance")) / 2,
    evidence("committedCapacity"), evidence("deliveryCapability"), economics];
  const raw = Math.round(dimensions.reduce((sum, item) => sum + item, 0) / dimensions.length * 100);
  const missingGates = [dimensions[0] < 1 && "客户需求", dimensions[2] < 1 && "方案优势", dimensions[5] < 1 && "经济性"].filter(Boolean) as string[];
  return { score: Math.min(raw, missingGates.length ? 59 : 100), missingGates };
}
