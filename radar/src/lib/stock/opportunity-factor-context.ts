import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { buildDemandMapView } from "../v2/demand-map";
import { buildIndustryChainScenes } from "../v2/industry-chain";
import { mergeConfirmedChain, participantImportance, type ChainLayout, type ParticipantLayout } from "../v2/industry-map-edits";
import { companyChainDirections } from "./chain-company-directions";
import { companyStageNodes, companyStageRows, withCompanyStages } from "../v2/company-stage";
import type { FactorRecord } from "./opportunity-factor";
type Row=Record<string,any>;
const parse=<T>(value:unknown,fallback:T):T=>{try{return JSON.parse(String(value)) as T;}catch{return fallback;}};
const key=(value:unknown)=>String(value||"").normalize("NFKC").toLocaleLowerCase().replace(/\s|股份有限公司|有限责任公司|有限公司/g,"");
export function opportunityInputs(db: DatabaseSync, profileId: string) {
  const row=db.prepare(`SELECT p.*,t.name AS technology_name,t.domain_id FROM stock_profiles p JOIN technologies t ON t.id=p.technology_id WHERE p.id=?`).get(profileId) as Row|undefined;
  if(!row)throw new Error("公司画像不存在");
  const saved=db.prepare("SELECT portrait_json,version FROM industry_portraits WHERE technology_id=? ORDER BY version DESC LIMIT 1").get(row.technology_id) as Row|undefined;
  const portrait=withCompanyStages(parse<Row>(saved?.portrait_json,{}),
    companyStageRows(db,String(row.technology_id)),companyStageNodes(db,String(row.technology_id)));
  const portraitActors:Row[]=Array.isArray(portrait.actors)?portrait.actors:[];
  const stockKey=key(row.company_name);
  const industryCompany=portraitActors.find(a=>key(a.company)===stockKey)?.company
    || (stockKey.endsWith("a")?portraitActors.find(a=>key(a.company)===stockKey.slice(0,-1))?.company:null)
    || row.company_name;
  const actors=portraitActors.filter(a=>key(a.company)===key(industryCompany));
  const edit=db.prepare("SELECT * FROM industry_map_edits WHERE technology_id=? AND panel='participants' AND confirmed=1").get(row.technology_id) as Row|undefined;
  const layout=parse<ParticipantLayout>(edit?.data_json,{tiers:[]});
  const importance=participantImportance(layout,portraitActors,String(industryCompany)) as FactorRecord["importance"];
  const demand=buildDemandMapView(row.technology_name,portrait);
  const demandEdit=db.prepare("SELECT data_json FROM industry_map_edits WHERE technology_id=? AND panel='demand' AND confirmed=1").get(row.technology_id) as Row|undefined;
  const chainEdit=db.prepare("SELECT data_json FROM industry_chain_edits WHERE technology_id=? AND confirmed=1").get(row.technology_id) as Row|undefined;
  const generated=buildIndustryChainScenes(row.technology_name,portrait,demand);
  const chain=chainEdit?mergeConfirmedChain(parse<ChainLayout>(chainEdit.data_json,{scenes:[]}),generated,portraitActors):generated;
  const nodes=[...new Map(chain.flatMap(s=>s.items).filter(n=>n.companies.some(c=>key(c)===key(industryCompany)))
    .map(n=>[`${n.stage}:${key(n.title)}`,n])).values()];
  const products=companyChainDirections(chain,String(industryCompany),actors)
    .map(item=>({ ...item, name:item.label }));
  const fingerprintForImportance=(level:FactorRecord["importance"])=>createHash("sha256").update(JSON.stringify({source:"industry-chain-latest-stage-v2",portraitVersion:saved?.version,actors,importance:level,nodes,products:products.map(p=>p.id),demandEdit:demandEdit?.data_json})).digest("hex");
  const inputFingerprint=fingerprintForImportance(importance);
  return {row,actors,importance,nodes,products,demand:parse<unknown>(demandEdit?.data_json,demand),inputFingerprint,fingerprintForImportance};
}

