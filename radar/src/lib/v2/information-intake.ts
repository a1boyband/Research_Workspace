import type { DatabaseSync } from "node:sqlite";
import { addEvidence } from "./store";

type Article = { technologyId: string; title: string; url: string; summary?: string; publishedAt?: string | null };
const excluded = /^(盘前题材挖掘|早间新闻|晚间新闻)|概念震荡|概念走强|股价|涨超|盘中|板块融资|港股相关概念/u;

export function classifyInformation(title: string): "important" | "skip" {
  if (excluded.test(title)) return "skip";
  return "important";
}

/** Auto-file sourced claims into the unified information library. */
export function intakeInformation(db: DatabaseSync, article: Article, origin: "rsshub" | "ai" = "rsshub") {
  if (article.title.includes("\uFFFD")) return "skip";
  const kind = classifyInformation(article.title);
  if (kind === "skip") return kind;
  addEvidence(db, {
    technologyId: article.technologyId,
    title: article.title,
    url: article.url,
    claim: (article.summary || article.title).slice(0, 1000),
    contentExcerpt: `${origin === "rsshub" ? "RSS 摘要（原文待阅读）：" : "联网检索摘要："}${(article.summary || article.title).slice(0, 1000)}`,
    disclosedAt: article.publishedAt || null,
    sourceKind: origin === "rsshub" ? "rsshub_article" : "ai_search",
  });
  return kind;
}
