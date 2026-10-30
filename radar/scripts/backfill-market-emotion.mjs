import { collect } from "./collect-market-emotion.mjs";

const start = process.argv.find(arg => arg.startsWith("--start="))?.slice(8);
const end = process.argv.find(arg => arg.startsWith("--end="))?.slice(6);
if (!/^\d{4}-\d{2}-\d{2}$/.test(start || "") || !/^\d{4}-\d{2}-\d{2}$/.test(end || "") || start > end) {
  console.error("用法：node scripts/backfill-market-emotion.mjs --start=YYYY-MM-DD --end=YYYY-MM-DD");
  process.exit(1);
}
const report = { saved: [], unavailable: [], failed: [] };
for (let stamp = Date.parse(`${start}T00:00:00Z`); stamp <= Date.parse(`${end}T00:00:00Z`); stamp += 86400000) {
  const dateValue = new Date(stamp).toISOString().slice(0, 10);
  if ([0, 6].includes(new Date(stamp).getUTCDay())) continue;
  try {
    const result = await collect({ dateValue });
    report.saved.push(result.date);
    console.log(`${result.date}: 涨停 ${result.limitUp} 跌停 ${result.limitDown} 炸板 ${result.failedLimit} 连板 ${result.chained} 最高 ${result.maxStreak ?? "—"}`);
  } catch (error) {
    const group = /三个股池均为空/.test(error.message) ? "unavailable" : "failed";
    report[group].push({ date: dateValue, reason: error.message });
    console.log(`${dateValue}: ${group === "unavailable" ? "无可核实数据" : "失败"} · ${error.message}`);
  }
  await new Promise(resolve => setTimeout(resolve, 300));
}
console.log(JSON.stringify({ saved: report.saved.length, unavailable: report.unavailable.length, failed: report.failed.length, failedDates: report.failed }, null, 2));
if (report.failed.length) process.exitCode = 1;
