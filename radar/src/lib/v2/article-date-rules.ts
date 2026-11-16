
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

