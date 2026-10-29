import { checkAccess } from "@/lib/server/access";
import { historyUrl } from "@/lib/stock/opportunity-factor-market";
import { normalizeIndexBars, parseTencentIndex, type IndexBar } from "@/lib/v2/market-index";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const indices={"000001.SH":{secid:"1.000001",tencent:"sh000001",code:"000001"},"399006.SZ":{secid:"0.399006",tencent:"sz399006",code:"399006"}} as const;
type IndexCode=keyof typeof indices;
async function eastMoney(start:string,end:string,index:typeof indices[IndexCode]):Promise<IndexBar[]>{
  const url=historyUrl(index.secid,end,start.replaceAll("-",""),15000);
  const response=await fetch(url,{signal:AbortSignal.timeout(12000),cache:"no-store"});
  if(!response.ok)throw new Error(`HTTP ${response.status}`);
  const payload=await response.json() as {rc?:number;data?:{code?:string;klines?:unknown[]}};
  if(payload.rc!==0||payload.data?.code!==index.code||!Array.isArray(payload.data.klines))throw new Error("数据格式无效");
  const rows=payload.data.klines.flatMap(line=>{if(typeof line!=="string")return [];const [date,open,close,high,low,volume]=line.split(",");return [{date,open,close,high,low,volume}];});
  const bars=normalizeIndexBars(rows);if(!bars.length)throw new Error("没有有效日K数据");return bars;
}
async function tencent(start:string,end:string,index:typeof indices[IndexCode]):Promise<IndexBar[]>{
  const url=new URL("https://web.ifzq.gtimg.cn/appstock/app/fqkline/get");
  url.searchParams.set("param",`${index.tencent},day,${start},${end},1500,qfq`);
  const response=await fetch(url,{signal:AbortSignal.timeout(12000),cache:"no-store"});
  if(!response.ok)throw new Error(`HTTP ${response.status}`);
  const bars=parseTencentIndex(await response.json(),index.tencent);if(!bars.length)throw new Error("没有有效日K数据");return bars;
}
export async function GET(request:Request){
  try{checkAccess(request);const query=new URL(request.url).searchParams;
    const start=query.get("start")||"";const end=query.get("end")||"";
    const code=query.get("code")||"000001.SH";
    if(!(code in indices))throw new Error("不支持的指数代码");
    const index=indices[code as IndexCode];
    if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!/^\d{4}-\d{2}-\d{2}$/.test(end)||start>end)throw new Error("行情日期区间无效");
    let bars:IndexBar[];let source="东方财富";let eastError="";
    try{bars=await eastMoney(start,end,index);}catch(error){eastError=error instanceof Error?error.message:String(error);
      try{bars=await tencent(start,end,index);source="腾讯";}catch(fallback){const second=fallback instanceof Error?fallback.message:String(fallback);throw new Error(`东财：${eastError}；腾讯：${second}`);}}
    return Response.json({bars,source,code,fallbackReason:eastError||null},{headers:{"Cache-Control":"no-store"}});
  }catch(error){return Response.json({error:error instanceof Error?error.message:String(error)},{status:400});}
}
