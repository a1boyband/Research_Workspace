/** 赢家画像规则 v3：A 股能力储备 × 题材映射，坐标由有来源的分项计算。 */
export const winnerFactorKeys = [
  "technicalReadiness",
  "customerValidation",
  "deliveryCapability",
  "themeRelevance",
  "committedCapacity",
  "signedDemand",
] as const;

export type WinnerFactorKey = (typeof winnerFactorKeys)[number];
export type WinnerFactor = {
  value: number;
  reason: string;
  sourceUrls: string[];
};
export type WinnerFactors = Record<WinnerFactorKey, WinnerFactor>;

export const winnerFactorLabels: Record<WinnerFactorKey, string> = {
  technicalReadiness: "技术与工艺成熟度",
  customerValidation: "客户验证进度",
  deliveryCapability: "稳定交付能力",
  themeRelevance: "与当前技术的直接关联",
  committedCapacity: "本技术专属投入",
  signedDemand: "已签订单与客户需求",
};

export const WINNER_RULE_VERSION = "winner-v4";
export const isSupportedWinnerRuleVersion = (version: string | null) =>
  version === "winner-v3" || version === WINNER_RULE_VERSION;

/** An absent search result cannot erase a previously sourced assessment. */
export function reconcileWinnerFactors(
  previous: WinnerFactors,
  incoming: WinnerFactors,
  canonicalUrl: (url: string) => string,
) {
  const factors = {} as WinnerFactors;
  const negativeFactorKeys: WinnerFactorKey[] = [];
  for (const key of winnerFactorKeys) {
    const old = previous[key];
    const next = incoming[key];
    const oldUrls = new Set(old.sourceUrls.map(canonicalUrl));
    const hasNewEvidence = next.sourceUrls.some(
      (url) => !oldUrls.has(canonicalUrl(url)),
    );
    if (!hasNewEvidence) {
      factors[key] = old;
      continue;
    }
    factors[key] = {
      ...next,
      sourceUrls: [...new Set([...old.sourceUrls, ...next.sourceUrls])],
    };
    if (next.value < old.value) negativeFactorKeys.push(key);
  }
  return { factors, negativeFactorKeys };
}

export function winnerQuadrant(x: number, y: number) {
  if (x >= 50 && y >= 50) return "核心赢家" as const;
  if (x >= 50) return "能力储备" as const;
  if (y >= 50) return "题材映射" as const;
  return "低相关" as const;
}

export function scoreWinnerFactors(factors: WinnerFactors) {
  const x =
    factors.technicalReadiness.value * 0.4 +
    factors.customerValidation.value * 0.35 +
    factors.deliveryCapability.value * 0.25;
  const y =
    factors.themeRelevance.value * 0.45 +
    factors.committedCapacity.value * 0.3 +
    factors.signedDemand.value * 0.25;
  const roundedX = Math.round(x * 10) / 10;
  const roundedY = Math.round(y * 10) / 10;
  return {
    x: roundedX,
    y: roundedY,
    quadrant: winnerQuadrant(roundedX, roundedY),
  };
}

export function parseWinnerFactors(
  value: unknown,
  allowedUrls: Set<string>,
  canonicalUrl: (url: string) => string,
): WinnerFactors | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Record<string, unknown>;
  const factors = {} as WinnerFactors;
  for (const key of winnerFactorKeys) {
    const item = source[key];
    if (!item || typeof item !== "object") return null;
    const factor = item as Record<string, unknown>;
    const value = factor.value;
    const reason = String(factor.reason || "")
      .trim()
      .slice(0, 600);
    if (
      !Array.isArray(factor.sourceUrls) ||
      factor.sourceUrls.some(
        (url) => typeof url !== "string" || !allowedUrls.has(canonicalUrl(url)),
      )
    )
      return null;
    const sourceUrls = factor.sourceUrls as string[];
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < 0 ||
      value > 100 ||
      !reason ||
      (value > 0 && !sourceUrls.length)
    )
      return null;
    factors[key] = { value, reason, sourceUrls: [...new Set(sourceUrls)] };
  }
  return factors;
}

export function winnerChangeNeedsReview(
  previous: { x: number; y: number },
  next: { x: number; y: number },
) {
  return (
    winnerQuadrant(previous.x, previous.y) !== winnerQuadrant(next.x, next.y)
  );
}
