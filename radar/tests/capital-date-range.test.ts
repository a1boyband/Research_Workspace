import { test } from "node:test";
import { strict as assert } from "node:assert";
import { capitalDateInRange, capitalReportEnd } from "../src/lib/v2/capital-date-range";

test("报告期末与时间范围筛选",()=>{
  assert.equal(capitalReportEnd("2025"),"2025-12-31");
  assert.equal(capitalReportEnd("FY2026-03"),"2026-03-31");
  assert.equal(capitalReportEnd("FY2026-13"),null);
  assert.equal(capitalDateInRange(capitalReportEnd("FY2026-03"),"2025-01-01","2025-12-31"),false);
  assert.equal(capitalDateInRange(capitalReportEnd("FY2026-03"),"2026-03-31","2026-03-31"),true);
});
