import { checkAccess } from "@/lib/server/access";
import { getStore } from "@/lib/v2/store";
import { readPlanner, mutatePlanner } from "@/lib/v2/task-planner";
export const runtime="nodejs";
export const dynamic="force-dynamic";
async function handle(request:Request,write:boolean){
 try{checkAccess(request,write);const db=getStore();if(write)mutatePlanner(db,await request.json());return Response.json(readPlanner(db),{headers:{"Cache-Control":"no-store"}});}
 catch(e){return Response.json({error:e instanceof Error?e.message:"任务操作失败"},{status:400});}
}
export const GET=(request:Request)=>handle(request,false);
export const POST=(request:Request)=>handle(request,true);
