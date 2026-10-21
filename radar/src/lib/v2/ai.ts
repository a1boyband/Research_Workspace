import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isIP } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { directFetch } from "@/lib/server/direct-fetch";
import { audit, getStore } from "./store";

type Row = Record<string, any>;
export type Profile = {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  taskModel: string;
  apiKey: string;
};
const now = () => new Date().toISOString();
const keyPath = () =>
  process.env.RADAR_AI_KEY_FILE || join(process.cwd(), "data", ".ai-key");
function encryptionKey() {
  const path = keyPath();
  if (!existsSync(/* turbopackIgnore: true */ path)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, randomBytes(32), { mode: 0o600 });
  }
  const key = readFileSync(/* turbopackIgnore: true */ path);
  if (key.length !== 32) throw new Error("AI 密钥加密文件无效");
  return key;
}
function encrypt(value: string) {
  if (!value) return "";
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), body]
    .map((part) => part.toString("base64url"))
    .join(".");
}
function decrypt(value: string) {
  if (!value) return "";
  const [iv, tag, body] = value
    .split(".")
    .map((part) => Buffer.from(part, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString(
    "utf8",
  );
}
function baseUrl(value: unknown) {
  const url = new URL(String(value || ""));
  const local = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error("AI API URL 无效");
  url.pathname = url.pathname
    .replace(/\/(?:responses|chat\/completions)\/?$/, "/")
    .replace(/\/+$/, "");
  return url.toString().replace(/\/$/, "");
}
export function saveProfile(db: DatabaseSync, input: Row) {
  const id = input.id ? String(input.id) : randomUUID();
  const existing = db
    .prepare("SELECT * FROM ai_profiles WHERE id=?")
    .get(id) as Row | undefined;
  const name = String(input.name || "")
    .trim()
    .slice(0, 100);
  const model = String(input.model || "")
    .trim()
    .slice(0, 100);
  if (!name || !model) throw new Error("配置名称和推理模型不能为空");
  const url = baseUrl(input.baseUrl);
  const cipher = input.apiKey
    ? encrypt(String(input.apiKey).trim())
    : String(existing?.api_key_cipher || "");
  if (!cipher) throw new Error("API Key 不能为空");
  db.prepare(
    `INSERT INTO ai_profiles VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,base_url=excluded.base_url,model=excluded.model,task_model=excluded.task_model,api_key_cipher=excluded.api_key_cipher,updated_at=excluded.updated_at`,
  ).run(
    id,
    name,
    url,
    model,
    String(input.taskModel || model)
      .trim()
      .slice(0, 100),
    cipher,
    existing?.created_at || now(),
    now(),
  );
  audit(db, "ai_profile", id, existing ? "update" : "create", {
    name,
    url,
    model,
  });
  return id;
}
export function activateProfile(db: DatabaseSync, id: string) {
  if (!db.prepare("SELECT 1 FROM ai_profiles WHERE id=?").get(id))
    throw new Error("模型配置不存在");
  db.prepare(
    "INSERT INTO settings VALUES('active_profile_id',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
  ).run(id);
  audit(db, "ai_profile", id, "activate", {});
}
export function deleteProfile(db: DatabaseSync, id: string) {
  const active = db
    .prepare("SELECT value FROM settings WHERE key='active_profile_id'")
    .get() as Row | undefined;
  if (active?.value === id) throw new Error("当前使用中的模型不能删除");
  db.prepare("DELETE FROM ai_profiles WHERE id=?").run(id);
  audit(db, "ai_profile", id, "delete", {});
}
export function loadProfile(db = getStore(), id?: string): Profile {
  const profileId =
    id ||
    (
      db
        .prepare("SELECT value FROM settings WHERE key='active_profile_id'")
        .get() as Row | undefined
    )?.value;
  if (!profileId) throw new Error("请先在系统配置中启用一个模型");
  const row = db
    .prepare("SELECT * FROM ai_profiles WHERE id=?")
    .get(profileId) as Row | undefined;
  if (!row) throw new Error("模型配置不存在");
  return {
    id: String(row.id),
    name: String(row.name),
    baseUrl: baseUrl(row.base_url),
    model: String(row.model),
    taskModel: String(row.task_model || row.model),
    apiKey: decrypt(String(row.api_key_cipher)),
  };
}
function deepSeekToolsBase(profile: Profile) {
  const url = new URL(profile.baseUrl);
  if (url.hostname !== "api.deepseek.com")
    throw new Error("DeepSeek Search/Fetch 仅支持 DeepSeek 官方 API 地址");
  return `${url.origin}/v1/tools`;
}
export function isOfficialDeepSeek(profile: Profile) {
  try { return new URL(profile.baseUrl).hostname === "api.deepseek.com"; }
  catch { return false; }
}
function responsesEndpoint(profile: Profile) {
  const base = profile.baseUrl.replace(/\/+$/, "");
  return base.endsWith("/v1") ? `${base}/responses` : `${base}/v1/responses`;
}
async function postJson(
  url: string,
  profile: Profile,
  body: unknown,
  timeout = 120000,
) {
  const response = await directFetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${profile.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const text = await response.text();
  if (!response.ok)
    throw new Error(`HTTP ${response.status}：${text.slice(0, 500)}`);
  try {
    return JSON.parse(text) as Row;
  } catch {
    throw new Error(`接口未返回有效 JSON：${text.slice(0, 250)}`);
  }
}
export async function searchWeb(profile: Profile, query: string, count = 5) {
  if (!query.trim() || query.length > 128)
    throw new Error("搜索词应为 1–128 字符");
  const body = await postJson(
    `${deepSeekToolsBase(profile)}/search`,
    profile,
    { query, count: Math.min(10, Math.max(1, count)), need_content: false },
    45000,
  );
  return Array.isArray(body.results) ? (body.results as Row[]) : [];
}
export function parseResponsesSearch(body: Row) {
  const output = Array.isArray(body.output) ? body.output as Row[] : [];
  const calls = output.filter((item) => item?.type === "web_search_call" && item.status === "completed");
  const sources = new Map<string, string>();
  for (const call of calls) {
    const action = call.action && typeof call.action === "object" ? call.action as Row : {};
    for (const source of Array.isArray(action.sources) ? action.sources as Row[] : []) {
      if (typeof source?.url !== "string") continue;
      try {
        const url = publicUrl(source.url);
        sources.set(url, source.url);
      } catch { /* ignore non-public search results */ }
    }
  }
  if (!calls.length || !sources.size)
    throw new Error("模型接口未执行 web_search 或未返回可核查来源；请检查 Magpie 的联网搜索配置");
  let proposed: Row;
  try { proposed = parseJsonResponse(body); }
  catch { throw new Error("联网搜索已有来源，但模型未返回可解析的检索结果 JSON"); }
  const rows = Array.isArray(proposed.results) ? proposed.results as Row[] : [];
  const results: Row[] = [];
  for (const row of rows.slice(0, 10)) {
    if (typeof row?.url !== "string") continue;
    let canonical: string;
    try { canonical = publicUrl(row.url); } catch { continue; }
    const url = sources.get(canonical);
    if (!url) continue;
    results.push({
      url, title: String(row.title || "").slice(0, 300),
      summary: String(row.summary || "").slice(0, 1000),
      site_name: new URL(url).hostname,
      date: String(row.date || "").slice(0, 30),
    });
  }
  if (!results.length)
    throw new Error("联网搜索有来源，但模型返回的 URL 与搜索来源不一致");
  return results;
}
export async function searchWithResponses(db: DatabaseSync, profile: Profile, query: string, jobId: string) {
  if (!query.trim() || query.length > 128) throw new Error("搜索词应为 1–128 字符");
  const id = randomUUID();
  const request = {
    model: profile.taskModel,
    instructions: "必须调用 web_search 搜索实时网页。只输出 JSON，逐条列出实际搜索结果，不得编造来源 URL 或将推断当成原文。",
    input: `检索：${query}。返回最多 5 条与问题相关的网页线索，格式：{"results":[{"title":"","url":"https://","summary":"与检索词直接相关的简短事实摘要","date":"YYYY-MM-DD或空字符串"}]}。URL 必须来自刚执行的搜索。`,
    tools: [{ type: "web_search" }],
    tool_choice: "required",
    stream: false,
  };
  db.prepare("INSERT INTO ai_runs(id,job_id,kind,model,request_json,response_json,status,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .run(id, jobId, "responses-web-search", profile.taskModel, JSON.stringify(request), "", "running", now());
  try {
    const body = await postJson(responsesEndpoint(profile), profile, request, 120000);
    db.prepare("UPDATE ai_runs SET response_json=? WHERE id=?").run(JSON.stringify(body), id);
    const result = parseResponsesSearch(body);
    db.prepare("UPDATE ai_runs SET status='success',completed_at=? WHERE id=?").run(now(), id);
    return result;
  } catch (error) {
    db.prepare("UPDATE ai_runs SET status='error',error=?,completed_at=? WHERE id=?")
      .run(error instanceof Error ? error.message : String(error), now(), id);
    throw error;
  }
}
function publicUrl(raw: string) {
  const url = new URL(raw);
  const host = url.hostname.toLowerCase();
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    host === "localhost" ||
    host.endsWith(".local") ||
    isIP(host)
  )
    throw new Error("仅允许公开网页地址");
  return url.toString();
}
export async function fetchPage(profile: Profile, url: string) {
  const body = await postJson(
    `${deepSeekToolsBase(profile)}/fetch`,
    profile,
    { url: publicUrl(url) },
    45000,
  );
  return {
    title: String(body.title || ""),
    content: String(body.content || "").slice(0, 30000),
  };
}
export async function loggedToolCall<T>(
  db: DatabaseSync,
  jobId: string,
  kind: "deepseek-search" | "deepseek-fetch",
  request: Row,
  call: () => Promise<T>,
) {
  const id = randomUUID();
  db.prepare("INSERT INTO ai_runs(id,job_id,kind,model,request_json,response_json,status,created_at) VALUES(?,?,?,?,?,?,?,?)").run(
    id, jobId, kind, "DeepSeek Search/Fetch", JSON.stringify(request), "", "running", now(),
  );
  try {
    const result = await call();
    db.prepare("UPDATE ai_runs SET response_json=?,status='success',completed_at=? WHERE id=?").run(JSON.stringify(result),now(),id);
    return result;
  } catch (error) {
    db.prepare("UPDATE ai_runs SET status='error',error=?,completed_at=? WHERE id=?").run(error instanceof Error ? error.message : String(error),now(),id);
    throw error;
  }
}
function responseText(body: Row) {
  if (typeof body.output_text === "string" && body.output_text)
    return body.output_text;
  const pieces: string[] = [];
  for (const item of Array.isArray(body.output) ? body.output : []) {
    if (!item || typeof item !== "object") continue;
    for (const content of Array.isArray((item as Row).content)
      ? ((item as Row).content as Row[])
      : [])
      if (content.type === "output_text" && typeof content.text === "string")
        pieces.push(content.text);
  }
  return pieces.join("\n");
}
export function parseJsonResponse(body: Row) {
  const text = responseText(body).trim();
  if (!text) throw new Error("模型未返回正文");
  const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try {
    return JSON.parse(cleaned) as Row;
  } catch {
    /* allow a surrounding explanation */
  }
  const first = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");
  if (first < 0 || last <= first) throw new Error("模型未返回可解析 JSON");
  try {
    return JSON.parse(cleaned.slice(first, last + 1)) as Row;
  } catch {
    throw new Error("模型返回的 JSON 不完整或格式错误");
  }
}
export async function askModel(
  db: DatabaseSync,
  profile: Profile,
  kind: string,
  prompt: string,
  jobId?: string,
  taskModel = false,
) {
  const id = randomUUID();
  const model = taskModel ? profile.taskModel : profile.model;
  const request = {
    model,
    instructions: kind === "technology-l1-screen"
      ? "你是严谨的产业研究员。依据提供的联网搜索结果摘要与其来源 URL 作初步 L1 企业判断；不要求再次核对网页原文。区分已披露事实、推断与未知，不把技术需求说成已确认采用。只输出 JSON。"
      : "你是严谨的技术投资资料分析员。只依据提供的原文片段回答，区分事实、推断与未知。不要编造客户、订单、阶段、数字或来源。只输出 JSON。",
    input: prompt,
    stream: false,
  };
  db.prepare(
    "INSERT INTO ai_runs(id,job_id,kind,model,request_json,response_json,status,created_at) VALUES(?,?,?,?,?,?,?,?)",
  ).run(
    id,
    jobId || null,
    kind,
    model,
    JSON.stringify(request),
    "",
    "running",
    now(),
  );
  try {
    const response = await postJson(responsesEndpoint(profile), profile, request, 600000);
    db.prepare("UPDATE ai_runs SET response_json=? WHERE id=?").run(JSON.stringify(response),id);
    const result = parseJsonResponse(response);
    db.prepare(
      "UPDATE ai_runs SET response_json=?,status='success',completed_at=? WHERE id=?",
    ).run(JSON.stringify(response), now(), id);
    return result;
  } catch (error) {
    db.prepare(
      "UPDATE ai_runs SET status='error',error=?,completed_at=? WHERE id=?",
    ).run(error instanceof Error ? error.message : String(error), now(), id);
    throw error;
  }
}
export async function probeProfile(db: DatabaseSync, id: string) {
  const profile = loadProfile(db, id);
  const base = profile.baseUrl.replace(/\/+$/, "");
  const endpoint = base.endsWith("/v1")
    ? `${base}/responses`
    : `${base}/v1/responses`;
  const body = await postJson(
    endpoint,
    profile,
    {
      model: profile.taskModel,
      instructions: "只回答 OK。",
      input: "连接探测",
      stream: false,
    },
    30000,
  );
  return {
    ok: Boolean(responseText(body)),
    model: profile.taskModel,
    response: responseText(body).slice(0, 200),
  };
}
