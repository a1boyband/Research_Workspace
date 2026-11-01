import { test } from "node:test";
import { strict as assert } from "node:assert";
import { DatabaseSync } from "node:sqlite";
import { listCapitalEvents, saveCapitalEvent } from "../src/lib/v2/capital-flow";

test("资本事件保留原始口径、四种时间和来源",()=>{
  const db=new DatabaseSync(":memory:");
  db.exec("CREATE TABLE technologies(id TEXT PRIMARY KEY)");
  const id=saveCapitalEvent(db,{fund:"示例基金",status:"承诺出资",amount:250,currency:"usd",industry:"人工智能",eventDate:"2026-01-01",reportDate:"2025-12-31",disclosedDate:"2026-01-05",sourceUrl:"https://example.org/report",sourceTitle:"官方公告"});
  const event=listCapitalEvents(db).find(x=>x.id===id);
  assert.equal(event?.status,"承诺出资");
  assert.equal(event?.amount,250);
  assert.equal(event?.currency,"USD");
  assert.equal(event?.eventDate,"2026-01-01");
  assert.equal(event?.reportDate,"2025-12-31");
  assert.equal(event?.disclosedDate,"2026-01-05");
  assert.ok(event?.collectedDate);
  assert.equal(event?.sourceUrl,"https://example.org/report");
  assert.throws(()=>saveCapitalEvent(db,{fund:"无来源",status:"已出资",disclosedDate:"2026-01-05"}),/来源链接/);
  db.close();
});
