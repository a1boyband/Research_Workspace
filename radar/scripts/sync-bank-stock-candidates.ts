import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { matureIdentityHints, selectMatureStocks } from "../src/lib/stock/mature-stock-candidates";
import { saveMatureStockCandidate } from "../src/lib/stock/research";
import type { ParticipantLayout } from "../src/lib/v2/industry-map-edits";

const db=new DatabaseSync(join(process.cwd(),"data","radar-v2.db"));
try {
  const technology=db.prepare("SELECT id FROM technologies WHERE name=? AND research_mode=?")
    .get("银行","mature") as {id:string}|undefined;
  if (!technology) throw new Error("未找到成熟行业口径的银行产业");
  const edit=db.prepare("SELECT data_json FROM industry_map_edits WHERE technology_id=? AND panel=? AND confirmed=1")
    .get(technology.id,"participants") as {data_json:string}|undefined;
  if (!edit) throw new Error("银行产业参与者尚未人工确认");
  const layout=JSON.parse(edit.data_json) as ParticipantLayout;
  const names=layout.tiers.flatMap(tier=>tier.companies.map(company=>company.name));
  const existing=db.prepare("SELECT company_name AS name,ticker FROM stock_profiles WHERE technology_id=?")
    .all(technology.id) as {name:string;ticker:string}[];
  const selected=selectMatureStocks(names,matureIdentityHints("银行"),existing,layout,[]);
  if (!selected.length) throw new Error("银行产业参与者中没有匹配到用户提供的 A 股代码");
  const columns=db.prepare("PRAGMA table_info(stock_profiles)").all() as {name:string}[];
  if (!columns.some(column=>column.name==="active")) db.exec("ALTER TABLE stock_profiles ADD COLUMN active INTEGER NOT NULL DEFAULT 1");
  db.exec("SAVEPOINT sync_bank_candidates");
  try {
    db.prepare("UPDATE stock_profiles SET active=0 WHERE technology_id=?").run(technology.id);
    for (const candidate of selected) saveMatureStockCandidate(db,technology.id,candidate);
    db.exec("RELEASE sync_bank_candidates");
  } catch(error) { db.exec("ROLLBACK TO sync_bank_candidates; RELEASE sync_bank_candidates"); throw error; }
  console.log(`银行候选已同步 ${selected.length} 家：${selected.map(item=>item.name).join("、")}`);
} finally { db.close(); }
