import { directFetch } from "../server/direct-fetch";
import { getStore } from "./store";
import { HeatCache, HeatQueue } from "./heat-cache";
import { loadRotationDays } from "./market-rotation-history";
import { westockCode, westockEnabled, westockFlows, westockPrices } from "../server/westock";
import { chinaToday } from "./overview-date";
export type HeatDay={date:string;open:number|null;close:number|null;netFlow:number|null;turnover:number|null;provisional?:boolean};
export type HeatHistory={points:HeatDay[];fetchedAt:number;priceAvailable:boolean;flowAvailable:boolean;savedHistory:boolean;source?:string};
const shared=globalThis as typeof globalThis & {radarHeatService?:{
  queue:HeatQueue; json:HeatCache<unknown>; history:HeatCache<HeatHistory>;
}};
const state=shared.radarHeatService??= {queue:new HeatQueue(8),json:new HeatCache(900_000,1200),history:new HeatCache<HeatHistory>(value=>value.priceAvailable&&value.flowAvailable?900_000:30_000,600)};
export async function heatJson(url:URL,refresh=0):Promise<any>{
  return state.json.get(url.toString(),refresh,()=>state.queue.run(async()=>{
    let response:Response;
    try { response=await directFetch(url.toString(),{signal:AbortSignal.timeout(15000),cache:"no-store"}); }
    catch(error) { throw new Error(`东方财富连接失败：${error instanceof Error?error.message:String(error)}`); }
    if(!response.ok)throw new Error(`东方财富 HTTP ${response.status}`);
    const text=await response.text();
    if(text.length>2_000_000)throw new Error("行情响应过大");
    const body=JSON.parse(text);
    if(body.rc!==0||!body.data)throw new Error("东方财富行情数据无效");
    return body;
  }));
}
const number=(value:string|undefined)=>value!==undefined&&value.trim()!==""&&Number.isFinite(Number(value))?Number(value):null;
export function mergeHeatDays(old:HeatDay[],prices:string[],flows:string[]):HeatDay[]{
  const map=new Map(old.map(p=>[p.date,{...p}]));
  const row=(date:string)=>map.get(date)||{date,open:null,close:null,netFlow:null,turnover:null};
  for(const line of prices){
    const f=line.split(",");if(!/^\d{4}-\d{2}-\d{2}$/.test(f[0]))continue;
    const p=row(f[0]);p.open=number(f[1])??p.open;p.close=number(f[2])??p.close;p.turnover=number(f[6])??p.turnover;map.set(p.date,p);
  }
  for(const line of flows){
    const f=line.split(",");if(!/^\d{4}-\d{2}-\d{2}$/.test(f[0]))continue;
    const p=row(f[0]);p.netFlow=number(f[1])??p.netFlow;map.set(p.date,p);
  }
  return [...map.values()].sort((a,b)=>a.date.localeCompare(b.date));
}
function validateSecid(secid:string){
  if(!/^(90\.(?:pt[0-9A-Z]{8})|[01]\.\d{6})$/.test(secid))throw new Error("行情代码无效");
}
const usesWestock=(secid:string)=>Boolean(westockCode(secid)&&(westockEnabled()||secid.startsWith("90.pt")));
const storageKey=(secid:string)=>usesWestock(secid)?`tencent:${secid}`:secid;
export function readHeatHistory(secid:string,legacyFallback=true):HeatHistory {
  validateSecid(secid);
  const db=getStore();
  db.exec("CREATE TABLE IF NOT EXISTS market_heat_history (secid TEXT PRIMARY KEY,payload TEXT NOT NULL,fetched_at INTEGER NOT NULL)");
  const provider=usesWestock(secid);
  const stmt=db.prepare("SELECT payload FROM market_heat_history WHERE secid=?");
  let saved=stmt.get(storageKey(secid)) as {payload:string}|undefined;
  let source=provider?"腾讯自选股":"东方财富";
  const previous=saved?JSON.parse(saved.payload) as HeatHistory:undefined;
  const archive=secid.startsWith("90.BK")?loadRotationDays(db,secid.slice(3)):[];
  const byDate=new Map(archive.map(point=>[point.date,{...point,open:null} as HeatDay]));
  for(const point of previous?.points||[]){
    const old=byDate.get(point.date);
    byDate.set(point.date,{...point,close:point.close??old?.close??null,netFlow:point.netFlow??old?.netFlow??null,turnover:point.turnover??old?.turnover??null});
  }
  const points=[...byDate.values()].sort((a,b)=>a.date.localeCompare(b.date));
  return {points,fetchedAt:previous?.fetchedAt||0,priceAvailable:provider?(previous?.priceAvailable??points.some(p=>p.close!==null)):points.some(p=>p.close!==null),flowAvailable:provider?(previous?.flowAvailable??points.some(p=>p.netFlow!==null)):points.some(p=>p.netFlow!==null),savedHistory:points.length>0,source};
}
/** A dated quote can advance a continuous archive by one session. */
export function appendHeatQuote(secid:string,quote:HeatDay):HeatHistory|null {
  if(usesWestock(secid))return null;
  const previous=readHeatHistory(secid);
  if(quote.close===null||quote.netFlow===null||quote.turnover===null)return null;
  const prior=new Date(`${quote.date}T00:00:00Z`);
  do { prior.setUTCDate(prior.getUTCDate()-1); } while([0,6].includes(prior.getUTCDay()));
  const previousDay=prior.toISOString().slice(0,10);
  const complete=(p:HeatDay)=>!p.provisional&&p.close!==null&&p.netFlow!==null;
  const existing=previous.points.find(p=>p.date===quote.date);
  if(existing&&complete(existing)&&!quote.provisional)return previous;
  if(!previous.points.some(p=>p.date===previousDay&&complete(p)))return null;
  const points=[...previous.points.filter(p=>p.date!==quote.date),quote].sort((a,b)=>a.date.localeCompare(b.date));
  return saveHeatHistory(secid,points,Date.now(),true,true);
}
function saveHeatHistory(secid:string,points:HeatDay[],fetchedAt:number,priceAvailable:boolean,flowAvailable:boolean){
  const result:HeatHistory={points,fetchedAt,priceAvailable,flowAvailable,savedHistory:true,source:usesWestock(secid)?"腾讯自选股":"东方财富"};
  getStore().prepare("INSERT INTO market_heat_history VALUES(?,?,?) ON CONFLICT(secid) DO UPDATE SET payload=excluded.payload,fetched_at=excluded.fetched_at").run(storageKey(secid),JSON.stringify(result),fetchedAt);
  return result;
}
export async function getHeatHistory(secid:string,refresh=0,through?:string, loaders={prices:westockPrices,flows:westockFlows}):Promise<HeatHistory>{
  validateSecid(secid);
  return state.history.get(`${storageKey(secid)}:${through||""}`,refresh,async()=>{
    const previous=readHeatHistory(secid,false);
    const old=previous.points;
    if(!through&&!refresh&&Date.now()-previous.fetchedAt<900_000&&previous.priceAvailable&&previous.flowAvailable)return previous;
    const latestPrice=old.findLast(p=>p.close!==null);
    const latestFlow=old.findLast(p=>p.netFlow!==null);
    // A complete archive fetched after today's close needs no repeated CLI reads.
    const closedDay=chinaToday();
    const closeTime=Date.parse(`${closedDay}T16:00:00+08:00`);
    if(previous.priceAvailable&&previous.flowAvailable&&Date.now()>=closeTime&&previous.fetchedAt>=closeTime&&latestPrice?.date===closedDay&&latestFlow?.date===closedDay&&
      old.filter(point=>point.close!==null).every(point=>point.netFlow!==null))
      return {...previous,priceAvailable:true,flowAvailable:true};
    const hasPrice=Boolean(through&&old.some(p=>p.date>=through&&!p.provisional&&p.close!==null));
    const hasFlow=Boolean(through&&old.some(p=>p.date>=through&&!p.provisional&&p.netFlow!==null));
    if(hasPrice&&hasFlow)return previous;
    if(usesWestock(secid)){
      const code=westockCode(secid)!;
      const end=chinaToday();
      const from=new Date(`${end}T00:00:00Z`);from.setUTCFullYear(from.getUTCFullYear()-2);
      // A complete archive only requires a short overlap for subsequent corrections.
      if(previous.priceAvailable&&previous.flowAvailable&&latestPrice&&latestFlow){
        from.setTime(Date.parse((latestPrice.date<latestFlow.date?latestPrice.date:latestFlow.date)+"T00:00:00Z")-7*86400000);
      }
      const start=from.toISOString().slice(0,10);
      const [p,f]=await Promise.allSettled([loaders.prices(code,start,end),loaders.flows(code,start,end,end)]);
      const points=mergeHeatDays(readHeatHistory(secid,false).points,p.status==="fulfilled"?p.value:[],f.status==="fulfilled"?f.value:[]);
      if(!points.length){
        const fallback=readHeatHistory(secid);
        if(fallback.points.length)return {...fallback,priceAvailable:false,flowAvailable:false};
        throw new Error("腾讯价格与资金历史未取得，且无已保存历史");
      }
      const pricesOkay=p.status==="fulfilled"&&p.value.length>0;
      const flowsOkay=f.status==="fulfilled"&&f.value.length>0&&points.filter(point=>point.date>=start&&point.close!==null).every(point=>point.netFlow!==null);
      return saveHeatHistory(secid,points,Date.now(),pricesOkay,flowsOkay);
    }
    const started=Date.now(),start=new Date();
    start.setUTCFullYear(start.getUTCFullYear()-2);
    // Refresh an overlap for corrections; recover missing prices with a full window.
    if(latestPrice&&!old.some(p=>p.close===null&&p.date>latestPrice.date)){
      start.setTime(Date.parse(latestPrice.date+"T00:00:00Z")-7*86400000);
    }
    const price=new URL("https://push2his.eastmoney.com/api/qt/stock/kline/get");
    Object.entries({secid,klt:"101",fqt:"0",beg:start.toISOString().slice(0,10).replaceAll("-",""),end:"20500101",lmt:"520",fields1:"f1,f2,f3,f4,f5,f6",fields2:"f51,f52,f53,f54,f55,f56,f57"}).forEach(([k,v])=>price.searchParams.set(k,v));
    const flow=new URL("https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get");
    Object.entries({secid,klt:"101",lmt:"520",fields1:"f1,f2,f3,f7",fields2:"f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64,f65"}).forEach(([k,v])=>flow.searchParams.set(k,v));
    const read=async(url:URL)=>{const b=await heatJson(url,refresh);if(!Array.isArray(b.data.klines)||!b.data.klines.length)throw new Error("历史行情为空");return b.data.klines as string[];};
    const [p,f]=await Promise.allSettled([hasPrice?[]:read(price),hasFlow?[]:read(flow)]);
    const points=mergeHeatDays(readHeatHistory(secid).points,p.status==="fulfilled"?p.value:[],f.status==="fulfilled"?f.value:[]);
    if(!points.length)throw new Error("价格与资金历史均未取得，且无已保存历史");
    return saveHeatHistory(secid,points,started,p.status==="fulfilled",f.status==="fulfilled");
  });
}
