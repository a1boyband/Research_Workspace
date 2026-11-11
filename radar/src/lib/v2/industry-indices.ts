import type { DatabaseSync } from "node:sqlite";
import { directFetch } from "../server/direct-fetch";
import { requestSignal } from "./ai-runtime";

export type IndustryIndex = { id: string; name: string; kind: "concept" | "industry"; fetchedAt: string; firstSeenAt?: string };
export type LinkedIndustryIndex = IndustryIndex & { technologyId: string };

/** Reject catalog labels that describe reports, broad baskets, regions or catch-all sectors. */
export function isExcludedIndustryIndex(name: string, kind: IndustryIndex["kind"]) {
  const label=name.normalize("NFKC").trim();
  if (/季报|中报|半年报|年报|季度报告|年度报告|财报|其他|其它/.test(label)) return true;
  if (/^(?:上证(?:\d+|指数|综指)|深证(?:\d+[A-Za-z]?|成指)|深成\d+|中证\d+|沪深\d+|创业板综|央视\d+_?|HS\d+_?|MSCI|富时罗素|茅指数|科创板做市|科创(?:板)?\d+)/i.test(label)) return true;
  if (kind !== "concept") return false;
  return /北京|上海|天津|重庆|河北|山西|辽宁|吉林|黑龙江|江苏|浙江|安徽|福建|江西|山东|河南|湖北|湖南|广东|海南|四川|贵州|云南|陕西|甘肃|青海|内蒙古|广西|西藏|宁夏|新疆|深圳|广州|东北|西部|成渝|京津冀|长江三角|长三角|珠三角|粤港|雄安|自贸|特区/.test(label);
}

