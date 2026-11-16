import { directFetch } from "../server/direct-fetch";
import { getStore } from "./store";
import { HeatCache, HeatQueue } from "./heat-cache";
import { loadRotationDays } from "./market-rotation-history";
export type HeatDay={date:string;open:number|null;close:number|null;netFlow:number|null;turnover:number|null};
export type HeatHistory={points:HeatDay[];fetchedAt:number;priceAvailable:boolean;flowAvailable:boolean;savedHistory:boolean};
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
export async function getHeatHistory(secid:string,refresh=0):Promise<HeatHistory>{
  if(!/^(90\.BK\d{4}|[01]\.\d{6})$/.test(secid))throw new Error("行情代码无效");
  return state.history.get(secid,refresh,async()=>{
    const db=getStore();
    db.exec("CREATE TABLE IF NOT EXISTS market_heat_history (secid TEXT PRIMARY KEY,payload TEXT NOT NULL,fetched_at INTEGER NOT NULL)");
    const saved=db.prepare("SELECT payload,fetched_at FROM market_heat_history WHERE secid=?").get(secid) as {payload:string;fetched_at:number}|undefined;
    const previous:HeatHistory|undefined=saved?JSON.parse(saved.payload):undefined;
    if(previous&&saved!.fetched_at>=refresh&&Date.now()-saved!.fetched_at<900_000&&previous.priceAvailable&&previous.flowAvailable)return previous;
    let old=previous?.points||[];
    if(!previous&&secid.startsWith("90."))old=loadRotationDays(db,secid.slice(3)).map(p=>({...p,open:null}));
    const started=Date.now(),start=new Date();
    start.setUTCFullYear(start.getUTCFullYear()-2);
    // Refresh an overlap for corrections; recover missing prices with a full window.
    const latest=old.filter(p=>p.close!==null).at(-1);
    if(previous&&latest&&!old.some(p=>p.close===null)){
      start.setTime(Date.parse(latest.date+"T00:00:00Z")-7*86400000);
    }
    const price=new URL("https://push2his.eastmoney.com/api/qt/stock/kline/get");
    Object.entries({secid,klt:"101",fqt:"0",beg:start.toISOString().slice(0,10).replaceAll("-",""),end:"20500101",lmt:"520",fields1:"f1,f2,f3,f4,f5,f6",fields2:"f51,f52,f53,f54,f55,f56,f57"}).forEach(([k,v])=>price.searchParams.set(k,v));
    const flow=new URL("https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get");
    Object.entries({secid,klt:"101",lmt:"520",fields1:"f1,f2,f3,f7",fields2:"f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64,f65"}).forEach(([k,v])=>flow.searchParams.set(k,v));
    const read=async(url:URL)=>{const b=await heatJson(url,refresh);if(!Array.isArray(b.data.klines)||!b.data.klines.length)throw new Error("历史行情为空");return b.data.klines as string[];};
    const [p,f]=await Promise.allSettled([read(price),read(flow)]);
    const points=mergeHeatDays(old,p.status==="fulfilled"?p.value:[],f.status==="fulfilled"?f.value:[]);
    if(!points.length)throw new Error("价格与资金历史均未取得，且无已保存历史");
    const result:HeatHistory={points,fetchedAt:started,priceAvailable:p.status==="fulfilled",flowAvailable:f.status==="fulfilled",savedHistory:true};
    db.prepare("INSERT INTO market_heat_history VALUES(?,?,?) ON CONFLICT(secid) DO UPDATE SET payload=excluded.payload,fetched_at=excluded.fetched_at").run(secid,JSON.stringify(result),started);
    return result;
  });
}
