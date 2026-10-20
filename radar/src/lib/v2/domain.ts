export const stages = [
  "A",
  "B",
  "C",
  "D",
  "E",
  "F",
  "G",
  "H",
  "I",
  "J",
  "K",
] as const;
export type Stage = (typeof stages)[number];
export type ReviewState = "draft" | "proposed" | "confirmed" | "rejected";
export type EvidenceStance = "supports" | "contradicts" | "neutral";

export const commercialDimensions = [
  { key: "demand", label: "需求真实性", weight: 20 },
  { key: "bottleneck", label: "瓶颈紧迫性", weight: 15 },
  { key: "solution", label: "方案竞争优势", weight: 20 },
  { key: "leader", label: "龙头推动", weight: 20 },
  { key: "ecosystem", label: "生态完备", weight: 15 },
  { key: "economics", label: "商业经济性", weight: 10 },
] as const;
export type CommercialDimension = (typeof commercialDimensions)[number]["key"];
export const commercialGrades = {
  L0: 10,
  L1: 30,
  L2: 50,
  L3: 70,
  L4: 90,
} as const;
export type CommercialGrade = keyof typeof commercialGrades | "U";
export type CommercialLevels = Partial<Record<CommercialDimension, CommercialGrade>>;
export type CommercialScores = Partial<
  Record<CommercialDimension, number | null>
>;

export function commercialScore(scores: CommercialScores) {
  let observedWeight = 0;
  let weighted = 0;
  for (const dimension of commercialDimensions) {
    const value = scores[dimension.key];
    if (value == null) continue;
    if (!Number.isFinite(value) || value < 0 || value > 100)
      throw new Error(`${dimension.label}应为 0–100`);
    observedWeight += dimension.weight;
    weighted += value * dimension.weight;
  }
  return {
    score: observedWeight ? Math.round(weighted / observedWeight) : null,
    floor: observedWeight ? Math.round(weighted / 10) / 10 : null,
    coverage: observedWeight,
    complete: observedWeight === 100,
  };
}

export function scoreCommercialLevels(levels: CommercialLevels) {
  const scores: CommercialScores = {};
  for (const dimension of commercialDimensions) {
    const level = levels[dimension.key] ?? "U";
    if (level !== "U" && !(level in commercialGrades))
      throw new Error(`${dimension.label}的证据等级无效`);
    scores[dimension.key] = level === "U" ? null : commercialGrades[level as keyof typeof commercialGrades];
  }
  return { ...commercialScore(scores), scores };
}

export type CommercialGates = {
  paidCustomer: boolean;
  delivery: boolean;
  unitEconomics: boolean;
  repeatOrders: boolean;
  stableYield: boolean;
  sustainableProfit: boolean;
  scalableDemand: boolean;
};

export function commercialState(levels: CommercialLevels, gates: Partial<CommercialGates> = {}, hasVerifiedContradiction = false) {
  const atLeast = (key: CommercialDimension, grade: Exclude<CommercialGrade, "U">) =>
    (commercialGrades[levels[key] as keyof typeof commercialGrades] ?? 0) >= commercialGrades[grade];
  const basic = atLeast("demand", "L2") && atLeast("bottleneck", "L2") && atLeast("solution", "L2");
  let state = "S0";
  if (basic) state = "S1";
  if (basic && (atLeast("leader", "L2") || atLeast("ecosystem", "L2"))) state = "S2";
  if (state === "S2" && gates.paidCustomer && gates.delivery && gates.unitEconomics) state = "S3";
  if (state === "S3" && gates.repeatOrders && gates.stableYield && gates.sustainableProfit && gates.scalableDemand) state = "S4";
  const missing: string[] = [];
  if (!atLeast("demand", "L2")) missing.push("下游真实需求");
  if (!atLeast("bottleneck", "L2")) missing.push("现有方案的具体瓶颈");
  if (!atLeast("solution", "L2")) missing.push("相对替代路线的验证");
  if (!gates.paidCustomer) missing.push("真实客户付费");
  if (!gates.delivery) missing.push("实际交付");
  if (!gates.unitEconomics) missing.push("单位经济性");
  if (!gates.repeatOrders) missing.push("重复订单");
  if (!gates.stableYield) missing.push("稳定良率");
  if (!gates.sustainableProfit) missing.push("可持续利润");
  if (!gates.scalableDemand) missing.push("规模化需求");
  return { state, risk: hasVerifiedContradiction ? "contradiction_review" : "normal", missing };
}

export function canConfirmStage(
  current: Stage | null,
  proposed: Stage,
  evidenceIds: string[],
  gatePassed: boolean,
) {
  return (
    stages.includes(proposed) &&
    gatePassed &&
    evidenceIds.length > 0 &&
    current !== proposed
  );
}

export function uniqueEvidenceUrls(urls: string[]) {
  return [...new Set(urls.map((url) => url.trim()).filter(Boolean))];
}
