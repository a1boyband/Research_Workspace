import { resolve } from "node:path";
import { openStore } from "../src/lib/v2/store";
import { directFetch } from "../src/lib/server/direct-fetch";

type Stock = { f12?: string; f14?: string };
const pageSize = 100;
const urlFor = (page: number) => {
  const url = new URL("https://push2.eastmoney.com/api/qt/clist/get");
  for (const [key, value] of Object.entries({
    pn: String(page), pz: String(pageSize), po: "1", np: "1", fltt: "2", invt: "2", fid: "f20",
    fs: "m:1+t:2,m:0+t:6,m:0+t:80,m:1+t:23", fields: "f12,f14",
  })) url.searchParams.set(key, value);
  return url.toString();
};
async function load(page: number): Promise<{ total: number; rows: Stock[] }> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await directFetch(urlFor(page), { signal: AbortSignal.timeout(15_000), redirect: "error", cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      if (text.length > 500_000) throw new Error("响应过大");
      const body = JSON.parse(text) as { rc?: number; data?: { total?: number; diff?: Stock[] } };
      if (body.rc !== 0 || !Array.isArray(body.data?.diff) || !Number.isFinite(body.data?.total)) throw new Error("格式无效");
      return { total: Number(body.data!.total), rows: body.data!.diff! };
    } catch (error) {
      if (attempt === 3) {
        const cause = error instanceof Error && error.cause instanceof Error ? `；${error.cause.message}` : "";
        throw new Error(`股票目录第 ${page} 页获取失败：${error instanceof Error ? error.message : String(error)}${cause}`);
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 500));
    }
  }
  throw new Error(`股票目录第 ${page} 页获取失败`);
}

async function main() {
  const first = await load(1);
  const pages = Math.ceil(first.total / pageSize);
  if (pages < 1 || pages > 80) throw new Error(`股票目录总量异常：${first.total}`);
  const results = [first];
  let next = 2;
  await Promise.all(Array.from({ length: 2 }, async () => {
    while (next <= pages) results.push(await load(next++));
  }));
  const stocks = new Map<string, string>();
  for (const result of results) for (const row of result.rows) {
    const code = String(row.f12 || "");
    const name = String(row.f14 || "").trim();
    if (/^(?:00|30|60|68)\d{4}$/u.test(code) && name) stocks.set(code, name);
  }
  if (results.length !== pages || stocks.size < first.total * 0.9)
    throw new Error(`股票目录不完整：${results.length}/${pages} 页，${stocks.size}/${first.total} 只`);
  const db = openStore(process.env.RADAR_V2_DB_PATH || resolve("data/radar-v2.db"));
  const previous = (db.prepare("SELECT count(*) n FROM a_share_name_catalog").get() as { n: number }).n;
  const now = new Date().toISOString();
  db.exec("BEGIN IMMEDIATE");
  try {
    const insert = db.prepare(`INSERT INTO a_share_name_catalog(code,name,updated_at) VALUES(?,?,?)
      ON CONFLICT(code) DO UPDATE SET name=excluded.name,updated_at=excluded.updated_at`);
    for (const [code, name] of stocks) insert.run(code, name, now);
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
  console.log(JSON.stringify({ sourceTotal: first.total, pages, saved: stocks.size, previous, updatedAt: now }));
  db.close();
}

main().catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
