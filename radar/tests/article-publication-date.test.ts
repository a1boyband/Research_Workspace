import test from "node:test";
import assert from "node:assert/strict";
import { extractArticlePublicationDate, extractArticleDates } from "../src/lib/v2/article-publication-date";
import { openStore } from "../src/lib/v2/store";
import { saveArticleDateRule, listArticleDateRules } from "../src/lib/v2/article-date-rules";

test("article publication date prefers explicit structured publication markers", () => {
  const result = extractArticlePublicationDate({
    html: '<script type="application/ld+json">{"@type":"NewsArticle","datePublished":"2023-09-18T09:30:00+08:00","dateModified":"2026-11-10"}</script><meta property="article:published_time" content="2023-09-18">',
  });
  assert.deepEqual(result, { date: "2023-09-18", source: "json-ld.datePublished", status: "found" });
});

test("article update and event dates stay separate; URL and snippet dates remain candidates", () => {
  const dates = extractArticleDates({
    html: '<script type="application/ld+json">{"@type":"NewsArticle","datePublished":"2023-09-18","dateModified":"2023-09-20"}</script>',
    content: "事件发生日期：2023年9月17日",
    url: "https://example.com/2023/09/21/story",
    summary: "报道于2023-09-22被检索",
  });
  assert.equal(dates.publication.date, "2023-09-18");
  assert.equal(dates.updatedAt, "2023-09-20");
  assert.equal(dates.eventAt, "2023-09-17");
  assert.equal(dates.urlCandidate, "2023-09-21");
  assert.equal(dates.summaryCandidate, "2023-09-22");
  assert.deepEqual(extractArticleDates({ html: '<meta property="article:modified_time" content="2024-02-03">' }).publication,
    { date: "2024-02-03", source: "page-updated", status: "found" });
  assert.equal(extractArticleDates({ content: "事件发生日期：2024年2月4日" }).publication.date, "2024-02-04");
});

test("article publication date detects conflicts and rejects update dates and bare years", () => {
  assert.equal(extractArticlePublicationDate({ html: '<meta property="article:published_time" content="2023-09-18">', content: "发布时间：2026年11月10日" }).status, "conflict");
  assert.equal(extractArticlePublicationDate({ html: '<meta property="article:modified_time" content="2026-11-10">', content: "2024年行业报告" }).status, "unknown");
  assert.equal(extractArticlePublicationDate({ content: "发布时间：2023年9月18日" }).date, "2023-09-18");
  assert.equal(extractArticlePublicationDate({ html: '<time itemprop="datePublished" datetime="2022-04-03">2022</time>' }).date, "2022-04-03");
  assert.equal(extractArticlePublicationDate({ url: "https://api3.cls.cn/share/article/123", content: "文章标题 财联社记者 王某 责编 张某 2025-01-11 12:49 正文" }).date, "2025-01-11");
});

test("known site headers and report cover dates are publication markers", () => {
  const examples: [string, string, string][] = [
    ["https://www.caixuntong.pro/node/271462", "标题 2026-07-06 12:29:07 来源 财迅通", "2026-07-06"],
    ["https://www.donews.com/article/detail/6130/102479.html", "标题 雷达财经 2026-06-09 10:43:47 549471 分享到 正文", "2026-06-09"],
    ["https://www.itbear.com.cn/html/2026-09/1564366.html", "标题 时间：2026-09-17 13:44:47 来源：互联网", "2026-09-17"],
    ["https://pdf.dfcfw.com/pdf/example.pdf", "证券研究报告 | 2025年03月31 日 三花智控", "2025-03-31"],
  ];
  for (const [url, content, expected] of examples)
    assert.equal(extractArticleDates({ url, content }).publication.date, expected);
});

test("saved date regex is applied to matching domains and rejects conflicting publication markers", () => {
  const db = openStore(":memory:");
  saveArticleDateRule(db, { name: "新闻头部日期", host: "example.com", source: "content", pattern: "发稿于\\s*((?:19|20)\\d{2}-\\d{2}-\\d{2})" });
  const rules = listArticleDateRules(db);
  assert.equal(extractArticleDates({ url: "https://news.example.com/a", content: "发稿于 2026-11-10" }, rules).publication.date, "2026-11-10");
  assert.equal(extractArticleDates({ url: "https://other.test/a", content: "发稿于 2026-11-10" }, rules).publication.status, "unknown");
  assert.equal(extractArticleDates({ url: "https://example.com/a", content: "发稿于 2026-11-10 发布时间：2026-11-11" }, rules).publication.status, "conflict");
  assert.throws(() => saveArticleDateRule(db, { name: "坏规则", pattern: "(" }), /语法/);
  db.close();
});
