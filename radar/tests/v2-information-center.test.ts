import test from "node:test";
import assert from "node:assert/strict";
import {
  openStore,
  createDomain,
  createTechnology,
  addEvidence,
  deleteTechnology,
  snapshot,
} from "../src/lib/v2/store";
import {
  saveManualInformationUrl,
  deleteManualInformationUrl,
  publicInformationUrl,
} from "../src/lib/v2/manual-information";
import { mergedInformation } from "../src/app/information-center";
import { recordRsshubCandidate, saveRoute, deleteRoute } from "../src/lib/v2/rsshub";
import { eventDisplayTitle, informationSourceType, INFORMATION_SOURCE_TYPES } from "../src/lib/v2/information-display";

test("information types have exactly three display filters and event prefixes are presentation-only", () => {
  assert.deepEqual(INFORMATION_SOURCE_TYPES, ["AI搜索", "RSS", "用户录入URL"]);
  assert.equal(informationSourceType("responses_web_search"), "AI搜索");
  assert.equal(informationSourceType("legacy_article"), "RSS");
  assert.equal(informationSourceType("legacy_manual_url"), "用户录入URL");
  assert.equal(eventDisplayTitle("关键催化：客户认证结果"), "客户认证结果");
  assert.equal(eventDisplayTitle("反向证据待核验：项目延期"), "项目延期");
});

test("legacy important information merges with V2 evidence for active industries", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "AI");
  const technologyId = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
  createTechnology(db, { domainId, name: "HBM" });
  addEvidence(db, {
    technologyId,
    title: "新标题",
    url: "https://example.com/shared",
  });
  db.prepare(
    `INSERT INTO legacy_information(id,technology_id,technology_name,domain_name,title,url,published_at,source_type,publisher,summary,relevance,stage_impact,is_key,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    "old-1",
    technologyId,
    "玻璃基板/TGV",
    "半导体",
    "旧标题",
    "https://example.com/shared",
    "2026-10-15",
    "公告",
    "发布方",
    "旧摘要",
    88,
    "送样",
    1,
    "2026-10-15",
  );
  db.prepare(
    `INSERT INTO legacy_information(id,technology_id,technology_name,domain_name,title,url,published_at,source_type,publisher,summary,relevance,stage_impact,is_key,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    "old-2",
    null,
    "HBM",
    "半导体",
    "历史资料",
    "https://example.com/hbm",
    "2026-10-14",
    "报告",
    "机构",
    "历史摘要",
    60,
    "量产",
    1,
    "2026-10-14",
  );
  const merged = mergedInformation(snapshot(db));
  assert.equal(merged.length, 2);
  assert.equal(
    merged.find((row) => row.technologyName === "玻璃基板/TGV")?.relevance,
    88,
  );
  assert.equal(
    merged.find((row) => row.technologyName === "HBM")?.title,
    "历史资料",
  );
  db.close();
});

test("deleted industry legacy information remains archived but disappears from current filters", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "AI");
  const technologyId = createTechnology(db, { domainId, name: "旧产业" });
  db.prepare(`INSERT INTO legacy_information
    (id,technology_id,technology_name,title,url,created_at)
    VALUES(?,?,?,?,?,?)`).run("archived-1", technologyId, "旧产业", "历史信息", "https://example.com/old", "2026-10-20");
  assert.equal(mergedInformation(snapshot(db)).length, 1);
  deleteTechnology(db, technologyId);
  assert.equal(snapshot(db).legacyInformation.length, 1);
  assert.equal(mergedInformation(snapshot(db)).length, 0);
  db.close();
});

test("manual URLs require observed industry and public HTTPS, and deduplicate", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "AI");
  const technologyId = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
  assert.throws(
    () =>
      saveManualInformationUrl(db, {
        technologyId,
        url: "https://example.com/news",
      }),
    /观察/,
  );
  db.prepare("UPDATE technologies SET watch_state='watched' WHERE id=?").run(
    technologyId,
  );
  assert.throws(
    () => publicInformationUrl("http://example.com/news"),
    /公网 HTTPS/,
  );
  assert.throws(
    () => publicInformationUrl("https://127.0.0.1/news"),
    /公网 HTTPS/,
  );
  const id = saveManualInformationUrl(db, {
    technologyId,
    url: "https://example.com/news",
  });
  assert.equal(
    saveManualInformationUrl(db, {
      technologyId,
      url: "https://example.com/news",
    }),
    id,
  );
  assert.equal(snapshot(db).manualInformationUrls.length, 1);
  deleteManualInformationUrl(db, id);
  assert.equal(snapshot(db).manualInformationUrls.length, 0);
  db.close();
});

test("RSSHub pull records a pending lead rather than unverified evidence", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "AI");
  const technologyId = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
  const routeId = saveRoute(db, { domainId, name: "玻璃基板话题", path: "/cls/subject/11626" });
  const lead = {
    routeId,
    technologyId,
    technologyName: "玻璃基板/TGV",
    title: "玻璃基板试产消息",
    url: "https://example.com/article",
    publishedAt: "2026-10-20",
    summary: "供研究核实的 RSS 摘要",
  };
  assert.equal(recordRsshubCandidate(db, lead), true);
  assert.equal(recordRsshubCandidate(db, lead), false);
  assert.equal(snapshot(db).rsshubArticles.length, 1);
  assert.equal(snapshot(db).evidence.length, 0);
  deleteRoute(db, routeId);
  assert.equal((db.prepare("SELECT count(*) AS n FROM rsshub_articles WHERE route_id IS NULL").get() as {n:number}).n, 0);
  db.close();
});

test("a followed topic can keep route articles without creating an industry", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "物理AI");
  const routeId = saveRoute(db, { domainId, name: "财联社话题：机器人", path: "/cls/subject/12345" });
  const article = { routeId, technologyId: null, technologyName: "机器人", title: "机器人进展", url: "https://example.com/robot", publishedAt: null, summary: "待研究" };
  assert.equal(recordRsshubCandidate(db, article), true);
  assert.equal(recordRsshubCandidate(db, article), false);
  assert.equal((db.prepare("SELECT count(*) AS n FROM technologies").get() as {n:number}).n, 0);
  assert.equal(snapshot(db).rsshubArticles.length, 1);
  db.close();
});
