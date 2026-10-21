import { midpoint, type Bounds, type EarlyKey } from "./early-valuation";

/** Research estimate for a listed parent, calibrated with a private subsidiary transaction. */
export const MILESTONE_VALUE_VERSION = "milestone-scenario-v5" as const;
export const milestoneKeys: EarlyKey[] = ["bear", "base", "bull"];

export type MilestoneBasis = {
  kind: "disclosed" | "company-plan" | "comparable" | "assumption";
  urls: string[];
  explanation: string;
};
export type MilestoneModel = {
  application: string;
  /** Present equity value of the parent's established businesses, excluding the entire platform below. */
  establishedEquityCny100m: Bounds;
  platform: string;
  parentOwnershipPct: Bounds;
  /** Historical transaction is a calibration reference, never added to the valuation. */
  transaction: {
    date: string;
    postMoneyEquityCny100m: Bounds;
    relatedParty: boolean;
    limitations: string;
    urls: string[];
  };
  /** Whole-platform equity at the end of the horizon, after future financing. */
  scenarios: Record<
    EarlyKey,
    {
      platformExitEquityCny100m: Bounds;
      /** Share retained by current holders after future financing. */
      retainedSharePct: Bounds;
      /** Only additional funding paid by current holders, expressed at present value. */
      currentHolderFundingPvCny100m: Bounds;
      /** Damage to established businesses, excluding platform spending. */
      establishedDamagePvCny100m: Bounds;
      milestone: string;
    }
  >;
  evidence: Record<
    "established" | "transaction" | "milestone" | "ownership" | "funding",
    MilestoneBasis
  >;
  nextMilestones: Array<{
    event: string;
    expectedBy: string;
    invalidates: string;
    urls: string[];
  }>;
};

const checkBounds = (b: Bounds, name: string, min = 0, max = 1e7) => {
  if (
    !b ||
    !Number.isFinite(b.low) ||
    !Number.isFinite(b.high) ||
    b.low < min ||
    b.high > max ||
    b.low > b.high
  )
    throw new Error(`${name}范围无效`);
};

export function validateMilestoneModel(
  model: MilestoneModel,
  urls: string[],
  probabilities: Record<EarlyKey, number>,
  horizon: number,
) {
  if (
    !model?.application?.trim() ||
    !model.platform?.trim() ||
    model.platform.length > 200 ||
    model.application.length > 200
  )
    throw new Error("须明确具体技术应用及不重复计价的平台范围");
  if (!Number.isInteger(horizon) || horizon < 1 || horizon > 15)
    throw new Error("里程碑兑现年数无效");
  checkBounds(model.establishedEquityCny100m, "现有业务权益价值");
  checkBounds(model.parentOwnershipPct, "上市公司持股比例", 0.01, 100);
  const tx = model.transaction;
  if (
    !tx ||
    !/^\d{4}-\d{2}-\d{2}$/.test(tx.date) ||
    !Number.isFinite(Date.parse(tx.date)) ||
    typeof tx.relatedParty !== "boolean" ||
    !tx.limitations?.trim()
  )
    throw new Error("历史交易须注明日期、局限及是否为关联交易");
  checkBounds(tx.postMoneyEquityCny100m, "历史交易后权益价值");
  const allowed = new Set(urls);
  if (
    !Array.isArray(tx.urls) ||
    !tx.urls.length ||
    tx.urls.some((url) => !allowed.has(url))
  )
    throw new Error("历史交易须有本轮原文来源");
  for (const key of [
    "established",
    "transaction",
    "milestone",
    "ownership",
    "funding",
  ] as const) {
    const e = model.evidence?.[key];
    if (
      !e ||
      !["disclosed", "company-plan", "comparable", "assumption"].includes(
        e.kind,
      ) ||
      !e.explanation?.trim() ||
      !Array.isArray(e.urls) ||
      e.urls.some((url) => !allowed.has(url))
    )
      throw new Error(`${key}缺少来源或假设解释`);
    if (e.kind !== "assumption" && !e.urls.length)
      throw new Error(`${key}缺少原文`);
  }
  let sum = 0;
  for (const key of milestoneKeys) {
    const p = probabilities[key];
    if (!Number.isFinite(p) || p < 0 || p > 100)
      throw new Error("情景概率无效");
    sum += p;
    const s = model.scenarios?.[key];
    if (!s?.milestone?.trim()) throw new Error(`${key}须注明兑现条件`);
    checkBounds(s.platformExitEquityCny100m, `${key}远期平台权益`);
    checkBounds(s.retainedSharePct, `${key}原股东保留比例`, 0, 100);
    checkBounds(s.currentHolderFundingPvCny100m, `${key}原股东后续投入`);
    checkBounds(
      s.establishedDamagePvCny100m,
      `${key}现有业务损失`,
      0,
      model.establishedEquityCny100m.low,
    );
  }
  if (Math.abs(sum - 100) > 0.01) throw new Error("情景概率须合计100%");
  if (
    !Array.isArray(model.nextMilestones) ||
    !model.nextMilestones.length ||
    model.nextMilestones.length > 12
  )
    throw new Error("须提供1–12项可核验的下一里程碑");
  for (const item of model.nextMilestones)
    if (
      !item.event?.trim() ||
      !item.invalidates?.trim() ||
      !/^\d{4}-\d{2}-\d{2}$/.test(item.expectedBy) ||
      !Array.isArray(item.urls) ||
      !item.urls.length ||
      item.urls.some((url) => !allowed.has(url))
    )
      throw new Error("下一里程碑须注明日期、失效条件和原文");
}

