/** Milestone/scenario research model inspired by IPEV; not an accounting fair-value certification. */
export const EARLY_VALUE_VERSION = "early-milestone-v4" as const;
export type Bounds = { low: number; high: number };
export type EarlyKey = "bear" | "base" | "bull";
export const earlyKeys: EarlyKey[] = ["bear", "base", "bull"];
export const earlyEvidenceLabels = {
  base: "现有业务权益价值",
  milestone: "公司产品与商业化里程碑",
  capacity: "可用产能与良率",
  demand: "可服务需求",
  price: "同口径售价",
  margin: "盈利路径",
  investment: "投入与现金消耗",
  financing: "融资与稀释",
  ownership: "上市公司归属权益",
  multiple: "终值倍数",
  probability: "情景概率依据",
} as const;
export type EarlyEvidenceKey = keyof typeof earlyEvidenceLabels;
export type ParameterBasis = {
  kind: "disclosed" | "company-plan" | "comparable" | "assumption";
  urls: string[];
  explanation: string;
};
export type EarlyYear = {
  year: number;
  capacity: Bounds;
  utilizationPct: Bounds;
  yieldPct: Bounds;
  demand: Bounds;
  aspCny: Bounds;
  netMarginPct: Bounds;
  /** Capex + change in working capital - depreciation - net new borrowing, before equity funding. */
  netInvestmentCny100m: Bounds;
};
export type EarlyScenario = {
  years: EarlyYear[];
  terminalPe: Bounds;
  /** Residual project equity at exit; mutually exclusive with a positive earnings terminal. */
  exitResidualCny100m: Bounds;
  /** Extra damage to existing business, excluding project spending already in the yearly path. */
  baseLossCny100m: Bounds;
};
export type EarlyModel = {
  application: string;
  role: "manufacturing" | "equipment" | "materials" | "services";
  quantityUnit: string;
  companyStage: "E" | "F" | "G";
  capacityBasis: "input" | "qualified-output";
  baseEquityCny100m: Bounds;
  delayAnnualBurnCny100m: Bounds;
  ownershipPct: Bounds;
  /** Single-round financing expressed as equivalent present-day proceeds and dilution. */
  financing: {
    scope: "parent" | "project";
    proceedsPresentCny100m: Bounds;
    dilutionPct: Bounds;
    rationale: string;
  };
  probabilities: Record<EarlyKey, Bounds>;
  scenarios: Record<EarlyKey, EarlyScenario>;
  evidence: Record<EarlyEvidenceKey, ParameterBasis>;
  milestones: Array<{
    event: string;
    expectedBy: string;
    parameter: EarlyEvidenceKey;
    invalidates: string;
    urls: string[];
  }>;
};
export type EarlyAssessment = {
  fair: Bounds;
  pointValue: number;
  scenarioValues: Record<EarlyKey, Bounds>;
  scenarioPoints: Record<EarlyKey, number>;
  terminalRevenue: Record<EarlyKey, number>;
  terminalProfit: Record<EarlyKey, number>;
  impliedSuccessPct: number | null;
  requiredRevenueCny100m: number | null;
  requiredQuantity: number | null;
  requiredUtilizationPct: number | null;
  upsidePct: Bounds;
  x: Bounds;
  y: Bounds;
  pointX: number;
  pointY: number;
  classification: string;
  delayOneYearValue: number;
  credibility: "低" | "中" | "较高";
  gaps: string[];
  warnings: string[];
};
export const midpoint = (value: Bounds) => (value.low + value.high) / 2;
const bounded = (
  value: unknown,
  label: string,
  min = -1e7,
  max = 1e7,
): Bounds => {
  if (!value || typeof value !== "object") throw new Error(`${label}缺少范围`);
  const b = value as Bounds;
  if (
    !Number.isFinite(b.low) ||
    !Number.isFinite(b.high) ||
    b.low < min ||
    b.high > max ||
    b.low > b.high
  )
    throw new Error(`${label}范围无效`);
  return b;
};
export function probabilityVertices(bounds: Record<EarlyKey, Bounds>) {
  const candidates: Record<EarlyKey, number>[] = [];
  for (let free = 0; free < 3; free++) {
    const fixed = earlyKeys.filter((_, i) => i !== free);
    for (const a of [bounds[fixed[0]].low, bounds[fixed[0]].high])
      for (const b of [bounds[fixed[1]].low, bounds[fixed[1]].high]) {
        const c = 100 - a - b;
        if (
          c >= bounds[earlyKeys[free]].low - 1e-8 &&
          c <= bounds[earlyKeys[free]].high + 1e-8
        )
          candidates.push({
            [fixed[0]]: a,
            [fixed[1]]: b,
            [earlyKeys[free]]: c,
          } as Record<EarlyKey, number>);
      }
  }
  return candidates;
}
export function validateEarlyModel(
  model: EarlyModel,
  horizon: number,
  urls: string[],
  probabilities: Record<EarlyKey, number>,
) {
  if (
    !model ||
    !model.application?.trim() ||
    model.application.length > 200 ||
    !model.quantityUnit?.trim() ||
    model.quantityUnit.length > 20
  )
    throw new Error("早期模型须明确应用和数量单位");
  if (
    !["E", "F", "G"].includes(model.companyStage) ||
    !["manufacturing", "equipment", "materials", "services"].includes(
      model.role,
    )
  )
    throw new Error("早期模型阶段或价值链角色无效");
  if (!["input", "qualified-output"].includes(model.capacityBasis))
    throw new Error("须说明产能口径");
  bounded(model.baseEquityCny100m, "现有业务权益价值", 0);
  bounded(model.delayAnnualBurnCny100m, "延期额外年度现金消耗", 0);
  bounded(model.ownershipPct, "上市公司归属比例", 0.01, 100);
  if (
    !["parent", "project"].includes(model.financing?.scope) ||
    !model.financing.rationale?.trim()
  )
    throw new Error("须解释融资层级与资金路径");
  bounded(model.financing.proceedsPresentCny100m, "融资资金现值", 0);
  bounded(model.financing.dilutionPct, "融资稀释", 0, 95);
  if (
    model.financing.proceedsPresentCny100m.high > 0 &&
    model.financing.dilutionPct.high === 0
  )
    throw new Error(
      "股权融资资金不能无稀释免费加入；原股东同比出资应计入其投入",
    );
  let sum = 0;
  for (const key of earlyKeys) {
    const p = bounded(model.probabilities?.[key], `${key}概率`, 0, 100);
    if (
      !Number.isFinite(probabilities[key]) ||
      probabilities[key] < p.low ||
      probabilities[key] > p.high
    )
      throw new Error(`${key}中心概率应在假设区间内`);
    sum += probabilities[key];
    const s = model.scenarios?.[key];
    if (!s || s.years?.length !== horizon)
      throw new Error(`${key}须有完整逐年经营路径`);
    bounded(s.terminalPe, "终值PE", 0, 200);
    bounded(s.exitResidualCny100m, "退出残值", 0);
    bounded(
      s.baseLossCny100m,
      "额外基础业务损失",
      0,
      model.baseEquityCny100m.low,
    );
    s.years.forEach((year, i) => {
      if (year.year !== i + 1) throw new Error("逐年路径须从第1年连续排列");
      bounded(year.capacity, "产能", 0, 1e15);
      bounded(year.demand, "可获得需求", 0, 1e15);
      bounded(year.aspCny, "售价", 0, 1e10);
      bounded(year.utilizationPct, "利用率", 0, 100);
      bounded(year.yieldPct, "良率", 0, 100);
      bounded(year.netMarginPct, "净利率", -100, 100);
      bounded(year.netInvestmentCny100m, "净投入");
    });
    if (s.exitResidualCny100m.high > 0 && s.terminalPe.high > 0)
      throw new Error("退出残值与盈利终值不能重复计入");
  }
  if (
    Math.abs(sum - 100) > 0.01 ||
    !probabilityVertices(model.probabilities).length
  )
    throw new Error("情景概率区间无可行的100%组合");
  const allowed = new Set(urls);
  for (const key of Object.keys(earlyEvidenceLabels) as EarlyEvidenceKey[]) {
    const e = model.evidence?.[key];
    if (
      !e ||
      !["disclosed", "company-plan", "comparable", "assumption"].includes(
        e.kind,
      ) ||
      !e.explanation?.trim() ||
      e.explanation.length > 1200 ||
      !Array.isArray(e.urls) ||
      e.urls.some((url) => !allowed.has(url))
    )
      throw new Error(
        `${earlyEvidenceLabels[key]}须注明事实/假设、解释和允许的来源`,
      );
    if (e.kind !== "assumption" && !e.urls.length)
      throw new Error(`${earlyEvidenceLabels[key]}缺少原文依据`);
  }
  if (
    !Array.isArray(model.milestones) ||
    model.milestones.length < 1 ||
    model.milestones.length > 12
  )
    throw new Error("须设置1–12项可监控里程碑");
  for (const m of model.milestones)
    if (
      !m.event?.trim() ||
      !m.invalidates?.trim() ||
      !/^\d{4}-\d{2}-\d{2}$/.test(m.expectedBy) ||
      !Number.isFinite(Date.parse(m.expectedBy)) ||
      !(m.parameter in earlyEvidenceLabels) ||
      !Array.isArray(m.urls) ||
      !m.urls.length ||
      m.urls.some((url) => !allowed.has(url))
    )
      throw new Error("里程碑须有事件、期限、参数、失效条件和原文");
}
export function earlyCredibility(model: EarlyModel) {
  const keys = Object.keys(earlyEvidenceLabels) as EarlyEvidenceKey[];
  const gaps = keys.filter(
    (key) =>
      !model.evidence?.[key]?.urls.length ||
      model.evidence[key].kind === "assumption",
  );
  const anchor = (key: EarlyEvidenceKey) =>
    model.evidence?.[key]?.urls.length &&
    model.evidence[key].kind !== "assumption";
  const companyMilestone =
    anchor("milestone") &&
    ["disclosed", "company-plan"].includes(model.evidence.milestone.kind);
  const financingBasis = Boolean(model.evidence?.financing?.urls.length);
  const usable =
    companyMilestone &&
    ["base", "milestone", "capacity"].every((key) =>
      anchor(key as EarlyEvidenceKey),
    ) &&
    ["demand", "price", "margin"].filter((key) =>
      anchor(key as EarlyEvidenceKey),
    ).length >= 2 &&
    financingBasis;
  const level = !usable ? "低" : gaps.length <= 2 ? "较高" : "中";
  return {
    level: level as "低" | "中" | "较高",
    gaps: gaps.map((key) => earlyEvidenceLabels[key]),
  };
}
function operations(
  year: EarlyYear,
  model: EarlyModel,
  point: "low" | "high" | "mid",
) {
  const pick = (b: Bounds) => (point === "mid" ? midpoint(b) : b[point]);
  const supply =
    ((pick(year.capacity) * pick(year.utilizationPct)) / 100) *
    (model.capacityBasis === "input" ? pick(year.yieldPct) / 100 : 1);
  const quantity = Math.min(supply, pick(year.demand));
  const revenue = (quantity * pick(year.aspCny)) / 1e8;
  const products = [year.netMarginPct.low, year.netMarginPct.high].flatMap(
    (margin) =>
      [
        operationsRevenue(year, model, "low"),
        operationsRevenue(year, model, "high"),
      ].map((r) => (r * margin) / 100),
  );
  const profit =
    point === "mid"
      ? (revenue * midpoint(year.netMarginPct)) / 100
      : point === "low"
        ? Math.min(...products)
        : Math.max(...products);
  return { quantity, revenue, profit };
}
function operationsRevenue(
  year: EarlyYear,
  model: EarlyModel,
  side: "low" | "high",
) {
  return (
    (Math.min(
      ((year.capacity[side] * year.utilizationPct[side]) / 100) *
        (model.capacityBasis === "input" ? year.yieldPct[side] / 100 : 1),
      year.demand[side],
    ) *
      year.aspCny[side]) /
    1e8
  );
}
function scenarioValue(
  model: EarlyModel,
  key: EarlyKey,
  rate: number,
  side: "low" | "high" | "mid",
  delay = 0,
) {
  const pick = (b: Bounds) => (side === "mid" ? midpoint(b) : b[side]);
  const inverse = (b: Bounds) =>
    side === "mid" ? midpoint(b) : b[side === "low" ? "high" : "low"];
  const s = model.scenarios[key];
  const factor = (t: number) => (1 + rate / 100) ** t;
  const cash =
    s.years.reduce(
      (sum, year) =>
        sum +
        operations(year, model, side).profit / factor(year.year + delay) -
        inverse(year.netInvestmentCny100m) / factor(year.year),
      0,
    ) - (delay ? inverse(model.delayAnnualBurnCny100m) / factor(1) : 0);
  const last = operations(s.years.at(-1)!, model, side);
  const terminal =
    Math.max(0, last.profit) * pick(s.terminalPe) + pick(s.exitResidualCny100m);
  const project = cash + terminal / factor(s.years.length + delay);
  const owned = (project * pick(model.ownershipPct)) / 100;
  const proceeds = pick(model.financing.proceedsPresentCny100m);
  const share = 1 - inverse(model.financing.dilutionPct) / 100;
  const base = pick(model.baseEquityCny100m) - inverse(s.baseLossCny100m);
  // A negative project value remains a loss; dilution must not make that loss more negative than the undiluted case.
  const financed =
    model.financing.scope === "parent"
      ? base + owned + proceeds
      : base + ((project + proceeds) * pick(model.ownershipPct)) / 100;
  const equity =
    model.financing.scope === "parent"
      ? financed * share
      : base + (financed - base) * share;
  return {
    value: Math.max(0, equity),
    rawValue: equity,
    revenue: last.revenue,
    profit: last.profit,
  };
}
const xCoordinate = (market: number, value: number) =>
  value <= 0
    ? 100
    : Math.min(100, Math.max(0, 50 + 50 * Math.log2(market / value)));
