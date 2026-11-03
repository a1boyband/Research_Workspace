import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { emotionTemperature, listMarketEmotion, marketEmotionTargetDate, startMarketEmotionJob } from "../src/lib/v2/market-emotion";

test("进入页面按最近收盘交易日采集，同日结果阻止自动与手动重复采集", () => {
  const db = new DatabaseSync(":memory:");
  const now = new Date("2026-11-03T07:31:00Z");
  assert.equal(marketEmotionTargetDate(new Date("2026-11-03T07:29:00Z")), "2026-11-02");
  assert.equal(marketEmotionTargetDate(now), "2026-11-03");
  assert.equal(marketEmotionTargetDate(new Date("2026-11-08T08:00:00Z")), "2026-11-06");
  const launched: string[] = [];
  const launch = (job: { id: string }) => launched.push(job.id);
  const first = startMarketEmotionJob(db, launch, false, now);
  assert.equal(first.job?.status, "queued");
  assert.equal(startMarketEmotionJob(db, launch, true, now).job?.id, first.job?.id);
  assert.equal(launched.length, 1);
  db.prepare("INSERT INTO market_emotion_days(date,limit_up,limit_down,failed_limit,chained,collected_at,source) VALUES(?,?,?,?,?,?,?)")
    .run("2026-11-03", 60, 3, 8, 10, now.toISOString(), "东方财富");
  db.prepare("UPDATE market_emotion_jobs SET status='success' WHERE id=?").run(first.job!.id);
  const repeat = startMarketEmotionJob(db, launch, true, now);
  assert.equal(repeat.current, true);
  assert.equal(launched.length, 1);
  db.close();
});

test("同日失败不在每次进入页面时自动重试，手动更新可以重试", () => {
  const db = new DatabaseSync(":memory:");
  const now = new Date("2026-11-03T07:31:00Z");
  let launched = 0;
  const first = startMarketEmotionJob(db, () => { launched++; }, false, now);
  db.prepare("UPDATE market_emotion_jobs SET status='error' WHERE id=?").run(first.job!.id);
  startMarketEmotionJob(db, () => { launched++; }, false, now);
  assert.equal(launched, 1);
  startMarketEmotionJob(db, () => { launched++; }, true, now);
  assert.equal(launched, 2);
  db.close();
});

test("当天已采集上一交易日时，当天不再重复发起采集", () => {
  const db = new DatabaseSync(":memory:");
  listMarketEmotion(db);
  db.prepare("INSERT INTO market_emotion_days(date,limit_up,limit_down,failed_limit,chained,collected_at,source) VALUES(?,?,?,?,?,?,?)")
    .run("2026-11-02", 45, 4, 9, 7, "2026-11-03T01:00:00.000Z", "东方财富");
  let launched = 0;
  const result = startMarketEmotionJob(db, () => { launched++; }, true, new Date("2026-11-03T07:31:00Z"));
  assert.equal(result.targetDate, "2026-11-03");
  assert.equal(result.current, true);
  assert.equal(launched, 0);
  db.close();
});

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
