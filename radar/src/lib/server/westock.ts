import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const completed = new Map<string, { until: number; value: unknown }>();
const shared = globalThis as typeof globalThis & { radarWestock?: { tail: Promise<unknown>; last: number; pending: Map<string, Promise<unknown>> } };
const state = shared.radarWestock ??= { tail: Promise.resolve(), last: 0, pending: new Map() };
export const westockEnabled = () => true;
export const westockCode = (secid: string) => /^90\.pt[0-9A-Z]{8}$/.test(secid) ? secid.slice(3) : /^[01]\.\d{6}$/.test(secid) ? `${secid.startsWith("1.") ? "sh" : "sz"}${secid.slice(2)}` : null;

/** v0.0.4 exposes machine-readable JSON, including errors, through --json. */
async function query(args: string[]): Promise<unknown> {
  const key = JSON.stringify(args);
  const cached = completed.get(key);
  if (cached && cached.until > Date.now()) return cached.value;
  const existing = state.pending.get(key);
  if (existing) return existing;
  const task = state.tail.catch(() => {}).then(async () => {
    await new Promise(resolve => setTimeout(resolve, Math.max(0, 1000 - (Date.now() - state.last))));
    state.last = Date.now();
    const local = join(process.cwd(), "data", "westock");
    for(let attempt=0;attempt<3;attempt++){
    try {
      const { stdout } = await run(process.env.RADAR_WESTOCK_BIN || join(local, "bin", process.platform === "win32" ? "westock.exe" : "westock"), [...args, "--json"], {
        env: { ...process.env, WESTOCK_HOME: process.env.RADAR_WESTOCK_HOME || join(local, "home"), WESTOCK_NO_AUTO_UPGRADE: "1" },
        windowsHide: true, timeout: 45_000, maxBuffer: 8 * 1024 * 1024,
      });
      const payload = JSON.parse(stdout);
      if (payload?.error || payload?.success === false) throw new Error("业务失败");
      const ttl = args[0] === "universe" ? 86400000 : 60000;
      if (completed.size >= 600) completed.delete(completed.keys().next().value!);
      completed.set(key, { until: Date.now() + ttl, value: payload });
      return payload;
    } catch {
      // CLI transport errors can contain the authorization token in a URL.
      if(attempt<2){await new Promise(resolve=>setTimeout(resolve,2000*(attempt+1)));continue;}
      throw new Error("腾讯自选股请求失败（已重试 2 次），请检查本地授权和网络连接");
    }
    }
  });
  state.tail = task;
  state.pending.set(key, task);
  void task.finally(() => state.pending.delete(key)).catch(() => {});
  return task;
}

