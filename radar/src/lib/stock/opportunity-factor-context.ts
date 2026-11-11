import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { buildDemandMapView } from "../v2/demand-map";
import { buildIndustryChainScenes } from "../v2/industry-chain";
import { mergeConfirmedChain, participantImportance, type ChainLayout, type ParticipantLayout } from "../v2/industry-map-edits";
import { chainCompanyKey, companyChainDirections, resolveChainCompanyName } from "./chain-company-directions";
import { companyStageNodes, companyStageRows, withCompanyStages } from "../v2/company-stage";
import type { FactorRecord } from "./opportunity-factor";
import { linkedIndustryIndices } from "../v2/industry-indices";
type Row=Record<string,any>;
const parse=<T>(value:unknown,fallback:T):T=>{try{return JSON.parse(String(value)) as T;}catch{return fallback;}};
export function opportunityInputs(db: DatabaseSync, profileId: string) {
  const row=db.prepare(`SELECT p.*,t.name AS technology_name,t.domain_id,t.research_mode FROM stock_profiles p JOIN technologies t ON t.id=p.technology_id WHERE p.id=?`).get(profileId) as Row|undefined;
  if(!row)throw new Error("公司画像不存在");
  const saved=db.prepare("SELECT portrait_json,version FROM industry_portraits WHERE technology_id=? ORDER BY version DESC LIMIT 1").get(row.technology_id) as Row|undefined;
  const portrait=withCompanyStages(parse<Row>(saved?.portrait_json,{}),
    companyStageRows(db,String(row.technology_id)),companyStageNodes(db,String(row.technology_id)));
  const portraitActors:Row[]=Array.isArray(portrait.actors)?portrait.actors:[];
  const demand=buildDemandMapView(row.technology_name,portrait);
  const demandEdit=db.prepare("SELECT data_json FROM industry_map_edits WHERE technology_id=? AND panel='demand' AND confirmed=1").get(row.technology_id) as Row|undefined;
  const chainEdit=db.prepare("SELECT data_json FROM industry_chain_edits WHERE technology_id=? AND confirmed=1").get(row.technology_id) as Row|undefined;
  const generated=buildIndustryChainScenes(row.technology_name,portrait,demand);
  const chain=chainEdit?mergeConfirmedChain(parse<ChainLayout>(chainEdit.data_json,{scenes:[]}),generated,portraitActors):generated;
  // The winner profile can carry the legal name while confirmed chain nodes use
  // the participant name. Reuse the ticker's verified screening name and quote
  // display name as aliases before checking actual node membership.
  const screenedNames=(db.prepare("SELECT name FROM stock_identity_checks WHERE technology_id=? AND ticker=? AND status='confirmed'")
    .all(row.technology_id,row.ticker) as {name:string}[]).map(item=>item.name);
  const quoteRow=db.prepare("SELECT payload_json FROM stock_quotes WHERE ticker=?").get(row.ticker) as {payload_json:string}|undefined;
  const quoteName=parse<{name?:string}>(quoteRow?.payload_json,{}).name;
  const industryCompany=resolveChainCompanyName(chain,String(row.company_name),portraitActors,
    [...screenedNames,...(quoteName?[quoteName]:[])]);
  const actors=portraitActors.filter(a=>chainCompanyKey(a.company)===chainCompanyKey(industryCompany));
  const edit=db.prepare("SELECT * FROM industry_map_edits WHERE technology_id=? AND panel='participants' AND confirmed=1").get(row.technology_id) as Row|undefined;
  const layout=parse<ParticipantLayout>(edit?.data_json,{tiers:[]});
  const importance=(participantImportance(layout,portraitActors,String(industryCompany)) || "L4") as FactorRecord["importance"];
  const nodes=[...new Map(chain.flatMap(s=>s.items).filter(n=>
    !(n.dismissedCompanies || []).some(c=>chainCompanyKey(c)===chainCompanyKey(industryCompany)) &&
    [...n.companies,...(n.historicalCompanies || [])].some(c=>chainCompanyKey(c)===chainCompanyKey(industryCompany)))
    .map(n=>[`${n.stage}:${chainCompanyKey(n.title)}`,n])).values()];
  const products=companyChainDirections(chain,String(industryCompany),actors)
    .map(item=>({ ...item, name:item.label }));
  const benchmarkIds=linkedIndustryIndices(db,String(row.technology_id)).map(item=>[item.id,item.name]);
  const fingerprintForImportance=(level:FactorRecord["importance"])=>createHash("sha256").update(JSON.stringify({source:"industry-chain-latest-stage-v3",portraitVersion:saved?.version,actors,importance:level,nodes,products:products.map(p=>p.id),demandEdit:demandEdit?.data_json,benchmarkIds})).digest("hex");
  const inputFingerprint=fingerprintForImportance(importance);
  return {row,actors,importance,nodes,products,demand:parse<unknown>(demandEdit?.data_json,demand),inputFingerprint,fingerprintForImportance};
}

