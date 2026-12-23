import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

export const MX_URL='https://ai-saas.eastmoney.com/proxy/b/mcp/tool/searchData';
const root=()=>process.env.RADAR_MX_GATE_DIR||join(process.cwd(),'data','miaoxiang-gateway');
const pending=new Map();
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// Conservative local policy, not a published provider quota. Shared across processes.
export async function mxPost(query,selectType) {
  if(!process.env.EM_API_KEY)throw new Error('请配置服务端 EM_API_KEY');
  const dir=root();await mkdir(dir,{recursive:true});
  let handle;
  while(!handle){try{handle=await open(join(dir,'request.lock'),'wx');await handle.writeFile(String(process.pid));}catch(e){
    if(e.code!=='EEXIST')throw e;
    try{const pid=Number(await readFile(join(dir,'request.lock'),'utf8'));if(pid>0){try{process.kill(pid,0);}catch(cause){if(cause.code==='ESRCH')await rm(join(dir,'request.lock'),{force:true});}}}catch(cause){if(cause.code!=='ENOENT')throw cause;}
    await sleep(100);
  }}
  try {
    for(let attempt=0;attempt<3;attempt++){
      let state={};try{state=JSON.parse(await readFile(join(dir,'state.json'),'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
      const configured=Number(process.env.RADAR_MX_INTERVAL_MS??4000);
      const interval=Number.isFinite(configured)?Math.max(1000,configured):4000;
      await sleep(Math.max(0,(state.nextAt||0)-Date.now()));
      await writeFile(join(dir,'state.json'),JSON.stringify({nextAt:Date.now()+interval}));
      const response=await fetch(selectType?'https://ai-saas.eastmoney.com/proxy/b/mcp/tool/selectSecurity':MX_URL,{method:'POST',redirect:'error',signal:AbortSignal.timeout(120000),headers:{'Content-Type':'application/json',em_api_key:process.env.EM_API_KEY},body:JSON.stringify({query,...(selectType?{selectType}:{}),toolContext:{callId:`call_${randomUUID()}`,userInfo:{userId:'user_radar'}}})});
      if([429,502,503,504].includes(response.status)){
        const retry=response.headers.get('retry-after');
        const seconds=retry!==null?Number(retry):NaN;
        const retryMs=Number.isFinite(seconds)?seconds*1000:Math.max(0,Date.parse(retry||'')-Date.now())||0;
        await writeFile(join(dir,'state.json'),JSON.stringify({nextAt:Date.now()+Math.max(interval,retryMs,2**attempt*2000)}));
        await response.body?.cancel();
        if(attempt===2)throw new Error(`妙想 API HTTP ${response.status}，已暂停重试`);
        continue;
      }
      if(!response.ok)throw new Error(`妙想 API HTTP ${response.status}`);
      return await response.json();
    }
  } finally {await handle.close();await rm(join(dir,'request.lock'),{force:true});}
}

export function mxTables(body){
  if(body.status!==undefined&&body.status!==0||body.code!==undefined&&![0,200].includes(body.code))throw new Error('妙想 API 业务请求失败');
  if(body.data?.tableTruncated||body.data?.searchDataResultDTO?.extraInfo?.entityTruncate||/截断|数据量.*上限|精简后的部分/.test(body.data?.message||''))throw new Error('妙想返回截断数据，需要缩小查询范围');
  const tables=body.data?.searchDataResultDTO?.dataTableDTOList||body.data?.dataTableDTOList||body.dataTableDTOList;
  if(!Array.isArray(tables)||!tables.length)throw new Error('妙想未返回结构化数据');
  return tables;
}
export function mxRows(tables,code){
  const rows=new Map();
  for(const dto of tables){
    if(dto.code!==code)continue;
    if(dto.indicatorLimited)throw new Error('妙想指标权限不足');
    const raw=dto.rawTable;
    if(!raw||!Array.isArray(raw.headName))continue;
    raw.headName.forEach((head,i)=>{
      const date=String(head).slice(0,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return;
      const row=rows.get(date)||{date,name:String(dto.entityName||'').split('(')[0]};
      for(const [key,label] of Object.entries(dto.nameMap||{})){
        if(!Array.isArray(raw[key]))continue;
        const value=raw[key][i];
        row[String(label)]=value===null||value===undefined||String(value).trim()===''||!Number.isFinite(Number(value))?null:Number(value);
      }
      rows.set(date,row);
    });
  }
  if(!rows.size)throw new Error(`妙想返回代码与请求 ${code} 不匹配或缺少日期`);
  return [...rows.values()].sort((a,b)=>a.date.localeCompare(b.date));
}
export async function mxQuery(query,code){
  const key=JSON.stringify([query,code]);
  if(!pending.has(key)){
    const task=mxPost(query).then(mxTables).then(tables=>mxRows(tables,code));pending.set(key,task);
    void task.finally(()=>pending.delete(key)).catch(()=>{});
  }
  return pending.get(key);
}
const day=value=>/^\d{8}$/.test(value||'')?value.replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3'):null;
const currentDay=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export function mxIdentity(secid){
  if(/^90\.BK\d{4}$/.test(secid))return {code:secid,entity:secid};
  if(!/^[01]\.\d{6}$/.test(secid))throw new Error('妙想请求代码无效');
  const [market,ticker]=secid.split('.');return {code:ticker+(market==='1'?'.SH':'.SZ'),entity:ticker+(market==='1'?'.SH':'.SZ')};
}
/** Translate the project's internal legacy request descriptors; no push2 network call. */
export async function mxMarketResponse(value){
  const u=new URL(value),q=u.searchParams;
  const identity=mxIdentity(q.get('secid')||'');
  const {code,entity}=identity;
  if(u.pathname==='/api/qt/stock/get'){
    const rows=await mxQuery(`${entity}最新价、昨收价、涨跌幅、总市值、市盈率PE(TTM)、市净率`,code);
    const r=rows.at(-1);const scaled=(name,n=1)=>r[name]==null?null:r[name]*n;
    if(!(r['最新价']>0))throw new Error('妙想缺少最新价');
    return Response.json({rc:0,data:{f57:code.split('.')[0],f58:r.name,f43:scaled('最新价',100),f60:scaled('昨收价',100),f116:scaled('总市值'),f162:scaled('市盈率PE(TTM)',100),f167:scaled('市净率',100),f170:scaled('涨跌幅',100),f124:Date.parse(r.date+'T15:00:00+08:00')/1000}});
  }
  const flow=u.pathname==='/api/qt/stock/fflow/daykline/get'||u.pathname==='/api/qt/stock/fflow/kline/get';
  if(u.pathname!=='/api/qt/stock/kline/get'&&!flow)throw new Error('此行情类型尚无经过验证的妙想映射');
  const end=day(q.get('end'))&&day(q.get('end'))<currentDay()?day(q.get('end')):currentDay();
  const begin=day(q.get('beg'))||new Date(Date.parse(end+'T00:00:00Z')-365*86400000).toISOString().slice(0,10);
  const rows=[];
  // Small explicit date windows avoid provider truncation and its three-year history cap.
  let cursor=begin;
  while(cursor<=end){
    const last=new Date(Math.min(Date.parse(end+'T00:00:00Z'),Date.parse(cursor+'T00:00:00Z')+89*86400000)).toISOString().slice(0,10);
    const adjust=q.get('fqt')==='1'?'前复权':'不复权';
    const result=await mxQuery(`${entity}从${cursor}至${last}每日${flow?'主力净流入资金':`${adjust}开盘价、收盘价、最高价、最低价、成交量、成交额`}`,code);
    rows.push(...result.filter(r=>r.date>=cursor&&r.date<=last));
    cursor=new Date(Date.parse(last+'T00:00:00Z')+86400000).toISOString().slice(0,10);
  }
  if(!rows.length)throw new Error('妙想所选期间无可验证行情');
  const val=(r,key)=>r[key]??'';
  for(const r of rows)if(flow?r['主力净流入资金']==null:!(r['收盘价']>0))throw new Error('妙想缺少必需行情指标');
  const klines=rows.map(r=>flow?[r.date,val(r,'主力净流入资金')].join(','):[r.date,val(r,'开盘价'),val(r,'收盘价'),val(r,'最高价'),val(r,'最低价'),r['成交量']==null?'':r['成交量']/100,val(r,'成交额')].join(','));
  return Response.json({rc:0,data:{code:code.startsWith('90.')?code.slice(3):code.split('.')[0],name:rows.at(-1).name,klines}});
}
