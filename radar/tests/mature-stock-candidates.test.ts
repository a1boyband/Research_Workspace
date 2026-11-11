import test from "node:test";
import assert from "node:assert/strict";
import { matureIdentityHints, selectMatureStocks } from "../src/lib/stock/mature-stock-candidates";
import type { ParticipantLayout } from "../src/lib/v2/industry-map-edits";

test("bank A-share hints enter the mature pool and L1 outranks an existing L2", () => {
  const hints=matureIdentityHints("银行");
  assert.equal(hints.length,35);
  assert.deepEqual(matureIdentityHints("玻璃基板/TGV"),[]);
  const tier=(names:string[],importance:"L1"|"L2")=>names.map(name=>({name,importance,role:"",scope:"",sourceUrls:[],status:"manual" as const}));
  const l1=hints.slice(0,15).map(item=>item.name);
  const l2=hints.slice(15).map(item=>item.name);
  const layout:ParticipantLayout={tiers:[
    {level:"L1",title:"银行",focus:"",companies:tier(l1,"L1")},
    {level:"L2",title:"服务",focus:"",companies:tier(l2,"L2")},
  ]};
  const selected=selectMatureStocks([...l1,...l2],hints,[{name:"先进数通",ticker:"300541"}],layout,[]);
  assert.equal(selected.length,20);
  assert.deepEqual(selected.slice(0,15).map(item=>item.name),l1);
  assert.ok(selected.every(item=>/^\d{6}$/.test(item.ticker)));
  assert.equal(new Set(selected.map(item=>item.ticker)).size,20);
});
