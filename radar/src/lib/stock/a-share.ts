export type AShareBoard = "上证主板" | "深证主板" | "创业板" | "科创板";

/** A code range is a screening rule, not proof that a security is currently listed. */
export function normalizeAShareTicker(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const ticker = value.trim().toUpperCase();
  const match = ticker.match(/^(?:(?:SH|SZ)\s*)?(\d{6})(?:\.(?:SH|SZ|SS))?$/);
  if (!match) return null;
  return aShareBoard(match[1]) ? match[1] : null;
}

export function aShareBoard(ticker: string): AShareBoard | null {
  if (/^68[89]\d{3}$/.test(ticker)) return "科创板";
  if (/^6(?:00|01|03|05)\d{3}$/.test(ticker)) return "上证主板";
  if (/^30[0-2]\d{3}$/.test(ticker)) return "创业板";
  if (/^00[0-4]\d{3}$/.test(ticker)) return "深证主板";
  return null;
}

/** Fixed destination for listed A-share charts; never interpolate raw user input. */
export function xueqiuStockUrl(value: unknown): string | null {
  const ticker = normalizeAShareTicker(value);
  if (!ticker) return null;
  const exchange = ticker.startsWith("6") ? "SH" : "SZ";
  return `https://xueqiu.com/S/${exchange}${ticker}`;
}

export function matchesLeaderTarget(
  companyName: string,
  ticker: string | null,
  targets: string[],
) {
  const normalizedName = companyName
    .replace(/[\s（）()·.]/g, "")
    .toLocaleLowerCase();
  return targets.some((target) => {
    const name = target.replace(/[\s（）()·.]/g, "").toLocaleLowerCase();
    return (
      name === normalizedName ||
      (ticker != null && normalizeAShareTicker(target) === ticker)
    );
  });
}
