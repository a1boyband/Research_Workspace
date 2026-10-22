import type { DatabaseSync } from "node:sqlite";
import { pullRoutes } from "./rsshub";

type Row = Record<string, any>;
export function researchContext(db: DatabaseSync, technologyId: string) {
  const technology = db.prepare("SELECT id,name,domain_id,manual_core_leaders_json,core_leaders_json FROM technologies WHERE id=?").get(technologyId) as Row | undefined;
  if (!technology) throw new Error("产业方向不存在");
  const domainCompanies = (db.prepare(`SELECT l.name FROM leader_watch l JOIN domain_leaders d ON d.leader_id=l.id
    WHERE d.domain_id=? AND l.enabled=1 ORDER BY l.name`).all(technology.domain_id) as Row[]).map((row) => String(row.name));
  const parsedCompanies = (value: unknown) => {
    try {
      const items = JSON.parse(String(value || "[]"));
      return Array.isArray(items) ? items.map((item: unknown) => typeof item === "string" ? item :
        item && typeof item === "object" && "name" in item ? String(item.name) : "").filter(Boolean) : [];
    } catch { return [] as string[]; }
  };
  const industryCompanies = parsedCompanies(technology.manual_core_leaders_json);
  const aiCompanies = parsedCompanies(technology.core_leaders_json);
  const coreCompanies = [...new Set((industryCompanies.length ? industryCompanies : aiCompanies.length ? aiCompanies : domainCompanies))];
  const mediaTags = (db.prepare("SELECT label FROM research_tags WHERE domain_id=? ORDER BY label")
    .all(technology.domain_id) as Row[]).map((row) => String(row.label));
  return { domainId: String(technology.domain_id), technologyName: String(technology.name), coreCompanies, mediaTags };
}

export async function refreshResearchRsshub(db: DatabaseSync, technologyId: string) {
  const context = researchContext(db, technologyId);
  const result = await pullRoutes(db, { domainId: context.domainId, technologyId });
  return { ...context, pull: result };
}