export function milestoneCredibility(model: MilestoneModel) {
  const anchored = (key: keyof MilestoneModel["evidence"]) =>
    model.evidence[key]?.kind !== "assumption" &&
    Boolean(model.evidence[key]?.urls.length);
  const core =
    anchored("established") &&
    anchored("transaction") &&
    anchored("milestone") &&
    anchored("ownership");
  const gaps = (
    ["established", "transaction", "milestone", "ownership", "funding"] as const
  ).filter((key) => !anchored(key));
  const transactionAgeDays =
    (Date.now() - Date.parse(`${model.transaction.date}T00:00:00Z`)) / 86400000;
  return {
    level: (!core
      ? "低"
      : model.transaction.relatedParty ||
          transactionAgeDays > 365 ||
          transactionAgeDays < -2 ||
          gaps.length
        ? "中"
        : "较高") as "低" | "中" | "较高",
    gaps,
  };
}

const rounded = (v: number) => Math.round(v * 10) / 10;
const clamp = (v: number) => Math.max(0, Math.min(100, v));
const xCoordinate = (market: number, fair: number) =>
  fair <= 0 ? 100 : clamp(50 + 50 * Math.log2(market / fair));
const yCoordinate = (limited: number, failure: number) =>
  failure <= 0
    ? 0
    : clamp(50 * Math.log2(Math.max(limited, failure) / failure));

