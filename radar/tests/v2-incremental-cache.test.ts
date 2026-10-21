import test from "node:test";
import assert from "node:assert/strict";
import { openStore, createDomain, createTechnology, deleteTechnology } from "../src/lib/v2/store";
import { cachedAnalysis, analysisFingerprint, readAnalysisCache, writeAnalysisCache } from "../src/lib/v2/incremental-cache";
import { participantEvidenceHash, readIdentityCheck, saveIdentityCheck } from "../src/lib/stock/identity-cache";
import type { Profile } from "../src/lib/v2/ai";

const profile: Profile = { id: "profile", name: "测试", baseUrl: "https://example.com", model: "model-a",
  taskModel: "model-a", apiKey: "unused" };

test("unchanged evidence reuses parsed analysis; changed prompt or model reruns it", async () => {
  const db = openStore(":memory:");
  let calls = 0;
  const call = async () => ({ result: ++calls });
  assert.deepEqual(await cachedAnalysis(db, profile, "industry-demand", "tech-1", "来源 A", call), { result: 1 });
  assert.deepEqual(await cachedAnalysis(db, profile, "industry-demand", "tech-1", "来源 A", call), { result: 1 });
  assert.deepEqual(await cachedAnalysis(db, profile, "industry-demand", "tech-1", "来源 B", call), { result: 2 });
  assert.deepEqual(await cachedAnalysis(db, { ...profile, model: "model-b" }, "industry-demand", "tech-1", "来源 B", call), { result: 3 });
  assert.equal(calls, 3);
  const key = "industry-company:tech-1:测试公司";
  const fingerprint = analysisFingerprint(profile, "industry-company-positions", { source: "公告 A" });
  writeAnalysisCache(db, key, fingerprint, [{ company: "测试公司", sourceUrls: ["https://example.com/a"] }]);
  assert.equal(readAnalysisCache<{ company: string }[]>(db, key, fingerprint)?.[0].company, "测试公司");
  assert.equal(readAnalysisCache(db, key, analysisFingerprint(profile, "industry-company-positions", { source: "公告 B" })), null);
  db.close();
});

test("A-share identity results are scoped to participant evidence and expire", () => {
  const db = openStore(":memory:");
  const technologyId = createTechnology(db, { domainId: createDomain(db, "AI"), name: "玻璃基板/TGV" });
  const actors = [{ id: "a", company: "测试公司", claim: "披露项目", sourceUrls: ["https://example.com/a"], reviewedAt: "旧时间" }];
  const hash = participantEvidenceHash("测试公司", actors);
  assert.equal(hash, participantEvidenceHash("测试公司", [{ ...actors[0], id: "b", reviewedAt: "新时间" }]));
  saveIdentityCheck(db, technologyId, "测试公司", hash);
  assert.deepEqual(readIdentityCheck(db, technologyId, "测试公司", hash), { status: "unconfirmed" });
  assert.equal(readIdentityCheck(db, technologyId, "测试公司", participantEvidenceHash("测试公司", [{ ...actors[0], claim: "披露新项目" }])), null);
  db.prepare("UPDATE stock_identity_checks SET checked_at=? WHERE technology_id=?").run("2026-01-01T00:00:00Z", technologyId);
  assert.equal(readIdentityCheck(db, technologyId, "测试公司", hash), null);
  saveIdentityCheck(db, technologyId, "测试公司", hash,
    { name: "测试公司", ticker: "600000", identitySourceUrls: ["https://example.com/listing"] });
  assert.deepEqual(readIdentityCheck(db, technologyId, "测试公司", hash),
    { status: "confirmed", candidate: { name: "测试公司", ticker: "600000", identitySourceUrls: ["https://example.com/listing"] } });
  writeAnalysisCache(db, `industry-demand:${technologyId}`, "fingerprint", { driver: "需求" });
  deleteTechnology(db, technologyId);
  assert.equal((db.prepare("SELECT count(*) AS n FROM stock_identity_checks").get() as { n: number }).n, 0);
  assert.equal((db.prepare("SELECT count(*) AS n FROM research_analysis_cache").get() as { n: number }).n, 0);
  db.close();
});
