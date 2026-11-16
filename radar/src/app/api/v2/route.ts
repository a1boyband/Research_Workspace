import { checkAccess } from "@/lib/server/access";
import { saveArticleDateRule, deleteArticleDateRule } from "@/lib/v2/article-date-rules";
import { recoverInterruptedJobs } from "@/lib/v2/job-recovery";
import { startCompanyStageResearch } from "@/lib/v2/company-stage-research";
import { aiLogDayStart } from "@/lib/v2/ai-log-retention";
import { followClsTopic } from "@/lib/server/cls-topics";
import { addTelegraphTopics } from "@/lib/v2/telegraph-topic";
import {
  activateProfile,
  deleteProfile,
  probeProfile,
  saveProfile,
} from "@/lib/v2/ai";
import {
  startDomainScan,
  startLeaderScan,
  startTechnologyResearch,
  startCoreLeaderResearch,
  startForecastInstitutionResearch,
  startIndustryPortrait,
} from "@/lib/v2/research";
import {
  deleteRoute,
  previewRoute,
  pullRoutes,
  saveRoute,
} from "@/lib/v2/rsshub";
import {
  addMediaTags,
  addCoreCompanyTags,
  addGate,
  createDomain,
  renameDomain,
  deleteDomain,
  deleteCoreCompanyTag,
  createTechnology,
  deleteTechnology,
  getStore,
  review,
  saveTechnology,
  saveDomain,
  saveForecastInstitutionRule,
  saveIndustryMapEdit,
  deleteForecastInstitutionRule,
  setEvidenceScope,
  setRead,
  setLegacyAlertRead,
  setInformationRead,
  snapshot,
  verifyAllEvidence,
} from "@/lib/v2/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Input = Record<string, unknown>;
const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
export async function GET(request: Request) {
  try {
    checkAccess(request);
    const db = getStore();
    recoverInterruptedJobs(db);
    const url = new URL(request.url);
    if (url.searchParams.get("view") === "jobs") {
      return Response.json(
        { jobs: db.prepare("SELECT j.*,s.completed AS steps_completed,s.total AS steps_total FROM ai_jobs j LEFT JOIN ai_job_steps s ON s.job_id=j.id ORDER BY j.created_at DESC LIMIT 100").all(),
          activeJobs: db.prepare("SELECT j.*,s.completed AS steps_completed,s.total AS steps_total FROM ai_jobs j LEFT JOIN ai_job_steps s ON s.job_id=j.id WHERE j.status IN ('queued','running')").all() },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (url.searchParams.get("view") === "evidence") {
      const page = Math.min(
        100000,
        Math.max(1, Number(url.searchParams.get("page") || 1) || 1),
      );
      const technologyId = url.searchParams.get("technologyId") || "";
      const where = technologyId ? "WHERE technology_id=?" : "";
      const args = technologyId ? [technologyId] : [];
      const total = (
        db
          .prepare(`SELECT count(*) AS n FROM evidence ${where}`)
          .get(...args) as { n: number }
      ).n;
      const items = db
        .prepare(
          `SELECT * FROM evidence ${where} ORDER BY collected_at DESC LIMIT 20 OFFSET ?`,
        )
        .all(...args, (page - 1) * 20);
      const pendingTotal = (
        db.prepare("SELECT count(*) AS n FROM evidence WHERE stance='contradicts' AND review_state='unreviewed'")
          .get() as { n: number }
      ).n;
      return Response.json(
        { items, total, pendingTotal, page, pageSize: 20 },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (url.searchParams.get("view") === "logs") {
      const dayStart = aiLogDayStart();
      const kind =
        url.searchParams.get("kind") === "configuration"
          ? "configuration_errors"
          : "ai_runs";
      const page = Math.min(
        100000,
        Math.max(1, Number(url.searchParams.get("page") || 1) || 1),
      );
      const total = (
        kind === "ai_runs"
          ? db.prepare("SELECT count(*) AS n FROM ai_runs WHERE julianday(created_at) >= julianday(?)").get(dayStart) as { n: number }
          : db.prepare("SELECT count(*) AS n FROM configuration_errors").get() as { n: number }
      ).n;
      const query = kind === "ai_runs"
        ? `SELECT r.id,r.job_id,r.kind,r.model,
            CASE WHEN r.status='success' AND j.status='error' AND r.kind IN ('leader-discovery','technology-thesis','technology-profile','commercial-score','discovery-profile') THEN 'error' ELSE r.status END AS status,
            CASE WHEN r.status='success' AND j.status='error' AND r.kind IN ('leader-discovery','technology-thesis','technology-profile','commercial-score','discovery-profile') THEN j.error ELSE r.error END AS error,
            r.created_at,r.completed_at,
            CASE j.kind WHEN 'leader-discovery' THEN l.name
              WHEN 'technology' THEN t.name WHEN 'discovery-profile' THEN t.name WHEN 'commercial-score' THEN t.name WHEN 'industry-portrait' THEN t.name WHEN 'stock-portrait' THEN t.name
              ELSE NULL END AS subject_name
           FROM ai_runs r
           LEFT JOIN ai_jobs j ON j.id=r.job_id
           LEFT JOIN leader_watch l ON j.kind='leader-discovery' AND l.id=j.subject_id
           LEFT JOIN technologies t ON j.kind IN ('technology','discovery-profile','commercial-score','industry-portrait','stock-portrait') AND t.id=j.subject_id
           WHERE julianday(r.created_at) >= julianday(?)
           ORDER BY r.created_at DESC,r.rowid DESC LIMIT 10 OFFSET ?`
        : "SELECT * FROM configuration_errors ORDER BY created_at DESC,rowid DESC LIMIT 10 OFFSET ?";
      const items = kind === "ai_runs" ? db.prepare(query).all(dayStart, (page - 1) * 10)
        : db.prepare(query).all((page - 1) * 10);
      return Response.json(
        { items, total, page, pageSize: 10 },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    return Response.json(snapshot(db), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return Response.json({ error: message(error) }, { status: 400 });
  }
}

export async function POST(request: Request) {
  try {
    checkAccess(request, true);
    const db = getStore();
    const input = (await request.json()) as Input;
    const action = String(input.action || "");
    const payload = (
      input.payload && typeof input.payload === "object" ? input.payload : {}
    ) as Input;
    let result: unknown = null;
    switch (action) {
      case "domain.create":
        result = createDomain(db, payload.name);
        break;
      case "domain.rename":
        renameDomain(db, payload.id, payload.name);
        break;
      case "domain.save":
        saveDomain(db, payload);
        break;
      case "domain.delete":
        deleteDomain(db, String(payload.id));
        break;
      case "domain.scan":
        result = startDomainScan(db, String(payload.id));
        break;
      case "tag.add": {
        result = addMediaTags(db, payload.domainId, payload.label);
        break;
      }
      case "forecast-rule.save":
        result = saveForecastInstitutionRule(db, payload);
        break;
      case "forecast-rule.delete":
        deleteForecastInstitutionRule(db, payload.id);
        break;
      case "tag.delete":
        db.prepare("DELETE FROM research_tags WHERE id=?").run(
          String(payload.id || ""),
        );
        break;
      case "core-tag.add":
        result = addCoreCompanyTags(db, payload.domainId, payload.label);
        break;
      case "core-tag.delete":
        deleteCoreCompanyTag(db, payload.domainId, payload.id);
        break;
      case "technology.create":
        result = createTechnology(db, payload);
        break;
      case "telegraph.topicAdd":
        result = addTelegraphTopics(db, payload as { domainId: string; topics: { id: number; name: string }[] });
        break;
      case "technology.save":
        saveTechnology(db, payload);
        break;
      case "technology.delete":
        deleteTechnology(db, String(payload.id || ""));
        break;
      case "technology.research":
        result = startTechnologyResearch(db, String(payload.id));
        break;
      case "technology.coreResearch":
        result = startCoreLeaderResearch(db, String(payload.id));
        break;
      case "technology.forecastResearch":
        result = startForecastInstitutionResearch(db, String(payload.id));
        break;
      case "industry.portrait":
        result = startIndustryPortrait(db, String(payload.id));
        break;
      case "industry.companyStages":
        result = startCompanyStageResearch(db, String(payload.id));
        break;
      case "industry.map.save":
        result = saveIndustryMapEdit(db, payload.id, payload.panel, payload.data, payload.confirmed);
        break;
      case "evidence.verifyAll":
        result = verifyAllEvidence(db);
        break;
      case "evidence.scope":
        setEvidenceScope(db, String(payload.id), payload);
        break;
      case "gate.add":
        result = addGate(db, payload);
        break;
      case "review":
        review(
          db,
          String(payload.entity) as "evidence" | "gate" | "event",
          String(payload.id),
          String(payload.decision),
          String(payload.note || ""),
        );
        break;
      case "event.read":
        setRead(db, String(payload.id), Boolean(payload.read));
        break;
      case "legacyAlert.read":
        setLegacyAlertRead(db, String(payload.id), Boolean(payload.read));
        break;
      case "information.read":
        setInformationRead(db, String(payload.technologyId), String(payload.url), Boolean(payload.read));
        break;
      case "articleDateRule.save":
        result = saveArticleDateRule(db, payload);
        break;
      case "articleDateRule.delete":
        deleteArticleDateRule(db, String(payload.id));
        break;
      case "leader.scan":
        result = startLeaderScan(
          db,
          String(payload.id),
          String(payload.domainId),
        );
        break;
      case "topic.follow":
        result = followClsTopic(db, payload.topicId, payload.domainId, payload.technologyId);
        break;
      case "route.save":
        result = saveRoute(db, payload);
        break;
      case "route.delete":
        deleteRoute(db, String(payload.id));
        break;
      case "route.preview":
        result = await previewRoute(String(payload.path));
        break;
      case "route.pull":
        result = await pullRoutes(db);
        break;
      case "profile.save":
        result = saveProfile(db, payload);
        break;
      case "profile.activate":
        activateProfile(db, String(payload.id));
        break;
      case "profile.delete":
        deleteProfile(db, String(payload.id));
        break;
      case "profile.probe":
        result = await probeProfile(db, String(payload.id));
        break;
      default:
        throw new Error("操作不存在");
    }
    return Response.json(
      { ok: true, result, snapshot: snapshot(db) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json({ error: message(error) }, { status: 400 });
  }
}