/** All scenario values are current-date parent equity, so probabilities and price share one time basis. */
export function assessMilestoneValue(
  model: MilestoneModel,
  probabilities: Record<EarlyKey, number>,
  discountRatePct: number,
  horizon: number,
  marketCapCny100m: number,
) {
  validateMilestoneModel(
    model,
    [
      ...new Set([
        ...model.transaction.urls,
        ...Object.values(model.evidence).flatMap((e) => e.urls),
        ...model.nextMilestones.flatMap((m) => m.urls),
      ]),
    ],
    probabilities,
    horizon,
  );
  if (
    !Number.isFinite(discountRatePct) ||
    discountRatePct < 0 ||
    discountRatePct > 50 ||
    !Number.isFinite(marketCapCny100m) ||
    marketCapCny100m <= 0
  )
    throw new Error("折现率或当前市值无效");
  const factor = (1 + discountRatePct / 100) ** horizon;
  const one = (key: EarlyKey, side: "low" | "high" | "mid") => {
    const pick = (b: Bounds) => (side === "mid" ? midpoint(b) : b[side]);
    const inverse = (b: Bounds) =>
      side === "mid" ? midpoint(b) : b[side === "low" ? "high" : "low"];
    const s = model.scenarios[key];
    const platform =
      (((pick(s.platformExitEquityCny100m) * pick(model.parentOwnershipPct)) /
        100) *
        pick(s.retainedSharePct)) /
      100 /
      factor;
    return Math.max(
      0,
      pick(model.establishedEquityCny100m) -
        inverse(s.establishedDamagePvCny100m) +
        platform -
        inverse(s.currentHolderFundingPvCny100m),
    );
  };
  const values = Object.fromEntries(
    milestoneKeys.map((key) => [
      key,
      {
        low: one(key, "low"),
        high: one(key, "high"),
        point: one(key, "mid"),
      },
    ]),
  ) as Record<EarlyKey, Bounds & { point: number }>;
  if (
    values.bear.point > values.base.point ||
    values.base.point > values.bull.point
  )
    throw new Error("悲观、有限商业化与规模商业化的中心价值须依次增加");
  const fair = {
    low: milestoneKeys.reduce(
      (sum, key) => sum + (values[key].low * probabilities[key]) / 100,
      0,
    ),
    high: milestoneKeys.reduce(
      (sum, key) => sum + (values[key].high * probabilities[key]) / 100,
      0,
    ),
  };
  const pointValue = milestoneKeys.reduce(
    (sum, key) => sum + (values[key].point * probabilities[key]) / 100,
    0,
  );
  const x = {
    low: xCoordinate(marketCapCny100m, fair.high),
    high: xCoordinate(marketCapCny100m, fair.low),
  };
  const y = {
    low: yCoordinate(values.base.low, values.bear.high),
    high: yCoordinate(values.base.high, values.bear.low),
  };
  const pointX = xCoordinate(marketCapCny100m, pointValue);
  const pointY = yCoordinate(values.base.point, values.bear.point);
  const crossing = (x.low < 50 && x.high >= 50) || (y.low < 50 && y.high >= 50);
  const warnings = [
    ...(model.transaction.relatedParty
      ? ["历史定价含关联方或员工平台，不能直接视为独立市场价格"]
      : []),
    ...(model.establishedEquityCny100m.low <= 0
      ? ["现有业务价值下界无价格保护"]
      : []),
    ...(crossing ? ["参数范围跨越四象限分界，须复核"] : []),
  ];
  const impliedSuccessPct =
    values.bull.point === values.bear.point
      ? null
      : ((marketCapCny100m - values.bear.point) /
          (values.bull.point - values.bear.point)) *
        100;
  const zone =
    pointY >= 50
      ? pointX < 50
        ? "黄金机会区"
        : "赢家/等待区"
      : pointX < 50
        ? "潜伏观察区"
        : "预期透支区";
  return {
    fair: { low: rounded(fair.low), high: rounded(fair.high) },
    pointValue: rounded(pointValue),
    scenarioValues: Object.fromEntries(
      milestoneKeys.map((key) => [
        key,
        {
          low: rounded(values[key].low),
          high: rounded(values[key].high),
          point: rounded(values[key].point),
        },
      ]),
    ) as typeof values,
    x,
    y,
    pointX,
    pointY,
    zone,
    classification: crossing ? "跨区待复核" : zone,
    impliedSuccessPct:
      impliedSuccessPct == null ? null : rounded(impliedSuccessPct),
    upsidePct: {
      low: rounded((fair.low / marketCapCny100m - 1) * 100),
      high: rounded((fair.high / marketCapCny100m - 1) * 100),
    },
    credibility: milestoneCredibility(model).level,
    warnings,
  };
}
