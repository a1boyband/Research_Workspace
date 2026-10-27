import assert from "node:assert/strict";
import test from "node:test";
import { chosenFactor, type FactorData } from "../src/app/opportunity-factor-panel";
import { FACTOR_VERSION, neutralStage, type FactorRecord } from "../src/lib/stock/opportunity-factor";

const fallback:FactorRecord={version:FACTOR_VERSION,profileId:"p",technologyId:"t",ticker:"300433",
  companyName:"蓝思科技",product:"玻璃中介层",stage:null,stageAssumption:"A",importance:"L2",
  breadth:60,criticality:75,chainExplanation:"",chainNodes:[],association:null,pricing:null,
  stageReference:neutralStage,gaps:[],sourceUrls:[],updatedAt:"2026-10-26",inputFingerprint:"f",windowDays:365,model:"test"};
const data:FactorData={opportunityActivatedAt:"",opportunityResults:[fallback],opportunitySettings:[],opportunityStartDates:[]};

test("the opportunity chart accepts a provisional A calculation but not an unmarked unknown stage",()=>{
  assert.equal(chosenFactor(data,"p")?.stageAssumption,"A");
  assert.equal(chosenFactor({...data,opportunityResults:[{...fallback,stageAssumption:null}]},"p"),undefined);
  assert.equal(chosenFactor({...data,opportunityResults:[{...fallback,contextChanged:true}]},"p"),undefined);
});
