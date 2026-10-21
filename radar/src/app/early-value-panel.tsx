"use client";
import { useEffect, useState } from "react";
import {
  Activity,
  BarChart3,
  History,
  Eye,
  EyeOff,
  ExternalLink,
} from "lucide-react";
import {
  earlyKeys,
  earlyEvidenceLabels,
  type Bounds,
  type EarlyKey,
} from "@/lib/stock/early-valuation";
import {
  currentInvestmentValue,
  validateInvestmentValueAssumptions,
  type InvestmentValueAssumptions,
  type InvestmentValueHistoryPoint,
} from "@/lib/stock/investment-value";
import type { StockProfile as AiCompanyProfile } from "@/lib/stock/store";
import type { StockQuote } from "@/lib/stock/stock-market";
import { xueqiuStockUrl } from "@/lib/stock/a-share";
import { calculateTwoLens } from "@/lib/stock/valuation-two-lens";

const number = (v: number | null | undefined, suffix = "") =>
  v == null || !Number.isFinite(v)
    ? "暂无法推导"
    : `${v.toLocaleString("zh-CN", { maximumFractionDigits: 1 })}${suffix}`;
const range = (v: Bounds | undefined, suffix = "") =>
  v ? `${number(v.low)}–${number(v.high)}${suffix}` : "参数待复核";
const names = { bear: "失败/退出", base: "有限商业化", bull: "规模商业化" };
const basis = {
  disclosed: "原文披露",
  "company-plan": "公司计划",
  comparable: "可比推断",
  assumption: "研究假设",
};
const yearFields = [
  ["capacity", "产能"],
  ["utilizationPct", "利用率 %"],
  ["yieldPct", "良率 %"],
  ["demand", "可获得需求"],
  ["aspCny", "单价 · 元"],
  ["netMarginPct", "净利率 %"],
  ["netInvestmentCny100m", "净投入 · 亿元"],
] as const;

