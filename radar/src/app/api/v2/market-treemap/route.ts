import { checkAccess } from "@/lib/server/access";
import { appendHeatQuote, heatJson, getHeatHistory, readHeatHistory, type HeatDay } from "@/lib/v2/heat-history";
import { HeatCache, heatRefresh } from "@/lib/v2/heat-cache";
import { getStore } from "@/lib/v2/store";
import { chinaToday } from "@/lib/v2/overview-date";
import { aggregateHistory, dedupeEquivalentSectors, periodStart, type HeatMetric, type HeatPeriod } from "@/lib/v2/market-treemap";
import { westockEnabled, westockMarketOverview, westockSectorConstituents, westockSectorRanking, westockStockSnapshot, westockUniverse } from "@/lib/server/westock";
import { fetchTencentQuotes } from "@/lib/server/tencent-quote";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Raw = { f12:string; f13:number; f14:string; f2?:number; f3:number; f6:number; f17?:number; f20:number; f21?:number; f62:number; f100?:string; f124?:number; flowSource?:string };
const quoteFields="f12,f13,f14,f2,f3,f6,f17,f20,f21,f62,f100,f124";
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
async function catalog(kind:"industry"|"stock",sector:string,limit:number,category:string,period:HeatPeriod,metric:HeatMetric,refresh:number,minFloatCap=0):Promise<Raw[]> {
  if(kind==="stock"&&westockEnabled()&&(!sector||sector.startsWith("pt"))){
    const symbols=sector?(await westockSectorConstituents(sector)).map(member=>member.code):await westockUniverse();
    const quotes=(await fetchTencentQuotes(symbols)).filter(row=>!minFloatCap||(row.floatCap??0)>=minFloatCap);
    const ranked=period!=="day"?[...quotes].sort((a,b)=>(b.marketCap??0)-(a.marketCap??0)).slice(0,limit):metric==="flow"?quotes:[...new Map([...([...quotes].sort((a,b)=>(b.change??0)-(a.change??0)).slice(0,100)),...([...quotes].sort((a,b)=>(a.change??0)-(b.change??0)).slice(0,100))].map(row=>[row.symbol,row])).values()];
    const date=ranked.map(row=>row.date).sort().at(-1);
    if(!date)return [];
    const funds=period==="day"?await westockStockSnapshot(ranked.map(row=>row.symbol),date):new Map<string,number>();
    const records=ranked.map(row=>({f12:row.symbol.slice(2),f13:row.symbol.startsWith("sh")?1:0,f14:row.name,f3:row.change??NaN,f62:funds.get(row.symbol)??NaN,f6:row.turnover??NaN,f20:row.marketCap??NaN,f21:row.floatCap??NaN,f2:row.price,f17:row.open??undefined,f124:row.stamp,flowSource:"腾讯自选股"}));
    if(period==="day"&&metric==="flow")return [...new Map([...records.filter(row=>Number.isFinite(row.f62)).sort((a,b)=>b.f62-a.f62).slice(0,100),...records.filter(row=>Number.isFinite(row.f62)).sort((a,b)=>a.f62-b.f62).slice(0,100)].map(row=>[row.f12,row])).values()];
    return records;
  }
  if(kind==="industry"&&category.startsWith("tencent-")){
    const [ranking,overview]=await Promise.all([westockSectorRanking(category==="tencent-concept"?"concept":"industry"),westockMarketOverview()]);
    const stamp=Date.parse(`${overview.date}T15:00:00+08:00`)/1000;
    const selected=period==="day"?ranking:[...ranking].sort((a,b)=>(b.turnover??0)-(a.turnover??0)).slice(0,limit);
    return selected.map(row=>({f12:row.code,f13:90,f14:row.name,f3:row.change??NaN,f62:row.netFlow??NaN,f6:row.turnover??NaN,f20:NaN,f124:stamp}));
  }
  throw new Error("仅支持腾讯板块与个股行情");
}

