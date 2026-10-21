import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { directFetch } from "./direct-fetch";
import { createTechnology } from "@/lib/v2/store";

type Row = Record<string, unknown>;
type Topic = {
  id: number;
  name: string;
  description: string;
  attention: number | null;
  sourceCreatedAt: string | null;
};
let syncing = false;
let enrichingPlates = false;
const excludedTopicNameSql =
  "name NOT LIKE '%动态' AND name NOT LIKE '%市场情报' AND instr(name,'改革')=0 AND instr(name,'自贸区')=0";

function isExcludedTopicName(name: string) {
  return (
    /(?:动态|市场情报)$/u.test(name) ||
    name.includes("改革") ||
    name.includes("自贸区")
  );
}

function tables(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS cls_topics(id INTEGER PRIMARY KEY,name TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',attention INTEGER NOT NULL DEFAULT 0,categories_json TEXT NOT NULL DEFAULT '[]',first_seen_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,last_visible_at TEXT,last_visible_run_id TEXT);
    CREATE TABLE IF NOT EXISTS cls_topic_sync(id TEXT PRIMARY KEY,status TEXT NOT NULL,mode TEXT NOT NULL,found INTEGER NOT NULL DEFAULT 0,added INTEGER NOT NULL DEFAULT 0,error TEXT,started_at TEXT NOT NULL,finished_at TEXT);
    CREATE TABLE IF NOT EXISTS cls_topic_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);`);
  const columns = db.prepare("PRAGMA table_info(cls_topics)").all() as Row[];
  if (!columns.some((column) => column.name === "source_created_at"))
    db.exec("ALTER TABLE cls_topics ADD COLUMN source_created_at TEXT");
  if (!columns.some((column) => column.name === "plate_id"))
    db.exec("ALTER TABLE cls_topics ADD COLUMN plate_id INTEGER");
  if (!columns.some((column) => column.name === "plate_name"))
    db.exec("ALTER TABLE cls_topics ADD COLUMN plate_name TEXT");
  if (!columns.some((column) => column.name === "plate_checked_at"))
    db.exec("ALTER TABLE cls_topics ADD COLUMN plate_checked_at TEXT");
  if (!columns.some((column) => column.name === "plate_attempted_at"))
    db.exec("ALTER TABLE cls_topics ADD COLUMN plate_attempted_at TEXT");
}

function savePlate(db: DatabaseSync, id: number, raw: unknown) {
  if (!raw || typeof raw !== "object") throw new Error("话题详情无效");
  const detail = raw as Row;
  if (Number(detail.id) !== id) throw new Error("话题详情 ID 不匹配");
  const plate =
    detail.plate && typeof detail.plate === "object"
      ? (detail.plate as Row)
      : null;
  const plateId =
    plate &&
    Number.isSafeInteger(Number(plate.plate_id)) &&
    Number(plate.plate_id) > 0
      ? Number(plate.plate_id)
      : null;
  const plateName = plateId
    ? String(plate?.plate_name || "")
        .trim()
        .slice(0, 120)
    : "";
  db.prepare(
    "UPDATE cls_topics SET plate_id=?,plate_name=?,plate_checked_at=?,plate_attempted_at=? WHERE id=?",
  ).run(
    plateId,
    plateName || null,
    new Date().toISOString(),
    new Date().toISOString(),
    id,
  );
  return Boolean(plateId);
}

export async function enrichClsTopicPlates(db: DatabaseSync, limit = 30) {
  if (enrichingPlates) throw new Error("话题板块核验已在进行");
  tables(db);
  const cutoff = new Date(Date.now() - 86400000).toISOString();
  const rows = db
    .prepare(
      `SELECT id FROM cls_topics WHERE ${excludedTopicNameSql} AND plate_checked_at IS NULL AND (plate_attempted_at IS NULL OR plate_attempted_at<?) ORDER BY first_seen_at DESC,id DESC LIMIT ?`,
    )
    .all(cutoff, Math.min(50, Math.max(1, Math.floor(limit)))) as Row[];
  let checked = 0;
  let linked = 0;
  const errors: string[] = [];
  enrichingPlates = true;
  try {
    for (const row of rows) {
      const id = Number(row.id);
      try {
        const detail = await clsGet(`/api/subject/detail/${id}`);
        if (savePlate(db, id, detail)) linked++;
        checked++;
      } catch (error) {
        db.prepare("UPDATE cls_topics SET plate_attempted_at=? WHERE id=?").run(
          new Date().toISOString(),
          id,
        );
        errors.push(
          `${id}：${error instanceof Error ? error.message : String(error)}`,
        );
        if (errors.length >= 3) break;
      }
    }
  } finally {
    enrichingPlates = false;
  }
  const pending = Number(
    (
      db
        .prepare(
          `SELECT count(*) AS n FROM cls_topics WHERE ${excludedTopicNameSql} AND plate_checked_at IS NULL`,
        )
        .get() as Row
    ).n,
  );
  const eligible = Number(
    (
      db
        .prepare(
          `SELECT count(*) AS n FROM cls_topics WHERE ${excludedTopicNameSql} AND plate_checked_at IS NULL AND (plate_attempted_at IS NULL OR plate_attempted_at<?)`,
        )
        .get(cutoff) as Row
    ).n,
  );
  return { checked, linked, pending, eligible, errors };
}

function signedUrl(
  path: string,
  extra: Record<string, string> = {},
) {
  const params = new URLSearchParams({
    appName: "CailianpressWeb",
    os: "web",
    sv: "8.7.9",
    ...extra,
  });
  params.sort();
  const sha = createHash("sha1").update(params.toString()).digest("hex");
  params.set("sign", createHash("md5").update(sha).digest("hex"));
  return `https://www.cls.cn${path}?${params.toString()}`;
}

