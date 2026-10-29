import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { deleteMarketNote, listMarketNotes, saveMarketNote } from "../src/lib/v2/market-journal";

test("行情手记允许同日多条记录并保留编辑历史", () => {
  const db = new DatabaseSync(":memory:");
  const first = saveMarketNote(db,{date:"2026-10-28",kind:"随笔",content:"第一条"});
  saveMarketNote(db,{date:"2026-10-28",kind:"行情异动",cycle:"某产业",content:"第二条"});
  assert.equal(listMarketNotes(db).length,2);
  const edited = saveMarketNote(db,{...first,content:"更新后"});
  assert.equal(edited.createdAt,first.createdAt);
  assert.equal(listMarketNotes(db).find(note=>note.id===first.id)?.content,"更新后");
  deleteMarketNote(db,first.id);
  assert.equal(listMarketNotes(db).length,1);
  assert.throws(()=>saveMarketNote(db,{date:"2026-02-30",content:"错误日期"}));
  db.close();
});

test("买卖手记保存股票、价格和股数，且旧手记表可迁移", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE market_journal_notes(
    id TEXT PRIMARY KEY,date TEXT NOT NULL,kind TEXT NOT NULL,cycle TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',content TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL)`);
  const legacy=saveMarketNote(db,{date:"2026-10-28",kind:"随笔",content:"旧记录"});
  assert.equal(legacy.price,null);
  assert.equal(legacy.shares,null);
  const bought=saveMarketNote(db,{date:"2026-10-29",kind:"买入",cycle:"某股票",title:"买入 某股票 100股",price:12.34,shares:100,content:""});
  assert.equal(bought.price,12.34);
  assert.equal(bought.shares,100);
  assert.deepEqual({...listMarketNotes(db).find(note=>note.id===bought.id)},bought);
  const sold=saveMarketNote(db,{...bought,kind:"卖出",price:13.5,shares:50});
  assert.equal(sold.kind,"卖出");
  assert.equal(sold.price,13.5);
  assert.equal(sold.shares,50);
  assert.equal(saveMarketNote(db,{date:"2026-10-29",kind:"卖出",cycle:"某股票",price:13.5,shares:50}).title,"卖出 某股票 50股");
  assert.throws(()=>saveMarketNote(db,{date:"2026-10-29",kind:"买入",cycle:"某股票",price:0,shares:100}),/价格/);
  assert.throws(()=>saveMarketNote(db,{date:"2026-10-29",kind:"买入",cycle:"某股票",price:100000,shares:100}),/价格/);
  assert.throws(()=>saveMarketNote(db,{date:"2026-10-29",kind:"买入",cycle:"六字股票名称",price:12,shares:100}),/股票名称/);
  assert.equal(saveMarketNote(db,{date:"2026-10-29",kind:"买入",cycle:"600519",price:12,shares:100}).cycle,"600519");
  assert.throws(()=>saveMarketNote(db,{date:"2026-10-29",kind:"卖出",cycle:"某股票",price:12,shares:1.5}),/股数/);
  assert.throws(()=>saveMarketNote(db,{date:"2026-10-29",kind:"买入",price:12,shares:100}),/股票/);
  db.close();
});
