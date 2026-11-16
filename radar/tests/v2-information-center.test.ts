import test from "node:test";
import assert from "node:assert/strict";
import {
  openStore,
  createDomain,
  createTechnology,
  addEvidence,
  addCoreCompanyTags,
  addMediaTags,
  deleteTechnology,
  snapshot,
  setRead,
  setInformationRead,
} from "../src/lib/v2/store";
import { mergedInformation, mergedMonitoringRows } from "../src/app/information-center";
import { articleMatchesIndustry, recordRsshubCandidate, saveRoute, deleteRoute } from "../src/lib/v2/rsshub";
import { classifyInformation, intakeInformation } from "../src/lib/v2/information-intake";
import { researchContext } from "../src/lib/v2/research-context";
import { eventDisplayTitle, informationSourceType, INFORMATION_SOURCE_TYPES } from "../src/lib/v2/information-display";
import { informationDateLabel } from "../src/lib/v2/information-date";

test("the three information pages show source dates and leave missing publication dates blank", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "芯片半导体");
  const technologyId = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
  const publishedId = addEvidence(db, {
    technologyId, title: "客户认证", url: "https://example.com/certification",
    disclosedAt: "2026-05-21", sourceKind: "ai_search",
  });
  const undatedId = addEvidence(db, {
    technologyId, title: "项目延期", url: "https://example.com/delay", sourceKind: "ai_search",
  });
  db.prepare("INSERT INTO events(id,technology_id,evidence_id,kind,title,created_at) VALUES(?,?,?,?,?,?)")
    .run("event-catalyst", technologyId, publishedId, "catalyst", "客户认证", "2026-11-01");
  const data = snapshot(db);
  const library = mergedInformation(data);
  const alerts = mergedMonitoringRows(data);
  assert.ok(undatedId);
  assert.equal(library.find((item) => item.title === "客户认证")?.date, "2026-05-21");
  assert.equal(alerts.find((item) => item.id === "event-catalyst")?.information_date.value, "2026-05-21");
  assert.equal(alerts.find((item) => item.id === "event-catalyst")?.information_date.origin, "published");
  assert.equal(informationDateLabel({ value: library.find((item) => item.title === "项目延期")?.date || "", origin: "unknown" }), "—");
  assert.equal(library.find((item) => item.title === "项目延期")?.dateOrigin, "unknown");
  assert.equal(library.find((item) => item.title === "客户认证")?.dateOrigin, "published");
  db.close();
});

test("an RSS publication date corrects an earlier AI search date for the same URL", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "芯片半导体");
  const technologyId = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
  const url = "https://example.com/news";
  const id = addEvidence(db, { technologyId, title: "新进展", url, disclosedAt: "2026-11-01", sourceKind: "ai_search" });
  addEvidence(db, { technologyId, title: "新进展", url, disclosedAt: "2026-10-23", sourceKind: "rsshub_article" });
  assert.equal((db.prepare("SELECT disclosed_at FROM evidence WHERE id=?").get(id) as { disclosed_at: string }).disclosed_at, "2026-10-23");
  db.close();
});

test("information types have exactly two display filters and event prefixes are presentation-only", () => {
  assert.deepEqual(INFORMATION_SOURCE_TYPES, ["AI搜索", "RSS"]);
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
  assert.equal(merged.find((row) => row.technologyName === "玻璃基板/TGV")?.stockNames.length, 0);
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

test("RSSHub association validates domain and files negative news in one library", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "芯片半导体");
  const otherDomain = createDomain(db, "物理AI");
  const technologyId = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
  assert.throws(() => saveRoute(db, { domainId: otherDomain, technologyId, name: "错配", path: "/cls/subject/11626" }), /不属于/);
  const id = saveRoute(db, { domainId, technologyId, name: "玻璃基板", path: "/cls/subject/11626" });
  assert.equal((db.prepare("SELECT technology_id FROM rsshub_routes WHERE id=?").get(id) as { technology_id: string }).technology_id, technologyId);
  assert.equal(articleMatchesIndustry("玻璃基板/TGV", "海目星 TGV 量产"), true);
  assert.equal(articleMatchesIndustry("玻璃基板/TGV", "OpenAI 安全诉讼"), false);
  assert.equal(classifyInformation("玻璃基板业务受阻 客户认证失败"), "important");
  intakeInformation(db, { technologyId, title: "玻璃基板业务受阻 客户认证失败", url: "https://example.com/negative" });
  assert.equal((db.prepare("SELECT count(*) AS n FROM events WHERE technology_id=?").get(technologyId) as { n: number }).n, 0);
  assert.equal(mergedInformation(snapshot(db)).length, 1);
  assert.equal((db.prepare("SELECT review_state FROM evidence WHERE url=?").get("https://example.com/negative") as { review_state: string }).review_state, "unreviewed");
  db.close();
});

