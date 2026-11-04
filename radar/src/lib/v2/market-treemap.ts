export type HeatPeriod = "day" | "week" | "month" | "quarter" | "year";
export type HeatMetric = "change" | "inflow" | "outflow";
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
  const values = flows.map(x=>x.split(",")).filter(x=>x[0]>=start&&x[0]<=end&&Number.isFinite(Number(x[1])));
  return {change, netFlow:values.length?values.reduce((s,x)=>s+Number(x[1]),0):null};
}
