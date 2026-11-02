import { test } from "node:test";
import { strict as assert } from "node:assert";
import { DatabaseSync } from "node:sqlite";
import { extractCapitalTransactions } from "../src/lib/v2/capital-transactions";
import { listCapitalEvents } from "../src/lib/v2/capital-flow";
import { syncCapitalSources } from "../src/lib/v2/capital-collector";

const pif = "PIF today announced the acquisition of a 30% stake in Masdar for Building Materials Company (Masdar), a leading local company specializing in the trading and distribution of building materials.";
const cpp = "Acquired six industrial and logistics parks in India, valued at INR 30 billion (C$471 million) through the IndoSpace Core joint venture. Invested US$50 million in Cohere through the second close of its funding round. Cohere is a Canadian technology company focused on artificial intelligence. Committed US$300 million to ArcLight Infrastructure Partners VIII, which will focus on firm power, renewable energy and midstream assets, primarily in North America.";

test("官方句子生成不同状态的唯一交易，不把金额不明事件丢弃", () => {
  const masdar = extractCapitalTransactions("pif-masdar", pif);
  const transactions = extractCapitalTransactions("cpp-q3-f26", cpp);
  assert.deepEqual(masdar.map(x => [x.region, x.industry, x.amount, x.status]), [["沙特阿拉伯", "建筑材料", null, "已出资"]]);
  assert.deepEqual(transactions.map(x => x.status), ["已出资", "已出资", "承诺出资"]);
  assert.equal(transactions[0].amount, null);
  assert.equal(transactions[1].amount, 50_000_000);
  assert.equal(extractCapitalTransactions("cpp-q3-f26", "Committed to a fund in North America").length, 0);
});

test("重复采集同一官方公告只保留一笔投资，承诺不混入已出资", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE technologies(id TEXT PRIMARY KEY)");
  const fetcher = (async (url: string) => new Response(`<html>${url.includes("pif-announces-investment") ? pif : url.includes("Q3-F26-News-Release") ? cpp : "source page"}</html>`, { headers: { "content-type": "text/html" } })) as typeof fetch;
  await syncCapitalSources(db, fetcher);
  await syncCapitalSources(db, fetcher);
  const events = listCapitalEvents(db);
  assert.equal(events.length, 4);
  assert.equal(events.filter(x => x.status === "已出资").length, 3);
  assert.equal(events.filter(x => x.status === "承诺出资").length, 1);
  assert.ok(events.every(x => x.id.startsWith("official:") && x.sourceUrl.startsWith("https://")));
  db.close();
});
