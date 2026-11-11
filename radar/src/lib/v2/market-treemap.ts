export type HeatPeriod = "day" | "week" | "month" | "quarter" | "year";
export type HeatMetric = "change" | "flow";
/** Collapse level-II/III labels only when EastMoney returns identical market data. */
export function dedupeEquivalentSectors<T extends {name:string;change:number|null;netFlow:number|null;turnover:number|null;marketCap:number|null;floatCap:number|null}>(items:T[]):T[]{
  const groups=new Map<string,T[]>();
  for(const item of items){const base=item.name.replace(/[ⅠⅡⅢ]$/u,"");groups.set(base,[...(groups.get(base)||[]),item]);}
  const fields=["change","netFlow","turnover","marketCap","floatCap"] as const;
  const keep=new Set<T>();
  for(const group of groups.values()){
    const ordered=[...group].sort((a,b)=>a.name.localeCompare(b.name,"zh-CN"));
    for(const item of ordered){
      const duplicate=[...keep].some(other=>other.name.replace(/[ⅠⅡⅢ]$/u,"")===item.name.replace(/[ⅠⅡⅢ]$/u,"") &&
        fields.every(field=>other[field]===item[field]));
      if(!duplicate)keep.add(item);
    }
  }
  return items.filter(item=>keep.has(item));
}
export function rankHeatmapSides<T>(items: T[], value: (item: T) => number | null, count: number): T[] {
  const usable = items.filter((item) => value(item) !== null);
  const gain = usable.filter((item) => value(item)! > 0).sort((a,b) => value(b)! - value(a)!).slice(0,count);
  const loss = usable.filter((item) => value(item)! < 0).sort((a,b) => value(a)! - value(b)!).slice(0,count);
  return [...gain,...loss];
}
export function periodStart(period: HeatPeriod, date: string) {
  const year = date.slice(0,4), month = Number(date.slice(5,7));
  if (period === "day") return date;
  if (period === "year") return `${year}-01-01`;
  if (period === "quarter") return `${year}-${String(Math.floor((month-1)/3)*3+1).padStart(2,"0")}-01`;
  if (period === "month") return `${year}-${String(month).padStart(2,"0")}-01`;
  const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7); return d.toISOString().slice(0,10);
}
export function aggregateHistory(prices: string[], flows: string[], start: string, end: string) {
  const parsed = prices.map(x=>x.split(",")).filter(x=>x[0]<=end&&Number(x[2])>0);
  const inPeriod = parsed.filter(x=>x[0]>=start);
  const baseline = Number(parsed.filter(x=>x[0]<start).at(-1)?.[2] || inPeriod[0]?.[1]);
  const change = inPeriod.length && baseline>0 ? (Number(inPeriod.at(-1)![2])/baseline-1)*100 : null;
  const values = flows.map(x=>x.split(",")).filter(x=>x[0]>=start&&x[0]<=end&&x[1]?.trim()!==""&&x[1]!==undefined&&Number.isFinite(Number(x[1])));
  return {change, netFlow:values.length?values.reduce((s,x)=>s+Number(x[1]),0):null};
}