type Row = Record<string, unknown>;
function rows(value: unknown): Row[] {
  if (!Array.isArray(value) || value.some(row => !row || typeof row !== "object" || Array.isArray(row))) throw new Error("腾讯返回的数据格式无效");
  return value as Row[];
}
const numeric = (x: unknown): number | null => x == null || String(x).trim() === "" || !Number.isFinite(Number(x)) ? null : Number(x);
const validDate = (x: unknown): x is string => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x);
export function westockPriceRows(value: unknown, start: string, end: string) {
  return rows(value).map(row => {
    const { date } = row;
    const close = numeric(row.last);
    if (!validDate(date) || date < start || date > end || close === null || close <= 0) throw new Error("腾讯日线日期或价格无效");
    return [date, numeric(row.open), close, numeric(row.high), numeric(row.low), numeric(row.volume), numeric(row.amount)].join(",");
  });
}
export function westockFlowRows(value: unknown, code: string, start: string, end: string) {
  return rows(value).map(row => {
    const date = row.date ?? row.EndDate;
    const flow = numeric(row.MainNetFlow);
    if (row.code !== code || !validDate(date) || date < start || date > end || (row.MainNetFlow != null && String(row.MainNetFlow).trim() !== "" && flow === null)) throw new Error("腾讯资金数据代码、日期或净额无效");
    return `${date},${flow ?? ""}`;
  });
}
export async function westockPrices(code: string, start: string, end: string, adjustment: "nofq"|"qfq" = "nofq") {
  return westockPriceRows(await query(["kline", code, "--period", "day", "--start", start, "--end", end, "--limit", "600", "--fq", adjustment]), start, end);
}
export async function westockUniverse() {
  const data=rows(await query(["universe","--market","hs","--type","stock","--limit","10000"]));
  const codes=[...new Set(data.map(row=>String(row.code)).filter(code=>/^(sh|sz)\d{6}$/.test(code)))];
  if(codes.length<1000||data.length>=10000)throw new Error("腾讯沪深证券目录不完整");
  return codes;
}
export async function westockFlows(code: string, start: string, end: string, today: string) {
  // The CLI treats a range ending today as a current snapshot. Request the historical interval separately.
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const historyEnd = end < today ? end : yesterday;
  const history = start <= historyEnd ? westockFlowRows(await query(["capital", "flow", code, "--start", start, "--end", historyEnd]), code, start, historyEnd) : [];
  if (end !== today) return history;
  const current = rows(await query(["capital", "flow", code, "--date", today])).filter(row => (row.date ?? row.EndDate) === today);
  return [...history, ...westockFlowRows(current, code, today, today)];
}
export async function westockMarketOverview() {
  const value = await query(["market-overview"]) as Row;
  if (!validDate(value.date) || ["upCount", "downCount", "flatCount", "limitUpCount", "limitDownCount"].some(key => !Number.isInteger(value[key]) || Number(value[key]) < 0)) throw new Error("腾讯市场宽度数据格式无效");
  return { date: value.date, upCount: Number(value.upCount), downCount: Number(value.downCount), flatCount: Number(value.flatCount), limitUpCount: Number(value.limitUpCount), limitDownCount: Number(value.limitDownCount) };
}
export async function westockSectorRanking(kind: "industry" | "concept") {
  const value = await query(["sector", "ranking", "--kind", kind, "--limit", "0"]) as { sections?: { key: string; rows: unknown }[] };
  const section = value.sections?.find(item => item.key === kind);
  return rows(section?.rows).map(row => {
    if (typeof row.code !== "string" || !/^pt[0-9A-Z]{8}$/.test(row.code) || typeof row.name !== "string") throw new Error("腾讯板块代码无效");
    const yuan = (x: unknown) => { const n = numeric(x); return n === null ? null : n * 10000; };
    return { code: row.code, name: row.name, change: numeric(row.changePct), netFlow: yuan(row.mainNetInflow), turnover: yuan(row.turnover) };
  });
}
export async function westockSectorConstituents(code: string) {
  if (!/^pt[0-9A-Z]{8}$/.test(code)) throw new Error("腾讯板块代码无效");
  return rows(await query(["sector", "constituent", code, "--limit", "0"])).filter(row => typeof row.code === "string" && /^(sh|sz)\d{6}$/.test(row.code) && typeof row.name === "string").map(row => ({ code: String(row.code), name: String(row.name) }));
}
export async function westockStockSnapshot(codes: string[], date: string) {
  const result = new Map<string, number>();
  const unique = [...new Set(codes)];
  if (!unique.every(code => /^(sh|sz)\d{6}$/.test(code))) throw new Error("腾讯个股代码无效");
  for (let offset=0;offset<unique.length;offset+=50) {
    const batch=unique.slice(offset,offset+50);
    const payload=await query(["capital","flow",batch.join(","),"--date",date]);
    const received=Array.isArray(payload)?rows(payload):rows((payload as {data?:unknown})?.data).flatMap(group=>{
      const nested=group.data as {code?:unknown;data?:unknown}|undefined;
      return nested?.data?rows(nested.data):[];
    });
    for(const row of received){
      const symbol=String(row.code??"");
      const value=numeric(row.MainNetFlow);
      if(batch.includes(symbol)&&(row.date??row.EndDate)===date&&value!==null)result.set(symbol,value);
    }
  }
  if(unique.length&&!result.size)throw new Error("腾讯个股资金快照未返回匹配日期的数据");
  return result;
}