function catalogSnapshot(scope:string, live?:{rows:Raw[];date:string}){
  const db=getStore();
  db.exec("CREATE TABLE IF NOT EXISTS market_heat_catalog (scope TEXT NOT NULL, trade_date TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(scope,trade_date))");
  if(live?.rows.length){
    db.prepare("INSERT INTO market_heat_catalog VALUES(?,?,?) ON CONFLICT(scope,trade_date) DO UPDATE SET payload=excluded.payload").run(scope,live.date,JSON.stringify(live.rows));
  }
  const row=db.prepare("SELECT trade_date,payload FROM market_heat_catalog WHERE scope=? AND trade_date<=? ORDER BY trade_date DESC LIMIT 1").get(scope,chinaToday()) as {trade_date:string;payload:string}|undefined;
  return row?{rows:JSON.parse(row.payload) as Raw[],date:row.trade_date}:null;
}
function cachedCatalog(kind:"industry"|"stock",scope:string,period:HeatPeriod,metric:HeatMetric){
  const stored=catalogSnapshot(period==="day"?`${scope}:day:${metric}`:scope);
  const daily=dailySnapshot(scope,chinaToday());
  if(stored&&(!daily?.marketDate||stored.date>=daily.marketDate))return stored;
  if(!daily?.marketDate)return stored;
  return {date:daily.marketDate,rows:daily.items.map(item=>({
    f12:String(item.code),f13:kind==="industry"?90:String(item.code).startsWith("6")?1:0,f14:String(item.name),
    f3:item.change??NaN,f62:item.netFlow??NaN,f6:item.turnover,f20:item.marketCap,f21:item.floatCap,f100:item.group,
  })) as Raw[]};
}
const chinaClock=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Shanghai",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
function datedQuote(row:Raw,date:string|null):HeatDay|undefined{
  if(!date||!row.f124||!(Number(row.f2)>0)||!(Number(row.f6)>0))return undefined;
  const flow=row.f62==null||String(row.f62).trim()===""?NaN:Number(row.f62);
  if(!Number.isFinite(flow))return undefined;
  return {date,open:Number(row.f17)>0?Number(row.f17):null,close:Number(row.f2),netFlow:flow,turnover:Number(row.f6),provisional:chinaClock.format(new Date(row.f124*1000))<"15:00"};
}
async function history(secid:string,start:string,end:string,refresh:number,local:boolean,through?:string,quote?:HeatDay,cached?:ReturnType<typeof readHeatHistory>) {
  const {points,priceAvailable,flowAvailable,source}=local?(cached??readHeatHistory(secid)):
    (quote&&appendHeatQuote(secid,quote))||await getHeatHistory(secid,refresh,through);
  const values=aggregateHistory(
    points.filter(p=>p.close!==null).map(p=>`${p.date},${p.open??""},${p.close}`),
    points.filter(p=>p.netFlow!==null).map(p=>`${p.date},${p.netFlow}`),start,end);
  return {...values,incomplete:!priceAvailable||!flowAvailable,source};
}
async function assemble(kind:"industry"|"stock",period:HeatPeriod,metric:HeatMetric,sector:string,limit:number,category:string,refresh:number,minFloatCap=0,local=false) {
  const scope=`${kind}:${sector}:${category}:${minFloatCap}`;
  const saved=local?cachedCatalog(kind,scope,period,metric):null;
  const rows=local?saved?.rows||[]:await catalog(kind,sector,limit,category,period,metric,refresh,minFloatCap);
  const today=chinaToday(),marketDate=saved?.date||quoteDate(rows);
  if(!local&&marketDate)catalogSnapshot(period==="day"?`${scope}:day:${metric}`:scope,{rows,date:marketDate});
  if(local&&!marketDate)return {items:[],kind,period,metric,start:null,end:null,marketDate:null,total:0,failed:0,errorPreview:[]};
  let end=marketDate||today;
  const histories=new Map<string,ReturnType<typeof readHeatHistory>>();
  if(local && period!=="day"){
    const beforeClose=Number(new Date().toISOString().slice(11,13))<7;
    const dates:string[]=[];
    for(const row of rows){
      const id=`${kind==="industry"?90:row.f13}.${row.f12}`;
      const cached=readHeatHistory(id);
      histories.set(id,cached);
      const {points}=cached;
      const last=points.findLast(point=>point.date<=end && (point.date<today || !beforeClose) &&
        (metric==="change"?point.close!=null:point.netFlow!=null));
      if(last)dates.push(last.date);
    }
    if(dates.length)end=dates.sort().at(-1)!;
  }
  const start=periodStart(period,end),items:Record<string,unknown>[]=[],errors:string[]=[];let cursor=0;
  await Promise.all(Array.from({length:period==="day"?1:12},async()=>{
    while(cursor<rows.length){const row=rows[cursor++];let change=row.f3!=null&&Number.isFinite(Number(row.f3))?Number(row.f3):null;
      let netFlow=row.f62!=null&&Number.isFinite(Number(row.f62))?Number(row.f62):null;
      if(period==="day"&&row.flowSource==="腾讯自选股"&&netFlow===null)errors.push(`${row.f14}: 腾讯资金快照未取得`);
      const rowDate=Number(row.f124)>0?chinaDate(Number(row.f124)):marketDate;
      if(period!=="day")try{
        const values=await history(`${kind==="industry"?90:row.f13}.${row.f12}`,start,end,refresh,local,rowDate&&rowDate<today?rowDate:undefined,rowDate&&rowDate<=today?datedQuote(row,rowDate):undefined,histories.get(`${kind==="industry"?90:row.f13}.${row.f12}`));
        if(kind==="stock"&&westockEnabled()&&values.source!=="腾讯自选股"){errors.push(`${row.f14}: 尚无腾讯历史资金数据`);continue;}
        ({change,netFlow}=values);
        if(!local&&values.incomplete)errors.push(`${row.f14}: 价格或资金历史未能更新`);
      }
      catch(e){errors.push(`${row.f14}: ${e instanceof Error?e.message:String(e)}`);continue;}
      if(metric==="change"&&change===null||metric!=="change"&&netFlow===null)continue;
      const value=metric==="change"?change!:netFlow!;
      items.push({code:row.f12,name:row.f14,group:kind==="stock"?row.f100||"其他":"行业板块",value,change,netFlow,turnover:Number(row.f6)||null,marketCap:Number(row.f20)||null,floatCap:Number(row.f21)||null});
    }
  }));
  const tencent=kind==="industry"?category.startsWith("tencent-"):(westockEnabled()&&(!sector||sector.startsWith("pt")));
  return {items:kind==="industry"&&!tencent?dedupeEquivalentSectors(items as {name:string;change:number|null;netFlow:number|null;turnover:number|null;marketCap:number|null;floatCap:number|null}[]):items,kind,period,metric,start,end,marketDate:end,total:rows.length,failed:errors.length,errorPreview:errors.slice(0,3),fetchedAt:new Date().toISOString(),source:tencent?"腾讯自选股":kind==="stock"&&(period!=="day"&&westockEnabled()||rows.some(row=>row.flowSource==="腾讯自选股"))?"腾讯资金 / 东方财富候选与行情":"东方财富"};
}
export async function GET(request:Request) {
  try{checkAccess(request);const q=new URL(request.url).searchParams;
    const kind=q.get("kind")==="stock"?"stock":"industry";
    const period=(["day","week","month","quarter","year"].includes(q.get("period")||"")?q.get("period"):"day") as HeatPeriod;
    const metric=(["change","flow"].includes(q.get("metric")||"")?q.get("metric"):"change") as HeatMetric;
    const sector=kind==="stock"&&/^(BK\d{4}|pt[0-9A-Z]{8})$/.test(q.get("sector")||"")?q.get("sector")!:"";
    if(q.get("sector")?.startsWith("BK"))throw new Error("旧东方财富板块已停用，请重新选择腾讯板块");
    const requested=q.get("category")||"industry";
    const category=requested.includes("concept")?"tencent-concept":"tencent-industry";
    const minFloatCap=kind==="stock"&&!sector?Math.max(0,Math.min(100000,Number(q.get("minFloatCap"))||0))*1e8:0;
    const asOf=q.get("asOf")||"";
    if(asOf&&(!/^\d{4}-\d{2}-\d{2}$/.test(asOf)||asOf>chinaToday()))throw new Error("热力图日期无效");
    const limit=kind==="industry"?200:Math.min(240,Math.max(30,Number(q.get("top"))||120));
    const refresh=heatRefresh(q.get("refresh"));
    const key=`${kind}:${period}:${metric}:${sector}:${limit}:${category}:${minFloatCap}`;
    const scope=`${kind}:${sector}:${category}:${minFloatCap}`;
    if(q.get("local")==="1"){
      const data=await assemble(kind,period,metric,sector,limit,category,0,minFloatCap,true);
      return Response.json(data,{headers:{"Cache-Control":"no-store"}});
    }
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
