import test from "node:test";
import assert from "node:assert/strict";
import { readingQueue, segments } from "../src/app/cls-telegraph-reader";

test("从当前朗读按时间顺序继续到最新电报", () => {
  const items = [
    { id: "3", title: "最新", content: "三" },
    { id: "2", title: "当前", content: "二" },
    { id: "1", title: "最早", content: "一" },
  ];
  assert.deepEqual(readingQueue(items).map(item => item.id), ["1", "2", "3"]);
  assert.deepEqual(readingQueue(items, "2").map(item => item.id), ["2", "3"]);
  assert.deepEqual(readingQueue(items, "3").map(item => item.id), ["3"]);
  assert.deepEqual(readingQueue(items, "missing"), []);
});

test("仅读标题省略正文", () => {
  const item = { id: "1", title: "标题", content: "正文内容" };
  assert.deepEqual(segments(item, true), ["标题"]);
  assert.deepEqual(segments(item), ["标题。正文内容"]);
});
