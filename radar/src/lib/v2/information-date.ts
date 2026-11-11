export type InformationDate = { value: string; origin: "event" | "published" | "unknown" };

function validDate(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}(?:$|[T\s])/.test(text)) return "";
  return Number.isFinite(Date.parse(text)) ? text : "";
}

/** An ingestion timestamp is never a substitute for an article or event date. */
export function informationDate(input: {
  eventAt?: unknown;
  rssPublishedAt?: unknown;
  legacyPublishedAt?: unknown;
  disclosedAt?: unknown;
  ingestedAt?: unknown;
}): InformationDate {
  const event = validDate(input.eventAt);
  if (event) return { value: event, origin: "event" };
  const published = validDate(input.rssPublishedAt) || validDate(input.legacyPublishedAt) || validDate(input.disclosedAt);
  if (published) return { value: published, origin: "published" };
  return { value: "", origin: "unknown" };
}

export function informationDateLabel(date: InformationDate): string {
  if (!date.value) return "—";
  return date.value.slice(0, 10);
}
