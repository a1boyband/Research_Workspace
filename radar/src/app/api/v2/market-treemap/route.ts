import { checkAccess } from "@/lib/server/access";
import { heatJson, getHeatHistory } from "@/lib/v2/heat-history";
import { HeatCache, heatRefresh } from "@/lib/v2/heat-cache";
import { getStore } from "@/lib/v2/store";
import { chinaToday } from "@/lib/v2/overview-date";
import { aggregateHistory, dedupeEquivalentSectors, periodStart, type HeatMetric, type HeatPeriod } from "@/lib/v2/market-treemap";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Raw = { f12:string; f13:number; f14:string; f3:number; f6:number; f20:number; f21?:number; f62:number; f100?:string; f124?:number };
type DailyResult = {items:Record<string,unknown>[];marketDate:string|null;[key:string]:unknown};
const results=new HeatCache<unknown>(value=>(value as {failed?:number}).failed?30_000:900_000,150);
const chinaDate=(seconds:number)=>new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(seconds*1000));
const quoteDate=(rows:Raw[])=>{
  const counts=new Map<string,number>();
  for(const row of rows)if(Number.isFinite(row.f124)&&Number(row.f124)>0){const date=chinaDate(Number(row.f124));counts.set(date,(counts.get(date)||0)+1);}
  return [...counts].sort((a,b)=>b[1]-a[1]||b[0].localeCompare(a[0]))[0]?.[0]||null;
};
function dailySnapshot(key:string,asOf:string){
  const db=getStore();db.exec("CREATE TABLE IF NOT EXISTS market_heat_daily_snapshots (scope TEXT NOT NULL, trade_date TEXT NOT NULL, payload TEXT NOT NULL, saved_at INTEGER NOT NULL, PRIMARY KEY(scope,trade_date))");
  const row=db.prepare("SELECT payload FROM market_heat_daily_snapshots WHERE scope=? AND trade_date<=? ORDER BY trade_date DESC LIMIT 1").get(key,asOf) as {payload:string}|undefined;
  return row?JSON.parse(row.payload) as DailyResult:null;
}
function saveDailySnapshot(key:string,result:DailyResult){
  if(!result.marketDate||!result.items.length)return;
  const db=getStore();db.exec("CREATE TABLE IF NOT EXISTS market_heat_daily_snapshots (scope TEXT NOT NULL, trade_date TEXT NOT NULL, payload TEXT NOT NULL, saved_at INTEGER NOT NULL, PRIMARY KEY(scope,trade_date))");
  db.prepare("INSERT INTO market_heat_daily_snapshots VALUES(?,?,?,?) ON CONFLICT(scope,trade_date) DO UPDATE SET payload=excluded.payload,saved_at=excluded.saved_at").run(key,result.marketDate,JSON.stringify(result),Date.now());
}
async function catalog(kind:"industry"|"stock",sector:string,limit:number,category:string,period:HeatPeriod,metric:HeatMetric,refresh:number,minFloatCap=0) {
  if(period==="day"){
    const fetchSide=async(po:string)=>{
      const url=new URL("https://push2.eastmoney.com/api/qt/clist/get");
      const fs=kind==="industry"?`m:90+t:${category==="concept"?3:2}`:sector?`b:${sector}`:"m:1+t:2,m:0+t:6,m:0+t:80,m:1+t:23";
      const accepted:Raw[]=[];
      for(let page=1;page<60;page++){
        url.search="";
        const params={pn:String(page),pz:"100",po,np:"1",fltt:"2",invt:"2",fid:metric==="change"?"f3":"f62",fs,fields:"f12,f13,f14,f3,f6,f20,f21,f62,f100,f124"};
        Object.entries(params).forEach(([k,v])=>url.searchParams.set(k,v));
        const body=await heatJson(url,refresh) as {rc?:number;data?:{diff?:Raw[];total?:number}};
        if(body.rc!==0||!Array.isArray(body.data?.diff))throw new Error("板块/个股排行格式无效");
        accepted.push(...body.data.diff.filter(x=>x.f12&&x.f14&&(!minFloatCap||Number(x.f21)>=minFloatCap)));
        if(!minFloatCap||accepted.length>=20||page*100>=(body.data.total||0)||!body.data.diff.length)break;
      }
      return accepted;
    };
    const [gains,losses]=await Promise.all([fetchSide("1"),fetchSide("0")]);
    return [...new Map([...gains,...losses].map(row=>[row.f12,row])).values()];
  }
  const rows:Raw[]=[];
  for(let page=1;rows.length<limit;page++){
    const url=new URL("https://push2.eastmoney.com/api/qt/clist/get");
    const params={pn:String(page),pz:"100",po:"1",np:"1",fltt:"2",invt:"2",fid:kind==="industry"?"f6":"f20",fs:kind==="industry"?`m:90+t:${category==="concept"?3:2}`:sector?`b:${sector}`:"m:1+t:2,m:0+t:6,m:0+t:80,m:1+t:23",fields:"f12,f13,f14,f3,f6,f20,f21,f62,f100,f124"};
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
async function assemble(kind:"industry"|"stock",period:HeatPeriod,metric:HeatMetric,sector:string,limit:number,category:string,refresh:number,minFloatCap=0) {
  const rows=await catalog(kind,sector,limit,category,period,metric,refresh,minFloatCap);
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
  return {items:kind==="industry"?dedupeEquivalentSectors(items as {name:string;change:number|null;netFlow:number|null;turnover:number|null;marketCap:number|null;floatCap:number|null}[]):items,kind,period,metric,start,end,marketDate:quoteDate(rows),total:rows.length,failed:errors.length,errorPreview:errors.slice(0,3),fetchedAt:new Date().toISOString()};
}
export async function GET(request:Request) {
  try{checkAccess(request);const q=new URL(request.url).searchParams;
    const kind=q.get("kind")==="stock"?"stock":"industry";
    const period=(["day","week","month","quarter","year"].includes(q.get("period")||"")?q.get("period"):"day") as HeatPeriod;
    const metric=(["change","flow"].includes(q.get("metric")||"")?q.get("metric"):"change") as HeatMetric;
    const sector=kind==="stock"&&/^BK\d{4}$/.test(q.get("sector")||"")?q.get("sector")!:"";
    const category=q.get("category")==="concept"?"concept":"industry";
    const minFloatCap=kind==="stock"&&!sector?Math.max(0,Math.min(100000,Number(q.get("minFloatCap"))||0))*1e8:0;
    const asOf=q.get("asOf")||"";
    if(asOf&&(!/^\d{4}-\d{2}-\d{2}$/.test(asOf)||asOf>chinaToday()))throw new Error("热力图日期无效");
    const limit=kind==="industry"?200:Math.min(240,Math.max(30,Number(q.get("top"))||120));
    const refresh=heatRefresh(q.get("refresh"));
    const key=`${kind}:${period}:${metric}:${sector}:${limit}:${category}:${minFloatCap}`;
    const scope=`${kind}:${sector}:${category}:${minFloatCap}`;
    if(q.get("cached")==="1"&&period==="day"&&metric==="change"){
      let saved=dailySnapshot(scope,asOf||chinaToday());
      if(!saved&&kind==="stock"&&!sector&&minFloatCap){
        const all=dailySnapshot("stock::industry:0",asOf||chinaToday());
        if(all)saved={...all,items:all.items.filter(item=>Number(item.floatCap)>=minFloatCap)};
      }
      return Response.json(saved||{items:[],marketDate:null,snapshotMissing:true,kind,period,metric},{headers:{"Cache-Control":"no-store"}});
    }
    if(asOf&&period==="day"&&metric==="change"&&asOf<chinaToday()){
      const saved=dailySnapshot(scope,asOf);
      if(saved)return Response.json(saved,{headers:{"Cache-Control":"no-store"}});
    }
    const data=await results.get(key,refresh,()=>assemble(kind,period,metric,sector,limit,category,refresh,minFloatCap)) as DailyResult;
    if(period==="day"&&metric==="change"&&data.marketDate)saveDailySnapshot(scope,data);
    if(asOf&&period==="day"&&metric==="change"&&(!data.marketDate||data.marketDate>asOf)){
      return Response.json({items:[],marketDate:null,snapshotMissing:true,kind,period,metric},{headers:{"Cache-Control":"no-store"}});
    }
    return Response.json(data,{headers:{"Cache-Control":"no-store"}});
  }catch(e){return Response.json({error:e instanceof Error?e.message:String(e)},{status:502});}
}
