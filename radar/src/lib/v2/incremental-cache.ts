import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Profile } from "./ai";

type Row = Record<string, any>;
const DAY = 86_400_000;
const now = () => new Date().toISOString();

export function inputHash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function analysisFingerprint(profile: Profile, kind: string, inputs: unknown) {
  return inputHash({ version: 1, kind, profileId: profile.id, baseUrl: profile.baseUrl, model: profile.model, inputs });
}

export function readAnalysisCache<T>(db: DatabaseSync, key: string, fingerprint: string, maxAgeDays = 7): T | null {
  const row = db.prepare("SELECT input_hash,result_json,created_at FROM research_analysis_cache WHERE key=?").get(key) as Row | undefined;
  if (!row || row.input_hash !== fingerprint || Date.now() - Date.parse(String(row.created_at)) >= maxAgeDays * DAY) return null;
  try { return JSON.parse(String(row.result_json)) as T; } catch { return null; }
}

export function writeAnalysisCache(db: DatabaseSync, key: string, fingerprint: string, result: unknown) {
  db.prepare("INSERT INTO research_analysis_cache(key,input_hash,result_json,created_at) VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET input_hash=excluded.input_hash,result_json=excluded.result_json,created_at=excluded.created_at")
    .run(key, fingerprint, JSON.stringify(result), now());
}

export async function cachedAnalysis<T>(db: DatabaseSync, profile: Profile, kind: string, scope: string,
  prompt: string, call: () => Promise<T>, maxAgeDays = 7): Promise<T> {
  const key = `${kind}:${scope}`;
  const fingerprint = analysisFingerprint(profile, kind, prompt);
  const cached = readAnalysisCache<T>(db, key, fingerprint, maxAgeDays);
  if (cached !== null) return cached;
  const result = await call();
  writeAnalysisCache(db, key, fingerprint, result);
  return result;
}
