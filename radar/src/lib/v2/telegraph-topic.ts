import type { DatabaseSync } from "node:sqlite";
import { createTechnology } from "./store";
import { saveRoute } from "./rsshub";

type Topic = { id: number; name: string };
export function addTelegraphTopics(db: DatabaseSync, input: { domainId: string; topics: Topic[]; mode: "candidate" | "merge"; technologyId?: string; name?: string }) {
  const domain = db.prepare("SELECT id FROM domains WHERE id=?").get(input.domainId);
  if (!domain) throw new Error("请选择有效的一级领域");
  if (!Array.isArray(input.topics) || !input.topics.length || input.topics.length > 10) throw new Error("请选择 1–10 个财联社话题");
  const topics = input.topics.map((topic) => ({ id: Number(topic.id), name: String(topic.name || "").trim().slice(0, 120) }));
  if (topics.some((topic) => !Number.isSafeInteger(topic.id) || topic.id <= 0 || !topic.name)) throw new Error("话题信息无效");
  if (new Set(topics.map((topic) => topic.id)).size !== topics.length) throw new Error("话题不能重复选择");
  if (input.mode !== "candidate" && input.mode !== "merge") throw new Error("处理方式无效");
  if (input.mode === "merge" && !db.prepare("SELECT 1 FROM technologies WHERE id=? AND domain_id=?").get(input.technologyId || "", input.domainId)) throw new Error("已有方向不属于所选一级领域");
  db.exec("SAVEPOINT telegraph_topic_add");
  try {
    const added: string[] = [];
    for (const topic of topics) {
      const name = input.mode === "candidate" && topics.length === 1 ? String(input.name || topic.name).trim().slice(0, 120) : topic.name;
      if (!name) throw new Error("二级产业方向名称不能为空");
      const path = `/cls/subject/${topic.id}`;
      const existingRoute = db.prepare("SELECT id,domain_id FROM rsshub_routes WHERE path=?").get(path) as { id: string; domain_id: string } | undefined;
      if (existingRoute && existingRoute.domain_id !== input.domainId) throw new Error(`话题「${topic.name}」已归入其他一级领域`);
      if (existingRoute && input.mode === "candidate") throw new Error(`话题「${topic.name}」已关注，请选择合并到已有方向`);
      if (input.mode === "candidate" && db.prepare("SELECT 1 FROM technologies WHERE domain_id=? AND lower(name)=lower(?)").get(input.domainId, name)) throw new Error(`方向「${name}」已存在，请选择合并到已有方向`);
      const technologyId = input.mode === "merge" ? String(input.technologyId) : createTechnology(db, { domainId: input.domainId, name });
      saveRoute(db, { id: existingRoute?.id, domainId: input.domainId, technologyId, name: `财联社话题：${topic.name}`, path, enabled: true });
      added.push(technologyId);
    }
    db.exec("RELEASE SAVEPOINT telegraph_topic_add");
    return { technologyIds: added };
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT telegraph_topic_add");
    db.exec("RELEASE SAVEPOINT telegraph_topic_add");
    throw error;
  }
}
