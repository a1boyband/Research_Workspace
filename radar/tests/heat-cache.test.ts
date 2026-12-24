import test from "node:test";
import assert from "node:assert/strict";
import { HeatCache, HeatQueue } from "../src/lib/v2/heat-cache";
import { appendHeatQuote, mergeHeatDays, getHeatHistory, readHeatHistory } from "../src/lib/v2/heat-history";
import { getStore } from "../src/lib/v2/store";
import { aggregateHistory } from "../src/lib/v2/market-treemap";

test("parallel consumers share a request; failures can be retried",async()=>{
  const cache=new HeatCache<number>();let calls=0;
  const load=async()=>{calls++;await new Promise(r=>setTimeout(r,5));return 7;};
  assert.deepEqual(await Promise.all(Array.from({length:20},()=>cache.get("stock",0,load))),Array(20).fill(7));
  assert.equal(calls,1);
  await cache.get("stock",0,load);assert.equal(calls,1);
  await assert.rejects(cache.get("bad",0,async()=>{throw Error("network");}));
  assert.equal(await cache.get("bad",0,async()=>9),9);
});
test("refresh newer than a running request waits then fetches fresh data",async()=>{
  const cache=new HeatCache<number>();let release!:()=>void;
  const first=cache.get("stock",0,async()=>{await new Promise<void>(r=>release=r);return 1;});
  await new Promise(r=>setTimeout(r,5));
  const refresh=Date.now();
  const second=cache.get("stock",refresh,async()=>2);
  release();assert.equal(await first,1);assert.equal(await second,2);
  assert.equal(await cache.get("stock",refresh,async()=>3),2);
});
test("shared queue never exceeds concurrency, including rejected tasks",async()=>{
  const queue=new HeatQueue(3);let active=0,maximum=0;
  const results=await Promise.allSettled(Array.from({length:18},(_,i)=>queue.run(async()=>{
    active++;maximum=Math.max(maximum,active);
    await new Promise(r=>setTimeout(r,2));active--;
    if(i===5)throw Error("network");return i;
  })));
  assert.equal(maximum,3);assert.equal(active,0);assert.equal(results.filter(x=>x.status==="fulfilled").length,17);
});
test("cache capacity is bounded",async()=>{
  const cache=new HeatCache<number>(900000,2);let calls=0;
  for(const key of ["a","b","c","a"])await cache.get(key,0,async()=>++calls);
  assert.equal(calls,4);
});
test("merging incremental prices preserves old funds and supports multiple periods",()=>{
  const initial=mergeHeatDays([],["2026-10-30,100,100,0,0,0,500","2026-11-02,101,105,0,0,0,600"],["2026-10-30,-20","2026-11-02,30"]);
  const merged=mergeHeatDays(initial,["2026-11-02,101,106,0,0,0,650","2026-11-03,106,110,0,0,0,700"],["2026-11-03,-10","2026-11-02,"]);
  assert.equal(merged[1].netFlow,30);assert.equal(merged[1].close,106);assert.equal(merged.length,3);
  assert.deepEqual(mergeHeatDays(merged,[],[]),merged);
  const prices=merged.map(p=>`${p.date},${p.open},${p.close}`),flows=merged.map(p=>`${p.date},${p.netFlow}`);
  const weekly=aggregateHistory(prices,flows,"2026-11-02","2026-11-03");
  assert.ok(Math.abs(weekly.change!-10)<1e-9);assert.equal(weekly.netFlow,20);
  assert.equal(aggregateHistory(prices,flows,"2026-10-01","2026-11-03").netFlow,0);
});

test("history service coalesces chart consumers, persists stock history and refreshes both sources",async(t)=>{
  process.env.RADAR_V2_DB_PATH=":memory:";
  let requests=0,fail=false;
  const load=async(flow:boolean)=>{requests++;if(fail)throw Error("temporary unavailable");return flow?["2026-11-04,30","2026-11-05,-10"]:["2026-11-04,100,101,0,0,0,600","2026-11-05,101,105,0,0,0,700"];};
  const history=(code:string,refresh=0,through?:string)=>getHeatHistory(code,refresh,through,{prices:()=>load(false),flows:()=>load(true)});
  const [tree,matrix]=await Promise.all([history("0.000001"),history("0.000001")]);
  assert.deepEqual(tree,matrix);assert.equal(requests,2);
  await history("0.000001");assert.equal(requests,2);
  assert.ok(getStore().prepare("SELECT payload FROM market_heat_history WHERE secid=?").get("tencent:0.000001"));
  await new Promise(r=>setTimeout(r,5));
  await history("0.000001",Date.now());assert.equal(requests,4);
  fail=true;await new Promise(r=>setTimeout(r,5));
  const fallback=await history("0.000001",Date.now());
  assert.equal(requests,6);assert.equal(fallback.flowAvailable,false);
  assert.deepEqual(fallback.points,tree.points);
  assert.deepEqual(readHeatHistory("0.000001").points,tree.points);
  await history("0.000001",Date.now(),"2026-11-05");
  assert.equal(requests,6,"a finished trading day already in the archive needs no network");
  await history("0.000001",Date.now(),"2026-11-06");
  assert.equal(requests,8,"a newer trading day still requests the missing observations");
  const quote={date:"2026-11-06",open:105,close:107,netFlow:12,turnover:800};
  assert.equal(appendHeatQuote("0.000001",{...quote,date:"2026-11-09"}),null);
  assert.equal(appendHeatQuote("0.000001",quote),null);
  assert.equal(requests,8,"a complete quote advances an up-to-date archive without per-symbol downloads");
});

 test("腾讯资金缺口保留为空，完整重取后恢复可用",async()=>{
 process.env.RADAR_V2_DB_PATH=":memory:";
 const code="90.pt01801125";
 const prices=async()=>["2026-12-22,10,11","2026-12-23,11,12"];
 const first=await getHeatHistory(code,Date.now(),undefined,{prices,flows:async()=>["2026-12-22,0"]});
 assert.equal(first.flowAvailable,false);assert.equal(first.points.at(-1)?.netFlow,null);
 await new Promise(r=>setTimeout(r,5));
 const recovered=await getHeatHistory(code,Date.now(),undefined,{prices,flows:async()=>["2026-12-22,0","2026-12-23,25"]});
 assert.equal(recovered.flowAvailable,true);assert.equal(recovered.points[0].netFlow,0);
 assert.equal(recovered.points.at(-1)?.netFlow,25);
 });

test("收盘后完整腾讯历史复用，同日重复更新不访问上游",async(t)=>{
 process.env.RADAR_V2_DB_PATH=":memory:";
 const {chinaToday}=await import("../src/lib/v2/overview-date");
 const day=chinaToday();const stamp=Date.parse(`${day}T16:00:00+08:00`);
 t.mock.method(Date,"now",()=>stamp+1000);
 const code="90.pt01801721";readHeatHistory(code);
 const payload={points:[{date:day,open:10,close:11,netFlow:0,turnover:100}],fetchedAt:stamp,priceAvailable:true,flowAvailable:true,savedHistory:true,source:"腾讯自选股"};
 getStore().prepare("INSERT OR REPLACE INTO market_heat_history VALUES(?,?,?)").run(`tencent:${code}`,JSON.stringify(payload),stamp);
 let calls=0;const unexpected=async()=>{calls++;throw Error("unexpected request")};
 const result=await getHeatHistory(code,Date.now(),undefined,{prices:unexpected,flows:unexpected});
 assert.equal(calls,0);assert.equal(result.flowAvailable,true);assert.equal(result.points[0].netFlow,0);
});
