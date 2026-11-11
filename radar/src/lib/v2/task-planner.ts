import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
export type Plan = {id:string;title:string;category:string;kind:"once"|"daily"|"weekly"|"monthly";due:string;created:string};
export type Occurrence = Plan & {period:string;deadline:string;done:boolean;overdue:boolean};
export const chinaDay = (now = new Date()) => new Date(now.getTime()+8*3600000).toISOString().slice(0,10);
const shift = (day:string,n:number) => new Date(Date.parse(day+"T00:00:00Z")+n*86400000).toISOString().slice(0,10);
export function periodFor(kind:Plan["kind"], day:string) {
 if(kind==="daily"||kind==="once") return {start:day,end:day,next:shift(day,1)};
 if(kind==="weekly"){const weekday=new Date(day+"T00:00:00Z").getUTCDay();const start=shift(day,-((weekday+6)%7));return {start,end:shift(start,6),next:shift(start,7)};}
 const start=day.slice(0,7)+"-01";const d=new Date(start+"T00:00:00Z");d.setUTCMonth(d.getUTCMonth()+1);const next=d.toISOString().slice(0,10);return {start,end:shift(next,-1),next};
}
export function occurrences(plans:Plan[], completed:Set<string>, now=new Date()):Occurrence[]{
 void completed;void now;
 return plans.map(p=>({...p,period:p.created,deadline:p.kind==="once"?p.due:"",done:false,overdue:false})).sort((a,b)=>a.title.localeCompare(b.title,"zh-CN"));
}
export function initPlanner(db:DatabaseSync){db.exec(`
 CREATE TABLE IF NOT EXISTS task_plan_categories(name TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS task_plans(id TEXT PRIMARY KEY,title TEXT NOT NULL,category TEXT NOT NULL,kind TEXT NOT NULL,due TEXT NOT NULL,created TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS task_plan_completions(task_id TEXT NOT NULL REFERENCES task_plans(id) ON DELETE CASCADE,period TEXT NOT NULL,PRIMARY KEY(task_id,period));
`);}
export function readPlanner(db:DatabaseSync,now=new Date()){
 initPlanner(db);const plans=db.prepare("SELECT * FROM task_plans").all() as Plan[];
 return {plans,items:occurrences(plans,new Set(),now),categories:db.prepare("SELECT name FROM task_plan_categories ORDER BY name").all().map(r=>String(r.name))};
}
export function mutatePlanner(db:DatabaseSync,input:Record<string,unknown>){
 initPlanner(db);const text=(v:unknown)=>typeof v==="string"?v.trim():"";
 const action=text(input.action),id=text(input.id);
 if(action==="category"){const name=text(input.name);if(!name||name.length>40)throw Error("分类名称须为 1–40 个字");db.prepare("INSERT OR IGNORE INTO task_plan_categories VALUES (?)").run(name);return;}
 if(action==="save"){
 const title=text(input.title),category=text(input.category),kind=text(input.kind),due=text(input.due);
 if(!title||title.length>120)throw Error("任务名称须为 1–120 个字");
 if(!["once","daily","weekly","monthly"].includes(kind))throw Error("请选择任务类型");
 if(category&&!db.prepare("SELECT name FROM task_plan_categories WHERE name=?").get(category))throw Error("分类不存在");
 if(kind==="once"&&(!/^\d{4}-\d{2}-\d{2}$/.test(due)||!Number.isFinite(Date.parse(due))||new Date(due).toISOString().slice(0,10)!==due))throw Error("请选择有效截止日期");
 if(id){const old=db.prepare("SELECT * FROM task_plans WHERE id=?").get(id);if(!old)throw Error("任务不存在");
 if(old.kind!==kind||old.due!==(kind==="once"?due:""))throw Error("修改类型或截止日期请新建任务，以保留历史记录");
 db.prepare("UPDATE task_plans SET title=?,category=? WHERE id=?").run(title,category,id);
 }else db.prepare("INSERT INTO task_plans VALUES (?,?,?,?,?,?)").run(randomUUID(),title,category,kind,kind==="once"?due:"",chinaDay());
 return;
 }
 if(!db.prepare("SELECT id FROM task_plans WHERE id=?").get(id))throw Error("任务不存在");
 if(action==="delete"){db.prepare("DELETE FROM task_plans WHERE id=?").run(id);return;}
 throw Error("操作无效");
}
