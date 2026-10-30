import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { emotionTemperature, listMarketEmotion } from "../src/lib/v2/market-emotion";

test("市场情绪按交易日归档，并能读取历史日期明细", () => {
  const db = new DatabaseSync(":memory:");
  assert.deepEqual(listMarketEmotion(db), { days: [], stocks: [] });
  db.prepare("INSERT INTO market_emotion_days(date,limit_up,limit_down,failed_limit,chained,collected_at,source) VALUES(?,?,?,?,?,?,?)")
    .run("2026-10-27", 10, 2, 3, 4, "2026-10-27T15:30:00+08:00", "i问财");
  db.prepare("INSERT INTO market_emotion_days(date,limit_up,limit_down,failed_limit,chained,collected_at,source) VALUES(?,?,?,?,?,?,?)")
    .run("2026-10-28", 12, 1, 2, 5, "2026-10-28T15:30:00+08:00", "i问财");
  db.prepare("INSERT INTO market_emotion_stocks VALUES(?,?,?,?,?,?,?,?)")
    .run("2026-10-27", "000001", "示例", "limit_up", 2, null, null, null);
  const history = listMarketEmotion(db, "2026-10-27");
  assert.equal(history.days[0].date, "2026-10-28");
  assert.equal(history.stocks[0].date, "2026-10-27");
  db.close();
});

test("热冰标签按公开的固定门槛计算，边界日保持观察", () => {
  assert.equal(emotionTemperature({limitUp: 20,limitDown: 5,failedLimit: 2,maxStreak: 3}), "ice");
  assert.equal(emotionTemperature({limitUp: 80,limitDown: 20,failedLimit: 15,maxStreak: 5}), "hot");
  assert.equal(emotionTemperature({limitUp: 45,limitDown: 10,failedLimit: 20,maxStreak: 3}), "neutral");
});
