import { checkAccess } from "@/lib/server/access";
import { directFetch } from "@/lib/server/direct-fetch";
import { aggregateHistory, periodStart, type HeatMetric, type HeatPeriod } from "@/lib/v2/market-treemap";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Raw = { f12:string; f13:number; f14:string; f3:number; f6:number; f20:number; f21?:number; f62:number; f100?:string };
const cache = new Map<string,{at:number;data:unknown}>();
const pending = new Map<string,Promise<unknown>>();
const histories = new Map<string,{at:number;value:{change:number|null;netFlow:number|null}}>();
async function get(url:URL) {
  const response=await directFetch(url.toString(),{signal:AbortSignal.timeout(15000),cache:"no-store"});
  if(!response.ok)throw new Error(`东方财富 HTTP ${response.status}`);
  const text=await response.text();if(text.length>2_000_000)throw new Error("行情响应过大");return JSON.parse(text);
}
async function catalog(kind:"industry"|"stock",sector:string,limit:number,category:string) {
  const rows:Raw[]=[];
  for(let page=1;rows.length<limit;page++){
    const url=new URL("https://push2.eastmoney.com/api/qt/clist/get");
    const params={pn:String(page),pz:"100",po:"1",np:"1",fltt:"2",invt:"2",fid:kind==="industry"?"f6":"f20",fs:kind==="industry"?`m:90+t:${category==="concept"?3:2}`:sector?`b:${sector}`:"m:1+t:2,m:0+t:6",fields:"f12,f13,f14,f3,f6,f20,f21,f62,f100"};
    Object.entries(params).forEach(([k,v])=>url.searchParams.set(k,v));
    const body=await get(url) as {rc?:number;data?:{diff?:Raw[];total?:number}};
    if(body.rc!==0||!Array.isArray(body.data?.diff))throw new Error("板块/个股行情格式无效");
    rows.push(...body.data.diff.filter(x=>x.f12&&x.f14));
    if(page*100>=(body.data.total||0)||!body.data.diff.length)break;
  }
  return rows.slice(0,limit);
}
async function history(secid:string,start:string,end:string) {
  const key=`${secid}:${start}:${end}`,saved=histories.get(key);
  if(saved&&Date.now()-saved.at<60*60_000)return saved.value;
  const price=new URL("https://push2his.eastmoney.com/api/qt/stock/kline/get");
  const earlier=new Date(Date.parse(`${start}T00:00:00Z`)-20*86_400_000).toISOString().slice(0,10);
  Object.entries({secid,beg:earlier.replaceAll("-",""),end:end.replaceAll("-",""),klt:"101",fqt:"0",lmt:"280",fields1:"f1,f2,f3,f4,f5,f6",fields2:"f51,f52,f53,f54,f55,f56"}).forEach(([k,v])=>price.searchParams.set(k,v));
  const flow=new URL("https://push2his.eastmoney.com/api/qt/stock/fflow/kline/get");
  Object.entries({secid,lmt:"280",klt:"101",fields1:"f1,f2,f3,f7",fields2:"f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63"}).forEach(([k,v])=>flow.searchParams.set(k,v));
  const [p,f]=await Promise.allSettled([get(price),get(flow)]);
  if(p.status==="rejected"&&f.status==="rejected")throw new Error("价格与资金历史均未取得");
  const value=aggregateHistory(p.status==="fulfilled"?p.value.data?.klines||[]:[],f.status==="fulfilled"?f.value.data?.klines||[]:[],start,end);
  histories.set(key,{at:Date.now(),value});return value;
}
async function assemble(kind:"industry"|"stock",period:HeatPeriod,metric:HeatMetric,sector:string,limit:number,category:string) {
  const rows=await catalog(kind,sector,limit,category);
  const end=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const start=periodStart(period,end),items:Record<string,unknown>[]=[],errors:string[]=[];let cursor=0;
  await Promise.all(Array.from({length:period==="day"?1:12},async()=>{
    while(cursor<rows.length){const row=rows[cursor++];let change=Number.isFinite(Number(row.f3))?Number(row.f3):null;
      let netFlow=Number.isFinite(Number(row.f62))?Number(row.f62):null;
      if(period!=="day")try{({change,netFlow}=await history(`${kind==="industry"?90:row.f13}.${row.f12}`,start,end));}
      catch(e){errors.push(`${row.f14}: ${e instanceof Error?e.message:String(e)}`);continue;}
      if(metric==="change"&&change===null||metric!=="change"&&netFlow===null)continue;
      const value=metric==="change"?change!:metric==="inflow"?Math.max(0,netFlow!):Math.max(0,-netFlow!);
      items.push({code:row.f12,name:row.f14,group:kind==="stock"?row.f100||"其他":"行业板块",value,change,netFlow,turnover:Number(row.f6)||null,marketCap:Number(row.f20)||null,floatCap:Number(row.f21)||null});
    }
  }));
  return {items,kind,period,metric,start,end,total:rows.length,failed:errors.length,errorPreview:errors.slice(0,3),fetchedAt:new Date().toISOString()};
}
export async function GET(request:Request) {
  try{checkAccess(request);const q=new URL(request.url).searchParams;
    const kind=q.get("kind")==="stock"?"stock":"industry";
    const period=(["day","week","month","quarter","year"].includes(q.get("period")||"")?q.get("period"):"day") as HeatPeriod;
    const metric=(["change","inflow","outflow"].includes(q.get("metric")||"")?q.get("metric"):"change") as HeatMetric;
    const sector=kind==="stock"&&/^BK\d{4}$/.test(q.get("sector")||"")?q.get("sector")!:"";
    const category=q.get("category")==="concept"?"concept":"industry";
    const limit=kind==="industry"?200:Math.min(240,Math.max(30,Number(q.get("top"))||120));
    const key=`${kind}:${period}:${metric}:${sector}:${limit}:${category}:${q.get("refresh")||"0"}`,saved=cache.get(key);
    if(saved&&Date.now()-saved.at<15*60_000)return Response.json(saved.data,{headers:{"Cache-Control":"no-store"}});
    let job=pending.get(key);if(!job){job=assemble(kind,period,metric,sector,limit,category);pending.set(key,job);}
    try{const data=await job;cache.set(key,{at:Date.now(),data});return Response.json(data,{headers:{"Cache-Control":"no-store"}});}
    finally{pending.delete(key);}
  }catch(e){return Response.json({error:e instanceof Error?e.message:String(e)},{status:502});}
}
