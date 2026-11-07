import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { addEvidence } from "./store";
import type { StoredTelegraph } from "./cls-telegraph-store";

export function addTelegraphToInformation(db: DatabaseSync, item: Pick<StoredTelegraph, "title" | "content" | "url" | "publishedAt">, technologyId: string, destination: string) {
  if (!db.prepare("SELECT 1 FROM technologies WHERE id=?").get(technologyId)) throw new Error("请选择有效的二级产业方向");
  if (!["important", "catalyst", "exit"].includes(destination)) throw new Error("请选择信息库栏目");
  const evidenceId = addEvidence(db, { technologyId, title: item.title, url: item.url, publisher: "财联社", disclosedAt: item.publishedAt, contentExcerpt: item.content, claim: item.content.slice(0, 3000), sourceKind: destination === "important" ? "cls_telegram" : "cls_telegram_event", stance: destination === "exit" ? "contradicts" : "supports" });
  if (destination !== "important") {
    const kind = destination === "catalyst" ? "catalyst" : "reverse-evidence";
    const readAt = new Date().toISOString();
    if (!db.prepare("SELECT 1 FROM events WHERE evidence_id=? AND kind=?").get(evidenceId, kind))
      db.prepare("INSERT INTO events(id,technology_id,evidence_id,kind,title,impact,suggested_action,read_at,created_at) VALUES(?,?,?,?,?,?,?,?,?)").run(randomUUID(), technologyId, evidenceId, kind, item.title, item.content.slice(0, 500), "阅读原文并评估影响", readAt, readAt);
    else db.prepare("UPDATE events SET read_at=? WHERE evidence_id=? AND kind=?").run(readAt, evidenceId, kind);
  }
  return evidenceId;
}
