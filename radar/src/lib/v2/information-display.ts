export const INFORMATION_SOURCE_TYPES = ["AI搜索", "RSS"] as const;

export function informationSourceType(source: unknown): (typeof INFORMATION_SOURCE_TYPES)[number] | "用户录入URL" {
  const value = String(source || "").trim().toLocaleLowerCase();
  if (value.includes("用户录入") || value.includes("manual") || value.includes("手工"))
    return "用户录入URL";
  if (value.includes("rss") || value === "legacy_article") return "RSS";
  return "AI搜索";
}

export function eventDisplayTitle(title: unknown): string {
  return String(title || "").replace(/^(?:关键催化|反向证据待核验)[：:]\s*/, "");
}