const yCoordinate = (success: number, failure: number) =>
  failure <= 0
    ? 0
    : Math.min(
        100,
        Math.max(0, 50 * Math.log2(Math.max(1, success / failure))),
      );
export function assessEarlyValue(
  model: EarlyModel,
  probabilities: Record<EarlyKey, number>,
  rate: number,
  market: number,
): EarlyAssessment {
  const points = Object.fromEntries(
    earlyKeys.map((key) => [key, scenarioValue(model, key, rate, "mid")]),
  ) as Record<EarlyKey, ReturnType<typeof scenarioValue>>;
  // Signed project cash flows and dilution can invert simple endpoint choices. Enumerate financing/ownership endpoints independently.
  const scenarioValues = Object.fromEntries(
    earlyKeys.map((key) => {
      const values: number[] = [];
      for (const side of ["low", "high"] as const)
        for (const ownership of [
          model.ownershipPct.low,
          model.ownershipPct.high,
        ])
          for (const dilution of [
            model.financing.dilutionPct.low,
            model.financing.dilutionPct.high,
          ])
            values.push(
              scenarioValue(
                {
                  ...model,
                  ownershipPct: { low: ownership, high: ownership },
                  financing: {
                    ...model.financing,
                    dilutionPct: { low: dilution, high: dilution },
                  },
                },
                key,
                rate,
                side,
              ).value,
            );
      return [key, { low: Math.min(...values), high: Math.max(...values) }];
    }),
  ) as Record<EarlyKey, Bounds>;
  const vertices = [...probabilityVertices(model.probabilities), probabilities];
  const fair = {
    low: Math.min(
      ...vertices.map((p) =>
        earlyKeys.reduce(
          (sum, k) => sum + (p[k] / 100) * scenarioValues[k].low,
          0,
        ),
      ),
    ),
    high: Math.max(
      ...vertices.map((p) =>
        earlyKeys.reduce(
          (sum, k) => sum + (p[k] / 100) * scenarioValues[k].high,
          0,
        ),
      ),
    ),
  };
  const pointValue = earlyKeys.reduce(
    (sum, key) => sum + (probabilities[key] / 100) * points[key].value,
    0,
  );
  if (!(
    points.bear.value <= points.base.value &&
    points.base.value <= points.bull.value
  ))
    throw new Error("失败、有限商业化、规模商业化的中心估值须递增");
  const x = {
    low: xCoordinate(market, fair.high),
    high: xCoordinate(market, fair.low),
  };
  const y = {
    low: yCoordinate(scenarioValues.base.low, scenarioValues.bear.high),
    high: yCoordinate(scenarioValues.base.high, scenarioValues.bear.low),
  };
  if (scenarioValues.bear.low <= 0) {
    y.low = 0;
    y.high = 100;
  }
  const pointX = xCoordinate(market, pointValue),
    pointY = yCoordinate(points.base.value, points.bear.value);
  const quality = earlyCredibility(model);
  const crossing = (x.low < 50 && x.high >= 50) || (y.low < 50 && y.high >= 50);
  const classification =
    quality.level === "低"
      ? "参数依据待补充"
      : crossing
        ? "跨区待复核"
        : pointX < 50 && pointY >= 50
          ? "早期机会候选"
          : pointY >= 50
            ? "赢家/等待区"
            : pointX < 50
              ? "潜伏观察区"
              : "预期透支区";
  const impliedSuccessPct =
    points.bull.value > points.bear.value
      ? ((market - points.bear.value) /
          (points.bull.value - points.bear.value)) *
        100
      : null;
  const terminalYear = model.scenarios.base.years.at(-1)!;
  const current = points.base;
  const terminalCoefficient =
    (((((midpoint(terminalYear.netMarginPct) / 100) *
      midpoint(model.scenarios.base.terminalPe)) /
      (1 + rate / 100) ** terminalYear.year) *
      midpoint(model.ownershipPct)) /
      100) *
    (1 - midpoint(model.financing.dilutionPct) / 100);
  // Hold interim cash flows and all other assumptions fixed; this is a conditional terminal-revenue threshold, not a unique forecast.
  const requiredRevenue =
    terminalCoefficient > 0
      ? Math.max(
          0,
          current.revenue + (market - current.rawValue) / terminalCoefficient,
        )
      : null;
  const requiredQuantity =
    requiredRevenue == null || midpoint(terminalYear.aspCny) <= 0
      ? null
      : (requiredRevenue * 1e8) / midpoint(terminalYear.aspCny);
  const effectiveCapacity =
    midpoint(terminalYear.capacity) *
    (model.capacityBasis === "input"
      ? midpoint(terminalYear.yieldPct) / 100
      : 1);
  const requiredUtilization =
    requiredQuantity == null || effectiveCapacity <= 0
      ? null
      : (requiredQuantity / effectiveCapacity) * 100;
  const warnings: string[] = [];
  if (
    impliedSuccessPct != null &&
    (impliedSuccessPct < 0 || impliedSuccessPct > 100)
  )
    warnings.push(
      "成功/失败二状态假设无法解释当前定价，不能将隐含概率裁剪为正常值",
    );
  if (requiredUtilization != null && requiredUtilization > 100)
    warnings.push("反推需求超过现有产能，须重估扩产时间与融资");
  if (requiredQuantity != null && requiredQuantity > terminalYear.demand.high)
    warnings.push("反推销量超过可获得需求上界");
  if (model.baseEquityCny100m.low <= 0)
    warnings.push(
      "基础权益价值接近零，产业空间比值不稳定，不能自动确认机会象限",
    );
  return {
    fair,
    pointValue,
    scenarioValues,
    scenarioPoints: Object.fromEntries(
      earlyKeys.map((k) => [k, points[k].value]),
    ) as Record<EarlyKey, number>,
    terminalRevenue: Object.fromEntries(
      earlyKeys.map((k) => [k, points[k].revenue]),
    ) as Record<EarlyKey, number>,
    terminalProfit: Object.fromEntries(
      earlyKeys.map((k) => [k, points[k].profit]),
    ) as Record<EarlyKey, number>,
    impliedSuccessPct,
    requiredRevenueCny100m: requiredRevenue,
    requiredQuantity,
    requiredUtilizationPct: requiredUtilization,
    upsidePct: {
      low: (fair.low / market - 1) * 100,
      high: (fair.high / market - 1) * 100,
    },
    x,
    y,
    pointX,
    pointY,
    classification,
    delayOneYearValue: earlyKeys.reduce(
      (sum, key) =>
        sum +
        (probabilities[key] / 100) *
          scenarioValue(model, key, rate, "mid", 1).value,
      0,
    ),
    credibility: quality.level,
    gaps: quality.gaps,
    warnings,
  };
}
