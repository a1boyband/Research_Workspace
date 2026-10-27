import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { openStore } from "../src/lib/v2/store";
import { collect, rankCompanyResearchSources, selectCompanyEvidenceLeads } from "../src/lib/v2/research";
import { decodePublicHtml, extractPdfText, publicInformationUrl } from "../src/lib/v2/public-source";
import { gzipSync } from "node:zlib";

function samplePdf(text: string) {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf);
}

test("public PDF body is extracted into citable text", async () => {
  const content = await extractPdfText(samplePdf("Original company filing confirms glass substrate equipment delivery in 2026 and a second validated customer production milestone."));
  assert.match(content, /glass substrate equipment delivery in 2026/);
  assert.rejects(extractPdfText(samplePdf("Short")), /PDF 无可提取正文/);
});

test("public URL validation still rejects private redirect targets", () => {
  assert.throws(() => publicInformationUrl("https://127.0.0.1/private.pdf"), /仅允许/);
  assert.throws(() => publicInformationUrl("http://example.com/report.pdf"), /仅允许/);
});

test("public HTML honors Chinese charset and compression without replacement characters", () => {
  const gbk = Buffer.from("<meta charset=gbk><title>\xce\xd6\xb8\xf1\xb9\xe2\xb5\xe7</title>", "latin1");
  assert.match(decodePublicHtml(gbk), /沃格光电/);
  assert.match(decodePublicHtml(gzipSync(gbk), "text/html; charset=gb2312", "gzip"), /沃格光电/);
  assert.throws(() => decodePublicHtml(Buffer.from([0xc3, 0x28]), "text/html; charset=utf-8"), /无法按该编码解码/);
});

test("research fetches later search results when the first three have no body", async () => {
  const db = openStore(":memory:");
  const profile = { id: "test", name: "test", baseUrl: "https://example.com/v1", model: "test", taskModel: "test", apiKey: "test" };
  const query = "沃格光电 玻璃基板/TGV 产品 工艺 应用 客户 产业链 公告";
  const key = `search:${profile.id}:${createHash("sha256").update(`${profile.baseUrl}:${profile.taskModel}:${query}`).digest("hex")}`;
  const results = Array.from({ length: 5 }, (_, index) => ({ title: `来源 ${index + 1}`, url: `https://example.com/${index + 1}${index < 3 ? ".pdf" : ".html"}`, summary: "搜索摘要" }));
  db.prepare("INSERT INTO research_cache(key,result_json,created_at) VALUES(?,?,?)").run(key, JSON.stringify(results), new Date().toISOString());
  const attempted: string[] = [];
  try {
    const sources = await collect(db, profile, [query], "test-job", 3, 8,
      async (_db, _profile, url) => {
        attempted.push(url);
        if (url.endsWith(".pdf")) throw new Error("PDF 无可提取正文");
        return { title: "", content: "Original company report confirms glass substrate production and delivery. ".repeat(2) };
      });
    assert.deepEqual(attempted, results.map((item) => item.url));
    assert.deepEqual(sources.slice(0, 2).map((item) => item.url), results.slice(3).map((item) => item.url));
    assert.equal(sources.filter((item) => item.content.length >= 80).length, 2);
  } finally { db.close(); }
});

test("company research selects newer accepted evidence before older node evidence", () => {
  const rows = [
    { title: "行业新闻", url: "https://example.com/industry", publisher: "媒体", date: "2026-10-20", excerpt: "沃格光电 玻璃基板 CPO", reviewState: "verified" },
    { title: "沃格光电与华工科技合作", url: "https://example.com/cpo", publisher: "公司", date: "2026-10-01", excerpt: "3.2T 光模块和 CPO 联合开发", reviewState: "verified" },
    { title: "沃格光电与华工科技合作", url: "https://example.com/cpo", publisher: "公司", date: "2026-10-01", excerpt: "CPO 联合开发", reviewState: "auto_accepted" },
  ];
  const selected = selectCompanyEvidenceLeads(rows, "沃格光电", ["光通信/CPO", "3.2T 光模块", "玻璃基板"]);
  assert.equal(selected[0].url, "https://example.com/industry");
  assert.equal(selected.length, 2);
});

test("five company originals rank by article date, then matching historical evidence", () => {
  const body = "可核对的公司原文内容。".repeat(10);
  const sources = [
    { url: "https://example.com/old", date: "2026-10-01", content: body },
    { url: "https://example.com/history", date: "2026-10-20", content: body },
    { url: "https://example.com/fresh", date: "2026-10-20", content: body },
    ...Array.from({ length: 4 }, (_, index) => ({ url: `https://example.com/new-${index}`, date: `2026-10-${24 - index}`, content: body })),
    { url: "https://example.com/snippet", date: "2026-10-25", content: "摘要" },
  ];
  const selected = rankCompanyResearchSources(sources, new Set(["https://example.com/history", "https://example.com/old"]), 5,
    Date.parse("2026-10-25T12:00:00Z"));
  assert.equal(selected.length, 5);
  assert.deepEqual(selected.map((source) => source.url), [
    "https://example.com/new-0", "https://example.com/new-1", "https://example.com/new-2", "https://example.com/new-3", "https://example.com/history",
  ]);
});
