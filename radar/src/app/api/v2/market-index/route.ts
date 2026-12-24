import { checkAccess } from "@/lib/server/access";
import { directFetch } from "@/lib/server/direct-fetch";
import { getStore } from "@/lib/v2/store";
import { historyUrl } from "@/lib/stock/opportunity-factor-market";
import { normalizeIndexBars, parseTencentIndex, type IndexBar } from "@/lib/v2/market-index";
import { chinaToday } from "@/lib/v2/overview-date";
import { westockEnabled } from "@/lib/server/westock";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const indices={"000001.SH":{secid:"1.000001",tencent:"sh000001",code:"000001"},"399006.SZ":{secid:"0.399006",tencent:"sz399006",code:"399006"}} as const;
type IndexCode=keyof typeof indices;
async function eastMoney(start:string,end:string,index:typeof indices[IndexCode]):Promise<IndexBar[]>{
  const url=historyUrl(index.secid,end,start.replaceAll("-",""),15000);
  const response=await directFetch(url,{signal:AbortSignal.timeout(12000),cache:"no-store"});
  if(!response.ok)throw new Error(`HTTP ${response.status}`);
  const payload=await response.json() as {rc?:number;data?:{code?:string;klines?:unknown[]}};
  if(payload.rc!==0||payload.data?.code!==index.code||!Array.isArray(payload.data.klines))throw new Error("数据格式无效");
  const rows=payload.data.klines.flatMap(line=>{if(typeof line!=="string")return [];const [date,open,close,high,low,volume]=line.split(",");return [{date,open,close,high,low,volume}];});
  const bars=normalizeIndexBars(rows);if(!bars.length)throw new Error("没有有效日K数据");return bars;
}
async function tencent(start:string,end:string,index:typeof indices[IndexCode]):Promise<IndexBar[]>{
  const bars:IndexBar[]=[];
  const last=Date.parse(`${end}T00:00:00Z`);
  for(let cursor=Date.parse(`${start}T00:00:00Z`);cursor<=last;cursor+=365*4*86400000){
    const firstDate=new Date(cursor).toISOString().slice(0,10);
    const lastDate=new Date(Math.min(last,cursor+(365*4-1)*86400000)).toISOString().slice(0,10);
    const url=new URL("https://web.ifzq.gtimg.cn/appstock/app/fqkline/get");
    url.searchParams.set("param",`${index.tencent},day,${firstDate},${lastDate},1500,qfq`);
    const response=await fetch(url,{signal:AbortSignal.timeout(12000),cache:"no-store"});
    if(!response.ok)throw new Error(`HTTP ${response.status}`);
    bars.push(...parseTencentIndex(await response.json(),index.tencent).filter(bar=>bar.date>=firstDate&&bar.date<=lastDate));
  }
  if(!bars.length)throw new Error("没有有效日K数据");return normalizeIndexBars(bars);
}
export async function GET(request:Request){
  try{checkAccess(request);const query=new URL(request.url).searchParams;
    const start=query.get("start")||"";const end=query.get("end")||"";
    const code=query.get("code")||"000001.SH";
    if(!(code in indices))throw new Error("不支持的指数代码");
    const index=indices[code as IndexCode];
    if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!/^\d{4}-\d{2}-\d{2}$/.test(end)||start>end)throw new Error("行情日期区间无效");
    const db=getStore();
    db.exec("CREATE TABLE IF NOT EXISTS market_index_cache (code TEXT PRIMARY KEY, bars_json TEXT NOT NULL, source TEXT NOT NULL, fetched_at TEXT NOT NULL)");
    if(query.get("cached")==="1"){
      const saved=db.prepare("SELECT bars_json,source FROM market_index_cache WHERE code=?").get(code) as {bars_json:string;source:string}|undefined;
      return Response.json({bars:saved?JSON.parse(saved.bars_json) as IndexBar[]:[],source:saved?.source||null,code},{headers:{"Cache-Control":"no-store"}});
    }
    const saved=db.prepare("SELECT * FROM market_index_cache WHERE code=?").get(code) as {bars_json:string;source:string;fetched_at:string}|undefined;
    if(saved?.source==="腾讯"&&end===chinaToday()&&Date.parse(saved.fetched_at)>=Date.parse(`${end}T16:00:00+08:00`)){
      const stored=JSON.parse(saved.bars_json) as IndexBar[];
      if(stored.at(-1)?.date===end&&stored[0]?.date<=new Date(Date.parse(`${start}T00:00:00Z`)+7*86400000).toISOString().slice(0,10))
        return Response.json({bars:stored.filter(bar=>bar.date>=start&&bar.date<=end),source:saved.source,code},{headers:{"Cache-Control":"no-store"}});
    }
    let bars:IndexBar[];let source="腾讯";let fallbackReason="";
    try{bars=await tencent(start,end,index);}catch(error){fallbackReason=error instanceof Error?error.message:String(error);
      if(westockEnabled())throw new Error(`腾讯指数日线更新失败：${fallbackReason}`);
      try{bars=await eastMoney(start,end,index);source=process.env.EM_API_KEY?.trim()?"东方财富妙想":"东方财富";}catch(fallback){const second=fallback instanceof Error?fallback.message:String(fallback);throw new Error(`腾讯：${fallbackReason}；东财：${second}`);}}
    db.prepare("INSERT INTO market_index_cache VALUES(?,?,?,?) ON CONFLICT(code) DO UPDATE SET bars_json=excluded.bars_json,source=excluded.source,fetched_at=excluded.fetched_at").run(code,JSON.stringify(bars),source,new Date().toISOString());
    return Response.json({bars,source,code,fallbackReason:fallbackReason||null},{headers:{"Cache-Control":"no-store"}});
  }catch(error){return Response.json({error:error instanceof Error?error.message:String(error)},{status:400});}
}
