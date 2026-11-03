import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { evaluateTactic, listTactics, saveTactic } from "../src/lib/v2/playbook";

test("战术无需结构化条件即可启用，修改保留版本",()=>{
  const db=new DatabaseSync(":memory:");
  try {
    const a=saveTactic(db,{name:"趋势战术",category:"买入",status:"启用",original:"回踩确认后再观察"});
    assert.equal(a.version,1);
    assert.deepEqual(a.conditions,[]);
    const b=saveTactic(db,{...a,original:"修改规则说明"});
    assert.equal(b.version,2);
    assert.equal(listTactics(db)[0].version,2);
    assert.throws(()=>evaluateTactic(db,{tacticId:a.id,target:"测试",asOf:"2026-11-03",results:[]}),/没有可核验的条件/);
    const payload=JSON.parse((db.prepare("SELECT payload_json FROM tactic_versions WHERE tactic_id=? AND version=2").get(a.id) as {payload_json:string}).payload_json);
    assert.equal("targets" in payload,false);
    assert.equal("action" in payload,false);
  } finally {db.close();}
});
