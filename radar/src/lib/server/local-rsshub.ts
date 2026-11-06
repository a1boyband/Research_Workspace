import { request } from "node:http";
import { XMLParser } from "fast-xml-parser";

export function localRssHubPort() {
  const value = Number(process.env.RADAR_RSSHUB_PORT || 1200);
  if (!Number.isInteger(value) || value < 1024 || value > 65535)
    throw new Error("RADAR_RSSHUB_PORT 须为 1024–65535 的端口号");
  return value;
}

export function localRssHubRoute(input: string) {
  if (
    typeof input !== "string" ||
    !input.startsWith("/") ||
    input.startsWith("//") ||
    input.length > 600 ||
    /[\\#\r\n\t]/.test(input)
  )
    throw new Error(
      "本机 RSSHub 路径无效：请输入以 / 开头的路由，例如 /cls/subject/11626",
    );
  let url: URL;
  try {
    url = new URL(input, "http://127.0.0.1:1200");
  } catch {
    throw new Error("本机 RSSHub 路径无效");
  }
  const parts = input.split("?")[0].split("/");
  if (
    url.origin !== "http://127.0.0.1:1200" ||
    parts.some((part) => {
      try {
        return [".", ".."].includes(decodeURIComponent(part));
      } catch {
        return true;
      }
    }) ||
    !/^\/[a-z0-9]/i.test(url.pathname)
  )
    throw new Error("本机 RSSHub 路径无效");
  return url.pathname + url.search;
}

export function localRssHubUrl(route: string) {
  return `http://127.0.0.1:${localRssHubPort()}${localRssHubRoute(route)}`;
}

export function isLocalRssHubUrl(input: string) {
  try {
    const url = new URL(input);
    return (
      url.origin === `http://127.0.0.1:${localRssHubPort()}` &&
      !url.username &&
      !url.password &&
      !url.hash &&
      localRssHubUrl(url.pathname + url.search) === url.toString()
    );
  } catch {
    return false;
  }
}

function readLocal(path: string, timeout: number, limit: number) {
  return new Promise<string>((resolve, reject) => {
    const req = request(
      {
        hostname: "127.0.0.1",
        port: localRssHubPort(),
        path,
        method: "GET",
        timeout,
        headers: {
          Accept:
            "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
          "User-Agent": "TechnologyRadar/1.0",
        },
      },
      (response) => {
        if (response.statusCode !== 200) {
          const parts: Buffer[] = [];
          let bytes = 0;
          response.on("data", (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes <= 1500) parts.push(chunk);
          });
          response.on("end", () => {
            const detail = Buffer.concat(parts).toString("utf8").trim();
            reject(
              new Error(
                `本机 RSSHub 返回 HTTP ${response.statusCode || 0}${detail ? ` · ${detail.slice(0, 300)}` : ""}`,
              ),
            );
          });
          response.on("error", reject);
          return;
        }
        const length = Number(response.headers["content-length"] || 0);
        if (length > limit) {
          req.destroy(new Error("本机 RSSHub 响应过大"));
          return;
        }
        let size = 0;
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > limit) {
            req.destroy(new Error("本机 RSSHub 响应过大"));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () =>
          resolve(Buffer.concat(chunks).toString("utf8")),
        );
        response.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("本机 RSSHub 响应超时")));
    req.on("error", (error) =>
      reject(
        (error as NodeJS.ErrnoException).code === "ECONNREFUSED"
          ? new Error("本机 RSSHub 未启动，请运行 npm run rsshub:dev")
          : error,
      ),
    );
    req.end();
  });
}

export async function readLocalRssHubFeed(input: string, timeout = 20000, limit = 2_000_000) {
  if (!isLocalRssHubUrl(input))
    throw new Error("仅允许固定本机 RSSHub 服务地址");
  const url = new URL(input);
  return readLocal(
    localRssHubRoute(url.pathname + url.search),
    timeout,
    limit,
  );
}

export async function localRssHubHealth() {
  const url = `http://127.0.0.1:${localRssHubPort()}`;
  try {
    await readLocal("/healthz", 3000, 16000);
    return { available: true, url };
  } catch (error) {
    return {
      available: false,
      url,
      error: error instanceof Error ? error.message : "服务不可用",
    };
  }
}

export async function previewLocalRssHub(route: string) {
  const url = localRssHubUrl(route);
  const xml = await readLocalRssHubFeed(url);
  const parsed = new XMLParser({
    ignoreAttributes: false,
    processEntities: false,
  }).parse(xml) as Record<string, unknown>;
  const rss = parsed.rss as Record<string, unknown> | undefined;
  const channel = rss?.channel as Record<string, unknown> | undefined;
  const atom = parsed.feed as Record<string, unknown> | undefined;
  const raw = channel?.item || atom?.entry;
  if (!raw) throw new Error("RSSHub 路由未返回文章条目");
  return {
    url,
    items: (Array.isArray(raw) ? raw : [raw]).slice(0, 5).map((value) => {
      const item = value as Record<string, unknown>;
      return {
        title: String(
          item.title && typeof item.title === "object"
            ? (item.title as Record<string, unknown>)["#text"] || ""
            : item.title || "",
        ).slice(0, 300),
        date: String(
          item.pubDate || item.published || item.updated || "",
        ).slice(0, 80),
      };
    }),
  };
}
