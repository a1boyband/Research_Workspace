import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  cycleBars,
  qualifiesPrice,
  qualifiesVolume,
  volumeRatio,
  type CycleScan,
  type CycleDrill,
} from "../src/lib/v2/cycle-types";
import { createCycle, cycleSchema } from "../src/lib/v2/cycles";
import { listMarketNotes } from "../src/lib/v2/market-journal";
const base = {
  symbol: "sh600001",
  name: "测试公司",
  change: 5.01,
  marketCap: 50e9 + 1,
  turnover: 100,
  date: "2026-12-28",
  price: 10,
};
test("漂亮股严格量价阈值、前一交易日及缺失量能", () => {
  assert.equal(qualifiesPrice(base), true);
  assert.equal(qualifiesPrice({ ...base, marketCap: 50e9 }), false);
  assert.equal(qualifiesPrice({ ...base, change: 5 }), false);
  assert.equal(qualifiesVolume(2), true);
  assert.equal(qualifiesVolume(1.99), false);
  assert.equal(qualifiesVolume(null), false);
  assert.equal(
    volumeRatio(
      ["2026-12-25,1,2,2,1,10", "2026-12-28,2,3,3,2,20"],
      base.date,
      "2026-12-25",
    ),
    2,
  );
  assert.equal(
    volumeRatio(
      ["2026-12-24,1,2,2,1,10", "2026-12-28,2,3,3,2,20"],
      base.date,
      "2026-12-25",
    ),
    null,
  );
  assert.equal(
    volumeRatio(["2026-12-25,1,2,2,1,0", "2026-12-28,2,3,3,2,20"], base.date),
    null,
  );
  assert.equal(
    cycleBars(["2026-12-28,2,3,3,2,20", "2026-12-25,,3,3,2,20"]).length,
    1,
  );
});
test("周期绑定校验、跟随股白名单、手记事务与重复建档", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(
    "CREATE TABLE domains(id TEXT,name TEXT);CREATE TABLE technologies(id TEXT,name TEXT,definition TEXT,domain_id TEXT);INSERT INTO domains VALUES('root','测试产业');INSERT INTO technologies VALUES('tech','测试方向','产业逻辑','root');",
  );
  cycleSchema(db);
  const lead = { ...base, ratio: 2, representative: false };
  const sector = {
    code: "pt12345678",
    name: "测试板块",
    kind: "industry" as const,
    change: 5,
    netFlow: 10,
    turnover: 20,
  };
  const follower = {
    ...base,
    symbol: "sz000001",
    name: "测试跟随股",
    limitUp: true,
  };
  const scan: CycleScan = {
    date: base.date,
    fetchedAt: "stamp",
    coverage: 2,
    universe: 2,
    quotes: [base, follower],
    leads: [lead],
    sectors: [sector],
    warnings: [],
  };
  const drill: CycleDrill = {
    date: base.date,
    scanAt: "stamp",
    sector,
    lead: base.symbol,
    followers: [follower],
    bars: [],
    warnings: [],
  };
  db.prepare("INSERT INTO cycle_scans VALUES(?,?)").run(
    base.date,
    JSON.stringify(scan),
  );
  db.prepare("INSERT INTO cycle_drills VALUES(?,?)").run(
    [base.date, sector.code, base.symbol].join(":"),
    JSON.stringify(drill),
  );
  const input = {
    date: base.date,
    sectorCode: sector.code,
    lead: base.symbol,
    bindingId: "tech",
    confirmed: true,
    name: "测试周期",
    reason: "测试原因",
    followers: [follower.symbol, "sz999999"],
  };
  assert.throws(() => createCycle(db, { ...input, confirmed: false }), /核验/);
  assert.throws(
    () => createCycle(db, { ...input, bindingId: "missing" }),
    /候选池/,
  );
  const c = createCycle(db, input);
  assert.deepEqual(c.followers, [follower]);
  assert.equal(listMarketNotes(db)[0].id, c.journalId);
  assert.throws(() => createCycle(db, input));
  assert.equal(listMarketNotes(db).length, 1);
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM market_cycles").get()?.n,
    1,
  );
  db.close();
});
