import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import { intakeInformation } from "../src/lib/v2/information-intake";
import { openStore } from "../src/lib/v2/store";

type Row = Record<string, any>;
const file = resolve(process.env.RADAR_V2_DB_PATH || "data/radar-v2.db");
const db = openStore(file);
const active = (db.prepare("SELECT count(*) AS n FROM ai_jobs WHERE status IN ('queued','running')").get() as Row).n;
if (active) throw new Error("仍有 AI 任务运行，停止文章迁移");
const backup = resolve(`data/radar-v2-before-rsshub-reconcile-${new Date().toISOString().replace(/[:.]/g, "-")}.db`);
db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);

const industries = db.prepare("SELECT id,name,domain_id FROM technologies").all() as Row[];
const domains = db.prepare("SELECT id,name FROM domains").all() as Row[];
const byName = (name: string) => industries.find((item) => item.name === name);
const physical = domains.find((item) => item.name === "物理AI");
const glass = byName("玻璃基板/TGV");
const humanoid = byName("人形机器人");
const embodied = byName("具身智能");
const industrial = byName("智能工业机器人");
const driving = byName("自动驾驶");
if (!physical || !glass || !humanoid || !embodied || !industrial || !driving)
  throw new Error("产业方向或一级领域缺失，未修改数据库");

function target(path: string, title: string): Row | null {
  if (/盘前题材|概念震荡|概念走强|股价|涨超|盘中|板块融资|港股相关概念/u.test(title)) return null;
  if (path.endsWith("/11626")) return /玻璃基板|TGV|玻璃芯|封装基板/u.test(title) ? glass! : null;
  if (path.endsWith("/1343")) return /自动驾驶|智能驾驶|智驾|智能网联|Robotaxi|Cybercab|L3级|L4|Waymo|小马智行/u.test(title) ? driving! : null;
  if (path.endsWith("/12683")) return /人形机器人|Optimus|宇树|智元|Isaac|双足机器人|具身/u.test(title) ? humanoid! : null;
  if (/自动驾驶|智能驾驶|智驾|Robotaxi|L3级|L4|无人车/u.test(title)) return driving!;
  if (/人形机器人|Optimus|宇树|智元|双足机器人|Isaac/u.test(title)) return humanoid!;
  if (/工业机器人|智能制造|机器人进工厂|工业智能体/u.test(title)) return industrial!;
  if (/具身智能|具身公司|具身数据/u.test(title)) return embodied!;
  return null;
}

const routes = db.prepare("SELECT id,path,domain_id,technology_id FROM rsshub_routes").all() as Row[];
const articles = db.prepare(`SELECT a.*,r.path FROM rsshub_articles a LEFT JOIN rsshub_routes r ON r.id=a.route_id
  ORDER BY a.created_at`).all() as Row[];
const counts = { linked: 0, deleted: 0, duplicate: 0, important: 0, catalyst: 0, exit: 0, skipped: 0 };
db.exec("BEGIN IMMEDIATE");
try {
  for (const route of routes) {
    const chosen = route.path.endsWith("/11626") ? glass : route.path.endsWith("/12683") ? humanoid :
      route.path.endsWith("/1343") ? driving : null;
    const domainId = chosen ? chosen.domain_id : /\/(12868|1309)$/.test(String(route.path)) ? physical.id : route.domain_id;
    db.prepare("UPDATE rsshub_routes SET domain_id=?,technology_id=? WHERE id=?")
      .run(domainId, chosen?.id || null, route.id);
  }
  for (const article of articles) {
    const industry = target(String(article.path || ""), String(article.title));
    if (!industry) {
      db.prepare("DELETE FROM rsshub_articles WHERE id=?").run(article.id);
      counts.deleted++;
      continue;
    }
    const duplicate = db.prepare("SELECT id FROM rsshub_articles WHERE technology_id=? AND url=? AND id<>?")
      .get(industry.id, article.url, article.id) as Row | undefined;
    if (duplicate) {
      db.prepare("DELETE FROM rsshub_articles WHERE id=?").run(article.id);
      counts.duplicate++;
      continue;
    }
    db.prepare("UPDATE rsshub_articles SET technology_id=?,technology_name=? WHERE id=?")
      .run(industry.id, industry.name, article.id);
    counts.linked++;
    const kind = intakeInformation(db, { technologyId: String(industry.id), title: String(article.title),
      url: String(article.url), summary: String(article.summary || ""),
      publishedAt: article.published_at ? String(article.published_at) : null });
    if (kind === "skip") counts.skipped++;
    else counts[kind]++;
  }
  db.exec("COMMIT");
} catch (error) {
  db.exec("ROLLBACK");
  throw error;
} finally {
  db.close();
}
console.log(JSON.stringify({ backup, before: articles.length, ...counts }, null, 2));
