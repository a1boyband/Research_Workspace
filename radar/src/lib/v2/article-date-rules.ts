import type { DatabaseSync } from "node:sqlite";

export type ArticleDateRule = { id: string; name: string; host: string; source: "content" | "html"; pattern: string; enabled: number };

export const BUILTIN_ARTICLE_DATE_RULES = [
  { name: "JSON-LD datePublished", source: "HTML 结构化数据", pattern: `${/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi.source} → Article/Posting/Report/News.datePublished`, host: "所有网站" },
  { name: "Meta 发布日期", source: "HTML Meta", pattern: `${/<meta\b[^>]*>/gi.source} → ${/^(article:published_time|article:published|datepublished|pubdate|publishdate|dc\.date\.issued|citation_publication_date|publication_date)$/u.source}`, host: "所有网站" },
  { name: "time 发布日期", source: "HTML time", pattern: `${/<time\b[^>]*>/gi.source} → pubdate / itemprop=datePublished / article 内唯一 datetime`, host: "所有网站" },
  { name: "正文发布时间", source: "正文", pattern: /(?:发布时间|发布日期|发表时间|发稿时间|刊发时间|Published(?:\s+on)?|Publication\s+date)\s*[:：]?\s*((?:19|20)\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}(?:日)?)/iu.source, host: "所有网站" },
  { name: "财联社责编日期", source: "正文", pattern: /责编[^\n]{0,80}?((?:19|20)\d{2}-\d{1,2}-\d{1,2})/u.source, host: "api3.cls.cn" },
  { name: "财讯通文章时间", source: "正文", pattern: /\b((?:19|20)\d{2}-\d{1,2}-\d{1,2})\s+\d{1,2}:\d{2}(?::\d{2})?\s+来源/u.source, host: "caixuntong.pro" },
  { name: "DoNews 文章时间", source: "正文", pattern: /\b((?:19|20)\d{2}-\d{1,2}-\d{1,2})\s+\d{1,2}:\d{2}(?::\d{2})?\s+\d+\s+分享到/u.source, host: "donews.com" },
  { name: "ITBear 时间标签", source: "正文", pattern: /(?:^|\s)时间\s*[:：]\s*((?:19|20)\d{2}-\d{1,2}-\d{1,2})/u.source, host: "itbear.com.cn" },
  { name: "东财研报 PDF 日期", source: "PDF 文本", pattern: /证券研究报告\s*[|｜]\s*((?:19|20)\d{2}年\d{1,2}月\d{1,2}\s*日)/u.source, host: "pdf.dfcfw.com" },
  { name: "页面更新日期兜底", source: "Meta / 正文", pattern: /(?:更新时间|最后更新|最后修改|Updated(?:\s+on)?|Last\s+modified)\s*[:：]?\s*((?:19|20)\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}(?:日)?)/iu.source, host: "所有网站" },
  { name: "事件日期兜底", source: "正文", pattern: /(?:事件发生(?:时间|日期)?|发生于|事发时间|Event\s+date)\s*[:：]?\s*((?:19|20)\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}(?:日)?)/iu.source, host: "所有网站" },
  { name: "URL 日期候选", source: "URL（只作候选）", pattern: /(?:^|[/?_-])((?:19|20)\d{2})[/-](\d{1,2})[/-](\d{1,2})(?:[/?_.-]|$)/u.source, host: "所有网站" },
  { name: "搜索摘要日期候选", source: "摘要（只作候选）", pattern: /(?:19|20)\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}(?:日)?/u.source, host: "所有网站" },
] as const;

export function listArticleDateRules(db: DatabaseSync): ArticleDateRule[] {
  return db.prepare("SELECT id,name,host,source,pattern,enabled FROM article_date_rules ORDER BY created_at").all() as ArticleDateRule[];
}

export function saveArticleDateRule(db: DatabaseSync, input: Record<string, unknown>) {
  const id = String(input.id || globalThis.crypto.randomUUID());
  const name = String(input.name || "").trim().slice(0, 80);
  const host = String(input.host || "").trim().toLowerCase().slice(0, 180);
  const source = input.source === "html" ? "html" : "content";
  const pattern = String(input.pattern || "").trim();
  if (!name) throw new Error("请输入规则名称");
  if (host && !/^(?:[a-z0-9-]+\.)*[a-z0-9-]+$/u.test(host)) throw new Error("域名格式无效");
  if (!pattern || pattern.length > 240) throw new Error("正则表达式长度需为 1–240 个字符");
  if (/\\[1-9]|\(\?<[!=]|\([^()]*[+*]\)[+*{]/u.test(pattern)) throw new Error("正则包含不安全的回溯结构");
  try { new RegExp(pattern, "iu"); } catch { throw new Error("正则表达式语法无效"); }
  if (!/\((?!\?[:=!])/u.test(pattern.replace(/\\\(/g, ""))) throw new Error("请用第一组括号捕获文章日期");
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO article_date_rules(id,name,host,source,pattern,enabled,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,host=excluded.host,source=excluded.source,pattern=excluded.pattern,enabled=excluded.enabled,updated_at=excluded.updated_at`)
    .run(id, name, host, source, pattern, input.enabled === false ? 0 : 1, now, now);
  return id;
}

export function deleteArticleDateRule(db: DatabaseSync, id: string) {
  db.prepare("DELETE FROM article_date_rules WHERE id=?").run(id);
}
