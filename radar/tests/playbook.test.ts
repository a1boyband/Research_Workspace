import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { deleteTactic, evaluateTactic, listTactics, saveTactic } from "../src/lib/v2/playbook";
import { marketJournalSchema } from "../src/lib/v2/market-journal";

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

test("草稿、启用、停用战术均可删除，原始买卖手记保留",()=>{
  const db=new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys=ON");
    marketJournalSchema(db);
    db.prepare("INSERT INTO market_journal_notes(id,date,kind,cycle,title,content,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run("note-1","2026-11-03","买入","测试股票","买入记录","原始手记","2026-11-03","2026-11-03");
    for(const status of ["草稿","启用","停用"]){
      const tactic=saveTactic(db,{name:`${status}战术`,status,original:status==="草稿"?"":"描述"});
      db.prepare("INSERT INTO tactic_trade_links(tactic_id,note_id,review,created_at) VALUES(?,?,?,?)").run(tactic.id,"note-1","复盘","2026-11-03");
      db.prepare("INSERT INTO tactic_evaluations(id,tactic_id,version,target,as_of,results_json,conclusion,created_at) VALUES(?,?,?,?,?,?,?,?)").run(`${status}-eval`,tactic.id,1,"测试股票","2026-11-03","[]","待核验","2026-11-03");
      deleteTactic(db,tactic.id);
      assert.equal(db.prepare("SELECT id FROM tactics WHERE id=?").get(tactic.id),undefined);
      assert.equal(db.prepare("SELECT tactic_id FROM tactic_versions WHERE tactic_id=?").get(tactic.id),undefined);
      assert.equal(db.prepare("SELECT tactic_id FROM tactic_evaluations WHERE tactic_id=?").get(tactic.id),undefined);
      assert.equal(db.prepare("SELECT tactic_id FROM tactic_trade_links WHERE tactic_id=?").get(tactic.id),undefined);
      assert.ok(db.prepare("SELECT id FROM market_journal_notes WHERE id='note-1'").get());
    }
  } finally {db.close();}
});

test("草稿必须有名称，原始描述可留空，启用时须补齐描述",()=>{
  const db=new DatabaseSync(":memory:");
  try {
    assert.throws(()=>saveTactic(db,{status:"草稿"}),/战术名称/);
    const draft=saveTactic(db,{name:"测试战术",status:"草稿"});
    assert.equal(draft.name,"测试战术");
    assert.equal(draft.original,"");
    assert.equal(listTactics(db)[0].id,draft.id);
    assert.throws(()=>saveTactic(db,{...draft,status:"启用"}),/原始描述/);
    const revised=saveTactic(db,{...draft,name:"测试战术",original:"观察市场变化",status:"启用"});
    assert.equal(revised.version,2);
    assert.equal(revised.status,"启用");
  } finally {db.close();}
});
