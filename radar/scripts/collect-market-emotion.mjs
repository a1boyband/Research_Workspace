import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { withEastmoneyBudget } from "../src/lib/server/eastmoney-gateway.mjs";
import { fetchHithinkEmotionPool } from "../src/lib/server/hithink-emotion.mjs";
import { Agent } from "undici";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const paths = { limit_up: ["getTopicZTPool", "fbt:asc"], failed_limit: ["getTopicZBPool", "fbt:asc"], limit_down: ["getTopicDTPool", "fund:asc"] };

export function eligible(row) {
  return /^\d{6}$/.test(String(row?.c || "")) && !/^(4|8|92)/.test(row.c) && !row.isSt && !/\bST\b|\*ST/i.test(String(row.n || ""));
}

export function clock(value) {
  if (!Number.isInteger(value) || value <= 0) return null;
  const digits = String(value).padStart(6, "0");
  return `${digits.slice(0, 2)}:${digits.slice(2, 4)}:${digits.slice(4)}`;
}

async function page(kind, index, ymd) {
  const [path, sort] = paths[kind];
  const url = new URL(`https://push2ex.eastmoney.com/${path}`);
  Object.entries({ ut: "7eea3edcaed734bea9cbfc24409ed989", dpt: "wz.ztzt", Pageindex: String(index), pagesize: "100", sort, date: ymd }).forEach(([key, value]) => url.searchParams.set(key, value));
  try {
      const response = await withEastmoneyBudget(async () => {
        const dispatcher = new Agent();
        try {
          const result = await fetch(url, { signal: AbortSignal.timeout(20000), dispatcher,
            headers: { Referer: "https://quote.eastmoney.com/ztb/" } });
          return new Response(await result.arrayBuffer(), { status: result.status, headers: result.headers });
        } finally { await dispatcher.close(); }
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json();
      const data = payload?.data;
      if (payload?.rc !== 0 || !data || !Array.isArray(data.pool) || !Number.isInteger(data.tc)) throw new Error("响应结构异常");
      if (ymd === today().replaceAll("-", "") && String(data.qdate) !== ymd) throw new Error(`返回交易日 ${data.qdate}，预期 ${ymd}`);
      return data;
    } catch (error) { throw new Error(`${kind} 第 ${index + 1} 页失败：${error?.message}`); }
}

async function pool(kind, ymd) {
  const first = await page(kind, 0, ymd);
  const rows = [...first.pool];
  for (let index = 1; index < Math.ceil(first.tc / 100); index++) rows.push(...(await page(kind, index, ymd)).pool);
  if (rows.length < first.tc) throw new Error(`${kind} 分页不完整：${rows.length}/${first.tc}`);
  return [...new Map(rows.filter(eligible).map(row => [row.c, row])).values()];
}

export async function collect({ dryRun = false, dateValue = today() } = {}) {
  const now = new Date();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue) || dateValue > today()) throw new Error("采集日期无效");
  const date = dateValue;
  const ymd = date.replaceAll("-", "");
  if ([0,6].includes(new Date(`${date}T00:00:00Z`).getUTCDay())) throw new Error("周末不采集");
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
  if (date === today() && time < "15:30") throw new Error("请在北京时间 15:30 后运行");
  const apiKey = process.env.HITHINK_FINANCE_API_KEY?.trim();
  const source = apiKey ? "同花顺 · 涨跌停股池" : "东方财富 · 涨停板行情";
  const kinds = ["limit_up", "failed_limit", "limit_down"];
  const results = [];
  if (apiKey) {
    for (const kind of kinds) results.push((await fetchHithinkEmotionPool(kind, date, { apiKey })).filter(eligible));
  } else {
    results.push(...await Promise.all(kinds.map(kind => pool(kind, ymd))));
  }
  const [ups, failed, downs] = results;
  if (!ups.length && !failed.length && !downs.length) throw new Error("三个股池均为空，未写入零值");
  const chained = ups.filter(row => Number(row.lbc) >= 2);
  const summary = { date, limitUp: ups.length, limitDown: downs.length, failedLimit: failed.length, chained: chained.length, maxStreak: Math.max(0,...ups.map(row => Number(row.lbc) || 0)) || null, collectedAt: now.toISOString(), source };
  if (dryRun) return summary;
  const db = new DatabaseSync(join(root, "data", "radar-v2.db"));
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS market_emotion_days(date TEXT PRIMARY KEY,limit_up INTEGER NOT NULL,limit_down INTEGER NOT NULL,failed_limit INTEGER NOT NULL,chained INTEGER NOT NULL,collected_at TEXT NOT NULL,source TEXT NOT NULL,max_streak INTEGER);
      CREATE TABLE IF NOT EXISTS market_emotion_stocks(date TEXT NOT NULL,code TEXT NOT NULL,name TEXT NOT NULL,status TEXT NOT NULL,streak INTEGER,first_limit_at TEXT,last_limit_at TEXT,reason TEXT,PRIMARY KEY(date,code,status));`);
    if (!db.prepare("PRAGMA table_info(market_emotion_days)").all().some(row => row.name === "max_streak")) db.exec("ALTER TABLE market_emotion_days ADD COLUMN max_streak INTEGER");
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare(`INSERT INTO market_emotion_days(date,limit_up,limit_down,failed_limit,chained,collected_at,source,max_streak) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(date) DO UPDATE SET limit_up=excluded.limit_up,limit_down=excluded.limit_down,failed_limit=excluded.failed_limit,chained=excluded.chained,collected_at=excluded.collected_at,source=excluded.source,max_streak=excluded.max_streak`)
        .run(date, ups.length, downs.length, failed.length, chained.length, now.toISOString(), source, summary.maxStreak);
      db.prepare("DELETE FROM market_emotion_stocks WHERE date=?").run(date);
      const insert = db.prepare("INSERT INTO market_emotion_stocks VALUES(?,?,?,?,?,?,?,?)");
      for (const [status, rows] of [["limit_up", ups], ["failed_limit", failed], ["limit_down", downs]])
        for (const row of rows) insert.run(date, row.c, row.n, status, status === "limit_up" ? (Number(row.lbc) || null) : null, row.firstLimitAt ?? clock(row.fbt), row.lastLimitAt ?? clock(row.lbt), row.reason ?? null);
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  } finally { db.close(); }
  return summary;
}

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === resolve(process.argv[1]).toLowerCase()) {
  const dateValue = process.argv.find(arg => arg.startsWith("--date="))?.slice(7);
  collect({ dryRun: process.argv.includes("--dry-run"), dateValue }).then(result => console.log(JSON.stringify(result, null, 2)), error => { console.error(`采集失败，原数据保留：${error.message}`); process.exitCode = 1; });
}
