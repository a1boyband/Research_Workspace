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
test('指数日线经妙想POST获取，正确转换股/手且不泄露密钥',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'radar-mx-'));const fetcher=globalThis.fetch;
 const savedKey=process.env.EM_API_KEY,savedDir=process.env.RADAR_MX_GATE_DIR;
 process.env.EM_API_KEY='test-only-key';process.env.RADAR_MX_GATE_DIR=dir;
 try{
  let calls=0;
  globalThis.fetch=async(input,init)=>{
   calls++;
   assert.equal(String(input),'https://ai-saas.eastmoney.com/proxy/b/mcp/tool/searchData');
   assert.equal(init?.method,'POST');assert.equal(new Headers(init?.headers).get('em_api_key'),'test-only-key');
   assert.ok(!String(init?.body).includes('test-only-key'));
   return Response.json({status:0,code:200,data:{searchDataResultDTO:{dataTableDTOList:[dto]}}});
  };
  const { directFetch }=await import('../src/lib/server/direct-fetch');
  const [response,duplicate]=await Promise.all([0,1].map(()=>directFetch('https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=1.000001&beg=20261209&end=20261210&fqt=0')));
  assert.equal(calls,1,'相同请求合并，且没有访问旧push2接口');
  assert.equal(duplicate.status,200);
  const body=await response.json();
  assert.equal(body.data.code,'000001');
  assert.equal(body.data.klines[1].split(',')[5],'473409966');
  assert.equal(body.data.klines[1].split(',')[2],'3652.7078');
 }finally{
  globalThis.fetch=fetcher;
  if(savedKey===undefined)delete process.env.EM_API_KEY;else process.env.EM_API_KEY=savedKey;
  if(savedDir===undefined)delete process.env.RADAR_MX_GATE_DIR;else process.env.RADAR_MX_GATE_DIR=savedDir;
  rmSync(dir,{recursive:true,force:true});
 }
});