test("mature-industry research retains sources in the information library without monitoring events", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "金融");
  const technologyId = createTechnology(db, { domainId, name: "银行", researchMode: "mature" });
  intakeInformation(db, { technologyId, title: "银行客户验证与交付", url: "https://example.com/mature-catalyst" }, "ai");
  intakeInformation(db, { technologyId, title: "银行项目延期", url: "https://example.com/mature-exit" }, "ai");
  addEvidence(db, { technologyId, title: "业务需求下滑", url: "https://example.com/mature-negative", stance: "contradicts" });
  assert.equal(mergedMonitoringRows(snapshot(db)).length, 0);
  assert.equal(mergedInformation(snapshot(db)).length, 3);
  assert.equal((db.prepare("SELECT count(*) AS n FROM evidence WHERE technology_id=?").get(technologyId) as { n: number }).n, 3);
  db.close();
});

test("same industry URL reuses one article and displays its publication date", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "芯片半导体");
  const technologyId = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
  const routeId = saveRoute(db, { domainId, technologyId, name: "产业资讯", path: "/cls/subject/11626" });
  const url = "https://example.com/article";
  const first = addEvidence(db, { technologyId, title: "产业进展", url, contentExcerpt: "第一次摘录", disclosedAt: "2026-10-21" });
  const second = addEvidence(db, { technologyId, title: "产业进展", url: `${url}#section`, contentExcerpt: "第二次摘录" });
  assert.equal(second, first);
  assert.equal((db.prepare("SELECT count(*) n FROM evidence WHERE technology_id=?").get(technologyId) as {n:number}).n, 1);
  assert.match(String((db.prepare("SELECT content_excerpt FROM evidence WHERE id=?").get(first) as {content_excerpt:string}).content_excerpt), /第二次摘录/);
  recordRsshubCandidate(db, { routeId, technologyId, technologyName: "玻璃基板/TGV", title: "产业进展", url, publishedAt: "2026-10-20", summary: "RSS 摘要" });
  const rows = mergedInformation(snapshot(db));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].date, "2026-10-20");

  intakeInformation(db, { technologyId, title: "玻璃基板量产交付", url, publishedAt: "2026-10-20" });
  intakeInformation(db, { technologyId, title: "玻璃基板量产交付", url: `${url}#new`, publishedAt: "2026-10-20" });
  assert.equal((db.prepare("SELECT count(*) n FROM events WHERE technology_id=?").get(technologyId) as {n:number}).n, 0);
  assert.equal(mergedInformation(snapshot(db)).length, 1);
  db.close();
});

test("historical same-URL monitoring entries show once and share read state", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "物理AI");
  const technologyId = createTechnology(db, { domainId, name: "人形机器人" });
  const url = "https://example.com/announcement";
  const evidenceId = addEvidence(db, { technologyId, title: "交付进展", url });
  db.prepare(`INSERT INTO events(id,technology_id,evidence_id,kind,title,created_at) VALUES(?,?,?,?,?,?)`)
    .run("event-1", technologyId, evidenceId, "catalyst", "交付进展", "2026-10-20");
  db.prepare(`INSERT INTO events(id,technology_id,evidence_id,kind,title,created_at) VALUES(?,?,?,?,?,?)`)
    .run("event-2", technologyId, evidenceId, "catalyst", "交付进展", "2026-10-21");
  assert.equal(mergedMonitoringRows(snapshot(db)).filter(item => item.kind === "catalyst").length, 1);
  assert.equal(mergedInformation(snapshot(db)).filter(item => item.url === url).length, 1);
  setRead(db, "event-1", true);
  assert.equal((db.prepare("SELECT count(*) n FROM events WHERE kind='catalyst' AND read_at IS NULL").get() as {n:number}).n, 0);
  assert.ok(mergedInformation(snapshot(db)).find(item => item.url === url)?.readAt);
  setInformationRead(db, technologyId, url, false);
  assert.equal(mergedInformation(snapshot(db)).find(item => item.url === url)?.readAt, null);
  db.close();
});

test("industry core companies take priority while media tags stay scoped to their domain", () => {
  const db = openStore(":memory:");
  const domainId = createDomain(db, "AI");
  const technologyId = createTechnology(db, { domainId, name: "玻璃基板/TGV" });
  addCoreCompanyTags(db, domainId, "NVIDIA、Intel");
  addMediaTags(db, domainId, "OFC、IEEE ECTC");
  assert.deepEqual(researchContext(db, technologyId).coreCompanies, ["Intel", "NVIDIA"]);
  db.prepare("UPDATE technologies SET manual_core_leaders_json=? WHERE id=?")
    .run(JSON.stringify(["京东方", "沃格光电"]), technologyId);
  assert.deepEqual(researchContext(db, technologyId).coreCompanies, ["京东方", "沃格光电"]);
  assert.deepEqual(researchContext(db, technologyId).mediaTags, ["IEEE ECTC", "OFC"]);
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