export function industryIndexSchema(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS industry_index_catalog(
    id TEXT PRIMARY KEY,name TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('concept','industry')),fetched_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS technology_industry_indices(
    technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,
    index_id TEXT NOT NULL REFERENCES industry_index_catalog(id) ON DELETE CASCADE,
    linked_at TEXT NOT NULL,PRIMARY KEY(technology_id,index_id));
    CREATE INDEX IF NOT EXISTS technology_industry_indices_index ON technology_industry_indices(index_id);
    CREATE TABLE IF NOT EXISTS industry_index_first_seen(index_id TEXT PRIMARY KEY REFERENCES industry_index_catalog(id) ON DELETE CASCADE,first_seen_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS industry_index_refresh_log(id INTEGER PRIMARY KEY CHECK(id=1),count INTEGER NOT NULL,added INTEGER NOT NULL,finished_at TEXT NOT NULL);`);
  // Older catalogs only retained the last fetch date; use that as the earliest recoverable date.
  db.exec("INSERT OR IGNORE INTO industry_index_first_seen(index_id,first_seen_at) SELECT id,fetched_at FROM industry_index_catalog");
}

export function pruneExcludedIndustryIndices(db: DatabaseSync) {
  const rows=db.prepare("SELECT id,name,kind FROM industry_index_catalog").all() as {id:string;name:string;kind:IndustryIndex["kind"]}[];
  const invalid=rows.filter(row=>isExcludedIndustryIndex(row.name,row.kind));
  const remove=db.prepare("DELETE FROM industry_index_catalog WHERE id=?");
  for(const row of invalid) remove.run(row.id);
  return invalid.length;
}

export function linkedIndustryIndices(db: DatabaseSync, technologyId: string): LinkedIndustryIndex[] {
  industryIndexSchema(db);
  return db.prepare(`SELECT c.id,c.name,c.kind,c.fetched_at AS fetchedAt,coalesce(s.first_seen_at,c.fetched_at) AS firstSeenAt,l.technology_id AS technologyId
    FROM technology_industry_indices l JOIN industry_index_catalog c ON c.id=l.index_id
    LEFT JOIN industry_index_first_seen s ON s.index_id=c.id
    WHERE l.technology_id=? ORDER BY c.kind,c.name`).all(technologyId) as LinkedIndustryIndex[];
}

export function industryIndexLinks(db: DatabaseSync) {
  industryIndexSchema(db);
  return db.prepare("SELECT technology_id AS technologyId,index_id AS indexId FROM technology_industry_indices ORDER BY linked_at").all() as {technologyId:string;indexId:string}[];
}

export function listIndustryIndices(db: DatabaseSync, search = "", page = 1, kind = "all", scope = "linked") {
  industryIndexSchema(db);
  const query = `%${search.trim().slice(0,80).replace(/[\\%_]/g,"\\$&")}%`;
  const category = kind === "concept" || kind === "industry" ? kind : "all";
  const where = `WHERE (c.name LIKE ? ESCAPE '\\' OR c.id LIKE ? ESCAPE '\\') AND (?='all' OR c.kind=?) AND (?='all' OR EXISTS(SELECT 1 FROM technology_industry_indices l WHERE l.index_id=c.id))`;
  const args = [query,query,category,category,scope === "all" ? "all" : "linked"];
  const total = (db.prepare(`SELECT count(*) AS n FROM industry_index_catalog c ${where}`).get(...args) as {n:number}).n;
  const items = db.prepare(`SELECT c.id,c.name,c.kind,c.fetched_at AS fetchedAt,coalesce(s.first_seen_at,c.fetched_at) AS firstSeenAt
    FROM industry_index_catalog c LEFT JOIN industry_index_first_seen s ON s.index_id=c.id ${where}
    ORDER BY firstSeenAt DESC,c.id DESC LIMIT 40 OFFSET ?`).all(...args,(Math.max(1,page)-1)*40) as IndustryIndex[];
  const latest = (db.prepare("SELECT max(fetched_at) AS fetchedAt FROM industry_index_catalog").get() as {fetchedAt:string|null}).fetchedAt;
  const counts=db.prepare(`SELECT count(*) AS allTotal,count(DISTINCT l.index_id) AS linkedTotal
    FROM industry_index_catalog c LEFT JOIN technology_industry_indices l ON l.index_id=c.id`).get() as {allTotal:number;linkedTotal:number};
  const run=db.prepare("SELECT count,added,finished_at AS finishedAt FROM industry_index_refresh_log WHERE id=1").get() as {count:number;added:number;finishedAt:string}|undefined;
  return {items,total,latest,...counts,lastRun:run?{status:"success" as const,mode:"full" as const,...run}:null,page:Math.max(1,page),pageSize:40};
}

export function setIndustryIndexLink(db: DatabaseSync, technologyId: string, indexId: string, linked: boolean) {
  industryIndexSchema(db);
  if (!db.prepare("SELECT 1 FROM technologies WHERE id=?").get(technologyId)) throw new Error("产业方向不存在");
  const index=db.prepare("SELECT name,kind FROM industry_index_catalog WHERE id=?").get(indexId) as {name:string;kind:IndustryIndex["kind"]}|undefined;
  if (!index || isExcludedIndustryIndex(index.name,index.kind)) throw new Error("产业指数不存在或属于已过滤分类");
  if (linked) db.prepare("INSERT OR IGNORE INTO technology_industry_indices VALUES(?,?,?)").run(technologyId,indexId,new Date().toISOString());
  else db.prepare("DELETE FROM technology_industry_indices WHERE technology_id=? AND index_id=?").run(technologyId,indexId);
}

export async function fetchIndustryIndexCatalog(fetcher: typeof directFetch = directFetch) {
  const all: {id:string;name:string;kind:"concept"|"industry"}[] = [];
  for (const [kind,type] of [["concept","3"],["industry","2"]] as const) {
    for (let page=1;page<=100;page++) {
      const url=new URL("https://push2.eastmoney.com/api/qt/clist/get");
      for (const [key,value] of Object.entries({pn:String(page),pz:"100",po:"1",np:"1",fltt:"2",invt:"2",fid:"f3",fs:`m:90+t:${type}`,fields:"f12,f14"})) url.searchParams.set(key,value);
      let text="";
      for(let attempt=1;attempt<=3;attempt++) {
        try {
          const response=await fetcher(url.toString(),{signal:requestSignal(15000),redirect:"error",cache:"no-store"});
          if (!response.ok) throw new Error(`指数目录 HTTP ${response.status}`);
          text=await response.text();
          break;
        } catch(error) {
          if(attempt===3)throw error;
          await new Promise(resolve=>setTimeout(resolve,attempt*500));
        }
      }
      if(text.length>1_000_000) throw new Error("指数目录响应过大");
      const body=JSON.parse(text) as {rc?:number;data?:{total:number;diff?:{f12:string;f14:string}[]}};
      if(body.rc!==0||!Array.isArray(body.data?.diff)||!Number.isFinite(body.data.total)) throw new Error("指数目录格式无效");
      all.push(...body.data.diff.filter(item=>/^BK\d{4}$/.test(item.f12)&&typeof item.f14==="string"&&item.f14.length<100&&!isExcludedIndustryIndex(item.f14,kind))
        .map(item=>({id:`90.${item.f12}`,name:item.f14,kind})));
      if(page*100>=body.data.total) break;
    }
  }
  if(!all.length) throw new Error("指数目录为空");
  return [...new Map(all.map(item=>[item.id,item])).values()];
}

let refreshInFlight: Promise<{count:number;added:number;finishedAt:string}> | null = null;
export function refreshIndustryIndices(db: DatabaseSync, fetcher: typeof directFetch = directFetch) {
  if(refreshInFlight) return refreshInFlight;
  refreshInFlight=(async()=>{
    const catalog=await fetchIndustryIndexCatalog(fetcher);
    industryIndexSchema(db);
    const statement=db.prepare(`INSERT INTO industry_index_catalog VALUES(?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,kind=excluded.kind,fetched_at=excluded.fetched_at`);
    const seen=db.prepare("SELECT 1 FROM industry_index_first_seen WHERE index_id=?");
    const recordFirstSeen=db.prepare("INSERT OR IGNORE INTO industry_index_first_seen(index_id,first_seen_at) VALUES(?,?)");
    const now=new Date().toISOString();
    db.exec("SAVEPOINT industry_index_refresh");
    let added=0;
    try { for(const item of catalog) { if(!seen.get(item.id))added++;
      statement.run(item.id,item.name,item.kind,now); recordFirstSeen.run(item.id,now); }
      pruneExcludedIndustryIndices(db);
      db.prepare(`INSERT INTO industry_index_refresh_log(id,count,added,finished_at) VALUES(1,?,?,?)
        ON CONFLICT(id) DO UPDATE SET count=excluded.count,added=excluded.added,finished_at=excluded.finished_at`).run(catalog.length,added,now);
      db.exec("RELEASE industry_index_refresh"); }
    catch(error) {db.exec("ROLLBACK TO industry_index_refresh; RELEASE industry_index_refresh");throw error;}
    return {count:catalog.length,added,finishedAt:now};
  })();
  return refreshInFlight.finally(()=>{refreshInFlight=null;});
}
