import { test } from "node:test";
import { strict as assert } from "node:assert";
import { classifyRotation, type FlowPeriod } from "../src/lib/v2/rotation-state";
const sample=(values:number[]):FlowPeriod[]=>values.map((v,i)=>({key:`2026-09-${String(i+1).padStart(2,"0")}`,netFlow:v,turnover:1000,days:1,complete:true}));
test("rotation V2 separates reversal, acceleration, persistence and retreat",()=>{
  assert.equal(classifyRotation(sample([-30,-20,-15,-8,-4,12]),"day").state,"反转回流");
  assert.equal(classifyRotation(sample([10,12,15,20,28,40]),"day").state,"加速流入");
  assert.equal(classifyRotation(sample([20,22,21,24,23,22]),"day").state,"持续流入");
  assert.equal(classifyRotation(sample([30,25,20,10,-5,-18]),"day").state,"资金退潮");
  assert.equal(classifyRotation(sample([-30,-25,-20,-18,-12,-5]),"day").detail,"流出压力缓解");
});
test("rotation V2 does not classify missing or invalid periods as market oscillation",()=>{
  assert.equal(classifyRotation(sample([1,2,3]),"day").quality,"insufficient");
  const rows=sample([1,2,3,4,5,6]);rows[2].complete=false;
  assert.equal(classifyRotation(rows,"day").state,null);
  rows[2].complete=true;rows[2].turnover=0;
  assert.equal(classifyRotation(rows,"day").quality,"insufficient");
});
test("rotation V2 does not treat negative baseline or easing outflow as acceleration or retreat",()=>{
  const crossed=classifyRotation(sample([-30,-20,-10,1,1,1]),"day");
  assert.notEqual(crossed.state,"加速流入");
  assert.notEqual(crossed.state,"资金退潮");
  const easing=classifyRotation(sample([-40,-35,-30,-25,-20,-15]),"day");
  assert.equal(easing.state,"震荡/弱势");
  assert.equal(easing.detail,"流出压力缓解");
});
test("rotation V2 separates oscillation and weakening inflow",()=>{
  assert.equal(classifyRotation(sample([15,-12,14,-10,12,-11]),"day").detail,"震荡");
  const weakening=classifyRotation(sample([10,20,30,30,15,2]),"day");
  assert.equal(weakening.state,"持续流入");
  assert.equal(weakening.detail,"减弱");
});
test("rotation V2 checks completed period continuity",()=>{
  const months=sample([10,12,15,20,28,40]).map((p,i)=>({...p,key:`2026-${String(i+1).padStart(2,"0")}`}));
  assert.equal(classifyRotation(months,"month").quality,"valid");
  months[3].key="2026-05";
  assert.equal(classifyRotation(months,"month").reason,"周期不连续");
});
