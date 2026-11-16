import type { DatabaseSync } from "node:sqlite";
import { addEvidence } from "./store";
import type { StoredTelegraph } from "./cls-telegraph-store";

export function addTelegraphToInformation(db: DatabaseSync, item: Pick<StoredTelegraph, "title" | "content" | "url" | "publishedAt">, technologyId: string, destination: string) {
  if (!db.prepare("SELECT 1 FROM technologies WHERE id=?").get(technologyId)) throw new Error("请选择有效的二级产业方向");
  if (destination !== "important") throw new Error("请选择信息库");
  return addEvidence(db, { technologyId, title: item.title, url: item.url, publisher: "财联社", disclosedAt: item.publishedAt, contentExcerpt: item.content, claim: item.content.slice(0, 3000), sourceKind: "cls_telegram", stance: "supports" });
}