async function clsGet(path: string, extra: Record<string, string> = {}) {
  const response = await directFetch(signedUrl(path, extra), {
    signal: AbortSignal.timeout(20000),
    redirect: "error",
    headers: {
      Accept: "application/json",
      "User-Agent": "Mozilla/5.0 RadarTopicResearch/1.0",
    },
  });
  if (!response.ok) throw new Error(`财联社接口 HTTP ${response.status}`);
  const body = await response.text();
  if (body.length > 4_000_000) throw new Error("财联社返回数据过大");
  const result = JSON.parse(body) as {
    errno?: number | string;
    data?: unknown;
    msg?: string;
  };
  if (Number(result.errno) !== 0)
    throw new Error(`财联社接口：${result.msg || result.errno}`);
  return result.data;
}

function topic(raw: unknown): Topic | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Row;
  const id = Number(r.id ?? r.subject_id);
  const name = String(r.name ?? r.subject_name ?? "").trim();
  if (
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    !name ||
    name.length > 160 ||
    isExcludedTopicName(name)
  )
    return null;
  return {
    id,
    name,
    description: String(r.description ?? r.desc ?? "").slice(0, 1000),
    attention:
      r.attention_num == null || !Number.isFinite(Number(r.attention_num))
        ? null
        : Math.max(0, Number(r.attention_num)),
    sourceCreatedAt:
      Number(r.create_time) > 0 && Number.isFinite(Number(r.create_time))
        ? new Date(Number(r.create_time) * 1000).toISOString()
        : null,
  };
}

function topicList(raw: unknown): Topic[] {
  const arr = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object"
      ? Object.values(raw as Row).flatMap((v) => (Array.isArray(v) ? v : []))
      : [];
  return arr.map(topic).filter((v): v is Topic => v !== null);
}

/** The public category feed is curated. Fill its ID gaps without keyword search. */
export function topicIdsToScan(high: number, low: number, existing: Set<number>) {
  const ids: number[] = [];
  for (let id = high; id >= low; id--) if (!existing.has(id)) ids.push(id);
  return ids;
}

