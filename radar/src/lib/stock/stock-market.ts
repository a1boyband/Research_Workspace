import { aShareBoard, normalizeAShareTicker } from "./a-share";
import { commercializationScore, investmentZone } from "./investment-scoring";
import type { WinnerFactors } from "./winner-scoring";

export type StockQuote = {
  ticker: string;
  name: string;
  board: string;
  priceCny: number;
  previousCloseCny: number | null;
  changePercent: number | null;
  marketCapCny100m: number | null;
  peTtm: number | null;
  pb: number | null;
  return6mPct: number | null;
  pricePosition1y: number | null;
  asOf: string;
  fetchedAt: string;
  quoteUrl: string;
  historyUrl: string;
  error: string | null;
};

type QuotePayload = { rc?: number; data?: Record<string, unknown> | null };
type KlinePayload = {
  rc?: number;
  data?: { code?: string; klines?: unknown } | null;
};

const finite = (value: unknown) => {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
};
const positive = (value: unknown) => {
  const number = finite(value);
  return number != null && number > 0 ? number : null;
};
const round = (value: number) => Math.round(value * 10) / 10;

export function stockDataUrls(ticker: string, today = new Date()) {
  const code = normalizeAShareTicker(ticker);
  if (!code) throw new Error("仅支持沪深主板、创业板和科创板六位 A 股代码");
  const secid = `${aShareBoard(code)?.startsWith("上证") || aShareBoard(code) === "科创板" ? 1 : 0}.${code}`;
  const end = today.toISOString().slice(0, 10).replaceAll("-", "");
  const startDate = new Date(today);
  startDate.setUTCFullYear(startDate.getUTCFullYear() - 1);
  startDate.setUTCDate(startDate.getUTCDate() - 7);
  const beg = startDate.toISOString().slice(0, 10).replaceAll("-", "");
  const quoteUrl = new URL("https://push2.eastmoney.com/api/qt/stock/get");
  quoteUrl.searchParams.set("secid", secid);
  quoteUrl.searchParams.set(
    "fields",
    "f57,f58,f43,f60,f116,f162,f167,f170,f124",
  );
  const historyUrl = new URL(
    "https://push2his.eastmoney.com/api/qt/stock/kline/get",
  );
  for (const [key, value] of Object.entries({
    secid,
    klt: "101",
    fqt: "1",
    beg,
    end,
    lmt: "320",
    fields1: "f1,f2,f3,f4,f5,f6",
    fields2: "f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61",
  }))
    historyUrl.searchParams.set(key, value);
  return {
    code,
    quoteUrl: quoteUrl.toString(),
    historyUrl: historyUrl.toString(),
  };
}

export function parseStockMarketResponse(
  ticker: string,
  quote: QuotePayload,
  history: KlinePayload,
  urls: { quoteUrl: string; historyUrl: string },
  fetchedAt = new Date().toISOString(),
): StockQuote {
  const code = normalizeAShareTicker(ticker);
  if (
    !code ||
    quote.rc !== 0 ||
    !quote.data ||
    history.rc !== 0 ||
    !history.data
  )
    throw new Error("行情接口未返回有效的 A 股数据");
  const data = quote.data;
  if (String(data.f57) !== code || String(history.data.code) !== code)
    throw new Error("行情接口股票代码与请求不匹配");
  const name = String(data.f58 || "")
    .trim()
    .slice(0, 50);
  const price = positive(data.f43);
  if (!name || !price) throw new Error("行情接口缺少股票名称或股价");
  const rows = Array.isArray(history.data.klines) ? history.data.klines : [];
  const closes = rows
    .flatMap((line) => {
      if (typeof line !== "string") return [];
      const [date, , close] = line.split(",");
      const price = positive(close);
      return /^\d{4}-\d{2}-\d{2}$/.test(date) && price ? [{ date, price }] : [];
    })
    .sort((a, b) => a.date.localeCompare(b.date));
  const latest = closes.at(-1);
  if (!latest) throw new Error("日线接口没有可核对的交易日期");
  const sixMonthsAgo = new Date(`${latest.date}T00:00:00Z`);
  sixMonthsAgo.setUTCMonth(sixMonthsAgo.getUTCMonth() - 6);
  const target = sixMonthsAgo.toISOString().slice(0, 10);
  const baseline = [...closes].reverse().find((row) => row.date <= target);
  const recent = closes.filter(
    (row) =>
      row.date >=
      new Date(new Date(`${latest.date}T00:00:00Z`).getTime() - 366 * 86400000)
        .toISOString()
        .slice(0, 10),
  );
  const low = Math.min(...recent.map((row) => row.price));
  const high = Math.max(...recent.map((row) => row.price));
  const cap = positive(data.f116);
  const pe = positive(data.f162);
  const pb = positive(data.f167);
  return {
    ticker: code,
    name,
    board: aShareBoard(code)!,
    priceCny: round(price / 100),
    previousCloseCny:
      positive(data.f60) == null ? null : round(positive(data.f60)! / 100),
    changePercent:
      finite(data.f170) == null ? null : round(finite(data.f170)! / 100),
    marketCapCny100m: cap == null ? null : round(cap / 100_000_000),
    peTtm: pe == null ? null : round(pe / 100),
    pb: pb == null ? null : round(pb / 100),
    return6mPct: baseline
      ? round((latest.price / baseline.price - 1) * 100)
      : null,
    pricePosition1y:
      recent.length >= 100 && high > low
        ? round(((latest.price - low) / (high - low)) * 100)
        : null,
    asOf: latest.date,
    fetchedAt,
    quoteUrl: urls.quoteUrl,
    historyUrl: urls.historyUrl,
    error: null,
  };
}

export function stockPriceProxy(
  factors: WinnerFactors | null,
  quote: StockQuote | undefined,
) {
  if (
    !factors ||
    !quote ||
    quote.return6mPct == null ||
    quote.pricePosition1y == null
  )
    return null;
  const ageDays =
    (Date.now() - Date.parse(`${quote.asOf}T00:00:00Z`)) / 86400000;
  if (ageDays > 7 || ageDays < -2) return null;
  const momentum = Math.max(
    0,
    Math.min(100, ((quote.return6mPct + 30) / 150) * 100),
  );
  const expectationScore = round(momentum * 0.6 + quote.pricePosition1y * 0.4);
  const commercialization = commercializationScore(factors);
  return {
    expectationScore,
    commercializationScore: commercialization,
    marketCapCny100m: quote.marketCapCny100m,
    opportunityScore: round(
      (commercialization * (100 - expectationScore)) / 100,
    ),
    zone: investmentZone(expectationScore, commercialization),
    asOf: quote.asOf,
    mode: "行情代理" as const,
  };
}
