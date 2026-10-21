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
