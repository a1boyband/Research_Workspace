const chinaParts = (now: Date) => Object.fromEntries(new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
}).formatToParts(now).map(part => [part.type, part.value]));

export function overviewAsOf(now = new Date()): string {
  const parts = chinaParts(now);
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  if (Number(parts.hour) >= 13) return today;
  return new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
}

export function chinaToday(now = new Date()): string {
  const parts = chinaParts(now);
  return `${parts.year}-${parts.month}-${parts.day}`;
}
