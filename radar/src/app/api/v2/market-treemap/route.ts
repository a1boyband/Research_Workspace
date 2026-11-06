import { checkAccess } from "@/lib/server/access";
import { heatJson, getHeatHistory } from "@/lib/v2/heat-history";
import { HeatCache, heatRefresh } from "@/lib/v2/heat-cache";
import { aggregateHistory, dedupeEquivalentSectors, periodStart, type HeatMetric, type HeatPeriod } from "@/lib/v2/market-treemap";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Raw = { f12:string; f13:number; f14:string; f3:number; f6:number; f20:number; f21?:number; f62:number; f100?:string };
const results=new HeatCache<unknown>(value=>(value as {failed?:number}).failed?30_000:900_000,150);
async function catalog(kind:"industry"|"stock",sector:string,limit:number,category:string,period:HeatPeriod,metric:HeatMetric,refresh:number) {
  if(period==="day"){
    const fetchSide=async(po:string)=>{
      const url=new URL("https://push2.eastmoney.com/api/qt/clist/get");
      const params={pn:"1",pz:"100",po,np:"1",fltt:"2",invt:"2",fid:metric==="change"?"f3":"f62",fs:kind==="industry"?`m:90+t:${category==="concept"?3:2}`:sector?`b:${sector}`:"m:1+t:2,m:0+t:6",fields:"f12,f13,f14,f3,f6,f20,f21,f62,f100"};
      Object.entries(params).forEach(([k,v])=>url.searchParams.set(k,v));
      const body=await heatJson(url,refresh) as {rc?:number;data?:{diff?:Raw[]}};
      if(body.rc!==0||!Array.isArray(body.data?.diff))throw new Error("板块/个股排行格式无效");
      return body.data.diff.filter(x=>x.f12&&x.f14);
    };
    const [gains,losses]=await Promise.all([fetchSide("1"),fetchSide("0")]);
    return [...new Map([...gains,...losses].map(row=>[row.f12,row])).values()];
  }
  const rows:Raw[]=[];
  for(let page=1;rows.length<limit;page++){
    const url=new URL("https://push2.eastmoney.com/api/qt/clist/get");
    const params={pn:String(page),pz:"100",po:"1",np:"1",fltt:"2",invt:"2",fid:kind==="industry"?"f6":"f20",fs:kind==="industry"?`m:90+t:${category==="concept"?3:2}`:sector?`b:${sector}`:"m:1+t:2,m:0+t:6",fields:"f12,f13,f14,f3,f6,f20,f21,f62,f100"};
    Object.entries(params).forEach(([k,v])=>url.searchParams.set(k,v));
    const body=await heatJson(url,refresh) as {rc?:number;data?:{diff?:Raw[];total?:number}};
    if(body.rc!==0||!Array.isArray(body.data?.diff))throw new Error("板块/个股行情格式无效");
    rows.push(...body.data.diff.filter(x=>x.f12&&x.f14));
    if(page*100>=(body.data.total||0)||!body.data.diff.length)break;
  }
  return rows.slice(0,limit);
}
async function history(secid:string,start:string,end:string,refresh:number) {
  const {points}=await getHeatHistory(secid,refresh);
  return aggregateHistory(
    points.filter(p=>p.close!==null).map(p=>`${p.date},${p.open??""},${p.close}`),
    points.filter(p=>p.netFlow!==null).map(p=>`${p.date},${p.netFlow}`),start,end);
}
async function assemble(kind:"industry"|"stock",period:HeatPeriod,metric:HeatMetric,sector:string,limit:number,category:string,refresh:number) {
  const rows=await catalog(kind,sector,limit,category,period,metric,refresh);
  const end=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const start=periodStart(period,end),items:Record<string,unknown>[]=[],errors:string[]=[];let cursor=0;
  await Promise.all(Array.from({length:period==="day"?1:12},async()=>{
    while(cursor<rows.length){const row=rows[cursor++];let change=Number.isFinite(Number(row.f3))?Number(row.f3):null;
      let netFlow=Number.isFinite(Number(row.f62))?Number(row.f62):null;
      if(period!=="day")try{({change,netFlow}=await history(`${kind==="industry"?90:row.f13}.${row.f12}`,start,end,refresh));}
      catch(e){errors.push(`${row.f14}: ${e instanceof Error?e.message:String(e)}`);continue;}
      if(metric==="change"&&change===null||metric!=="change"&&netFlow===null)continue;
      const value=metric==="change"?change!:netFlow!;
      items.push({code:row.f12,name:row.f14,group:kind==="stock"?row.f100||"其他":"行业板块",value,change,netFlow,turnover:Number(row.f6)||null,marketCap:Number(row.f20)||null,floatCap:Number(row.f21)||null});
    }
  }));
  return {items:kind==="industry"?dedupeEquivalentSectors(items as {name:string;change:number|null;netFlow:number|null;turnover:number|null;marketCap:number|null;floatCap:number|null}[]):items,kind,period,metric,start,end,total:rows.length,failed:errors.length,errorPreview:errors.slice(0,3),fetchedAt:new Date().toISOString()};
}
export async function GET(request:Request) {
  try{checkAccess(request);const q=new URL(request.url).searchParams;
    const kind=q.get("kind")==="stock"?"stock":"industry";
    const period=(["day","week","month","quarter","year"].includes(q.get("period")||"")?q.get("period"):"day") as HeatPeriod;
    const metric=(["change","flow"].includes(q.get("metric")||"")?q.get("metric"):"change") as HeatMetric;
    const sector=kind==="stock"&&/^BK\d{4}$/.test(q.get("sector")||"")?q.get("sector")!:"";
    const category=q.get("category")==="concept"?"concept":"industry";
    const limit=kind==="industry"?200:Math.min(240,Math.max(30,Number(q.get("top"))||120));
    const refresh=heatRefresh(q.get("refresh"));
    const key=`${kind}:${period}:${metric}:${sector}:${limit}:${category}`;
    const data=await results.get(key,refresh,()=>assemble(kind,period,metric,sector,limit,category,refresh));
    return Response.json(data,{headers:{"Cache-Control":"no-store"}});
  }catch(e){return Response.json({error:e instanceof Error?e.message:String(e)},{status:502});}
}
