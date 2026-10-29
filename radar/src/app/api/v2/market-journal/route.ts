import { checkAccess } from "@/lib/server/access";
import { getStore } from "@/lib/v2/store";
import { deleteMarketNote, listMarketNotes, saveMarketNote } from "@/lib/v2/market-journal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const fail = (error: unknown) => Response.json({error:error instanceof Error?error.message:String(error)},{status:400});

export async function GET(request: Request) {
  try { checkAccess(request); return Response.json({items:listMarketNotes(getStore())},{headers:{"Cache-Control":"no-store"}}); }
  catch(error) { return fail(error); }
}
export async function POST(request: Request) {
  try { checkAccess(request,true); return Response.json({item:saveMarketNote(getStore(),await request.json())}); }
  catch(error) { return fail(error); }
}
export async function DELETE(request: Request) {
  try { checkAccess(request,true); const {id}=await request.json(); deleteMarketNote(getStore(),String(id||"")); return Response.json({ok:true}); }
  catch(error) { return fail(error); }
}
