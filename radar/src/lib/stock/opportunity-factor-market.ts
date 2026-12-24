import type { DatabaseSync } from "node:sqlite";
import { directFetch } from "../server/direct-fetch";
import { requestSignal } from "../v2/ai-runtime";
import { westockEnabled, westockCode, westockPrices, westockSectorRanking } from "../server/westock";

export class MarketConnectionError extends Error {
  constructor(source: string, cause: unknown) {
    const nested=cause instanceof Error?cause.cause:null;
    const code=nested&&typeof nested==="object"&&"code" in nested?String(nested.code):null;
    super(`${source} 行情连接失败${code?` [${code}]`:""}，请稍后重试`);
    this.name="MarketConnectionError";
    this.cause=cause;
  }
}
import { factorSchema } from "./opportunity-factor-store";
import { compatibleFactorVersion, validateStartDate, type DailyPrice, type FactorRecord, type ResearchMode } from "./opportunity-factor";

export type IndustryBenchmark = { id: string; name: string; reason: string };
/** Reuse the first index whose price series was verified for this exact industry. */
export function existingIndustryBenchmark(db: DatabaseSync, technologyId: string): IndustryBenchmark | null {
  factorSchema(db);
  const technology=db.prepare("SELECT research_mode FROM technologies WHERE id=?").get(technologyId) as {research_mode?:string}|undefined;
  const researchMode:ResearchMode=technology?.research_mode==="mature"?"mature":"technology";
  const rows=db.prepare(`SELECT h.payload_json FROM stock_opportunity_history h
    JOIN stock_profiles p ON p.id=h.profile_id WHERE p.technology_id=?
    AND json_extract(h.payload_json,'$.pricing.benchmarkId') IS NOT NULL
    AND json_extract(h.payload_json,'$.pricing.industryReturn') IS NOT NULL
    ORDER BY h.created_at ASC`).all(technologyId) as {payload_json:string}[];
  for(const row of rows) {
    const result=JSON.parse(row.payload_json) as FactorRecord;
    const benchmark={id:result.pricing?.benchmarkId,name:result.pricing?.benchmarkName,
      reason:"同产业既有股票已核对的产业指数及日线行情"};
    if(compatibleFactorVersion(result.version,researchMode) && validateBenchmark(benchmark))return benchmark;
  }
  return null;
}
/** Resolve genuine concept-index identifiers from the data provider, not model-invented codes. */
export async function benchmarkCandidates(db: DatabaseSync, technology: string): Promise<IndustryBenchmark[]> {
  factorSchema(db);
  const cacheKey="tencent-concept-index-catalog-v1";
  const cached=db.prepare("SELECT payload_json,fetched_at FROM stock_opportunity_market_cache WHERE cache_key=?").get(cacheKey) as {payload_json:string;fetched_at:string}|undefined;
  let items:{f12:string;f14:string}[]=[];
  if(cached&&Date.now()-Date.parse(cached.fetched_at)<86400000)items=JSON.parse(cached.payload_json);
  else {
    items=(await westockSectorRanking("concept")).map(row=>({f12:row.code,f14:row.name}));
    if(items.length)db.prepare("INSERT INTO stock_opportunity_market_cache VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET payload_json=excluded.payload_json,fetched_at=excluded.fetched_at")
      .run(cacheKey,JSON.stringify(items),new Date().toISOString());
  }
  const parts=technology.split(/[\/／、\s]+/).filter(v=>v.length>=2).map(v=>v.toLowerCase());
  return items.filter(v=>parts.some(p=>v.f14.toLowerCase().includes(p)||p.includes(v.f14.toLowerCase())))
    .slice(0,12).map(v=>({id:`90.${v.f12}`,name:v.f14,reason:`行情源概念目录与「${technology}」名称匹配；产业范围由模型进一步核对`}));
}
export function validateBenchmark(value: unknown): value is IndustryBenchmark {
  if(!value||typeof value!=="object")return false;
  const v=value as IndustryBenchmark;
  return typeof v.id==="string" && /^(?:[01]\.\d{6}|90\.(?:pt[0-9A-Z]{8}))$/.test(v.id) &&
    typeof v.name==="string" && v.name.length>0 && v.name.length<100 && typeof v.reason==="string" && v.reason.length>0;
}
export function historyUrl(secid: string, end=new Date().toISOString().slice(0,10), begin="19900101", limit=15000) {
  if(!/^(?:[01]\.\d{6}|90\.(?:pt[0-9A-Z]{8}))$/.test(secid))throw new Error("行情标识无效");
  if(!/^\d{8}$/.test(begin)||!Number.isInteger(limit)||limit<1||limit>15000)throw new Error("行情区间无效");
  const url=new URL("https://push2his.eastmoney.com/api/qt/stock/kline/get");
  for(const [key,value] of Object.entries({secid,klt:"101",fqt:"1",beg:begin,end:end.replaceAll("-",""),lmt:String(limit),
    fields1:"f1,f2,f3,f4,f5,f6",fields2:"f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61"}))url.searchParams.set(key,value);
  return url.toString();
}
export function parseHistory(raw: unknown, secid: string) {
  const result=raw as {rc?:number;data?:{code?:string;name?:string;klines?:unknown[]}};
  if(result.rc!==0||result.data?.code!==secid.split(".")[1]||!Array.isArray(result.data.klines))throw new Error("历史行情代码不匹配或数据为空");
  const bars:DailyPrice[]=result.data.klines.flatMap(line=>{
    if(typeof line!=="string")return [];
    const [date,,close]=line.split(","); const price=Number(close);
    return /^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(price)&&price>0?[{date,close:price}]:[];
  });
  if(!bars.length)throw new Error("历史行情没有有效交易日");
  return {bars,name:String(result.data.name||"")};
}
const shiftedDate=(value:string,days:number)=>{
  const date=new Date(`${value}T00:00:00Z`);date.setUTCDate(date.getUTCDate()+days);
  return date.toISOString().slice(0,10);
};
export function factorPointUrls(secid:string,startDate:string,end=new Date().toISOString().slice(0,10)) {
  if(!validateStartDate(startDate))throw new Error("行情起始日无效");
  return {baselineUrl:historyUrl(secid,shiftedDate(startDate,14),shiftedDate(startDate,-14).replaceAll("-",""),40),
    latestUrl:historyUrl(secid,end,shiftedDate(end,-14).replaceAll("-",""),30)};
}
export async function fetchFactorHistory(db: DatabaseSync, secid: string, forceRefresh=false, currentAsOf?:string,
  startDate?:string, prices:typeof westockPrices=westockPrices):Promise<ReturnType<typeof parseHistory>&{url:string;latestUrl?:string;cacheFallback?:boolean}> {
  factorSchema(db);
  const pointUrls=startDate?factorPointUrls(secid,startDate):null;
  const url=pointUrls?.baselineUrl||historyUrl(secid);
  // Cache one consistent adjusted series for six hours, never append bars across adjustment bases.
  const cacheKey=startDate?`tencent-qfq-price-points-v1:${secid}:${startDate}`:`tencent-qfq-price-v1:${secid}`;
  const row=db.prepare("SELECT payload_json,fetched_at FROM stock_opportunity_market_cache WHERE cache_key=?").get(cacheKey) as {payload_json:string;fetched_at:string}|undefined;
  let cached:ReturnType<typeof parseHistory>|null=null;
  if(row)try { cached=JSON.parse(row.payload_json) as ReturnType<typeof parseHistory>; } catch {/* Re-fetch a corrupt cache. */}
  const current=!!cached&&!!currentAsOf&&cached.bars.at(-1)?.date===currentAsOf;
  if(!forceRefresh&&cached&&(current||(!currentAsOf&&Date.now()-Date.parse(row!.fetched_at)<6*3600000)))
    return {...cached,url,latestUrl:pointUrls?.latestUrl};
  const fetchParsed=async(requestUrl:string)=>{
    const symbol=westockCode(secid);
    if(symbol&&(westockEnabled()||secid.startsWith("90.pt"))){
      const query=new URL(requestUrl).searchParams;
      const toDate=(raw:string)=>raw.replace(/^(\d{4})(\d{2})(\d{2})$/,"$1-$2-$3");
      const end=toDate(query.get("end")!);
      const start=toDate(query.get("beg")!);
      const lower=start==="1990-01-01"?shiftedDate(end,-3653):start;
      const klines:string[]=[];
      for(let cursor=lower;cursor<=end;){
        const last=shiftedDate(cursor,700)<end?shiftedDate(cursor,700):end;
        klines.push(...await prices(symbol,cursor,last,secid.startsWith("90.")?"nofq":"qfq"));
        cursor=shiftedDate(last,1);
      }
      const catalog=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='industry_index_catalog'").get();
      const name=catalog&&secid.startsWith("90.")?(db.prepare("SELECT name FROM industry_index_catalog WHERE id=?").get(secid) as {name:string}|undefined)?.name:"";
      return parseHistory({rc:0,data:{code:secid.split(".")[1],name:name||"",klines}},secid);
    }
    let response:Response;
    try {response=await directFetch(requestUrl,{signal:requestSignal(25_000),redirect:"error",cache:"no-store"});}
    catch(error){throw new MarketConnectionError(`历史日线 ${secid}`,error);}
    if(!response.ok)throw new Error(`历史行情返回 HTTP ${response.status}`);
    const body=await response.text();if(body.length>4_000_000)throw new Error("历史行情响应过大");
    return parseHistory(JSON.parse(body),secid);
  };
  let parsed:ReturnType<typeof parseHistory>;
  try {
    if(pointUrls) {
      const baseline=await fetchParsed(pointUrls.baselineUrl).catch((error: unknown) => {
        if(error instanceof Error && error.message==="历史行情没有有效交易日")
          return fetchParsed(historyUrl(secid));
        throw error;
      });
      const latest=await fetchParsed(pointUrls.latestUrl);
      if(baseline.name&&latest.name&&baseline.name!==latest.name)throw new Error("两段行情名称不一致");
      parsed={name:latest.name||baseline.name,bars:[...new Map([...baseline.bars,...latest.bars].map(bar=>[bar.date,bar])).values()]
        .sort((a,b)=>a.date.localeCompare(b.date))};
    } else parsed=await fetchParsed(url);
  }
  catch(error) {
    if(current)return {...cached!,url,latestUrl:pointUrls?.latestUrl,cacheFallback:true};
    throw error;
  }
  db.prepare("INSERT INTO stock_opportunity_market_cache VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET payload_json=excluded.payload_json,fetched_at=excluded.fetched_at")
    .run(cacheKey,JSON.stringify(parsed),new Date().toISOString());
  return {...parsed,url,latestUrl:pointUrls?.latestUrl};
}
