import { checkAccess } from "@/lib/server/access";
import { getStore } from "@/lib/v2/store";
import { listMarketNotes } from "@/lib/v2/market-journal";
import { deleteTactic, evaluateTactic, linkTrade, listEvaluations, listTactics, listTradeLinks, saveTactic } from "@/lib/v2/playbook";

export const runtime="nodejs";
export const dynamic="force-dynamic";
const fail=(e:unknown)=>Response.json({error:e instanceof Error?e.message:String(e)},{status:400});
export async function GET(request:Request) {
  try {checkAccess(request);const db=getStore();const notes=listMarketNotes(db).filter(n=>n.kind==="买入"||n.kind==="卖出");return Response.json({tactics:listTactics(db),evaluations:listEvaluations(db),notes,links:listTradeLinks(db)},{headers:{"Cache-Control":"no-store"}});} catch(e){return fail(e);}
}
export async function POST(request:Request) {
  try {checkAccess(request,true);const db=getStore();const body=await request.json();let item;
    if(body.action==="save") item=saveTactic(db,body.tactic);
    else if(body.action==="evaluate") item=evaluateTactic(db,body.evaluation);
    else if(body.action==="link") {linkTrade(db,body.link);item={ok:true};}
    else throw new Error("操作无效");
    return Response.json({item});
  } catch(e){return fail(e);}
}
export async function DELETE(request:Request) {
  try {checkAccess(request,true);const {id}=await request.json();deleteTactic(getStore(),String(id||""));return Response.json({ok:true});}
  catch(e){return fail(e);}
}
