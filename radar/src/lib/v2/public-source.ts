import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP } from "node:net";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";
import { assertJobActive, jobSignal } from "./ai-runtime";
import { extractArticleDates } from "./article-publication-date";
import { getStore } from "./store";
import { listArticleDateRules } from "./article-date-rules";

const MAX_HTML_BYTES = 2_000_000;
const MAX_PDF_BYTES = 15_000_000;

export function decodePublicHtml(bytes: Uint8Array, contentType = "", contentEncoding = "") {
  let body = Buffer.from(bytes);
  const encoding = contentEncoding.trim().toLowerCase();
  if (encoding === "gzip") body = gunzipSync(body);
  else if (encoding === "deflate") body = inflateSync(body);
  else if (encoding === "br") body = brotliDecompressSync(body);
  else if (encoding && encoding !== "identity") throw new Error(`不支持的网页压缩格式：${encoding}`);
  if (body.length > MAX_HTML_BYTES) throw new Error("解压后网页超过 2 MB");
  const head = body.subarray(0, 8192).toString("latin1");
  const declared = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1] ||
    /<meta\b[^>]*charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1] ||
    /<meta\b[^>]*content\s*=\s*["'][^"']*charset\s*=\s*([\w-]+)/i.exec(head)?.[1];
  const charset = declared?.toLowerCase() === "gb2312" ? "gb18030" : declared || "utf-8";
  try {
    return new TextDecoder(charset, { fatal: true }).decode(body);
  } catch (error) {
    if (declared) throw new Error(`网页声明 ${declared}，但正文无法按该编码解码：${String(error)}`);
    try { return new TextDecoder("gb18030", { fatal: true }).decode(body); }
    catch { throw new Error("网页正文无法按 UTF-8 或 GB18030 解码"); }
  }
}

export async function extractPdfText(bytes: Uint8Array) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: Uint8Array.from(bytes), useSystemFonts: true });
  const deadline = Date.now() + 30_000;
  const beforeDeadline = <T,>(operation: Promise<T>) => new Promise<T>((resolve, reject) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) { reject(new Error("PDF 正文解析超时")); return; }
    const timer = setTimeout(() => reject(new Error("PDF 正文解析超时")), remaining);
    operation.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
  });
  try {
    const document = await beforeDeadline(task.promise);
    const pages: string[] = [];
    let length = 0;
    for (let pageNumber = 1; pageNumber <= Math.min(document.numPages, 80) && length < 200_000; pageNumber++) {
      assertJobActive();
      if (Date.now() > deadline) throw new Error("PDF 正文解析超时");
      const page = await beforeDeadline(document.getPage(pageNumber));
      const text = await beforeDeadline(page.getTextContent());
      const line = text.items.map((item) => "str" in item ? item.str : "").join(" ").replace(/\s+/g, " ").trim();
      page.cleanup();
      if (line) { pages.push(line); length += line.length; }
    }
    const content = pages.join(" \n").slice(0, 200_000);
    if (content.length < 80) throw new Error("PDF 无可提取正文（可能是扫描件）");
    return content;
  } finally {
    await task.destroy();
  }
}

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
  assertJobActive();
  const url = new URL(publicInformationUrl(input));
  return fetchPublicInformationUrl(url, 0, false);
}

/** The date backfill needs the original markup; ordinary research fetches keep returning text only. */
export async function checkPublicInformationPage(input: string) {
  assertJobActive();
  return fetchPublicInformationUrl(new URL(publicInformationUrl(input)), 0, true);
}

function fetchPublicInformationUrl(url: URL, redirects: number, includeHtml: boolean): Promise<{ title: string; content: string; html?: string; publishedAt?: string }> {
  return new Promise<{ title: string; content: string; html?: string; publishedAt?: string }>((resolve, reject) => {
    const req = request(
      url,
      {
        method: "GET",
        timeout: 20_000,
        signal: jobSignal() ? AbortSignal.any([jobSignal()!,AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000),
        family: 4,
        headers: {
          Accept: "text/html, text/plain, application/pdf",
          "Accept-Encoding": "identity",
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
        if ([301, 302, 303, 307, 308].includes(response.statusCode || 0)) {
          response.resume();
          const location = response.headers.location;
          if (!location || redirects >= 3) { reject(new Error("URL 重定向次数过多或缺少目标")); return; }
          try {
            const redirected = new URL(publicInformationUrl(new URL(location, url).toString()));
            fetchPublicInformationUrl(redirected, redirects + 1, includeHtml).then(resolve, reject);
          } catch (error) { reject(error); }
          return;
        }
        if (response.statusCode !== 200) {
          response.resume();
          reject(
            new Error(
              `URL 返回 HTTP ${response.statusCode || 0}`,
            ),
          );
          return;
        }
        const contentType = String(
          response.headers["content-type"] || "",
        ).toLowerCase();
        const pdfCandidate = contentType.includes("application/pdf") ||
          (contentType.includes("application/octet-stream") && /\.pdf$/i.test(url.pathname));
        if (!/(text\/html|text\/plain)/.test(contentType) && !pdfCandidate) {
          response.resume();
          reject(new Error("URL 未返回网页、文本或 PDF"));
          return;
        }
        let size = 0;
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > (pdfCandidate ? MAX_PDF_BYTES : MAX_HTML_BYTES)) {
            req.destroy(new Error(`URL 响应超过 ${pdfCandidate ? 15 : 2} MB`));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          if (pdfCandidate) {
            const bytes = Buffer.concat(chunks);
            if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-") { reject(new Error("URL 未返回有效 PDF")); return; }
            extractPdfText(bytes).then((content) => {
              const dates = extractArticleDates({ content, url: url.toString() }, listArticleDateRules(getStore()));
              resolve({ title: "", content, ...(dates.publication.date ? { publishedAt: dates.publication.date } : {}) });
            }, reject);
            return;
          }
          let html: string;
          try {
            html = decodePublicHtml(Buffer.concat(chunks), contentType,
              String(response.headers["content-encoding"] || ""));
          } catch (error) { reject(error); return; }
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
            .slice(0, 200_000);
          if (content.length < 80) {
            reject(new Error("未取得可用正文"));
            return;
          }
          const dates = extractArticleDates({ html, content, url: url.toString() }, listArticleDateRules(getStore()));
          const result = { title, content, ...(dates.publication.date ? { publishedAt: dates.publication.date } : {}) };
          resolve(includeHtml ? { ...result, html } : result);
        });
        response.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("URL 响应超时")));
    req.on("error", reject);
    req.end();
  });
}

