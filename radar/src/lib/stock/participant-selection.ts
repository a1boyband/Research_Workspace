import { normalizeAShareTicker } from "./a-share";
import { companyIdentityKey } from "../v2/company-identity";
import type { ChainScene } from "../v2/industry-chain";

export type StockCandidate = { name: string; ticker: string; identitySourceUrls?: string[] };

/** A ticker verified in the participant screen need not be rediscovered during scoring. */
export function resolveStockIdentity(reported: unknown, hint: string, freshUrls: string[], screenedUrls: string[]) {
  const expected = normalizeAShareTicker(hint);
  const supplied = normalizeAShareTicker(reported);
  if (reported && !supplied) return null;
  if (expected && supplied && expected !== supplied) return null;
  const ticker = supplied || (screenedUrls.length ? expected : null);
  const sourceUrls = [...new Set([...freshUrls, ...screenedUrls].filter((url) => /^https:\/\//i.test(url)))];
  return ticker && sourceUrls.length ? { ticker, sourceUrls } : null;
}

const key = (name: string) => companyIdentityKey(name).replace(/[\s（）()·.]/g, "");

/** The confirmed participant map is the company universe when one exists. */
export function stockParticipantNames(generated: string[], confirmed?: {tiers: {companies: {name: string}[]}[]} | null,
  sourcedAdditions: string[] = []) {
  const names = confirmed
    ? [...confirmed.tiers.flatMap((tier) => tier.companies.map((company) => company.name)), ...sourcedAdditions]
    : generated;
  return [...new Map(names.filter(Boolean).map((name) => [key(name), name])).values()];
}

/** The visible workbench participants and current chain nodes form one stock-screening universe. */
export function stockPortraitCompanyNames(generated: string[], confirmed: {tiers: {companies: {name: string}[]}[]} | null,
  sourcedAdditions: string[], scenes: ChainScene[]) {
  const participants = stockParticipantNames(generated, confirmed, sourcedAdditions);
  const chainCompanies = scenes.flatMap(scene => scene.items.flatMap(item => {
    const removed = new Set((item.dismissedCompanies || []).map(key));
    return [...item.companies, ...(item.historicalCompanies || [])].filter(name => !removed.has(key(name)));
  }));
  const names = new Map<string, string>();
  for (const name of [...participants, ...chainCompanies].filter(Boolean)) if (!names.has(key(name))) names.set(key(name), name);
  return [...names.values()];
}

/** Analyze only companies currently shown as participants, at most 20 stocks. */
export function selectParticipantStocks(
  participantNames: string[], discovered: StockCandidate[], existing: StockCandidate[], limit = 20,
): StockCandidate[] {
  const allowed = new Map(participantNames.filter(Boolean).map((name) => [key(name), name]));
  const participantName = (name: string) => allowed.get(key(name)) ||
    [...allowed].find(([short]) => short.length >= 3 && key(name).startsWith(short))?.[1];
  const known = [...existing, ...discovered].filter((item) => participantName(item.name) && normalizeAShareTicker(item.ticker));
  const selected = new Map<string, StockCandidate>();
  for (const item of known) {
    const ticker = normalizeAShareTicker(item.ticker);
    if (ticker && !selected.has(ticker)) selected.set(ticker, { name: participantName(item.name)!, ticker,
      ...(item.identitySourceUrls?.length ? { identitySourceUrls: item.identitySourceUrls } : {}) });
    if (selected.size >= limit) break;
  }
  return [...selected.values()];
}
