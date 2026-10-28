import assert from "node:assert/strict";
import test from "node:test";
import { openStore, snapshot } from "../src/lib/v2/store";
import { applyStageVerdict, companyStageNodes, companyStageRows, hasStageArticleReview, resolveCompanyStage,
  saveStageArticleReview, seedCompanyStages, stageArticleCandidates, stageNodeScope,
  stageReviewScope, stageScopeNodes, stageUnreviewedScope, withCompanyStages, type StageVerdict } from "../src/lib/v2/company-stage";

const verdict = (partial: Partial<StageVerdict> = {}): StageVerdict => ({ company: "沃格光电", sceneId: "scene", nodeId: "cpo",
  stage: "E", decision: "advance", reason: "客户送样", quote: "该产品通过客户送样和验证", majorFailure: false, ...partial });

test("an article without a stage cannot erase a company's established stage", () => {
  assert.equal(resolveCompanyStage({ stage: "G", stageAt: "2026-10-20" }, verdict({ stage: null, decision: "hold" }), "2026-10-25"), "G");
  assert.equal(resolveCompanyStage({ stage: "G", stageAt: "2026-10-20" }, verdict({ stage: "E" }), "2026-10-25"), "G");
  assert.equal(resolveCompanyStage({ stage: "E", stageAt: "2026-10-20" }, verdict({ stage: "G" }), "2026-10-25"), "G");
});

test("only an explicit later major failure can move a company stage backward", () => {
  const old = { stage: "G", stageAt: "2026-10-20" };
  const reversal = verdict({ stage: "D", decision: "reverse", majorFailure: true,
    quote: "该产品客户认证失败，后续商业化项目终止" });
  assert.equal(resolveCompanyStage(old, reversal, "2026-10-25"), "D");
  assert.equal(resolveCompanyStage(old, { ...reversal, majorFailure: false }, "2026-10-25"), "G");
  assert.equal(resolveCompanyStage(old, { ...reversal, quote: "市场情绪可能短期转弱" }, "2026-10-25"), "G");
  assert.equal(resolveCompanyStage(old, reversal, "2026-10-15"), "G");
});

test("stage scan uses the oldest assessed article date through the current cutoff without a five-article cap", () => {
  const db = openStore(":memory:");
  try {
    const tech = "tech-stage";
    db.prepare("INSERT INTO domains(id,name,created_at) VALUES('domain-stage','阶段测试','2026-01-01')").run();
    db.prepare("INSERT INTO technologies(id,domain_id,name,created_at,updated_at) VALUES(?,?,?,?,?)")
      .run(tech, "domain-stage", "测试产业", "2026-01-01", "2026-01-01");
    for (let day = 1; day <= 8; day++) {
      const date = `2026-10-${String(day).padStart(2, "0")}`;
      db.prepare(`INSERT INTO evidence(id,technology_id,title,url,collected_at,disclosed_at,source_hash,created_at)
        VALUES(?,?,?,?,?,?,?,?)`).run(`e${day}`, tech, `新闻${day}`, `https://example.com/${day}`,
        date, date, `hash${day}`, date);
    }
    assert.equal(stageArticleCandidates(db, tech, "2026-10-08").length, 8);
    const article = stageArticleCandidates(db, tech, "2026-10-08")[0];
    const body = "逐字核查的原文".repeat(20);
    const state = hasStageArticleReview(db, tech, article.urlKey, body);
    assert.equal(state.reviewed, false);
    saveStageArticleReview(db, tech, article, state.bodyHash, [], "2026-10-09");
    assert.equal(hasStageArticleReview(db, tech, article.urlKey, body).reviewed, true);
    assert.equal(stageArticleCandidates(db, tech, "2026-10-08").length, 8);
    db.prepare("INSERT INTO industry_chain_edits(technology_id,panel,data_json,confirmed,updated_at) VALUES(?,'chain','{}',1,'2026-10-10')")
      .run(tech);
    const changed = stageArticleCandidates(db, tech, "2026-10-08")[0];
    assert.equal(changed.previouslyReviewed, false);
    assert.equal(hasStageArticleReview(db, tech, changed.urlKey, body, changed.contextAt).reviewed, false);
  } finally { db.close(); }
});