async function clsDetailOrNull(id: number) {
  try {
    return await clsGet(`/api/subject/detail/${id}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/HTTP 404|不存在|未找到|暂无数据|无数据|not found/i.test(message)) return null;
    throw error;
  }
}
function upsert(
  db: DatabaseSync,
  item: Topic,
  category: string | null,
  visibleRunId: string | null,
  runStartedAt: string,
) {
  const current = db
    .prepare("SELECT categories_json FROM cls_topics WHERE id=?")
    .get(item.id) as Row | undefined;
  const categories = current
    ? (JSON.parse(String(current.categories_json)) as string[])
    : [];
  if (category && !categories.includes(category)) categories.push(category);
  const stamp = new Date().toISOString();
  db.prepare(
    `INSERT INTO cls_topics(id,name,description,attention,categories_json,first_seen_at,last_seen_at,last_visible_at,last_visible_run_id,source_created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,
    attention=CASE WHEN ? IS NULL THEN cls_topics.attention ELSE excluded.attention END,categories_json=excluded.categories_json,last_seen_at=excluded.last_seen_at,
    last_visible_at=COALESCE(excluded.last_visible_at,cls_topics.last_visible_at),last_visible_run_id=COALESCE(excluded.last_visible_run_id,cls_topics.last_visible_run_id),
    source_created_at=COALESCE(excluded.source_created_at,cls_topics.source_created_at)`,
  ).run(
    item.id,
    item.name,
    item.description,
    item.attention ?? 0,
    JSON.stringify(categories),
    runStartedAt,
    stamp,
    visibleRunId ? stamp : null,
    visibleRunId,
    item.sourceCreatedAt,
    item.attention,
  );
  return !current;
}

export async function syncClsTopics(db: DatabaseSync) {
  if (syncing) throw new Error("话题更新已在进行");
  tables(db);
  const full = true;
  const runId = crypto.randomUUID();
  const runStartedAt = new Date().toISOString();
  db.prepare(
    "INSERT INTO cls_topic_sync(id,status,mode,started_at) VALUES(?,?,?,?)",
  ).run(runId, "running", full ? "full" : "incremental", runStartedAt);
  let found = 0,
    added = 0;
  syncing = true;
  try {
    if (full) {
      const raw = await clsGet("/api/subject/category");
      const categories = Array.isArray(raw) ? raw : [];
      if (!categories.length)
        throw new Error("财联社分类列表为空，未更新历史库");
      for (const item of categories) {
        const r = item as Row;
        const id = Number(r.id),
          name = String(r.name || "");
        if (!Number.isSafeInteger(id) || id <= 0) continue;
        const items = topicList(
          await clsGet(`/api/subject/${id}/subject`, { id: String(id) }),
        );
        for (const t of items) {
          found++;
          if (upsert(db, t, name, null, runStartedAt)) added++;
        }
      }
    }
    for (const path of [
      "/api/subject/hotAndNewestSubject",
      "/api/subject/attention/channel/web",
    ]) {
      for (const t of topicList(await clsGet(path))) {
        found++;
        if (upsert(db, t, null, runId, runStartedAt)) added++;
      }
    }
    const routes = (
      db
        .prepare(
          "SELECT path AS hub_route FROM rsshub_routes WHERE enabled=1 AND path LIKE '/cls/subject/%'",
        )
        .all() as Row[]
    )
      .map((row) =>
        Number(/cls\/subject\/(\d+)/.exec(String(row.hub_route))?.[1]),
      )
      .filter((id) => Number.isSafeInteger(id) && id > 0);
    for (const id of new Set<number>(routes)) {
      const rawDetails = await clsGet(`/api/subject/detail/${id}`);
      const details = topic(rawDetails);
      if (!details || details.id !== id) continue;
      found++;
      if (upsert(db, details, null, null, runStartedAt)) added++;
      savePlate(db, id, rawDetails);
    }
    const high = Number((db.prepare("SELECT max(id) AS id FROM cls_topics").get() as Row).id || 0);
    const finished = Number((db.prepare("SELECT value FROM cls_topic_meta WHERE key='id-scan-complete-max'").get() as Row | undefined)?.value || 0);
    const cursor = Number((db.prepare("SELECT value FROM cls_topic_meta WHERE key='id-scan-next'").get() as Row | undefined)?.value || 0);
    const floor = Number((db.prepare("SELECT value FROM cls_topic_meta WHERE key='id-scan-floor'").get() as Row | undefined)?.value || 0);
    const low = cursor ? Math.max(1, floor) : finished ? Math.max(1, finished - 199) : 1;
    const start = cursor || high;
    if (start >= low) {
      const known = new Set((db.prepare("SELECT id FROM cls_topics WHERE id BETWEEN ? AND ?").all(low, start) as Row[]).map((row) => Number(row.id)));
      const ids = topicIdsToScan(start, low, known);
      if (!cursor) db.prepare("INSERT OR REPLACE INTO cls_topic_meta(key,value) VALUES('id-scan-floor',?)").run(String(low));
      for (let index = 0; index < ids.length; index += 3) {
        const batch = ids.slice(index, index + 3);
        const details = await Promise.all(batch.map(async (id) => ({ id, raw: await clsDetailOrNull(id) })));
        for (const { id, raw } of details) {
          const item = topic(raw);
          if (!item || item.id !== id) continue;
          found++;
          if (upsert(db, item, null, null, runStartedAt)) added++;
          savePlate(db, id, raw);
        }
        db.prepare("INSERT OR REPLACE INTO cls_topic_meta(key,value) VALUES('id-scan-next',?)")
          .run(String(batch[batch.length - 1] - 1));
      }
      db.prepare("INSERT OR REPLACE INTO cls_topic_meta(key,value) VALUES('id-scan-complete-max',?)")
        .run(String(Math.max(high, finished)));
      db.prepare("DELETE FROM cls_topic_meta WHERE key IN ('id-scan-next','id-scan-floor')").run();
    }
    if (full)
      db.prepare(
        "INSERT OR REPLACE INTO cls_topic_meta(key,value) VALUES('created-time-backfill-v1',?)",
      ).run(runStartedAt);
    db.prepare(
      "UPDATE cls_topic_sync SET status='success',found=?,added=?,finished_at=? WHERE id=?",
    ).run(found, added, new Date().toISOString(), runId);
    return { mode: full ? "full" : "incremental", found, added };
  } catch (error) {
    db.prepare(
      "UPDATE cls_topic_sync SET status='failed',found=?,added=?,error=?,finished_at=? WHERE id=?",
    ).run(
      found,
      added,
      error instanceof Error ? error.message : String(error),
      new Date().toISOString(),
      runId,
    );
    throw error;
  } finally {
    syncing = false;
  }
}

export function listClsTopics(
  db: DatabaseSync,
  page: number,
  search = "",
  scope: "all" | "plate" = "all",
  sort: "newest" | "oldest" | "attention" = "newest",
) {
  tables(db);
  const safePage = Math.min(100000, Math.max(1, Math.floor(page) || 1));
  const term = `%${search.trim().slice(0, 80).replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
  const where = `WHERE name LIKE ? ESCAPE '\\' AND ${excludedTopicNameSql} ${scope === "plate" ? "AND plate_id IS NOT NULL" : ""}`;
  const orderBy =
    sort === "attention"
      ? "attention DESC,COALESCE(source_created_at,first_seen_at) DESC,id DESC"
      : sort === "oldest"
        ? "COALESCE(source_created_at,first_seen_at) ASC,id ASC"
        : "COALESCE(source_created_at,first_seen_at) DESC,id DESC";
  const latestSuccess = db
    .prepare(
      "SELECT id FROM cls_topic_sync WHERE status='success' ORDER BY finished_at DESC LIMIT 1",
    )
    .get() as Row | undefined;
  const total = Number(
    (
      db
        .prepare(`SELECT count(*) AS n FROM cls_topics ${where}`)
        .get(term) as Row
    ).n,
  );
  const items = (
    db
      .prepare(
        `SELECT * FROM cls_topics ${where} ORDER BY ${orderBy} LIMIT 20 OFFSET ?`,
      )
      .all(term, (safePage - 1) * 20) as Row[]
  ).map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    description: String(r.description),
    attention: Number(r.attention),
    categories: JSON.parse(String(r.categories_json)) as string[],
    firstSeenAt: String(r.first_seen_at),
    sourceCreatedAt: r.source_created_at ? String(r.source_created_at) : null,
    plateId: r.plate_id == null ? null : Number(r.plate_id),
    plateName: r.plate_name == null ? null : String(r.plate_name),
    lastSeenAt: String(r.last_seen_at),
    lastVisibleAt:
      latestSuccess && r.last_visible_run_id === latestSuccess.id
        ? String(r.last_visible_at)
        : null,
    url: `https://www.cls.cn/subject/${r.id}`,
  }));
  const lastRun = db
    .prepare("SELECT * FROM cls_topic_sync ORDER BY started_at DESC LIMIT 1")
    .get() as Row | undefined;
  return {
    items,
    total,
    allTotal: Number(
      (
        db
          .prepare(
            `SELECT count(*) AS n FROM cls_topics WHERE ${excludedTopicNameSql}`,
          )
          .get() as Row
      ).n,
    ),
    plateTotal: Number(
      (
        db
          .prepare(
            `SELECT count(*) AS n FROM cls_topics WHERE plate_id IS NOT NULL AND ${excludedTopicNameSql}`,
          )
          .get() as Row
      ).n,
    ),
    uncheckedTotal: Number(
      (
        db
          .prepare(
            `SELECT count(*) AS n FROM cls_topics WHERE plate_checked_at IS NULL AND ${excludedTopicNameSql}`,
          )
          .get() as Row
      ).n,
    ),
    page: safePage,
    pageSize: 20,
    lastRun: lastRun
      ? {
          status: String(lastRun.status),
          mode: String(lastRun.mode),
          found: Number(lastRun.found),
          added: Number(lastRun.added),
          error: lastRun.error ? String(lastRun.error) : null,
          finishedAt: lastRun.finished_at ? String(lastRun.finished_at) : null,
        }
      : null,
  };
}

export function followClsTopic(
  db: DatabaseSync,
  topicIdInput: unknown,
  domainIdInput: unknown,
) {
  tables(db);
  const topicId = Number(topicIdInput);
  if (!Number.isSafeInteger(topicId) || topicId <= 0)
    throw new Error("财联社话题 ID 无效");
  const topic = db
    .prepare("SELECT name FROM cls_topics WHERE id=?")
    .get(topicId) as Row | undefined;
  if (!topic) throw new Error("财联社话题不存在，请先更新话题广场");
  if (isExcludedTopicName(String(topic.name)))
    throw new Error("该话题已被后台过滤，不能关注为二级技术");
  const domain = db
    .prepare("SELECT id,name FROM domains WHERE id=?")
    .get(String(domainIdInput || "")) as Row | undefined;
  if (!domain) throw new Error("一级领域不存在");
  const name = String(topic.name);
  const existingTechnology = db
    .prepare(
      "SELECT id,domain_id,watch_state FROM technologies WHERE name=? COLLATE NOCASE",
    )
    .get(name) as Row | undefined;
  if (existingTechnology && String(existingTechnology.domain_id) !== domain.id)
    throw new Error(`该话题已归入其他一级领域，请选择对应领域`);
  const route = `/cls/subject/${topicId}`;
  const existingRoute = db
    .prepare(
      "SELECT id,enabled FROM rsshub_routes WHERE domain_id=? AND path=?",
    )
    .get(String(domain.id), route) as Row | undefined;
  db.exec("SAVEPOINT follow_cls_topic");
  try {
    const technologyId = existingTechnology
      ? String(existingTechnology.id)
      : createTechnology(db, { name, domainId: domain.id });
    const subscriptionId = existingRoute
      ? String(existingRoute.id)
      : String(
          db
            .prepare(
              "INSERT INTO rsshub_routes(id,domain_id,name,path,enabled,last_pull_at,last_error,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?) RETURNING id",
            )
            .get(
              crypto.randomUUID(),
              String(domain.id),
              `财联社话题：${name}`,
              route,
              1,
              null,
              null,
              new Date().toISOString(),
              new Date().toISOString(),
            )?.id,
        );
    if (existingRoute && !existingRoute.enabled)
      db.prepare(
        "UPDATE rsshub_routes SET enabled=1,updated_at=? WHERE id=?",
      ).run(new Date().toISOString(), subscriptionId);
    db.prepare(
      "UPDATE technologies SET watch_state='watched',updated_at=? WHERE id=?",
    ).run(new Date().toISOString(), technologyId);
    db.exec("RELEASE SAVEPOINT follow_cls_topic");
    return { technologyId, subscriptionId, route };
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT follow_cls_topic");
    db.exec("RELEASE SAVEPOINT follow_cls_topic");
    throw error;
  }
}
