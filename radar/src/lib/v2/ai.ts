import { modelForTask } from "./model-routing";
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
import { cachedAnalysis, inputHash } from "./incremental-cache";
import { assertJobActive, metric, requestSignal } from "./ai-runtime";
import { withAiRequest } from "./concurrency";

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
  operation?: string,
) {
  return withAiRequest(() => postJsonUnqueued(url, profile, body, timeout, operation));
}
async function postJsonUnqueued(
  url: string,
  profile: Profile,
  body: unknown,
  timeout = 120000,
  operation?: string,
) {
  const started = Date.now();
  const deadline = started + Math.min(timeout, 300000);
  const requestKind = operation || (url.endsWith("/search") ? "search" : url.endsWith("/fetch") ? "fetch" : "model");
  let attemptStarted = started;
  let attempts = 0;
  let response: Response | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    assertJobActive();
    if (Date.now() >= deadline) throw new Error("AI 请求达到总时限，停止重试");
    attempts = attempt + 1;
    attemptStarted = Date.now();
    const signal = requestSignal(Math.max(1,deadline-Date.now()));
    try {
      response = await directFetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${profile.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal,
      });
    } catch (error) {
      metric(requestKind,{attempt:attempts,duration:Date.now()-attemptStarted,status:"error"});
      const cause = error instanceof Error ? error.cause as { code?: string } | undefined : undefined;
      throw new Error(`AI 请求失败（${Date.now() - started}ms，尝试 ${attempt + 1} 次）：${error instanceof Error ? error.message : String(error)}${cause?.code ? ` [${cause.code}]` : ""}；未自动重发可能已计费的请求`);
    }
    if (![429, 502, 503, 504].includes(response.status) || attempt === 2) break;
    const retryAfter = response.headers.get("retry-after");
    const delay = retryAfter ? (/^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now()) : 1000 * 2 ** attempt;
    if (!Number.isFinite(delay) || delay > 30000 || Date.now()+delay >= deadline) break;
    metric(requestKind,{attempt:attempts,duration:Date.now()-attemptStarted,status:`HTTP ${response.status}`});
    await response.body?.cancel();
    await new Promise((resolve) => setTimeout(resolve, Math.max(250, delay)));
  }
  if (!response) throw new Error("AI 接口未返回响应");
  let text: string;
  try { text = await response.text(); }
  catch (error) { metric(requestKind,{attempt:attempts,duration:Date.now()-attemptStarted,status:"body-error"}); throw error; }
  if (!response.ok) {
    metric(requestKind,{attempt:attempts,duration:Date.now()-attemptStarted,status:`HTTP ${response.status}`});
    throw new Error(`HTTP ${response.status}：${text.slice(0, 500)}`);
  }
  try {
    const parsed = JSON.parse(text) as Row;
    metric(requestKind,{attempt:attempts,duration:Date.now()-attemptStarted,usage:parsed.usage});
    return parsed;
  } catch {
    metric(requestKind,{attempt:attempts,duration:Date.now()-attemptStarted,status:"invalid-json"});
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
    // Web search is a high-volume retrieval task; route it through the configured task model (Luna).
    model: profile.taskModel,
    instructions: "必须调用 web_search 搜索实时网页。只输出 JSON，逐条列出实际搜索结果，不得编造来源 URL 或将推断当成原文。",
    input: `检索：${query}。返回最多 5 条与问题相关的网页线索，格式：{"results":[{"title":"","url":"https://","summary":"与检索词直接相关的简短事实摘要","date":"YYYY-MM-DD或空字符串"}]}。URL 必须来自刚执行的搜索。`,
    tools: [{ type: "web_search" }],
    tool_choice: "required",
    include: ["web_search_call.action.sources"],
    stream: false,
  };
  db.prepare("INSERT INTO ai_runs(id,job_id,kind,model,request_json,response_json,status,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .run(id, jobId, "responses-web-search", profile.taskModel, JSON.stringify(request), "", "running", now());
  try {
    const body = await postJson(responsesEndpoint(profile), profile, request, 120000, "responses-web-search");
    db.prepare("UPDATE ai_runs SET response_json=? WHERE id=?").run(JSON.stringify(body), id);
    let result;
    try { result = parseResponsesSearch(body); }
    catch (error) { metric("responses-web-search-validation", { status: "error" }); throw error; }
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
    content: String(body.content || "").slice(0, 200000),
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
  if (body.status === "incomplete" || body.status === "failed" || body.error)
    throw new Error(`模型响应未完成：${JSON.stringify(body.incomplete_details || body.error || body.status)}`);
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
export function parseWebSearchResearch(body: Row) {
  const output = Array.isArray(body.output) ? body.output as Row[] : [];
  const calls = output.filter((item) => item?.type === "web_search_call" && item.status === "completed");
  if (!calls.length) throw new Error("模型未执行 web_search，无法核查估值证据");
  const searched = new Set<string>();
  const opened = new Set<string>();
  const cited = new Set<string>();
  const addPublic = (target: Set<string>, value: unknown) => {
    if (typeof value !== "string") return;
    try { target.add(publicUrl(value)); } catch { /* discard non-public links */ }
  };
  for (const call of calls) {
    const action = call.action && typeof call.action === "object" ? call.action as Row : {};
    if (action.type === "open_page" || action.type === "find_in_page") addPublic(opened, action.url);
    for (const source of Array.isArray(action.sources) ? action.sources as Row[] : [])
      addPublic(searched, source?.url);
  }
  for (const item of output.filter((entry) => entry?.type === "message"))
    for (const content of Array.isArray(item.content) ? item.content as Row[] : [])
      for (const annotation of Array.isArray(content.annotations) ? content.annotations as Row[] : [])
        if (annotation?.type === "url_citation") addPublic(cited, annotation.url);
  return { result: parseJsonResponse(body), searchedUrls: [...searched], openedUrls: [...opened], citedUrls: [...cited] };
}

/** Let a Responses-compatible model inspect live pages itself, preserving the tool actions for audit. */
export async function askModelWithWebSearch(db: DatabaseSync, profile: Profile, kind: string, prompt: string, jobId: string) {
  const id = randomUUID();
  const request = {
    model: profile.model,
    instructions: "你是严谨的投资资料分析员。必须调用 web_search 查找并打开财报或公司公告页面，核对公司、产品、期间、单位与原文。搜索摘要仅是线索，未打开的网页不能当作原文。将引用 URL 与短原文片段写入 JSON；打不开或无法核对时明确列出缺口，不编造财务、订单或估值数字。只输出 JSON。",
    input: prompt,
    tools: [{ type: "web_search", search_context_size: "high" }],
    tool_choice: "required",
    include: ["web_search_call.action.sources"],
    stream: false,
  };
  db.prepare("INSERT INTO ai_runs(id,job_id,kind,model,request_json,response_json,status,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .run(id, jobId, kind, profile.model, JSON.stringify(request), "", "running", now());
  try {
    const response = await postJson(responsesEndpoint(profile), profile, request, 600000, kind);
    db.prepare("UPDATE ai_runs SET response_json=? WHERE id=?").run(JSON.stringify(response), id);
    const parsed = parseWebSearchResearch(response);
    db.prepare("UPDATE ai_runs SET status='success',completed_at=? WHERE id=?").run(now(), id);
    return parsed;
  } catch (error) {
    db.prepare("UPDATE ai_runs SET status='error',error=?,completed_at=? WHERE id=?")
      .run(error instanceof Error ? error.message : String(error), now(), id);
    throw error;
  }
}
export async function askModel(
  db: DatabaseSync, profile: Profile, kind: string, prompt: string,
  jobId?: string, validate?: (value: Row) => boolean,
) {
  const job = jobId ? db.prepare("SELECT kind,subject_id FROM ai_jobs WHERE id=?").get(jobId) as Row | undefined : undefined;
  assertJobActive();
  const call = async () => {
    try { return await askModelUncached(db,profile,kind,prompt,jobId); }
    catch (error) {
      if (!/模型未返回可解析 JSON|模型返回的 JSON 不完整或格式错误/.test(String(error))) throw error;
      assertJobActive();
      return askModelUncached(db,profile,kind,`${prompt}\n上次输出无法解析为JSON。仅修正格式，返回一个完整JSON对象，不输出Markdown或说明；不可编造缺失事实。`,jobId);
    }
  };
  if (!job || !validate) return call();
  return cachedAnalysis(db, profile, `checkpoint:${kind}`, `${job.kind}:${job.subject_id}:${modelForTask(profile, kind)}:${inputHash(prompt)}`,
    prompt, call, 1, validate);
}
async function askModelUncached(
  db: DatabaseSync,
  profile: Profile,
  kind: string,
  prompt: string,
  jobId?: string,
) {
  const id = randomUUID();
  const model = modelForTask(profile, kind);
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
    const response = await postJson(responsesEndpoint(profile), profile, request, 600000, kind);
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
