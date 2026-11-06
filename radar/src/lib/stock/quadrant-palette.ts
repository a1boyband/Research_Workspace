/** Shared semantic colors for both stock quadrant charts. */
export const quadrantMarker = {
  red: "#c83b3f",
  yellow: "#e1b900",
  green: "#28825c",
  gray: "#9aa8a0",
} as const;

/** Darker chart headings keep the same hue readable on a pale background. */
export const quadrantText = {
  red: "#a72e35",
  yellow: "#745900",
  green: "#176d4a",
  gray: "#46564d",
} as const;

export const winnerQuadrantColors: Record<string, string> = {
  核心赢家: quadrantMarker.red,
  能力储备: quadrantMarker.yellow,
  题材映射: quadrantMarker.green,
  低相关: quadrantMarker.gray,
};

export const winnerQuadrantTextColors: Record<string, string> = {
  核心赢家: quadrantText.red,
  能力储备: quadrantText.yellow,
  题材映射: quadrantText.green,
  低相关: quadrantText.gray,
};

export const opportunityQuadrantColors: Record<string, string> = {
  黄金机会区: quadrantMarker.red,
  "赢家/等待区": quadrantMarker.yellow,
  潜伏观察区: quadrantMarker.gray,
  预期透支区: quadrantMarker.green,
};

export const opportunityQuadrantTextColors: Record<string, string> = {
  黄金机会区: quadrantText.red,
  "赢家/等待区": quadrantText.yellow,
  潜伏观察区: quadrantText.gray,
  预期透支区: quadrantText.green,
};
