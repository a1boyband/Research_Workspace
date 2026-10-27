import { DatabaseSync } from "node:sqlite";
import { checkPublicInformationUrl } from "../src/lib/v2/public-source";

// Run only after `npm run backup`. Existing evidence IDs, URLs and dates are preserved.
async function main() {
const apply = process.argv.includes("--apply");
const db = new DatabaseSync("data/radar-v2.db", { readOnly: !apply });
type Lead = { url?: string; title?: string; summary?: string };
type Evidence = { id: string; title: string; url: string; source_kind: string };
const leads = new Map<string, Lead>();
for (const row of db.prepare("SELECT result_json FROM research_cache WHERE key LIKE 'search:%'").all() as { result_json: string }[]) {
  try {
    for (const lead of JSON.parse(row.result_json) as Lead[]) {
      if (lead.url && lead.title && !lead.title.includes("\uFFFD")) leads.set(lead.url, lead);
    }
  } catch { /* Ignore malformed historical cache entries. */ }
}
const rows = db.prepare("SELECT id,title,url,source_kind FROM evidence WHERE instr(title,char(65533))>0 AND source_kind='ai_search'").all() as Evidence[];
let repaired = 0;
for (const row of rows) {
  const lead = leads.get(row.url);
  let title = "";
  try {
    const page = await checkPublicInformationUrl(row.url);
    if (page.title && !page.title.includes("\uFFFD")) title = page.title;
  } catch { /* Fall back only to an existing non-garbled search title for this exact URL. */ }
  title ||= lead?.title || "";
  if (!title) { console.log(`SKIP ${row.id} ${row.url}`); continue; }
  const summary = lead?.summary && !lead.summary.includes("\uFFFD") ? lead.summary : "";
  const claim = (summary || title).slice(0, 1000);
  const excerpt = summary ? `联网检索摘要（待核对原文）：${summary}` :
    "原网页标题已恢复；原乱码摘录已隔离，正文内容待重新核对。";
  if (apply) {
    db.prepare(`UPDATE evidence SET title=?,claim=?,content_excerpt=?,review_state='unreviewed',
      review_note='原始标题和摘录编码错误；已恢复标题，内容待重新核对' WHERE id=? AND instr(title,char(65533))>0`)
      .run(title.slice(0, 300), claim, excerpt, row.id);
  }
  repaired++;
  console.log(`${apply ? "FIX" : "PREVIEW"} ${row.id} ${title.slice(0, 90)}`);
}
db.close();
console.log(`${apply ? "已修复" : "可修复"} ${repaired}/${rows.length} 条`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
