"use client";
import { HeatCache, HeatQueue } from "@/lib/v2/heat-cache";
import type { HeatDay, HeatHistory } from "@/lib/v2/heat-history";
const trends=new HeatCache<HeatHistory>(value=>value.priceAvailable&&value.flowAvailable?900_000:30_000,400);
const responses=new HeatCache<unknown>(value=>(value as {failed?:number}).failed?30_000:900_000,100);
const queue=new HeatQueue(4);
export function loadHeatTrend(kind:"industry"|"stock",code:string,refresh=0,live=false):Promise<HeatHistory>{
  return trends.get(`${kind}:${code}:${live?"live":"local"}`,refresh,()=>queue.run(async()=>{
    const query=new URLSearchParams({kind,code,matrix:"1"});
    if(live){if(refresh)query.set("refresh",String(refresh));}
    else query.set("local","1");
    const response=await fetch(`/api/v2/market-treemap/trend?${query}`,{cache:"no-store"});
    const body=await response.json();
    if(!response.ok)throw new Error(body.error||"历史行情获取失败");
    return body;
  }));
}
export function loadHeatResult<T>(query:URLSearchParams,refresh:number):Promise<T>{
  const key=new URLSearchParams(query);key.delete("refresh");
  return responses.get(key.toString(),refresh,async()=>{
    const response=await fetch(`/api/v2/market-treemap?${query}`,{cache:"no-store"});
    const body=await response.json();
    if(!response.ok)throw new Error(body.error||"行情获取失败");
    return body;
  }) as Promise<T>;
}
export type { HeatDay };
