import assert from "node:assert/strict";
import test from "node:test";
import { clsCategories, collectTodayTelegraphs, fetchClsPage, shanghaiDayStart, signClsParams } from "../scripts/cls-telegraph-day.mjs";

test("北京时间零点边界与多页去重", async () => {
  const now = new Date("2026-11-05T17:00:00Z");
  const start = shanghaiDayStart(now);
  assert.equal(new Date(start * 1000).toISOString(), "2026-11-05T16:00:00.000Z");
  const cursors = [];
  const result = await collectTodayTelegraphs({ now, fetchPage: async (cursor) => {
    cursors.push(cursor);
    return cursors.length === 1
      ? [{ id: 1, ctime: start + 300 }, { id: 2, ctime: start + 100 }]
      : [{ id: 2, ctime: start + 100 }, { id: 3, ctime: start }, { id: 4, ctime: start - 1 }];
  } });
  assert.equal(result.complete, true);
  assert.equal(result.date, "2026-11-06");
  assert.deepEqual(result.items.map((item) => item.id), [1, 2, 3]);
  assert.equal(cursors[1], start + 100);
});

test("达到页数上限时不声称已经完整", async () => {
  const now = new Date("2026-11-06T02:00:00Z");
  const result = await collectTodayTelegraphs({ now, maxPages: 2, fetchPage: async (cursor) => [{ id: cursor, ctime: cursor - 1 }] });
  assert.equal(result.complete, false);
  assert.equal(result.items.length, 2);
});

test("签名由参数顺序无关的固定值产生", () => {
  assert.equal(signClsParams({ b: "2", a: "1" }), signClsParams({ a: "1", b: "2" }));
});

test("五类电报使用各自的服务端分类参数", async () => {
  assert.deepEqual(clsCategories, ["red", "watch", "hk_us", "announcement", "fund"]);
  for (const category of clsCategories) {
    let requested;
    await fetchClsPage(1234, category, async (url) => {
      requested = url;
      return { ok: true, json: async () => ({ errno: 0, data: { roll_data: [] } }) };
    });
    assert.equal(requested.searchParams.get("category"), category);
    assert.equal(requested.searchParams.get("last_time"), "1234");
    assert.ok(requested.searchParams.get("sign"));
  }
  await assert.rejects(() => fetchClsPage(1234, "unknown"), /不支持/);
});
