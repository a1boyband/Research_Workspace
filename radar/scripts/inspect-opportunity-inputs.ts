/** Read-only input inspection; never opens the application's mutating migration store. */
import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import { opportunityInputs } from "../src/lib/stock/opportunity-factor-context";
import { loadOpportunitySkill } from "../src/lib/stock/opportunity-skill";
const index=process.argv.indexOf("--profile");
const profileId=index<0?"":process.argv[index+1];
if(!profileId)throw new Error("用法：inspect-opportunity-inputs.ts --profile <profileId>");
const db=new DatabaseSync(process.env.RADAR_V2_DB_PATH||resolve("data/radar-v2.db"),{readOnly:true});
try {
  const input=opportunityInputs(db,profileId),skill=loadOpportunitySkill();
  process.stdout.write(JSON.stringify({profileId,ticker:input.row.ticker,company:input.row.company_name,industry:input.row.technology_name,
    importance:input.importance,products:input.products.map(p=>p.name),nodes:input.nodes.map(n=>({id:n.id,title:n.title,stage:n.stage})),
    inputFingerprint:input.inputFingerprint,skill:skill.name,skillHash:skill.hash},null,2)+"\n");
} finally {db.close();}
