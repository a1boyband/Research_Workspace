/** Compare article identity without treating a fragment or host casing as another article. */
export function informationUrlKey(value: unknown): string {
  const text = String(value || "").trim();
  if (!text) return "";
  try {
    const url = new URL(text);
    if (url.protocol !== "http:" && url.protocol !== "https:") return text;
    url.hash = "";
    return url.href;
  } catch {
    return text;
  }
}
