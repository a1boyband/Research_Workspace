import type { ArticleDateRule } from "./article-date-rules";

export type PublicationDate = { date: string; source: string; status: "found" | "conflict" | "unknown" };

function normalizeDate(value: unknown): string {
  const text = String(value ?? "").trim();
  const match = /^(19\d{2}|20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})(?:日|\b|T|\s)/u.exec(text);
  if (!match) return "";
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || date.getTime() > Date.now() + 86_400_000) return "";
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function structuredDates(html: string): string[] {
  const dates: string[] = [];
  for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const visit = (node: unknown): void => {
        if (!node || typeof node !== "object") return;
        if (Array.isArray(node)) { node.forEach(visit); return; }
        const row = node as Record<string, unknown>;
        const type = Array.isArray(row["@type"]) ? row["@type"].join(" ") : String(row["@type"] || "");
        if (/Article|Posting|Report|News/u.test(type)) {
          const date = normalizeDate(row.datePublished);
          if (date) dates.push(date);
        }
        if (row["@graph"]) visit(row["@graph"]);
        if (row.mainEntity) visit(row.mainEntity);
      };
      visit(JSON.parse(match[1]));
    } catch { /* malformed page metadata is not evidence of a date */ }
  }
  return dates;
}

function tagAttributes(tag: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))
    attributes[match[1].toLowerCase()] = match[2] ?? match[3] ?? "";
  return attributes;
}

function metaDates(html: string): string[] {
  const dates: string[] = [];
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = tagAttributes(tag);
    const name = String(a.property || a.name || a.itemprop || "").toLowerCase();
    if (!/^(article:published_time|article:published|datepublished|pubdate|publishdate|dc\.date\.issued|citation_publication_date|publication_date)$/u.test(name)) continue;
    const date = normalizeDate(a.content || a.datetime || a.value);
    if (date) dates.push(date);
  }
  return dates;
}

function timeDates(html: string): string[] {
  const dates: string[] = [];
  for (const [tag] of html.matchAll(/<time\b[^>]*>/gi)) {
    const a = tagAttributes(tag);
    if (!("pubdate" in a) && String(a.itemprop || "").toLowerCase() !== "datepublished") continue;
    const date = normalizeDate(a.datetime || a.content);
    if (date) dates.push(date);
  }
  if (!dates.length) {
    const article = /<article\b[\s\S]*?<\/article>/i.exec(html)?.[0] || "";
    const unmarked = [...article.matchAll(/<time\b[^>]*>/gi)]
      .map(([tag]) => normalizeDate(tagAttributes(tag).datetime)).filter(Boolean);
    if (new Set(unmarked).size === 1) dates.push(unmarked[0]);
  }
  return dates;
}

function visibleDate(text: string): string {
  const head = text.slice(0, 12_000).replace(/\s+/g, " ");
  const match = /(?:发布时间|发布日期|发表时间|发稿时间|刊发时间|Published(?:\s+on)?|Publication\s+date)\s*[:：]?\s*((?:19|20)\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}(?:日)?)/iu.exec(head);
  return normalizeDate(match?.[1]);
}

function markedDate(text: string, marker: RegExp): string {
  return normalizeDate(marker.exec(text.slice(0, 20_000).replace(/\s+/g, " "))?.[1]);
}

function metadataDates(html: string, names: RegExp, jsonProperty: string): string[] {
  const dates: string[] = [];
  for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const visit = (node: unknown): void => {
        if (!node || typeof node !== "object") return;
        if (Array.isArray(node)) { node.forEach(visit); return; }
        const row = node as Record<string, unknown>;
        if (/Article|Posting|Report|News/u.test(String(row["@type"] || ""))) {
          const date = normalizeDate(row[jsonProperty]);
          if (date) dates.push(date);
        }
        if (row["@graph"]) visit(row["@graph"]);
        if (row.mainEntity) visit(row.mainEntity);
      };
      visit(JSON.parse(match[1]));
    } catch { /* malformed metadata */ }
  }
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = tagAttributes(tag);
    if (!names.test(String(a.property || a.name || a.itemprop || ""))) continue;
    const date = normalizeDate(a.content || a.datetime || a.value);
    if (date) dates.push(date);
  }
  return [...new Set(dates)];
}

