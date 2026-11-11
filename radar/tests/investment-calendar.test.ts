import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { calendarRequestUrl, normalizeCalendarFeed, readCalendar, saveCalendarFeed } from "../src/lib/v2/investment-calendar";

test("投资日历区分事件日期和采集时间，重复同步只记录真正变更", () => {
  const db = new DatabaseSync(":memory:");
  const feed = { code:200, data:[{calendar_day:"2026-11-18",items:[{id:123,calendar_time:"2026-11-18 09:30:00",type:2,title:"产业大会",event:{star:5,country:"中国"}}]}] };
  const first = normalizeCalendarFeed(feed);
  assert.equal(first[0].date,"2026-11-18");
  assert.equal(first[0].time,"09:30");
  assert.deepEqual(saveCalendarFeed(db,first,new Date("2026-11-09T08:00:00Z")),{added:1,changed:0});
  assert.deepEqual(saveCalendarFeed(db,first,new Date("2026-11-10T08:00:00Z")),{added:0,changed:0});
  feed.data[0].calendar_day="2026-11-19";
  assert.deepEqual(saveCalendarFeed(db,normalizeCalendarFeed(feed),new Date("2026-11-11T08:00:00Z")),{added:0,changed:1});
  const [event] = readCalendar(db,"2026-11-09");
  assert.equal(event.date,"2026-11-19");
  assert.equal(event.firstSeenAt,"2026-11-09T08:00:00.000Z");
  assert.equal(event.changedAt,"2026-11-11T08:00:00.000Z");
  assert.equal(event.status,"upcoming");
  db.close();
});

test("财联社日历地址带有确定的签名并拒绝无效响应", () => {
  assert.equal(new URL(calendarRequestUrl()).searchParams.get("sign"),"4b839750dc2f6b803d1c8ca00d2b40be");
  assert.throws(() => normalizeCalendarFeed({code:500,data:[]}),/格式无效/);
});
