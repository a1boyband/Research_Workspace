import { checkAccess } from "@/lib/server/access";
import { directFetch } from "@/lib/server/direct-fetch";
export const runtime="nodejs";export const dynamic="force-dynamic";
async function read(url:URL){const r=await directFetch(url.toString(),{signal:AbortSignal.timeout(15000),cache:"no-store"});if(!r.ok)throw new Error(`东方财富 HTTP ${r.status}`);return await r.json() as {data?:{klines?:string[]}};}
export async function GET(request:Request){
 try{checkAccess(request);const q=new URL(request.url).searchParams,kind=q.get("kind"),code=q.get("code")||"";
 if(kind==="industry"?!/^BK\d{4}$/.test(code):kind==="stock"?!/^\d{6}$/.test(code):true)return Response.json({error:"代码无效"},{status:400});
 const market=kind==="industry"?90:code.startsWith("6")?1:0,secid=`${market}.${code}`;
 const price=new URL("https://push2his.eastmoney.com/api/qt/stock/kline/get");
 Object.entries({secid,klt:"101",fqt:"0",lmt:"65",fields1:"f1,f2,f3,f4,f5,f6",fields2:"f51,f52,f53,f54,f55,f56"}).forEach(([k,v])=>price.searchParams.set(k,v));
 const flow=new URL("https://push2his.eastmoney.com/api/qt/stock/fflow/kline/get");
 Object.entries({secid,klt:"101",lmt:"65",fields1:"f1,f2,f3,f7",fields2:"f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63"}).forEach(([k,v])=>flow.searchParams.set(k,v));
 const [p,f]=await Promise.allSettled([read(price),read(flow)]);
 if(p.status==="rejected"&&f.status==="rejected")throw new Error("价格与资金历史均未取得");
 const map=new Map<string,{date:string;close:number|null;netFlow:number|null}>();
 if(p.status==="fulfilled")for(const s of p.value.data?.klines||[]){const x=s.split(",");map.set(x[0],{date:x[0],close:Number(x[2])||null,netFlow:null});}
 if(f.status==="fulfilled")for(const s of f.value.data?.klines||[]){const x=s.split(","),row=map.get(x[0])||{date:x[0],close:null,netFlow:null};row.netFlow=Number.isFinite(Number(x[1]))?Number(x[1]):null;map.set(x[0],row);}
 return Response.json({points:[...map.values()].sort((a,b)=>a.date.localeCompare(b.date)).slice(-60),priceAvailable:p.status==="fulfilled",flowAvailable:f.status==="fulfilled"});
 }catch(e){return Response.json({error:e instanceof Error?e.message:String(e)},{status:502});}
}
