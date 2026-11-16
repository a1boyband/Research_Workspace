import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import { extractArticleDates } from "../src/lib/v2/article-publication-date";
import { listArticleDateRules } from "../src/lib/v2/article-date-rules";
import { checkPublicInformationPage, publicInformationUrl } from "../src/lib/v2/public-source";

type Evidence = { id: string; url: string; disclosed_at: string | null; content_excerpt: string };
type Cached = { key: string; result_json: string };
const apply = process.argv.includes("--apply");
const network = process.argv.includes("--network");
const hostFilter = process.argv.find(arg => arg.startsWith("--host="))?.slice(7).toLowerCase() || "";
const db = new DatabaseSync(process.env.RADAR_V2_DB_PATH || resolve("data/radar-v2.db"), { readOnly: !apply });
db.exec("PRAGMA busy_timeout=10000");
const dateRules = listArticleDateRules(db);
const rows = db.prepare("SELECT id,url,disclosed_at,content_excerpt FROM evidence ORDER BY id").all() as Evidence[];
const missing = rows.filter(row => !row.disclosed_at);
const byUrl = new Map<string, Evidence[]>();
for (const row of rows) {
  if (hostFilter) {
    try { if (new URL(row.url).hostname.toLowerCase() !== hostFilter) continue; }
    catch { continue; }
  }
  byUrl.set(row.url, [...(byUrl.get(row.url) || []), row]);
}
const cached = new Map<string, { content?: string; html?: string }>();
for (const row of db.prepare("SELECT key,result_json FROM research_cache WHERE key LIKE 'fetch:%'").all() as Cached[]) {
  const digest = row.key.slice(-64);
  try {
    const payload = JSON.parse(row.result_json) as { content?: string; html?: string };
    if (payload.content) cached.set(digest, payload);
  } catch { /* malformed cache entry */ }
}
const result = { total: rows.length, alreadyDated: rows.length - missing.length, missing: missing.length,
  uniqueMissingUrls: new Set(missing.map(row => row.url)).size, cachedFound: 0, remoteFound: 0, conflicts: 0, unknown: 0, failed: 0,
  changed: 0, urlCandidates: 0, networkAttempted: 0, errors: {} as Record<string, number> };

function save(entries: Evidence[], value: ReturnType<typeof extractArticleDates>, method: string) {
  if (value.publication.status === "conflict") result.conflicts += entries.length;
  if (value.urlCandidate) result.urlCandidates += entries.length;
  const applicable = entries.filter(row => !row.disclosed_at && value.publication.status === "found");
  if (method === "cache") result.cachedFound += applicable.length;
  else result.remoteFound += applicable.length;
  if (!apply) return;
  db.exec("SAVEPOINT publication_date_backfill");
  try {
    for (const entry of entries) {
      const publication = !entry.disclosed_at && value.publication.status === "found" ? value.publication.date : "";
      if (!publication) continue;
      const changed = db.prepare("UPDATE evidence SET disclosed_at=? WHERE id=? AND (disclosed_at IS NULL OR disclosed_at='')")
        .run(publication, entry.id).changes;
      if (!changed) continue;
      db.prepare("INSERT INTO audit_log(id,entity_type,entity_id,action,detail_json,created_at) VALUES(?,?,?,?,?,?)")
        .run(randomUUID(), "evidence", entry.id, "publication_date_backfill",
          JSON.stringify({ date: publication, source: value.publication.source, method, url: entry.url }), new Date().toISOString());
      result.changed++;
    }
    db.exec("RELEASE SAVEPOINT publication_date_backfill");
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT publication_date_backfill");
    db.exec("RELEASE SAVEPOINT publication_date_backfill");
    throw error;
  }
}

async function main() {
try {
  const unresolved: [string, Evidence[]][] = [];
  for (const [url, entries] of byUrl) {
    const digest = createHash("sha256").update(url).digest("hex");
    const local = cached.get(digest);
    const candidate = local ? extractArticleDates({ ...local, url }, dateRules) :
      entries[0]?.content_excerpt ? extractArticleDates({ content: entries[0].content_excerpt, url }, dateRules) : null;
    if (candidate) save(entries, candidate, "cache");
    if (entries.some(entry => !entry.disclosed_at) && candidate?.publication.status !== "found" && candidate?.publication.status !== "conflict")
      unresolved.push([url, entries]);
  }
  if (network) {
    let next = 0;
    const workers = Array.from({ length: 6 }, async () => {
      while (next < unresolved.length) {
        const [url, entries] = unresolved[next++];
        result.networkAttempted++;
        try {
          const page = await checkPublicInformationPage(publicInformationUrl(url.split("#")[0]));
          const value = extractArticleDates({ ...page, url }, dateRules);
          if (value.publication.status === "unknown") result.unknown += entries.filter(entry => !entry.disclosed_at).length;
          else save(entries, value, "source-page");
        } catch (error) {
          result.failed += entries.length;
          const key = String(error).replace(/https?:\/\/\S+/g, "URL").slice(0, 100);
          result.errors[key] = (result.errors[key] || 0) + 1;
        }
        if (result.networkAttempted % 50 === 0) console.log(`PROGRESS ${result.networkAttempted}/${unresolved.length}`);
      }
    });
    await Promise.all(workers);
  } else result.unknown += unresolved.reduce((sum, [, entries]) => sum + entries.length, 0);
  console.log(JSON.stringify(result, null, 2));
} finally { db.close(); }
}

void main().catch(error => { console.error(error); process.exitCode = 1; });
