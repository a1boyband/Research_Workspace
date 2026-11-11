import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { dateTelegraphs, dayStart, favoriteTelegraphs, latestByCategory, pruneTelegraphs, retentionStart, saveTelegraphImage, saveTelegraphs, searchTelegraphs, setTelegraphFavorite, telegraphImage, todayTelegraphs, type StoredTelegraph } from "../src/lib/v2/cls-telegraph-store";

test("电报只展示当天、搜索近七天、去重并清理过期数据", () => {
  const db = new DatabaseSync(":memory:");
  const now = new Date("2026-11-06T03:00:00Z");
  const make = (id: string, category: string, seconds: number): StoredTelegraph => ({ id, category, title: `标题${id}`, content: `内容${id}`, url: `https://www.cls.cn/detail/${id}`, publishedAt: new Date(seconds * 1000).toISOString(), level: null, subjects: [{ id: 42, name: "玻璃基板" }] });
  const today = dayStart(now) + 100;
  const oldest = retentionStart(now) + 100;
  const expired = retentionStart(now) - 1;
  assert.equal(saveTelegraphs(db, [make("today", "red", today), make("today", "watch", today), make("archive", "fund", oldest), make("expired", "red", expired)]), 4);
  assert.equal(saveTelegraphs(db, [make("today", "red", today)]), 0);
  saveTelegraphImage(db, "expired", 0, "image/png", new Uint8Array([1]));
  saveTelegraphImage(db, "today", 0, "image/png", new Uint8Array([2]));
  assert.equal(pruneTelegraphs(db, now), 1);
  assert.equal(telegraphImage(db, "expired", 0), undefined);
  assert.deepEqual([...telegraphImage(db, "today", 0)!.data], [2]);
  const feed = todayTelegraphs(db, now);
  assert.deepEqual(feed.items.map((item) => item.id), ["today"]);
  assert.deepEqual(feed.items[0].categories, ["red"]);
  assert.equal(feed.counts.red, 1);
  assert.equal(feed.counts.watch, 0);
  assert.deepEqual(dateTelegraphs(db, "2026-10-31", now).items.map(item => item.id), ["archive"]);
  assert.deepEqual(dateTelegraphs(db, "2026-11-05", now).items, []);
  assert.throws(() => dateTelegraphs(db, "2026-10-30", now), /近7天/);
  assert.throws(() => dateTelegraphs(db, "2026-11-07", now), /近7天/);
  assert.deepEqual(searchTelegraphs(db, "玻璃基板", now).map((item) => item.id), ["today", "archive"]);
  assert.equal(searchTelegraphs(db, "expired", now).length, 0);
  assert.equal(latestByCategory(db, now).fund, oldest);
  assert.equal(latestByCategory(db, now).announcement, retentionStart(now));
  db.close();
});

test("跨分类重复电报只归入优先级最高的栏目，搜索也保持同一归属", () => {
  const db = new DatabaseSync(":memory:");
  const now = new Date("2026-11-06T03:00:00Z");
  const publishedAt = new Date((dayStart(now) + 200) * 1000).toISOString();
  const make = (id: string, category: string, content = "正文"): StoredTelegraph => ({ id, category, title: `标题${id}`, content, url: `https://www.cls.cn/detail/${id}`, publishedAt, level: null, subjects: [] });
  saveTelegraphs(db, [make("one", "fund"), make("one", "red", "加红正文"), make("two", "watch"), make("two", "announcement", "公司关键词"), make("three", "hk_us"), make("three", "fund"), make("four", "fund"), make("four", "announcement"), make("watch-only", "watch")]);
  const feed = todayTelegraphs(db, now);
  assert.deepEqual(Object.fromEntries(feed.items.map(item => [item.id, item.categories[0]])), { one: "red", two: "watch", three: "hk_us", four: "announcement", "watch-only": "watch" });
  assert.deepEqual([feed.counts.red, feed.counts.watch, feed.counts.hk_us, feed.counts.announcement, feed.counts.fund], [1, 2, 1, 1, 0]);
  assert.deepEqual(searchTelegraphs(db, "关键词", now).map(item => item.categories), [["watch"]]);
  assert.deepEqual(searchTelegraphs(db, "watch-only", now).map(item => item.id), ["watch-only"]);
  db.close();
});

test("收藏超过七天仍保留，取消收藏后立即清理电报与图片", () => {
  const db = new DatabaseSync(":memory:");
  const now = new Date("2026-11-06T03:00:00Z");
  saveTelegraphs(db, [{ id: "old", category: "red", title: "旧电报", content: "正文", url: "https://www.cls.cn/detail/1", publishedAt: "2026-10-28T00:00:00.000Z", level: null, subjects: [] }]);
  saveTelegraphImage(db, "old", 0, "image/png", new Uint8Array([1, 2]));
  setTelegraphFavorite(db, "old", true, now);
  assert.equal(pruneTelegraphs(db, now), 0);
  assert.deepEqual(favoriteTelegraphs(db).map(item => item.id), ["old"]);
  setTelegraphFavorite(db, "old", false, now);
  assert.deepEqual(favoriteTelegraphs(db), []);
  assert.equal(telegraphImage(db, "old", 0), undefined);
  db.close();
});
