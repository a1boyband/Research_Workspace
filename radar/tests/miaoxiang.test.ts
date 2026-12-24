import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mxRows, mxTables, mxMarketResponse } from '../src/lib/server/miaoxiang.mjs';

const dto={code:'000001.SH',entityName:'上证指数(000001.SH)(指数)',rawTable:{headName:['2026-12-10','2026-12-09'],a:['3652.7078','3635.0712'],b:['47340996600','43469790100'],c:['3646.8296','3630.0718'],d:['3679.2742','3644.2397'],e:['3628.1953','3613.7164']},nameMap:{a:'收盘价',b:'成交量',c:'开盘价',d:'最高价',e:'最低价'}};
test('妙想保留原始精度并按日期排序，拒绝错误实体和截断数据',()=>{
 const rows=mxRows([dto],'000001.SH');
 assert.equal(rows[0].date,'2026-12-09');assert.equal(rows[1]['收盘价'],3652.7078);
 assert.throws(()=>mxRows([dto],'600519.SH'),/不匹配/);
 assert.throws(()=>mxTables({status:0,data:{tableTruncated:true}}),/截断/);
 assert.throws(()=>mxTables({status:1,code:403}),/业务请求失败/);
});
test('配置旧密钥也不能重新启用东方财富请求',async(t)=>{
 const previous=process.env.EM_API_KEY;process.env.EM_API_KEY='test-only-key';
 let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;return Response.json({});});
 try{const {directFetch}=await import('../src/lib/server/direct-fetch');
 await assert.rejects(directFetch('https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=1.000001'),/已停用/);
 assert.equal(calls,0);
 }finally{if(previous===undefined)delete process.env.EM_API_KEY;else process.env.EM_API_KEY=previous;}
});