export function EarlyValuePanel({
  profile,
  quote,
  model,
  history,
  busy,
  onSave,
  watched,
  onWatch,
  technologyName,
}: {
  profile: AiCompanyProfile;
  quote?: StockQuote;
  model: InvestmentValueAssumptions;
  history: InvestmentValueHistoryPoint[];
  busy: boolean;
  onSave: (payload: Record<string, unknown>) => Promise<boolean>;
  watched: boolean;
  onWatch: () => void;
  technologyName: string;
}) {
  const [tab, setTab] = useState("overview");
  const [draft, setDraft] = useState(model);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    setDraft(model);
    setReason("");
    setError("");
  }, [model.profileId, model.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setTab("overview"), [profile.id]);
  const early = draft.early!;
  let validationError = "";
  try {
    validateInvestmentValueAssumptions(draft);
  } catch (e) {
    validationError = e instanceof Error ? e.message : "参数无效";
  }
  const result = validationError ? null : currentInvestmentValue(draft, quote);
  const assessment = result?.early;
  const twoLens =
    result && quote?.priceCny && quote?.marketCapCny100m
      ? calculateTwoLens(
          draft,
          quote,
          result,
          20,
          assessment?.classification !== "跨区待复核" &&
            assessment?.credibility !== "低",
        )
      : null;
  const stockUrl = xueqiuStockUrl(profile.ticker);
  const setValue = (path: string, value: string) => {
    const next = structuredClone(draft);
    const keys = path.split(".");
    let object = next as unknown as Record<string, unknown>;
    for (const key of keys.slice(0, -1))
      object = object[key] as Record<string, unknown>;
    object[keys.at(-1)!] = value === "" ? NaN : Number(value);
    setDraft(next);
    setError("");
  };
  const boundsInput = (
    path: string,
    label: string,
    values: Bounds,
    minimum?: number,
    maximum?: number,
  ) => (
    <label className="app-early-bound" key={path}>
      {label}
      <span>
        <input
          aria-label={`${label}下界`}
          type="number"
          min={minimum}
          max={maximum}
          step="any"
          value={Number.isFinite(values.low) ? values.low : ""}
          onChange={(e) => setValue(`${path}.low`, e.target.value)}
        />
        <small>至</small>
        <input
          aria-label={`${label}上界`}
          type="number"
          min={minimum}
          max={maximum}
          step="any"
          value={Number.isFinite(values.high) ? values.high : ""}
          onChange={(e) => setValue(`${path}.high`, e.target.value)}
        />
      </span>
    </label>
  );
  return (
    <section
      className="app-quadrant-detail app-investment-panel"
      aria-label="早期技术估值详情"
    >
      <div className="eyebrow">{technologyName} · 里程碑情景估值 V4</div>
      <div className="app-investment-drawer-head">
        <div>
          <h2>
            {stockUrl ? (
              <a
                className="app-stock-name-link"
                href={stockUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {quote?.name || profile.companyName}
                <ExternalLink size={16} />
              </a>
            ) : (
              profile.companyName
            )}
          </h2>
          <p>
            {profile.ticker} · {early.application} · 公司产品阶段{" "}
            {early.companyStage}
          </p>
        </div>
        <div className="app-stock-watch-controls">
          <button type="button" aria-pressed={watched} onClick={onWatch}>
            {watched ? <EyeOff size={16} /> : <Eye size={16} />}{" "}
            {watched ? "取消观察" : "观察"}
          </button>
          <span className="app-investment-zone">
            {assessment?.classification || "参数依据待补充"}
          </span>
        </div>
      </div>
      <nav className="app-investment-tabs" aria-label="早期估值模块">
        {[
          ["overview", "总览", Activity],
          ["valuation", "估值分析", BarChart3],
          ["history", "轨迹分析", History],
        ].map(([id, label, Icon]) => {
          const TabIcon = Icon as typeof Activity;
          return (
            <button
              key={String(id)}
              type="button"
              className={tab === id ? "active" : ""}
              onClick={() => setTab(String(id))}
            >
              <TabIcon size={16} />
              {String(label)}
            </button>
          );
        })}
      </nav>
      {tab === "overview" && (
        <div className="app-investment-tab-panel">
          <div className="app-investment-kpis">
            <div>
              <span>当前市值</span>
              <strong>{number(quote?.marketCapCny100m, "亿")}</strong>
            </div>
            <div>
              <span>风险调整估值范围</span>
              <strong>{range(assessment?.fair, "亿")}</strong>
            </div>
            <div>
              <span>潜在回报范围</span>
              <strong>{range(assessment?.upsidePct, "%")}</strong>
            </div>
          </div>
          <div className="app-investment-metric-list">
            <div>
              <span>现有业务权益价值</span>
              <strong>{range(early.baseEquityCny100m, "亿元")}</strong>
            </div>
            <div>
              <span>当前市值隐含技术机会价值</span>
              <strong>
                {range(twoLens?.impliedOpportunityCny100m, "亿元")}
              </strong>
            </div>
            <div>
              <span>现有业务价格保护上限（20%折让）</span>
              <strong>{number(twoLens?.protectionPriceCny, "元/股")}</strong>
            </div>
            <div>
              <span>机会介入价格上限（20%折让）</span>
              <strong>{number(twoLens?.opportunityPriceCny, "元/股")}</strong>
            </div>
            <div>
              <span>乐观收益/悲观损失（现值口径）</span>
              <strong>{number(twoLens?.payoffRatio)}</strong>
            </div>
            <div>
              <span>主观情景中价值低于当前市值的概率合计</span>
              <strong>
                {number(twoLens?.subjectiveLossProbabilityPct, "%")}
              </strong>
            </div>
          </div>
          <div className="app-investment-conclusion">
            <strong>投资结论</strong>
            <p>
              {assessment
                ? `${assessment.classification}。在当前产业参数与主观概率边界下，估算权益现值为 ${range(assessment.fair, "亿元")}；不要求当期分部利润已披露。`
                : validationError ||
                  "关键参数尚无可追溯边界，或缺少近期行情；保留模型假设，暂不确认机会象限。"}
            </p>
            <strong>为什么这样判断</strong>
            <p>
              {assessment
                ? `销量由可获得需求和合格产出共同约束，再计算盈利、逐年净投入、终值及股东权益。失败路径现值 ${range(assessment.scenarioValues.bear, "亿元")}；悲观下界相对当前市值 ${number(result!.bearDownsidePct, "%")}。`
                : "E阶段可以使用计划产能和产品匹配可比参数；没有订单金额不记零，但公司应用、基础价值及经济性参数仍须有依据。"}
            </p>
            <strong>进入下一层的条件</strong>
            {early.milestones.map((m, i) => (
              <p key={i}>
                {m.expectedBy}：{m.event}。复核
                {earlyEvidenceLabels[m.parameter]}；{m.invalidates}
              </p>
            ))}
          </div>
          <div className="app-investment-credibility">
            <strong>参数依据：{assessment?.credibility || "低"}</strong>
            <p>
              事实可靠性、参数边界和结论稳健性分别评估；非统计置信区间。
              {assessment?.gaps.length
                ? `仍依赖假设：${assessment.gaps.join("、")}。`
                : ""}
            </p>
          </div>
          {assessment?.warnings.map((warning) => (
            <p className="app-investment-context" key={warning}>
              {warning}
            </p>
          ))}
          <p className="app-investment-context">
            现有业务价值已考虑当前净债务。融资采用一次融资等效现值近似，非多轮融资精确预测。研究方法参考IPEV里程碑/情景思路，不是会计公允价值认证。
          </p>
          <p className="app-investment-context">
            价格上限是模型敏感的研究条件，不保证本金安全；值博率比较同一估值日的情景现值，不是持有期收益预测。
          </p>
        </div>
      )}
      {tab === "valuation" && (
        <div className="app-investment-tab-panel">
          <div className="app-investment-template-card">
            <div className="app-investment-template-title">
              <strong>Valuation Lab · 早期技术估值</strong>
              <span>有依据的假设区间</span>
            </div>
            <div className="app-investment-template-head">
              <div>
                <span>当前市值</span>
                <strong>{number(quote?.marketCapCny100m, "亿元")}</strong>
              </div>
              <div>
                <span>概率及参数范围下的估算现值</span>
                <strong>{range(assessment?.fair, "亿元")}</strong>
              </div>
            </div>
            <p>三条互斥路径的公司整体权益现值；含失败投入与融资。</p>
            <div className="app-investment-template-scenarios">
              {earlyKeys.map((k) => (
                <div key={k} data-scenario={k}>
                  <span>{names[k]}</span>
                  <strong>{range(assessment?.scenarioValues[k], "亿")}</strong>
                </div>
              ))}
            </div>
            <div className="app-investment-template-upside">
              <span>相对当前市值的潜在回报</span>
              <strong>{range(assessment?.upsidePct, "%")}</strong>
            </div>
            <small>
              这些是研究假设边界，不是统计置信区间；概率加权中心值{" "}
              {number(assessment?.pointValue, "亿元")} 不等于目标价。
            </small>
          </div>
          {assessment && (
            <>
              <h3>反向估值与延期压力</h3>
              <div className="app-investment-metric-list">
                <div>
                  <span>成功/失败二状态隐含概率</span>
                  <strong>{number(assessment.impliedSuccessPct, "%")}</strong>
                </div>
                <div>
                  <span>中性路径终值收入门槛</span>
                  <strong>
                    {number(assessment.requiredRevenueCny100m, "亿元")}
                  </strong>
                </div>
                <div>
                  <span>对应有效销量</span>
                  <strong>
                    {number(assessment.requiredQuantity, early.quantityUnit)}
                  </strong>
                </div>
                <div>
                  <span>对应产能利用率</span>
                  <strong>
                    {number(assessment.requiredUtilizationPct, "%")}
                  </strong>
                </div>
                <div>
                  <span>收入及终值延期一年后中心现值</span>
                  <strong>
                    {number(assessment.delayOneYearValue, "亿元")}
                  </strong>
                </div>
              </div>
              <p className="app-investment-context">
                二状态概率是条件定价诊断，三情景不能由一个市值唯一反解全部概率。收入门槛固定期间现金流和其他参数，只调整末年终值收入。延期保留原投入时点并增加现金消耗。
              </p>
            </>
          )}
          <form
            className="app-investment-value-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (validationError) {
                setError(validationError);
                return;
              }
              if (!reason.trim()) {
                setError("请填写参数修订依据");
                return;
              }
              const ok = await onSave({
                ...draft,
                origin: "user",
                rationale:
                  `${draft.rationale}\n人工参数修订：${reason.trim()}`.slice(
                    -2000,
                  ),
              });
              if (ok) setReason("");
            }}
          >
            <h3>
              概率与折现率 <small>本地重算，不调用AI</small>
            </h3>
            <div className="app-investment-control-grid">
              {earlyKeys.map((k) => (
                <label key={k}>
                  {names[k]}概率 %
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="any"
                    value={
                      Number.isFinite(draft.scenarios[k].probabilityPct)
                        ? draft.scenarios[k].probabilityPct
                        : ""
                    }
                    onChange={(e) =>
                      setValue(`scenarios.${k}.probabilityPct`, e.target.value)
                    }
                  />
                </label>
              ))}
              <label>
                年折现率 %
                <input
                  type="number"
                  min={0}
                  max={50}
                  step="any"
                  value={
                    Number.isFinite(draft.discountRatePct)
                      ? draft.discountRatePct
                      : ""
                  }
                  onChange={(e) => setValue("discountRatePct", e.target.value)}
                />
              </label>
            </div>
            <details>
              <summary>编辑概率边界与资金假设</summary>
              <label>
                兑现路径年数
                <input
                  type="number"
                  min={1}
                  max={15}
                  step={1}
                  value={draft.horizonYears}
                  onChange={(event) => {
                    const horizon = Number(event.target.value);
                    if (
                      !Number.isInteger(horizon) ||
                      horizon < 1 ||
                      horizon > 15
                    )
                      return;
                    const next = structuredClone(draft);
                    next.horizonYears = horizon;
                    for (const key of earlyKeys) {
                      const years = next.early!.scenarios[key].years;
                      next.early!.scenarios[key].years = Array.from(
                        { length: horizon },
                        (_, i) => ({
                          ...structuredClone(years[i] || years.at(-1)!),
                          year: i + 1,
                        }),
                      );
                    }
                    setDraft(next);
                  }}
                />
              </label>
              <p className="app-investment-context">
                延长路径时暂沿用末年参数；请逐年复核新增投入、需求与盈利，并填写修订依据。
              </p>
              <div className="app-early-parameter-grid">
                {earlyKeys.map((k) =>
                  boundsInput(
                    `early.probabilities.${k}`,
                    `${names[k]}概率边界 %`,
                    early.probabilities[k],
                    0,
                    100,
                  ),
                )}
                {boundsInput(
                  "early.baseEquityCny100m",
                  "现有业务权益现值 · 亿元",
                  early.baseEquityCny100m,
                  0,
                )}
                {boundsInput(
                  "early.ownershipPct",
                  "上市公司归属 %",
                  early.ownershipPct,
                  0,
                  100,
                )}
                {boundsInput(
                  "early.financing.proceedsPresentCny100m",
                  "新增股权融资现值 · 亿元",
                  early.financing.proceedsPresentCny100m,
                  0,
                )}
                {boundsInput(
                  "early.financing.dilutionPct",
                  "融资稀释 %",
                  early.financing.dilutionPct,
                  0,
                  95,
                )}
                {boundsInput(
                  "early.delayAnnualBurnCny100m",
                  "延期年度现金消耗 · 亿元",
                  early.delayAnnualBurnCny100m,
                  0,
                )}
              </div>
              <p>
                融资层级：
                {early.financing.scope === "parent" ? "上市公司整体" : "子项目"}
                ；{early.financing.rationale}
              </p>
            </details>
            {earlyKeys.map((k: EarlyKey) => (
              <details key={k}>
                <summary>{names[k]} · 逐年产业参数</summary>
                {early.scenarios[k].years.map((year, i) => (
                  <fieldset key={i}>
                    <legend>
                      第 {year.year} 年 · 数量单位 {early.quantityUnit}
                    </legend>
                    <div className="app-early-parameter-grid">
                      {yearFields.map(([key, label]) =>
                        boundsInput(
                          `early.scenarios.${k}.years.${i}.${key}`,
                          label,
                          year[key],
                          key === "netMarginPct"
                            ? -100
                            : key === "netInvestmentCny100m"
                              ? undefined
                              : 0,
                          [
                            "utilizationPct",
                            "yieldPct",
                            "netMarginPct",
                          ].includes(key)
                            ? 100
                            : undefined,
                        ),
                      )}
                    </div>
                  </fieldset>
                ))}
                <div className="app-early-parameter-grid">
                  {boundsInput(
                    `early.scenarios.${k}.terminalPe`,
                    "终值PE",
                    early.scenarios[k].terminalPe,
                    0,
                    200,
                  )}
                  {boundsInput(
                    `early.scenarios.${k}.exitResidualCny100m`,
                    "退出残值 · 亿元",
                    early.scenarios[k].exitResidualCny100m,
                    0,
                  )}
                  {boundsInput(
                    `early.scenarios.${k}.baseLossCny100m`,
                    "额外传统业务损失 · 亿元",
                    early.scenarios[k].baseLossCny100m,
                    0,
                  )}
                </div>
              </details>
            ))}
            <p className="app-investment-context">
              净投入＝资本开支＋营运资金增加－折旧－净新增借款，不含股权融资。合格产能不重复乘良率；退出残值与盈利终值互斥。
            </p>
            <label>
              修订依据
              <textarea
                value={reason}
                maxLength={500}
                onChange={(e) => setReason(e.target.value)}
                placeholder="记录原文、事件和参数变化原因"
              />
            </label>
            {(error || validationError) && (
              <p role="alert" className="app-investment-form-error">
                {error || validationError}
              </p>
            )}
            <button type="submit" disabled={busy || Boolean(validationError)}>
              保存参数并重估
            </button>
          </form>
          <h3>参数来源与假设</h3>
          {Object.entries(early.evidence).map(([key, value]) => (
            <details key={key}>
              <summary>
                {earlyEvidenceLabels[key as keyof typeof earlyEvidenceLabels]} ·{" "}
                {basis[value.kind]}
              </summary>
              <p>{value.explanation}</p>
              {value.urls.map((url) => (
                <p key={url}>
                  <a href={url} target="_blank" rel="noopener noreferrer">
                    原文依据 ↗
                  </a>
                </p>
              ))}
            </details>
          ))}
        </div>
      )}
      {tab === "history" && (
        <div className="app-investment-tab-panel">
          <h3>估值轨迹</h3>
          {history
            .filter((p) => p.profileId === profile.id)
            .map((p) => {
              const r =
                p.marketCapCny100m == null
                  ? null
                  : currentInvestmentValue(
                      p.assumptions,
                      {
                        ...quote,
                        marketCapCny100m: p.marketCapCny100m,
                        asOf: p.recordedAt.slice(0, 10),
                      } as StockQuote,
                      new Date(p.recordedAt),
                    );
              return (
                <article key={p.recordedAt}>
                  <strong>
                    {new Date(p.recordedAt).toLocaleString("zh-CN")}
                  </strong>
                  <p>
                    {p.assumptions.method || "旧版利润情景"} ·{" "}
                    {r?.early
                      ? range(r.early.fair, "亿元")
                      : number(r?.fairEquityValueCny100m, "亿元")}{" "}
                    · {r?.early?.classification || r?.zone || "参数待复核"}
                  </p>
                </article>
              );
            })}
          <p className="app-investment-context">
            历史按当时规则、参数和市值计算；方法变化单独标注，不改写旧快照。
          </p>
        </div>
      )}
    </section>
  );
}
