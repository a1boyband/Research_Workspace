export const TENCENT_QUOTE_URL="https://qt.gtimg.cn/";
export const TENCENT_KLINE_URL="https://web.ifzq.gtimg.cn/appstock/app/fqkline/get";
export async function fetchTencentAdjustedPrices(symbol:string,start:string,end:string){
  if(!/^(sh|sz)\d{6}$/.test(symbol))throw new Error("腾讯日线代码无效");
  const url=new URL(TENCENT_KLINE_URL);
  url.searchParams.set("param",`${symbol},day,${start},${end},600,qfq`);
  const response=await fetch(url,{signal:AbortSignal.timeout(20000),cache:"no-store"});
  if(!response.ok)throw new Error(`腾讯前复权日线 HTTP ${response.status}`);
  const body=await response.json() as {code?:number;data?:Record<string,{qfqday?:unknown[];day?:unknown[]}>};
  const payload=body.data?.[symbol];
  const rows=payload?.qfqday??payload?.day;
  if(body.code!==0||!Array.isArray(rows))throw new Error("腾讯前复权日线格式无效");
  const bars=rows.flatMap(row=>Array.isArray(row)&&typeof row[0]==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(row[0])&&row[0]>=start&&row[0]<=end&&Number(row[2])>0?[row.slice(0,6).join(",")]:[]);
  if(!bars.length)throw new Error("腾讯前复权日线为空");
  return bars;
}
export function parseTencentQuotes(text:string, symbols:string[]){
  const expected=new Set(symbols);
  const number=(value:string|undefined)=>value?.trim()&&Number.isFinite(Number(value))?Number(value):null;
  return text.split(";").flatMap(line=>{
    const match=line.trim().match(/^v_((?:sh|sz)\d{6})="([^"]*)"$/);
    if(!match||!expected.has(match[1]))return [];
    const f=match[2].split("~"),price=number(f[3]);
    if(f[2]!==match[1].slice(2)||!f[1]||!price||!/^\d{14}$/.test(f[30]||""))return [];
    const date=`${f[30].slice(0,4)}-${f[30].slice(4,6)}-${f[30].slice(6,8)}`;
    return [{symbol:match[1],name:f[1],price,previousClose:number(f[4]),open:number(f[5]),change:number(f[32]),turnover:number(f[37])===null?null:number(f[37])!*10000,pe:number(f[39]),floatCap:number(f[44])===null?null:number(f[44])!*1e8,marketCap:number(f[45])===null?null:number(f[45])!*1e8,pb:number(f[46]),date,stamp:Date.parse(`${date}T${f[30].slice(8,10)}:${f[30].slice(10,12)}:${f[30].slice(12,14)}+08:00`)/1000}];
  });
}
export async function fetchTencentQuotes(symbols:string[]){
  if(!symbols.every(code=>/^(sh|sz)\d{6}$/.test(code)))throw new Error("腾讯股票代码无效");
  const result:ReturnType<typeof parseTencentQuotes>=[];
  for(let i=0;i<symbols.length;i+=100){
    const batch=symbols.slice(i,i+100);
    const response=await fetch(`${TENCENT_QUOTE_URL}q=${batch.join(",")}`,{signal:AbortSignal.timeout(20000),cache:"no-store"});
    if(!response.ok)throw new Error(`腾讯个股报价 HTTP ${response.status}`);
    result.push(...parseTencentQuotes(new TextDecoder("gbk").decode(await response.arrayBuffer()),batch));
  }
  if(!result.length)throw new Error("腾讯未返回有效个股行情");
  return result;
}
