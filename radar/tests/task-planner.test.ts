import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { periodFor, occurrences, mutatePlanner, readPlanner, type Plan } from "../src/lib/v2/task-planner";
test("period ends: Sunday, leap month and year rollover",()=>{
 assert.deepEqual(periodFor("weekly","2026-11-10"),{start:"2026-11-09",end:"2026-11-15",next:"2026-11-16"});
 assert.equal(periodFor("monthly","2024-02-12").end,"2024-02-29");
 assert.equal(periodFor("monthly","2026-12-31").next,"2027-01-01");
});
test("recurring configuration stays a single row across China midnight",()=>{
 const p:Plan={id:"x",title:"周复盘",category:"",kind:"weekly",due:"",created:"2026-11-10"};
 const before=occurrences([p],new Set(),new Date("2026-11-15T15:59:59Z"));
 assert.equal(before[0].overdue,false);
 const after=occurrences([p],new Set(),new Date("2026-11-15T16:00:00Z"));
 assert.equal(after.length,1);assert.equal(after[0].overdue,false);
 const completed=occurrences([p],new Set(["x/2026-11-09"]),new Date("2026-11-15T16:00:00Z"));
 assert.equal(completed.length,1);assert.equal(completed[0].done,false);
});
test("persistent configuration CRUD and no completion tracking",()=>{
 const db=new DatabaseSync(":memory:");db.exec("PRAGMA foreign_keys=ON");
 mutatePlanner(db,{action:"category",name:"研究"});
 mutatePlanner(db,{action:"save",title:"测试",category:"研究",kind:"once",due:"2026-11-10"});
 const id=readPlanner(db).plans[0].id;
 assert.throws(()=>mutatePlanner(db,{action:"complete",id,period:"2026-11-10",done:true}));
 assert.equal(readPlanner(db).items[0].done,false);
 assert.throws(()=>mutatePlanner(db,{action:"save",title:"错误日期",kind:"once",due:"2026-02-30"}));
 mutatePlanner(db,{action:"delete",id});assert.equal(readPlanner(db).items.length,0);db.close();
});
