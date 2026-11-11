import { checkAccess } from "@/lib/server/access";
import { getStore } from "@/lib/v2/store";
import { industryIndexLinks, linkedIndustryIndices, listIndustryIndices, refreshIndustryIndices, setIndustryIndexLink } from "@/lib/v2/industry-indices";

export const runtime="nodejs";
export const dynamic="force-dynamic";
const errorText=(error:unknown)=>error instanceof Error?error.message:String(error);

export async function GET(request:Request) {
  try {
    checkAccess(request);
    const query=new URL(request.url).searchParams;
    const db=getStore();
    if(query.get("watched")==="1") {
      const items=db.prepare(`SELECT DISTINCT c.id,c.name,c.kind FROM industry_index_catalog c
        JOIN technology_industry_indices l ON l.index_id=c.id
        JOIN technologies t ON t.id=l.technology_id WHERE t.watch_state='watched' ORDER BY c.name`).all();
      return Response.json({items},{headers:{"Cache-Control":"no-store"}});
    }
    const technologyId=query.get("technologyId")||"";
    if(technologyId) return Response.json({items:linkedIndustryIndices(db,technologyId)},{headers:{"Cache-Control":"no-store"}});
    const page=Math.min(1000,Math.max(1,Number(query.get("page"))||1));
    return Response.json({...listIndustryIndices(db,query.get("search")||"",page,query.get("kind")||"all",query.get("scope")||"linked"),links:industryIndexLinks(db)},
      {headers:{"Cache-Control":"no-store"}});
  } catch(error) { return Response.json({error:errorText(error)},{status:400}); }
}

export async function POST(request:Request) {
  try {
    checkAccess(request,true);
    const body=await request.json() as {action?:string;technologyId?:string;indexId?:string;linked?:boolean};
    const db=getStore();
    if(body.action==="refresh") return Response.json(await refreshIndustryIndices(db));
    if(body.action==="link"&&typeof body.technologyId==="string"&&typeof body.indexId==="string"&&typeof body.linked==="boolean") {
      setIndustryIndexLink(db,body.technologyId,body.indexId,body.linked);
      return Response.json({ok:true});
    }
    return Response.json({error:"操作无效"},{status:400});
  } catch(error) { return Response.json({error:errorText(error)},{status:400}); }
}
