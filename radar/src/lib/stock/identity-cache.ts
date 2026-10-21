import type { DatabaseSync } from "node:sqlite";
import { inputHash } from "../v2/incremental-cache";
import { normalizeAShareTicker } from "./a-share";
import type { StockCandidate } from "./participant-selection";

type Row = Record<string, any>;
const DAY = 86_400_000;
export const identityNameKey = (name: string) => name.normalize("NFKC").trim().replace(/[\s（）()·.]/g, "").toLocaleLowerCase();

export function participantEvidenceHash(name: string, actors: Row[]) {
  const key = identityNameKey(name);
  const facts = actors.filter((actor) => identityNameKey(String(actor.company || "")) === key)
    .map((actor) => ({ claim: actor.claim || "", segment: actor.segment || "", role: actor.role || "",
      product: actor.product || "", application: actor.application || "",
      sourceUrls: Array.isArray(actor.sourceUrls) ? [...actor.sourceUrls].sort() : [] }))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return inputHash({ key, facts });
}

export function readIdentityCheck(db: DatabaseSync, technologyId: string, name: string, participantHash: string):
  { status: "confirmed"; candidate: StockCandidate } | { status: "unconfirmed" } | null {
  const row = db.prepare("SELECT * FROM stock_identity_checks WHERE technology_id=? AND name_key=?")
    .get(technologyId, identityNameKey(name)) as Row | undefined;
  if (!row || row.participant_hash !== participantHash) return null;
  const age = Date.now() - Date.parse(String(row.checked_at));
  if (!Number.isFinite(age) || age < 0 || age >= (row.status === "confirmed" ? 30 : 7) * DAY) return null;
  if (row.status === "unconfirmed") return { status: "unconfirmed" };
  const ticker = normalizeAShareTicker(row.ticker);
  let urls: string[] = [];
  try { urls = JSON.parse(String(row.source_urls_json)).filter((url: unknown) => typeof url === "string" && /^https:\/\//i.test(url)); }
  catch { return null; }
  return ticker && urls.length ? { status: "confirmed", candidate: { name, ticker, identitySourceUrls: urls } } : null;
}

export function saveIdentityCheck(db: DatabaseSync, technologyId: string, name: string, participantHash: string,
  candidate?: StockCandidate) {
  const ticker = candidate && normalizeAShareTicker(candidate.ticker);
  const urls = candidate?.identitySourceUrls?.filter((url) => /^https:\/\//i.test(url)) || [];
  const confirmed = Boolean(ticker && urls.length);
  db.prepare(`INSERT INTO stock_identity_checks(technology_id,name_key,name,status,ticker,source_urls_json,participant_hash,checked_at)
    VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(technology_id,name_key) DO UPDATE SET
    name=excluded.name,status=excluded.status,ticker=excluded.ticker,source_urls_json=excluded.source_urls_json,
    participant_hash=excluded.participant_hash,checked_at=excluded.checked_at`)
    .run(technologyId, identityNameKey(name), name, confirmed ? "confirmed" : "unconfirmed",
      confirmed ? String(ticker) : null, JSON.stringify(confirmed ? urls : []), participantHash, new Date().toISOString());
}
