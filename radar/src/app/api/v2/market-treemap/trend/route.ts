import { checkAccess } from "@/lib/server/access";
import { getHeatHistory, readHeatHistory } from "@/lib/v2/heat-history";
import { heatRefresh } from "@/lib/v2/heat-cache";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(request:Request){
  try{
    checkAccess(request);
    const q=new URL(request.url).searchParams,kind=q.get("kind"),code=q.get("code")||"";
    if(kind==="industry"?!/^(BK\d{4}|pt\d{8})$/.test(code):kind==="stock"?!/^\d{6}$/.test(code):true)
      return Response.json({error:"代码无效"},{status:400});
    const market=kind==="industry"?90:code.startsWith("6")?1:0;
    const secid=`${market}.${code}`;
    const data=q.get("local")==="1"?readHeatHistory(secid):await getHeatHistory(secid,heatRefresh(q.get("refresh")));
    return Response.json({...data,points:q.get("matrix")==="1"?data.points:data.points.slice(-65)});
  }catch(e){return Response.json({error:e instanceof Error?e.message:String(e)},{status:502});}
}
