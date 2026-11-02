import { companyIdentityKey } from "./company-identity";

type Row = Record<string, any>;

export type HistoricalPortrait = { version: number; created_at: string; portrait_json: string };
export type HistoricalActor = Row & { reviewedAt?: string; reviewState?: "current" | "carried_forward"; supersedesIds?: string[] };

const normalize = (value: unknown) => String(value || "").normalize("NFKC").trim().toLocaleLowerCase();
export function portraitCompanyBatches(companies: string[]) {
  const batches: string[][] = [];
  for (const company of companies) batches.push([company]);
  return batches;
}
export const portraitRouteKey = (value: unknown) => normalize(value).replace(/[\s·・_／/（）()【】\[\]：:，,。.-]+/g, "");
const names = (value: unknown): string[] => Array.isArray(value)
  ? value.map((item) => String(typeof item === "string" ? item : item?.name || "").trim()).filter(Boolean) : [];
const urls = (value: unknown): string[] => Array.isArray(value)
  ? value.filter((item): item is string => typeof item === "string" && /^https:\/\//i.test(item)) : [];

/** Keep the most recent sourced positions for each company, even when later portraits omit it. */
export function historicalParticipants(rows: HistoricalPortrait[]) {
  const byCompany = new Map<string, { company: string; actors: HistoricalActor[]; routes: Row[]; reviewedAt: string }>();
  for (const row of [...rows].sort((a, b) => b.version - a.version)) {
    let portrait: Row;
    try { portrait = JSON.parse(row.portrait_json); } catch { continue; }
    const routes: Row[] = Array.isArray(portrait.routes) ? portrait.routes : [];
    const groups = new Map<string, HistoricalActor[]>();
    for (const actor of Array.isArray(portrait.actors) ? portrait.actors : []) {
      if (!companyIdentityKey(String(actor?.company || "")) || !urls(actor?.sourceUrls).length) continue;
      const key = companyIdentityKey(String(actor.company));
      groups.set(key, [...(groups.get(key) || []), actor]);
    }
    for (const [key, actors] of groups) if (!byCompany.has(key))
      byCompany.set(key, { company: String(actors[0].company), actors, routes, reviewedAt: String(actors[0].reviewedAt || row.created_at) });
  }
  return [...byCompany.values()];
}

export function selectPortraitCompanies(manual: unknown, leaders: unknown, history: ReturnType<typeof historicalParticipants>, discovered: unknown, limit = 20) {
  const selected: string[] = [];
  const seen = new Set<string>();
  const append = (company: string, capacity = limit) => {
    const key = companyIdentityKey(company);
    if (key && !seen.has(key) && selected.length < capacity) { seen.add(key); selected.push(company); }
  };
  const known = new Set([...names(manual), ...names(leaders), ...history.map((item) => item.company)].map(companyIdentityKey));
  const newDiscoveries = names(discovered).filter((company) => !known.has(companyIdentityKey(company)));
  const reserved = known.size + new Set(newDiscoveries.map(companyIdentityKey)).size > limit
    ? Math.min(5, new Set(newDiscoveries.map(companyIdentityKey)).size, limit) : 0;
  names(manual).forEach((company) => append(company, limit - reserved));
  names(leaders).forEach((company) => append(company, limit - reserved));
  newDiscoveries.slice(0, reserved).forEach((company) => append(company));
  // Oldest last review first: companies do not starve when the 20-company budget is full.
  [...history].sort((a, b) => a.reviewedAt.localeCompare(b.reviewedAt)).forEach((item) => append(item.company));
  names(manual).forEach((company) => append(company));
  names(leaders).forEach((company) => append(company));
  names(discovered).forEach((company) => append(company));
  return selected;
}

/** Keep sourced technical routes across scans; a sparse search cannot erase a route. */
export function mergePortraitRoutes(current: Row[], rows: HistoricalPortrait[]) {
  const result: Row[] = [];
  const byName = new Map<string, Row>();
  const append = (route: Row) => {
    const key = portraitRouteKey(route?.name);
    if (!key) return;
    const existing = byName.get(key);
    if (existing) {
      existing.sourceUrls = [...new Set([...urls(existing.sourceUrls), ...urls(route.sourceUrls)])];
      return;
    }
    const stored = { ...route, sourceUrls: [...new Set(urls(route.sourceUrls))] };
    byName.set(key, stored);
    result.push(stored);
  };
  current.forEach(append);
  for (const row of [...rows].sort((a, b) => b.version - a.version)) {
    let portrait: Row;
    try { portrait = JSON.parse(row.portrait_json); } catch { continue; }
    for (const route of Array.isArray(portrait.routes) ? portrait.routes : []) {
      if (!urls(route.sourceUrls).length) continue;
      append({ ...route, reviewState: "carried_forward", reviewedAt: route.reviewedAt || row.created_at });
    }
  }
  return result;
}

/** New evidence replaces the matching position; otherwise retain the old sourced position. */
export function mergePortraitActors(current: HistoricalActor[], history: ReturnType<typeof historicalParticipants>, routes: Row[]) {
  const currentByCompany = new Map<string, HistoricalActor[]>();
  for (const actor of current) {
    const key = companyIdentityKey(String(actor.company || ""));
    currentByCompany.set(key, [...(currentByCompany.get(key) || []), actor]);
  }
  const result = [...current];
  const superseded = new Set(current.flatMap((actor) => Array.isArray(actor.supersedesIds) ? actor.supersedesIds.map(String) : []));
  for (const item of history) {
    const newPositions = currentByCompany.get(companyIdentityKey(item.company)) || [];
    for (const old of item.actors) {
      if (superseded.has(String(old.id))) continue;
      if (newPositions.some((fresh) => normalize(fresh.segment) === normalize(old.segment) &&
        normalize(fresh.application) === normalize(old.application))) continue;
      const oldRouteNames = (Array.isArray(old.routeNames) ? old.routeNames :
        (Array.isArray(old.routeIds) ? old.routeIds : []).map((id) => item.routes.find((route) => route.id === id)?.name))
        .filter(Boolean).map(normalize);
      const routeIds = routes.filter((route) => oldRouteNames.some((name) => portraitRouteKey(name) === portraitRouteKey(route.name))).map((route) => route.id);
      result.push({ ...old, routeIds, routeNames: oldRouteNames, reviewState: "carried_forward", reviewedAt: old.reviewedAt || item.reviewedAt });
    }
  }
  return result;
}
