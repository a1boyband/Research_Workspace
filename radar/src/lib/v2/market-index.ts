export type IndexBar = {date:string;open:number|null;high:number|null;low:number|null;close:number;volume:number|null};
const validDate=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(`${value}T00:00:00Z`))&&new Date(`${value}T00:00:00Z`).toISOString().slice(0,10)===value;
const positive=(value:unknown)=>{const n=Number(value);return Number.isFinite(n)&&n>0?n:null;};
const nonnegative=(value:unknown)=>{if(value===null||value===undefined||value==="")return null;const n=Number(value);return Number.isFinite(n)&&n>=0?n:null;};
export function normalizeIndexBars(rows:unknown):IndexBar[]{
  if(!Array.isArray(rows))return [];
  const bars=new Map<string,IndexBar>();
  for(const raw of rows){if(!raw||typeof raw!=="object")continue;const r=raw as Record<string,unknown>;
    let date=String(r.date??r.trade_date??r.日期??"").trim().replaceAll("/","-");
    if(/^\d{8}$/.test(date))date=`${date.slice(0,4)}-${date.slice(4,6)}-${date.slice(6)}`;
    const close=positive(r.close??r.收盘);if(!validDate(date)||close===null)continue;
    const open=positive(r.open??r.开盘),high=positive(r.high??r.最高),low=positive(r.low??r.最低);
    if(open!==null&&high!==null&&low!==null&&(high<Math.max(open,close)||low>Math.min(open,close)||low>high))throw new Error(`${date} 的开高低收数据不一致`);
    bars.set(date,{date,open,high,low,close,volume:nonnegative(r.volume??r.成交量??r.成交量手)});
  }
  return [...bars.values()].sort((a,b)=>a.date.localeCompare(b.date));
}
export function parseIndexCsv(text:string){
  const lines=text.replace(/^\uFEFF/,"").trim().split(/\r?\n/).filter(Boolean);
  if(lines.length<2)throw new Error("CSV 需要表头和至少一行数据");
  const separator=lines[0].includes("\t")?"\t":",";
  const headers=lines[0].split(separator).map(v=>v.trim().replace(/^"|"$/g,"").toLowerCase());
  const index=(names:string[])=>headers.findIndex(v=>names.includes(v));
  const positions={date:index(["date","trade_date","日期","交易日期"]),close:index(["close","收盘","收盘价"]),open:index(["open","开盘"]),high:index(["high","最高"]),low:index(["low","最低"]),volume:index(["volume","vol","成交量","成交量(手)","成交量（手）"])};
  if(positions.date<0||positions.close<0)throw new Error("CSV 缺少 date/close 或 日期/收盘 列");
  const rows=lines.slice(1).map(line=>{const values=line.split(separator).map(v=>v.trim().replace(/^"|"$/g,""));return Object.fromEntries(Object.entries(positions).filter(([,i])=>i>=0).map(([key,i])=>[key,values[i]]));});
  const bars=normalizeIndexBars(rows);
  if(!bars.length)throw new Error("CSV 中没有有效的日线数据");
  return bars;
}
export function parseTencentIndex(raw:unknown,symbol="sh000001"):IndexBar[]{
  const payload=raw as {code?:number;data?:Record<string,{day?:unknown[]}>};
  const days=payload?.data?.[symbol]?.day;
  if(payload?.code!==0||!Array.isArray(days))throw new Error("腾讯未返回指数日K");
  const rows=days.flatMap(row=>{
    if(!Array.isArray(row)||row.length<5)return [];
    const [date,open,close,high,low,volume]=row;
    return [{date,open,close,high,low,volume}];
  });
  return normalizeIndexBars(rows);
}