export function extractArticleDates(input: { html?: string; content?: string; url?: string; summary?: string }, rules: ArticleDateRule[] = []) {
  const publication = extractArticlePublicationDate(input, rules);
  const content = input.content || (input.html || "").replace(/<[^>]+>/g, " ");
  const updates = metadataDates(input.html || "", /^(article:modified_time|datemodified|lastmod|last_modified|dc\.date\.modified)$/i, "dateModified");
  const visibleUpdate = markedDate(content, /(?:更新时间|最后更新|最后修改|Updated(?:\s+on)?|Last\s+modified)\s*[:：]?\s*((?:19|20)\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}(?:日)?)/iu);
  if (visibleUpdate) updates.push(visibleUpdate);
  const uniqueUpdates = [...new Set(updates)];
  const event = markedDate(content, /(?:事件发生(?:时间|日期)?|发生于|事发时间|Event\s+date)\s*[:：]?\s*((?:19|20)\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}(?:日)?)/iu);
  const match = /(?:^|[/?_-])((?:19|20)\d{2})[/-](\d{1,2})[/-](\d{1,2})(?:[/?_.-]|$)/u.exec(input.url || "");
  const summaryMatch = /(?:19|20)\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}(?:日)?/u.exec(input.summary || "");
  const fallback = publication.status === "unknown" && uniqueUpdates.length === 1
    ? { date: uniqueUpdates[0], source: "page-updated", status: "found" as const }
    : publication.status === "unknown" && event
      ? { date: event, source: "marked-event-date", status: "found" as const }
      : publication;
  return { publication: fallback, updatedAt: uniqueUpdates.length === 1 ? uniqueUpdates[0] : "",
    updateStatus: uniqueUpdates.length > 1 ? "conflict" : uniqueUpdates.length ? "found" : "unknown",
    eventAt: event, urlCandidate: match ? normalizeDate(`${match[1]}-${match[2]}-${match[3]}`) : "",
    summaryCandidate: normalizeDate(summaryMatch?.[0]) };
}

/** Only an explicit article publication marker can set disclosed_at; event and update dates are excluded. */
export function extractArticlePublicationDate(input: { html?: string; content?: string; url?: string }, rules: ArticleDateRule[] = []): PublicationDate {
  const html = input.html || "";
  const structured = [...new Set(structuredDates(html))];
  const meta = [...new Set(metaDates(html))];
  const time = [...new Set(timeDates(html))];
  const content = input.content || html.replace(/<[^>]+>/g, " ");
  const visible = visibleDate(content);
  const cls = /^https:\/\/api3\.cls\.cn\/share\/article\//i.test(input.url || "")
    ? normalizeDate(/责编[^\n]{0,80}?((?:19|20)\d{2}-\d{1,2}-\d{1,2})/u.exec(content.slice(0, 1000))?.[1])
    : "";
  const host = (() => { try { return new URL(input.url || "").hostname.toLowerCase(); } catch { return ""; } })();
  const siteDate = host.endsWith("caixuntong.pro")
    ? normalizeDate(/\b((?:19|20)\d{2}-\d{1,2}-\d{1,2})\s+\d{1,2}:\d{2}(?::\d{2})?\s+来源/u.exec(content.slice(0, 1500))?.[1])
    : host.endsWith("donews.com")
      ? normalizeDate(/\b((?:19|20)\d{2}-\d{1,2}-\d{1,2})\s+\d{1,2}:\d{2}(?::\d{2})?\s+\d+\s+分享到/u.exec(content.slice(0, 1500))?.[1])
      : host.endsWith("itbear.com.cn")
        ? normalizeDate(/(?:^|\s)时间\s*[:：]\s*((?:19|20)\d{2}-\d{1,2}-\d{1,2})/u.exec(content.slice(0, 1500))?.[1])
        : host === "pdf.dfcfw.com"
          ? normalizeDate(/证券研究报告\s*[|｜]\s*((?:19|20)\d{2}年\d{1,2}月\d{1,2}\s*日)/u.exec(content.slice(0, 1000))?.[1]?.replace(/\s+/g, ""))
          : "";
  const customDates = rules.filter((rule) => rule.enabled && (!rule.host || host === rule.host || host.endsWith(`.${rule.host}`)))
    .map((rule) => {
      try {
        const source = rule.source === "html" ? html.slice(0, 20_000) : content.slice(0, 20_000).replace(/\s+/g, " ");
        return { date: normalizeDate(new RegExp(rule.pattern, "iu").exec(source)?.[1]), name: rule.name };
      } catch { return { date: "", name: rule.name }; }
    }).filter((item) => item.date);
  const all = [...new Set([...structured, ...meta, ...time, ...(visible ? [visible] : []), ...(cls ? [cls] : []), ...(siteDate ? [siteDate] : []), ...customDates.map((item) => item.date)])];
  if (all.length > 1) return { date: "", source: "conflicting-publication-markers", status: "conflict" };
  if (structured.length) return { date: structured[0], source: "json-ld.datePublished", status: "found" };
  if (meta.length) return { date: meta[0], source: "meta.published", status: "found" };
  if (time.length) return { date: time[0], source: "time.pubdate", status: "found" };
  if (visible) return { date: visible, source: "visible-publication-label", status: "found" };
  if (cls) return { date: cls, source: "cls-editor-date", status: "found" };
  if (siteDate) return { date: siteDate, source: "site-article-header", status: "found" };
  if (customDates.length) return { date: customDates[0].date, source: `custom:${customDates[0].name}`, status: "found" };
  return { date: "", source: "", status: "unknown" };
}