test("company-only chain edits reuse old article reviews and target newly linked company nodes", () => {
  const db = openStore(":memory:");
  try {
    db.prepare("INSERT INTO domains(id,name,created_at) VALUES('d','产业','2026-01-01')").run();
    db.prepare("INSERT INTO technologies(id,domain_id,name,created_at,updated_at) VALUES('t','d','测试','2026-01-01','2026-01-01')").run();
    db.prepare(`INSERT INTO evidence(id,technology_id,title,url,collected_at,disclosed_at,source_hash,created_at)
      VALUES('e','t','企业进展','https://example.com/news','2026-10-20','2026-10-20','hash','2026-10-20')`).run();
    const node = { id: "n", stage: "product", title: "传感器", detail: "感知模组", companies: ["甲公司"] };
    const layout = (companies: string[]) => ({ scenes: [{ id: "s", items: [{ ...node, companies }] }] });
    db.prepare("INSERT INTO industry_chain_edits(technology_id,panel,data_json,confirmed,updated_at) VALUES('t','chain',?,1,'2026-10-21')")
      .run(JSON.stringify(layout(["甲公司"])));
    const article = stageArticleCandidates(db, "t", "2026-10-27")[0];
    const body = "甲公司和乙公司均有相关产品进展";
    const scope = stageReviewScope(stageScopeNodes(layout(["甲公司"])));
    const state = hasStageArticleReview(db, "t", article.urlKey, body, article.contextAt);
    saveStageArticleReview(db, "t", article, state.bodyHash, [], "2026-10-22", scope,
      stageUnreviewedScope(db, "t", article.urlKey, body, "2026-10-20", scope).digest);
    const edit = db.prepare("UPDATE industry_chain_edits SET data_json=?,updated_at=? WHERE technology_id='t'");
    edit.run(JSON.stringify(layout(["甲公司"])), "2026-10-23");
    assert.equal(stageArticleCandidates(db, "t", "2026-10-27")[0].previouslyReviewed, true);
    edit.run(JSON.stringify(layout([])), "2026-10-24");
    assert.equal(stageArticleCandidates(db, "t", "2026-10-27")[0].previouslyReviewed, true);
    applyStageVerdict(db, "t", { url: article.url, articleAt: "2026-10-20" },
      verdict({ company: "甲公司", sceneId: "s", nodeId: "n" }), "2026-10-22");
    assert.equal(companyStageRows(db, "t").length, 1);
    assert.equal(withCompanyStages({ actors: [] }, companyStageRows(db, "t"), companyStageNodes(db, "t")).actors.length, 0);
    edit.run(JSON.stringify(layout(["甲公司", "乙公司"])), "2026-10-25");
    const changed = stageArticleCandidates(db, "t", "2026-10-27")[0];
    assert.equal(changed.previouslyReviewed, false);
    const nodes = stageScopeNodes(layout(["甲公司", "乙公司"]));
    const uncovered = stageUnreviewedScope(db, "t", changed.urlKey, body, "2026-10-20",
      stageReviewScope(nodes)).uncovered;
    assert.equal(uncovered.has(stageNodeScope(nodes[0], "甲公司")), false);
    assert.equal(uncovered.has(stageNodeScope(nodes[0], "乙公司")), true);
  } finally { db.close(); }
});

test("article stage updates persist per company and node and appear in the portrait", () => {
  const db = openStore(":memory:");
  try {
    db.prepare("INSERT INTO domains(id,name,created_at) VALUES('d','产业','2026-01-01')").run();
    db.prepare("INSERT INTO technologies(id,domain_id,name,created_at,updated_at) VALUES('t','d','测试','2026-01-01','2026-01-01')").run();
    const article = { url: "https://example.com/news", articleAt: "2026-10-25" };
    assert.equal(applyStageVerdict(db, "t", article, verdict(), "2026-10-26"), true);
    assert.equal(applyStageVerdict(db, "t", article, verdict({ stage: null, decision: "hold" }), "2026-10-26"), false);
    const rows = companyStageRows(db, "t");
    assert.equal(rows[0].stage, "E");
    const result = withCompanyStages({ actors: [{ company: "沃格光电", product: "CPO", stage: "G",
      sourceUrls: [article.url], chainPlacements: [{ sceneId: "scene", nodeId: "cpo" }] }] },
    rows, [{ sceneId: "scene", nodeId: "cpo", title: "光通信/CPO", stage: "application" }]);
    assert.equal(result.actors[0].stage, null);
    assert.equal(result.actors[1].stage, "E");
  } finally { db.close(); }
});

test("the newest sparse portrait keeps an older sourced node stage in the current view", () => {
  const db = openStore(":memory:");
  try {
    db.prepare("INSERT INTO domains(id,name,created_at) VALUES('d','产业','2026-01-01')").run();
    db.prepare("INSERT INTO technologies(id,domain_id,name,created_at,updated_at) VALUES('t','d','测试','2026-01-01','2026-01-01')").run();
    const layout = { scenes: [{ id: "scene", title: "测试", items: [{ id: "cpo", title: "光通信/CPO", stage: "application", detail: "", companies: ["沃格光电"] }] }] };
    db.prepare("INSERT INTO industry_chain_edits(technology_id,panel,data_json,confirmed,updated_at) VALUES('t','chain',?,1,'2026-10-20')")
      .run(JSON.stringify(layout));
    const old = { actors: [{ company: "沃格光电", product: "光通信/CPO", stage: "G", claim: "小批量生产",
      sourceUrls: ["https://example.com/older"], chainPlacements: [{ sceneId: "scene", nodeId: "cpo" }] }] };
    const sparse = { actors: [{ company: "沃格光电", product: "光通信/CPO", stage: null, claim: "新合作",
      sourceUrls: ["https://example.com/new"], chainPlacements: [{ sceneId: "scene", nodeId: "cpo" }] }] };
    db.prepare("INSERT INTO industry_portraits(id,technology_id,version,portrait_json,created_at) VALUES('old','t',1,?,'2026-10-20')")
      .run(JSON.stringify(old));
    db.prepare("INSERT INTO industry_portraits(id,technology_id,version,portrait_json,created_at) VALUES('new','t',2,?,'2026-10-25')")
      .run(JSON.stringify(sparse));
    seedCompanyStages(db, "t", sparse, "2026-10-25");
    seedCompanyStages(db, "t", old, "2026-10-20");
    assert.equal(companyStageRows(db, "t")[0].stage, "G");
    const view = JSON.parse(String(snapshot(db).industryPortraits[0].portrait_json));
    assert.equal(view.actors.find((actor: {stageLedger?: boolean}) => actor.stageLedger)?.stage, "G");
  } finally { db.close(); }
});
