import type { DatabaseSync } from "node:sqlite";
import { companyIdentityKey } from "./company-identity";
import { informationUrlKey } from "./information-url";

type Row = Record<string, unknown>;

/** Link articles through per-article research and explicit A-share names or codes. */
export function informationStockLinks(db: DatabaseSync) {
  const hasTable = (name: string) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
  const quotes = new Map<string, string>();
  for (const row of db.prepare("SELECT ticker,payload_json FROM stock_quotes").all() as Row[]) {
    try { quotes.set(String(row.ticker), String((JSON.parse(String(row.payload_json)) as Row).name || "")); } catch { /* invalid cached quote */ }
  }
  const links = new Map<string, Set<string>>();
  const profiles = db.prepare("SELECT technology_id,ticker,company_name FROM stock_profiles WHERE active=1").all() as Row[];
  const listed = new Map<string, string>();
  const addListed = (code: unknown, name: unknown) => {
    const ticker = String(code || "").trim();
    const label = String(name || "").trim();
    if (/^(?:00|30|60|68)\d{4}$/u.test(ticker) && label.length >= 3 && !/^ST|^\*ST/iu.test(label)) listed.set(ticker, label);
  };
  for (const [ticker, name] of quotes) addListed(ticker, name);
  if (hasTable("market_emotion_stocks"))
    for (const row of db.prepare("SELECT DISTINCT code,name FROM market_emotion_stocks").all() as Row[]) addListed(row.code, row.name);
  if (hasTable("market_heat_daily_snapshots"))
    for (const row of db.prepare("SELECT payload FROM market_heat_daily_snapshots WHERE scope LIKE 'stock:%'").all() as Row[]) {
      try {
        const payload = JSON.parse(String(row.payload)) as { items?: Array<{ code?: string; name?: string }> };
        for (const item of payload.items || []) addListed(item.code, item.name);
      } catch { /* invalid historic snapshot */ }
    }
  if (hasTable("a_share_name_catalog"))
    for (const row of db.prepare("SELECT code,name FROM a_share_name_catalog").all() as Row[]) addListed(row.code, row.name);
  const byCompany = new Map<string, Row>();
  const byTechnology = new Map<string, Array<{ name: string; legalName: string }>>();
  const add = (technologyId: string, url: string, name: string) => {
    const key = informationUrlKey(url);
    if (!key || !name) return;
    const identity = `${technologyId}|${key}`;
    if (!links.has(identity)) links.set(identity, new Set());
    links.get(identity)!.add(name);
  };
  for (const profile of profiles) {
    const technologyId = String(profile.technology_id);
    const name = quotes.get(String(profile.ticker)) || String(profile.company_name);
    addListed(profile.ticker, name);
    byTechnology.set(technologyId, [...(byTechnology.get(technologyId) || []), { name, legalName: String(profile.company_name) }]);
    byCompany.set(`${technologyId}|${companyIdentityKey(String(profile.company_name))}`, profile);
    byCompany.set(`${technologyId}|${companyIdentityKey(name)}`, profile);
  }
  for (const identity of db.prepare("SELECT technology_id,ticker,name FROM stock_identity_checks WHERE status='confirmed' AND ticker IS NOT NULL").all() as Row[]) {
    const name = listed.get(String(identity.ticker)) || String(identity.name);
    addListed(identity.ticker, name);
    byCompany.set(`${identity.technology_id}|${companyIdentityKey(String(identity.name))}`, { ticker: identity.ticker, company_name: name });
  }
  for (const review of db.prepare("SELECT technology_id,article_url,result_json FROM company_stage_article_reviews").all() as Row[]) {
    try {
      const result = JSON.parse(String(review.result_json)) as Array<{ company?: string }>;
      if (!Array.isArray(result)) continue;
      for (const item of result) {
        const profile = byCompany.get(`${review.technology_id}|${companyIdentityKey(String(item.company || ""))}`);
        if (profile) add(String(review.technology_id), String(review.article_url), quotes.get(String(profile.ticker)) || String(profile.company_name));
      }
    } catch { /* invalid historic research result */ }
  }
  const nameCounts = new Map<string, number>();
  for (const name of listed.values()) nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
  const ambiguousNames = new Set(["机器人", "东方财富"]);
  const uniqueListed = [...listed].filter(([, name]) => nameCounts.get(name) === 1 && !ambiguousNames.has(name));
  const aliases = new Map<string, Set<string>>();
  for (const [, name] of uniqueListed) {
    const short = name.replace(/(?:[-－]W|[ＡA])$/u, "");
    for (const label of [name, ...(short.length >= 3 && short !== name ? [short] : [])]) {
      if (!aliases.has(label)) aliases.set(label, new Set());
      aliases.get(label)!.add(name);
    }
  }
  const aliasToName = new Map([...aliases].filter(([, names]) => names.size === 1)
    .map(([alias, names]) => [alias, [...names][0]]));
  const escapedNames = [...aliasToName.keys()].sort((a, b) => b.length - a.length)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const namePattern = escapedNames.length ? new RegExp(escapedNames.join("|"), "gu") : null;
  const codePattern = /(?<!\d)(?:00|30|60|68)\d{4}(?!\d)/gu;
  for (const article of db.prepare(`SELECT technology_id,url,title FROM evidence UNION ALL
    SELECT technology_id,url,title FROM legacy_information WHERE technology_id IS NOT NULL`).all() as Row[]) {
    const title = String(article.title || "");
    const url = String(article.url || "");
    for (const stock of byTechnology.get(String(article.technology_id)) || []) {
      if ((stock.name.length >= 3 && title.includes(stock.name)) || (stock.legalName.length >= 3 && title.includes(stock.legalName)))
        add(String(article.technology_id), String(article.url), stock.name);
    }
    for (const match of namePattern ? title.matchAll(namePattern) : []) {
      if (match[0] === "中国银行" && title.slice((match.index || 0) + match[0].length).startsWith("业")) continue;
      add(String(article.technology_id), url, aliasToName.get(match[0])!);
    }
    for (const match of title.matchAll(codePattern))
      if (listed.has(match[0])) add(String(article.technology_id), url, listed.get(match[0])!);
    const explicitCode = /(?:notices\/detail\/|[?&]stockid=)(\d{6})(?:[/?&#.]|$)/iu.exec(url)?.[1];
    if (explicitCode && listed.has(explicitCode)) add(String(article.technology_id), url, listed.get(explicitCode)!);
  }
  return [...links].map(([key, names]) => {
    const split = key.indexOf("|");
    return { technology_id: key.slice(0, split), url_key: key.slice(split + 1), stock_names: [...names].sort() };
  });
}
