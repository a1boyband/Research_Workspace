import assert from "node:assert/strict";
import test from "node:test";
import { directFetch } from "../src/lib/server/direct-fetch";
test("停用的东方财富接口不会发送网络请求",async(t)=>{
 let calls=0;t.mock.method(globalThis,"fetch",async()=>{calls++;return Response.json({});});
 for(const host of ["push2.eastmoney.com","push2his.eastmoney.com","82.push2.eastmoney.com","ai-saas.eastmoney.com"])
   await assert.rejects(directFetch(`https://${host}/api/test`),/已停用/);
 assert.equal(calls,0);
});
