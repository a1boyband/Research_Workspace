import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { enqueue, progress } from "./research";
import { audit } from "./store";

type Row = Record<string, any>;
const now = () => new Date().toISOString();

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

export function saveManualInformationUrl(db: DatabaseSync, input: Row) {
  const technologyId = String(input.technologyId || "");
  const technology = db
    .prepare(
      "SELECT name FROM technologies WHERE id=? AND watch_state='watched'",
    )
    .get(technologyId) as Row | undefined;
  if (!technology) throw new Error("请先观察该产业方向，再录入 URL 信息源");
  const url = publicInformationUrl(input.url);
  const existing = db
    .prepare(
      "SELECT id FROM manual_information_urls WHERE technology_id=? AND url=?",
    )
    .get(technologyId, url) as Row | undefined;
  if (existing) return String(existing.id);
  const id = randomUUID();
  db.prepare(
    "INSERT INTO manual_information_urls(id,technology_id,technology_name,url,title,created_at) VALUES(?,?,?,?,?,?)",
  ).run(
    id,
    technologyId,
    technology.name,
    url,
    String(input.title || "")
      .trim()
      .slice(0, 240),
    now(),
  );
  audit(db, "manual_information_url", id, "create", { technologyId, url });
  return id;
}

export function deleteManualInformationUrl(db: DatabaseSync, id: string) {
  const row = db
    .prepare("SELECT url FROM manual_information_urls WHERE id=?")
    .get(id) as Row | undefined;
  if (!row) throw new Error("URL 信息源不存在");
  db.prepare("DELETE FROM manual_information_urls WHERE id=?").run(id);
  audit(db, "manual_information_url", id, "delete", { url: row.url });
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

export function startManualInformationCheck(db: DatabaseSync) {
  return enqueue(db, "manual-url-check", "all", async (jobId) => {
    const rows = db
      .prepare("SELECT id,url FROM manual_information_urls ORDER BY created_at")
      .all() as Row[];
    if (!rows.length) throw new Error("暂无已录入的 URL 信息源");
    let succeeded = 0;
    let failed = 0;
    for (const [index, row] of rows.entries()) {
      progress(db, jobId, `核查 URL ${index + 1}/${rows.length}`);
      try {
        const page = await checkPublicInformationUrl(String(row.url));
        db.prepare(
          "UPDATE manual_information_urls SET title=CASE WHEN title='' THEN ? ELSE title END,content_text=?,last_checked_at=?,last_error=NULL WHERE id=?",
        ).run(page.title.slice(0, 240), page.content, now(), row.id);
        succeeded++;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        db.prepare(
          "UPDATE manual_information_urls SET last_checked_at=?,last_error=? WHERE id=?",
        ).run(now(), message.slice(0, 500), row.id);
        failed++;
      }
    }
    progress(db, jobId, `完成：成功 ${succeeded} 条，失败 ${failed} 条`);
  });
}
