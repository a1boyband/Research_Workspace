import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { parseClsTelegraphDetail } from "../src/lib/v2/cls-telegraph-detail";
import { saveTelegraphImage, saveTelegraphs, telegraphById, telegraphImage, updateTelegraphDetail } from "../src/lib/v2/cls-telegraph-store";

test("财联社原文补全正文和附图并更新同一电报的各分类", () => {
  const html = `<title>完整标题</title><section class="box-m-w-15 content-box"><div class="telegraph-content content">完整正文&nbsp;和数据<br>下一段</div><div class="multigraph-image-list"><img class="multigraph-image" data-src="https://image.cls.cn/images/a.png"></div></section>`;
  const detail = parseClsTelegraphDetail(html);
  assert.deepEqual(detail, { title: "完整标题", content: "完整正文 和数据\n下一段", images: ["https://image.cls.cn/images/a.png"] });
  const db = new DatabaseSync(":memory:");
  const item = { id: "123", title: "旧标题", content: "旧正文", url: "https://api3.cls.cn/share/article/123", publishedAt: new Date().toISOString(), level: null, subjects: [] };
  saveTelegraphs(db, [{ ...item, category: "red" }, { ...item, category: "hk_us" }]);
  updateTelegraphDetail(db, "123", detail);
  saveTelegraphImage(db, "123", 0, "image/png", new Uint8Array([137, 80, 78, 71]));
  const stored = telegraphById(db, "123");
  assert.equal(stored?.content, detail.content);
  assert.deepEqual(stored?.images, detail.images);
  assert.deepEqual([...telegraphImage(db, "123", 0)!.data], [137, 80, 78, 71]);
  assert.deepEqual(stored?.categories, ["red", "hk_us"]);
  db.close();
});
