import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { addEvidence } from "./store";
import { informationUrlKey } from "./information-url";

type Article = { technologyId: string; title: string; url: string; summary?: string; publishedAt?: string | null };
const excluded = /^(盘前题材挖掘|早间新闻|晚间新闻)|概念震荡|概念走强|股价|涨超|盘中|板块融资|港股相关概念/u;
const reverse = /受阻|未通过|失败|推迟|延期|暂停|终止|取消|撤回|停产|减产|不及预期|订单流失|需求下滑|监管否决|弃用/u;
const catalyst = /客户认证|客户验证|中试|量产|商业订单|首批订单|采购|交付|投产|扩建|产线投资|合作|发布|推出|规模应用|启动|落地|资本开支/u;

export function classifyInformation(title: string): "important" | "catalyst" | "exit" | "skip" {
  if (excluded.test(title)) return "skip";
  if (reverse.test(title)) return "exit";
  if (catalyst.test(title)) return "catalyst";
  return "important";
}

/** Auto-file sourced claims; monitoring events stay unread until the user opens them. */
export function intakeInformation(db: DatabaseSync, article: Article, origin: "rsshub" | "ai" = "rsshub") {
  if (article.title.includes("\uFFFD")) return "skip";
  // Mature industries still need source material for industry-chain research,
  // but do not create catalyst or exit monitoring from automatic intake.
  const mature = Boolean(db.prepare("SELECT 1 FROM technologies WHERE id=? AND research_mode='mature'").get(article.technologyId));
  const kind = mature ? "important" : classifyInformation(article.title);
  if (kind === "skip") return kind;
  const urlKey = informationUrlKey(article.url);
  const evidenceId = addEvidence(db, {
    technologyId: article.technologyId,
    title: article.title,
    url: article.url,
    claim: (article.summary || article.title).slice(0, 1000),
    contentExcerpt: `${origin === "rsshub" ? "RSS 摘要（原文待阅读）：" : "联网检索摘要："}${(article.summary || article.title).slice(0, 1000)}`,
    disclosedAt: article.publishedAt || null,
    sourceKind: origin === "rsshub" ? (kind === "important" ? "rsshub_article" : "rsshub_event") :
      (kind === "important" ? "ai_search" : "ai_event"),
    stance: kind === "exit" ? "contradicts" : "supports",
  });
  const eventKind = kind === "exit" ? "reverse-evidence" : "catalyst";
  const duplicateEvent = kind !== "important" && (db.prepare(`SELECT e.url FROM events ev JOIN evidence e ON e.id=ev.evidence_id
    WHERE ev.technology_id=? AND ev.kind=?`).all(article.technologyId, eventKind) as {url:string}[])
    .some(row => informationUrlKey(row.url) === urlKey);
  if (kind !== "important" && !duplicateEvent) {
    db.prepare(`INSERT INTO events(id,technology_id,evidence_id,kind,title,impact,suggested_action,created_at)
      VALUES(?,?,?,?,?,?,?,?)`).run(randomUUID(), article.technologyId, evidenceId,
      eventKind, article.title,
      (article.summary || article.title).slice(0, 500), "阅读原文并判断产业方向影响", new Date().toISOString());
  }
  return kind;
}
