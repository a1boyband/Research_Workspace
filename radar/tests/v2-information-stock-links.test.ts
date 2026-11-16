import test from "node:test";
import assert from "node:assert/strict";
import { addEvidence, createDomain, createTechnology, openStore, snapshot } from "../src/lib/v2/store";
import { mergedInformation } from "../src/app/information-center";

test("information library displays exchange stock names only for cited articles", () => {
  const db = openStore(":memory:");
  const technologyId = createTechnology(db, { domainId: createDomain(db, "物理AI"), name: "具身智能" });
  addEvidence(db, { technologyId, title: "雷赛智能产品进展", url: "https://example.com/stock" });
  addEvidence(db, { technologyId, title: "行业观点", url: "https://example.com/industry" });
  addEvidence(db, { technologyId, title: "雷赛智能公告", url: "https://example.com/announcement" });
  db.prepare(`INSERT INTO stock_profiles(id,technology_id,ticker,company_name,quadrant,x,y,factors_json,source_urls_json,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run("profile-1", technologyId, "002979", "深圳市雷赛智能控制股份有限公司", "核心赢家", 75, 75, "{}", '["https://example.com/stock","https://example.com/industry"]', "2026-11-16");
  db.prepare("INSERT INTO stock_quotes(ticker,payload_json,fetched_at) VALUES(?,?,?)")
    .run("002979", JSON.stringify({ ticker: "002979", name: "雷赛智能" }), "2026-11-16");
  const rows = mergedInformation(snapshot(db));
  assert.deepEqual(rows.find((row) => row.url.endsWith("/stock"))?.stockNames, ["雷赛智能"]);
  assert.deepEqual(rows.find((row) => row.url.endsWith("/announcement"))?.stockNames, ["雷赛智能"]);
  assert.deepEqual(rows.find((row) => row.url.endsWith("/industry"))?.stockNames, []);
  db.close();
});

test("full A-share catalog links explicit names but skips industry and website homonyms", () => {
  const db = openStore(":memory:");
  const technologyId = createTechnology(db, { domainId: createDomain(db, "物理AI"), name: "机器人产业" });
  db.prepare("INSERT INTO a_share_name_catalog(code,name,updated_at) VALUES(?,?,?)").run("688559", "海目星", "2026-11-16");
  db.prepare("INSERT INTO a_share_name_catalog(code,name,updated_at) VALUES(?,?,?)").run("300024", "机器人", "2026-11-16");
  db.prepare("INSERT INTO a_share_name_catalog(code,name,updated_at) VALUES(?,?,?)").run("300059", "东方财富", "2026-11-16");
  db.prepare("INSERT INTO a_share_name_catalog(code,name,updated_at) VALUES(?,?,?)").run("000725", "京东方Ａ", "2026-11-16");
  addEvidence(db, { technologyId, title: "海目星：产品进展", url: "https://example.com/hmx" });
  addEvidence(db, { technologyId, title: "京东方披露玻璃基板投资", url: "https://example.com/boe" });
  addEvidence(db, { technologyId, title: "机器人行业观察 _ 东方财富网", url: "https://example.com/sector" });
  const rows = mergedInformation(snapshot(db));
  assert.deepEqual(rows.find((row) => row.url.endsWith("/hmx"))?.stockNames, ["海目星"]);
  assert.deepEqual(rows.find((row) => row.url.endsWith("/boe"))?.stockNames, ["京东方Ａ"]);
  assert.deepEqual(rows.find((row) => row.url.endsWith("/sector"))?.stockNames, []);
  db.close();
});
