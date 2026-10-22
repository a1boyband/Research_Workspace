import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP } from "node:net";

export function publicInformationUrl(input: unknown) {
  let url: URL;
  try {
    url = new URL(String(input || ""));
  } catch {
    throw new Error("请输入完整的 HTTPS 网页地址");
  }
  const host = url.hostname.toLowerCase();
  if (
    url.protocol !== "https:" ||
    !host.includes(".") ||
    url.username ||
    url.password ||
    url.port ||
    url.hash ||
    isIP(host) ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  )
    throw new Error("仅允许不含账号、端口及片段的公网 HTTPS 地址");
  return url.toString();
}

function publicIPv4(address: string) {
  const n = address.split(".").map(Number);
  return (
    isIP(address) === 4 &&
    n[0] > 0 &&
    n[0] < 224 &&
    n[0] !== 10 &&
    n[0] !== 127 &&
    !(n[0] === 100 && n[1] >= 64 && n[1] <= 127) &&
    !(n[0] === 169 && n[1] === 254) &&
    !(n[0] === 172 && n[1] >= 16 && n[1] <= 31) &&
    !(n[0] === 192 && (n[1] === 168 || n[1] === 0)) &&
    !(n[0] === 198 && (n[1] === 18 || n[1] === 19))
  );
}

export async function checkPublicInformationUrl(input: string) {
  const url = new URL(publicInformationUrl(input));
  return new Promise<{ title: string; content: string }>((resolve, reject) => {
    const req = request(
      url,
      {
        method: "GET",
        timeout: 20_000,
        family: 4,
        headers: {
          Accept: "text/html, text/plain, application/pdf",
          "User-Agent": "TechnologyRadar/2.0",
        },
        lookup: (hostname, _options, callback) => {
          lookup(hostname, { family: 4, all: true })
            .then((addresses) => {
              if (
                !addresses.length ||
                addresses.some((item) => !publicIPv4(item.address))
              )
                callback(new Error("域名解析到非公网地址"), "", 4);
              else callback(null, addresses[0].address, 4);
            })
            .catch((error) => callback(error as Error, "", 4));
        },
      },
      (response) => {
        if (response.statusCode !== 200) {
          response.resume();
          reject(
            new Error(
              `URL 返回 HTTP ${response.statusCode || 0}（不跟随重定向）`,
            ),
          );
          return;
        }
        const contentType = String(
          response.headers["content-type"] || "",
        ).toLowerCase();
        if (!/(text\/html|text\/plain|application\/pdf)/.test(contentType)) {
          response.resume();
          reject(new Error("URL 未返回网页、文本或 PDF"));
          return;
        }
        let size = 0;
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 2_000_000) {
            req.destroy(new Error("URL 响应超过 2 MB"));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          if (contentType.includes("application/pdf")) {
            resolve({ title: "", content: "" });
            return;
          }
          const html = Buffer.concat(chunks).toString("utf8");
          if (/<title>[^<]*(?:验证|captcha|access denied)/i.test(html)) {
            reject(new Error("获取到验证页"));
            return;
          }
          const title =
            /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim() || "";
          const content = html
            .replace(/<(script|style|nav|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
            .replace(/<[^>]+>/g, " ")
            .replace(/&nbsp;|&#160;/g, " ")
            .replace(/&amp;/g, "&")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 16_000);
          if (content.length < 80) {
            reject(new Error("未取得可用正文"));
            return;
          }
          resolve({ title, content });
        });
        response.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("URL 响应超时")));
    req.on("error", reject);
    req.end();
  });
}

