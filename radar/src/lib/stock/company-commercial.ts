import type { WinnerFactors } from "./winner-scoring";

/** Company-level evidence coverage, not an industry score or a profitability forecast. */
export function companyCommercialScore(factors: WinnerFactors | undefined) {
  if (!factors) return null;
  const supported = (key: keyof WinnerFactors) => Boolean(factors[key]?.sourceUrls?.length && factors[key].value >= 50);
  const partial = (key: keyof WinnerFactors) => Boolean(factors[key]?.sourceUrls?.length && factors[key].value > 0);
  const evidence = (key: keyof WinnerFactors) => supported(key) ? 1 : partial(key) ? 0.5 : 0;
  // Product-level economic evidence is assessed separately; retired valuation outputs are not proof.
  const economics = 0;
  const dimensions = [evidence("signedDemand"), evidence("customerValidation"),
    (evidence("technicalReadiness") + evidence("themeRelevance")) / 2,
    evidence("committedCapacity"), evidence("deliveryCapability"), economics];
  const raw = Math.round(dimensions.reduce((sum, item) => sum + item, 0) / dimensions.length * 100);
  const missingGates = [dimensions[0] < 1 && "客户需求", dimensions[2] < 1 && "方案优势", dimensions[5] < 1 && "经济性"].filter(Boolean) as string[];
  return { score: Math.min(raw, missingGates.length ? 59 : 100), missingGates };
}
