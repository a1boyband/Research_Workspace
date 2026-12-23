const endpoints = { limit_up: "limit-up-pool", limit_down: "limit-down-pool", failed_limit: "limit-break-pool" };
const size = 200;

async function requestPage(url, apiKey, fetchImpl) {
  for (let attempt = 0; ; attempt++) {
    let response;
    try {
      response = await fetchImpl(url, { headers: { "X-api-key": apiKey }, redirect: "error", signal: AbortSignal.timeout(20000) });
    } catch {
      if (attempt >= 3) throw new Error("同花顺网络请求失败");
    }
    if (response?.ok) {
      const payload = await response.json();
      if (payload?.code === 0) return payload.data;
      if (attempt >= 3 || ![4001, 5001, 5002, 5003].includes(payload?.code)) throw new Error(`同花顺业务错误 ${payload?.code ?? "未知"}`);
    } else if (response && (attempt >= 3 || (response.status !== 429 && response.status < 500))) {
      throw new Error(`同花顺 HTTP ${response.status}`);
    }
    await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt));
  }
}

function time(value) {
  return typeof value === "string" && /^\d{2}:\d{2}$/.test(value) ? `${value}:00` : null;
}

/** @param {string} kind @param {string} date @param {{apiKey?: string, fetchImpl?: typeof fetch}} options */
export async function fetchHithinkEmotionPool(kind, date, { apiKey, fetchImpl = fetch } = {}) {
  if (!apiKey) throw new Error("未配置同花顺 API Key");
  const endpoint = endpoints[kind];
  if (!endpoint) throw new Error("未知同花顺股池类型");
  const dateMs = Date.parse(`${date}T00:00:00+08:00`);
  if (!Number.isFinite(dateMs)) throw new Error("交易日期无效");
  const rows = [];
  let expectedTotal;
  for (let page = 1; ; page++) {
    const url = new URL(`https://fuyao.aicubes.cn/api/a-share/special-data/${endpoint}`);
    url.search = new URLSearchParams({ date_ms: String(dateMs), page: String(page), size: String(size) }).toString();
    const { pagination, item } = await requestPage(url, apiKey, fetchImpl) ?? {};
    if (!Array.isArray(item) || !Number.isInteger(pagination?.total) || pagination.total < 0 || pagination.page !== page || pagination.size !== size || !Number.isInteger(pagination.pages) || (pagination.pages !== Math.ceil(pagination.total / size) && !(pagination.total === 0 && pagination.pages === 1))) {
      throw new Error(`同花顺 ${kind} 分页格式异常`);
    }
    expectedTotal ??= pagination.total;
    if (pagination.total !== expectedTotal) throw new Error(`同花顺 ${kind} 分页期间总数变化`);
    rows.push(...item);
    if (page >= pagination.pages) break;
  }
  if (rows.length !== expectedTotal || new Set(rows.map(row => row.ticker)).size !== rows.length) throw new Error(`同花顺 ${kind} 股池不完整`);
  return rows.map(row => {
    if (!/^\d{6}$/.test(row.ticker) || typeof row.name !== "string" || (kind === "limit_up" && !Number.isInteger(row.continue_day_cnt))) throw new Error(`同花顺 ${kind} 股票字段异常`);
    return { c: row.ticker, n: row.name, isSt: row.is_st === true, lbc: row.continue_day_cnt, firstLimitAt: time(row.first_limit_time), lastLimitAt: time(row.last_limit_time ?? row.limit_up_time), reason: row.limit_up_reason ?? null };
  });
}
