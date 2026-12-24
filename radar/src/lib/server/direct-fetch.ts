import { Agent, ProxyAgent } from "undici";
import { mxMarketResponse } from "./miaoxiang.mjs";
import { isPush2Disconnect, Push2RateLimitError, withEastmoneyBudget } from "./eastmoney-gateway.mjs";

// AKShare 1.20.65 recognises numbered push2 subdomains as well.
const eastmoneyHost = /^(?:\d+\.)?push2(?:his|ex|delay)?\.eastmoney\.com$/;
const pendingEastmoney = new Map<string, Promise<{ status: number; headers: Headers; bytes: ArrayBuffer }>>();
const directDispatcher = new Agent();

export function akshareEastmoneyUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || !eastmoneyHost.test(url.hostname)) return url.toString();
  // v1.20.65 stock_fund_flow_individual_hist_em and
  // stock_fund_flow_sector_hist_em both use daykline/get.
  if (url.pathname === "/api/qt/stock/fflow/kline/get") url.pathname = "/api/qt/stock/fflow/daykline/get";
  if (!url.searchParams.has("ut")) {
    if (url.pathname === "/api/qt/clist/get") url.searchParams.set("ut", "bd1d9ddb04089700cf9c27f6f7426281");
    else if (url.pathname === "/api/qt/stock/kline/get") url.searchParams.set("ut", "7eea3edcaed734bea9cbfc24409ed989");
    else if (url.pathname === "/api/qt/stock/fflow/daykline/get") url.searchParams.set("ut", "b2884a393a59ad64002292a3e90d46a5");
  }
  return url.toString();
}

function proxyUrl() {
  const value = process.env.RADAR_EASTMONEY_PROXY_URL || process.env.HTTPS_PROXY || process.env.https_proxy;
  if (!value) return null;
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("东财代理地址必须为 HTTP(S) URL");
  return value;
}

async function readWithDispatcher(url: string, init: RequestInit, dispatcher: Agent | ProxyAgent) {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000), dispatcher } as RequestInit);
    return { status: response.status, headers: response.headers, bytes: await response.arrayBuffer() };
  } finally { await dispatcher.close(); }
}

async function eastmoneyAttempt(url: string, init: RequestInit) {
  const proxy = proxyUrl();
  try {
    const result = await readWithDispatcher(url, init, new Agent());
    if (!proxy || ![500, 502, 503, 504].includes(result.status)) return result;
  } catch (error) {
    if (isPush2Disconnect(error)) throw new Push2RateLimitError(error);
    if (!proxy) throw error;
  }
  return readWithDispatcher(url, init, new ProxyAgent(proxy!));
}

/** Public GETs keep their existing parsers; requests use AKShare 1.20.65's
 * fresh connection, retry statuses, backoff and push2 disconnect rules. */
export async function directFetch(url: string, init: RequestInit = {}) {
  const target = new URL(url);
  if (target.hostname === "eastmoney.com" || target.hostname.endsWith(".eastmoney.com"))
    throw new Error("东方财富数据接口已停用，请使用腾讯数据源");
  // Migrate only exact security identities whose natural-language response can
  // be validated. Catalogs/board aliases require a separate screening protocol.
  if (process.env.EM_API_KEY?.trim() && target.protocol === "https:" && eastmoneyHost.test(target.hostname) &&
      (init.method || "GET").toUpperCase() === "GET" &&
      /^[01]\.\d{6}$/.test(target.searchParams.get("secid") || "") &&
      ["/api/qt/stock/get", "/api/qt/stock/kline/get"].includes(target.pathname))
    return mxMarketResponse(url);
  if (target.protocol !== "https:" || !eastmoneyHost.test(target.hostname) || (init.method || "GET").toUpperCase() !== "GET")
    return fetch(url, { ...init, dispatcher: directDispatcher } as RequestInit);
  const key = akshareEastmoneyUrl(url);
  let task = pendingEastmoney.get(key);
  if (!task) {
    task = withEastmoneyBudget(() => eastmoneyAttempt(key, init));
    pendingEastmoney.set(key, task);
    void task.finally(() => { if (pendingEastmoney.get(key) === task) pendingEastmoney.delete(key); }).catch(() => {});
  }
  const result = await task;
  return new Response(result.bytes.slice(0), { status: result.status, headers: result.headers });
}
