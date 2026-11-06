import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Agent, setGlobalDispatcher } from "undici";
import { clsCategories, collectTodayTelegraphs } from "./cls-telegraph-day.mjs";

for (const name of [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "PROXY_URI",
  "PROXY_URIS",
  "PROXY_PROTOCOL",
  "PROXY_HOST",
  "PROXY_PORT",
  "PROXY_AUTH",
  "PROXY_URL_REGEX",
  "PROXY_STRATEGY",
  "PROXY_FAILOVER_TIMEOUT",
  "PROXY_HEALTH_CHECK_INTERVAL",
  "PAC_URI",
  "PAC_SCRIPT",
  "GLOBAL_AGENT_HTTP_PROXY",
  "GLOBAL_AGENT_HTTPS_PROXY",
])
  delete process.env[name];
setGlobalDispatcher(new Agent());

// The current npm build's random desktop header preset has no matching UA.
// RSSHub's documented stable crawler UA avoids that preset on Node/Windows.
process.env.NO_RANDOM_UA ??= "1";

const { init, request, registerRoute } = await import("rsshub");
const { registerRadarRoutes } = await import("./rsshub-custom-routes.mjs");

const port = Number(process.env.RADAR_RSSHUB_PORT || 1200);
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error("RADAR_RSSHUB_PORT 须为 1024–65535 的端口号");
}

const escapeXml = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[char],
  );

function validRoute(input) {
  if (
    !input.startsWith("/") ||
    input.startsWith("//") ||
    input.length > 600 ||
    /[\\#\r\n\t]/.test(input)
  )
    return false;
  try {
    const url = new URL(input, "http://127.0.0.1");
    return (
      url.origin === "http://127.0.0.1" &&
      /^\/[a-z0-9]/i.test(url.pathname) &&
      input
        .split("?")[0]
        .split("/")
        .every((part) => ![".", ".."].includes(decodeURIComponent(part)))
    );
  } catch {
    return false;
  }
}

function rssXml(data) {
  const items = Array.isArray(data.item) ? data.item.slice(0, 100) : [];
  const entries = items
    .map((item) => {
      const title = escapeXml(item.title);
      const link = escapeXml(item.link || item.guid || "");
      const description = escapeXml(item.description || item.content || "");
      const published = item.pubDate || item.date_published || item.date;
      const date =
        published && !Number.isNaN(new Date(published).getTime())
          ? `<pubDate>${escapeXml(new Date(published).toUTCString())}</pubDate>`
          : "";
      return `<item><title>${title}</title><link>${link}</link><guid>${escapeXml(item.guid || item.link || item.title)}</guid><description>${description}</description>${date}</item>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${escapeXml(data.title || "RSSHub")}</title><link>${escapeXml(data.link || "")}</link><description>${escapeXml(data.description || "")}</description>${entries}</channel></rss>`;
}

console.log("正在初始化本机 RSSHub npm 包…");
await init();
await registerRadarRoutes(registerRoute);

const server = createServer(async (req, res) => {
  const path = req.url || "";
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    res.writeHead(405).end();
    return;
  }
  if (path === "/healthz") {
    res
      .writeHead(200, { "Content-Type": "application/json; charset=utf-8" })
      .end(JSON.stringify({ ok: true, mode: "npm", package: "rsshub" }));
    return;
  }
  if (path.startsWith("/cls/telegraph/incremental?")) {
    try {
      const url = new URL(path, "http://127.0.0.1");
      if (url.pathname !== "/cls/telegraph/incremental") throw new Error("路径无效");
      const results = {};
      const errors = {};
      await Promise.all(clsCategories.map(async (category) => {
        const since = Number(url.searchParams.get(category));
        if (!Number.isSafeInteger(since) || since <= 0) throw new Error("增量游标无效");
        try { results[category] = await collectTodayTelegraphs({ category, since, maxPages: 100 }); }
        catch (error) { errors[category] = error instanceof Error ? error.message : "采集失败"; }
      }));
      if (!Object.keys(results).length) throw new Error(Object.values(errors).join("；") || "今日电报读取失败");
      const result = { categories: results, errors };
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" })
        .end(JSON.stringify(result));
    } catch (error) {
      const message = error instanceof Error ? error.message : "今日电报读取失败";
      res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" }).end(message.slice(0, 300));
    }
    return;
  }
  if (!validRoute(path)) {
    res.writeHead(400).end("Invalid RSSHub route");
    return;
  }
  try {
    const data = await request(path);
    if (!data || data.error || !Array.isArray(data.item)) {
      const detail = String(
        data?.error?.message || data?.error || "RSSHub 路由未返回文章",
      ).slice(0, 300);
      res
        .writeHead(502, { "Content-Type": "text/plain; charset=utf-8" })
        .end(detail);
      return;
    }
    const xml = rssXml(data);
    if (Buffer.byteLength(xml) > 2_000_000) {
      res.writeHead(502).end("RSSHub feed too large");
      return;
    }
    res
      .writeHead(200, { "Content-Type": "application/rss+xml; charset=utf-8" })
      .end(xml);
  } catch (error) {
    const detail =
      error instanceof Error ? error.message : "RSSHub request failed";
    console.error(`[RSSHub] ${path}: ${detail}`);
    const message = /Cannot read properties of null|itemList/i.test(detail)
      ? "RSSHub 路由无法解析目标网站当前页面（站点结构已变化）；请选择其他来源或更新路由"
      : detail;
    res
      .writeHead(502, { "Content-Type": "text/plain; charset=utf-8" })
      .end(message.slice(0, 300));
  }
});
server.listen(port, "127.0.0.1", () => {
  writeFileSync(
    join(process.cwd(), "data", "rsshub-server.json"),
    JSON.stringify({
      pid: process.pid,
      startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
      port,
    }),
  );
  console.log(`本机 RSSHub 已启动：http://127.0.0.1:${port}/healthz`);
});
