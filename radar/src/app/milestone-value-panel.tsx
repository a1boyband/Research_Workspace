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
import type { StockProfile as AiCompanyProfile } from "@/lib/stock/store";
import type { StockQuote } from "@/lib/stock/stock-market";
import { xueqiuStockUrl } from "@/lib/stock/a-share";
import {
  calculateInvestmentValue,
  validateInvestmentValueAssumptions,
  type InvestmentValueAssumptions,
  type InvestmentValueHistoryPoint,
} from "@/lib/stock/investment-value";
import { calculateTwoLens } from "@/lib/stock/valuation-two-lens";
import { milestoneKeys } from "@/lib/stock/milestone-value";

const labels = { bear: "失败/退出", base: "有限商业化", bull: "规模商业化" };
const amount = (n: number | undefined | null) =>
  n == null || !Number.isFinite(n)
    ? "待核实"
    : n.toLocaleString("zh-CN", { maximumFractionDigits: 1 });
const span = (b: { low: number; high: number } | undefined, unit = "亿元") =>
  b ? `${amount(b.low)}–${amount(b.high)}${unit}` : "待核实";

export function MilestoneValuePanel({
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
  }, [model.profileId, model.updatedAt]);
  useEffect(() => setTab("overview"), [profile.id]);
  const m = draft.milestone!;
  let invalid = "";
  try {
    validateInvestmentValueAssumptions(draft);
  } catch (e) {
    invalid = e instanceof Error ? e.message : "参数无效";
  }
  const quoteFresh =
    quote?.marketCapCny100m &&
    quote?.priceCny &&
    quote?.asOf &&
    Math.abs(Date.now() - Date.parse(`${quote.asOf}T00:00:00Z`)) <=
      7 * 86400000;
  let result: ReturnType<typeof calculateInvestmentValue> | null = null;
  if (!invalid && quoteFresh)
    try {
      result = calculateInvestmentValue(draft, quote!.marketCapCny100m!);
    } catch (e) {
      invalid = e instanceof Error ? e.message : "估值无法计算";
    }
  const a = result?.milestone;
  const two =
    result && quote
      ? calculateTwoLens(
          draft,
          quote,
          result,
          20,
          Boolean(a?.credibility === "较高" && !a.warnings.length),
        )
      : null;
  const change = (path: string, value: string) => {
    const next = structuredClone(draft);
    const parts = path.split(".");
    let obj = next as unknown as Record<string, unknown>;
    for (const part of parts.slice(0, -1))
      obj = obj[part] as Record<string, unknown>;
    obj[parts.at(-1)!] = value === "" ? NaN : Number(value);
    setDraft(next);
    setError("");
  };
  const field = (path: string, label: string, value: number, max?: number) => (
    <label key={path}>
      {label}
      <input
        aria-label={label}
        type="number"
        min={0}
        max={max}
        step="any"
        value={Number.isFinite(value) ? value : ""}
        onChange={(event) => change(path, event.target.value)}
      />
    </label>
  );
  const bound = (
    path: string,
    label: string,
    value: { low: number; high: number },
    max?: number,
  ) => (
    <div className="app-early-bound" key={path}>
      <span>{label}</span>
      <div className="app-investment-control-grid">
        {field(`${path}.low`, `${label}下界`, value.low, max)}
        {field(`${path}.high`, `${label}上界`, value.high, max)}
      </div>
    </div>
  );
  return (
    <section
      className="app-quadrant-detail app-investment-panel"
      aria-label="里程碑交易情景估值详情"
    >
      <div className="eyebrow">{technologyName} · 双维度里程碑估值 V5</div>
      <div className="app-investment-drawer-head">
        <div>
          <h2>
            {xueqiuStockUrl(profile.ticker) ? (
              <a
                className="app-stock-name-link"
                href={xueqiuStockUrl(profile.ticker)!}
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
            {profile.ticker} · {m.application}
          </p>
        </div>
        <div className="app-stock-watch-controls">
          <button type="button" aria-pressed={watched} onClick={onWatch}>
            {watched ? <EyeOff size={16} /> : <Eye size={16} />}
            {watched ? "取消观察" : "观察"}
          </button>
          <span className="app-investment-zone">
            {a
              ? `${a.classification} · ${a.credibility === "较高" ? "可复核" : "探索估值"}`
              : "待核实"}
          </span>
        </div>
      </div>
      <nav className="app-investment-tabs" aria-label="估值模块">
        {[
          ["overview", "总览", Activity],
          ["valuation", "估值分析", BarChart3],
          ["history", "轨迹分析", History],
        ].map(([id, label, Icon]) => {
          const I = Icon as typeof Activity;
          return (
            <button
              key={String(id)}
              type="button"
              className={tab === id ? "active" : ""}
              onClick={() => setTab(String(id))}
            >
              <I size={16} />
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
              <strong>{amount(quote?.marketCapCny100m)}亿元</strong>
            </div>
            <div>
              <span>现有业务权益现值</span>
              <strong>{span(m.establishedEquityCny100m)}</strong>
            </div>
            <div>
              <span>含技术机会的概率加权现值</span>
              <strong>{span(a?.fair)}</strong>
            </div>
          </div>
          <div className="app-investment-conclusion">
            <strong>投资结论</strong>
            <p>
              {a
                ? `${a.credibility === "较高" ? "模型可供复核" : "探索性估算，不形成正式买入价或机会象限"}；按当前主观概率，整体权益研究区间为 ${span(a.fair)}。`
                : invalid || "缺少近期行情，暂不形成价格判断。"}
            </p>
            <strong>为什么这样判断</strong>
            <p>
              当前市值隐含技术机会价值 {span(two?.impliedOpportunityCny100m)}
              ；历史交易仅用于校准假设，不与现有业务和未来平台估值相加。
              {m.transaction.relatedParty
                ? "历史交易涉及关联方，估值可信度受限。"
                : ""}
            </p>
            <strong>进入下一层的条件</strong>
            {m.nextMilestones.map((item, i) => (
              <p key={i}>
                {item.expectedBy}：{item.event}；若 {item.invalidates}，需重估。
              </p>
            ))}
          </div>
          <div className="app-investment-credibility">
            <strong>估值可信度：{a?.credibility || "待核实"}</strong>
            <p>
              现有业务保护价：
              {two?.protectionPriceCny == null
                ? "无法确定"
                : `${amount(two.protectionPriceCny)}元/股`}
              ；机会介入上限：
              {two?.opportunityPriceCny == null
                ? "待更强证据"
                : `${amount(two.opportunityPriceCny)}元/股`}
              。均采用可修改的安全折让，不能保证买入安全。
            </p>
            <p>
              乐观收益/悲观损失：{amount(two?.payoffRatio)}
              ；主观情景中价值低于当前市值的概率合计{" "}
              {amount(two?.subjectiveLossProbabilityPct)}
              %。比值按同一估值日的现值计算，不是持有期收益预测。
            </p>
          </div>
          {a?.warnings.map((w) => (
            <p className="app-investment-context" key={w}>
              {w}
            </p>
          ))}
        </div>
      )}
      {tab === "valuation" && (
        <div className="app-investment-tab-panel">
          <div className="app-investment-template-card">
            <div className="app-investment-template-title">
              <strong>Valuation Lab · 双维度估值</strong>
              <span>研究区间</span>
            </div>
            <div className="app-investment-template-head">
              <div>
                <span>当前市值</span>
                <strong>{amount(quote?.marketCapCny100m)}亿元</strong>
              </div>
              <div>
                <span>概率加权整体权益现值</span>
                <strong>{span(a?.fair)}</strong>
              </div>
            </div>
            <p>三种情景为同一估值日的上市公司整体权益现值，单位：亿元</p>
            <div className="app-investment-template-scenarios">
              {milestoneKeys.map((key) => (
                <div key={key} data-scenario={key}>
                  <span>{labels[key]}</span>
                  <strong>{span(a?.scenarioValues[key], "亿")}</strong>
                </div>
              ))}
            </div>
            <div className="app-investment-template-upside">
              <span>概率加权现值相对市值</span>
              <strong>{span(a?.upsidePct, "%")}</strong>
            </div>
            <small>
              上下界是参数假设区间，非统计置信区间；不能只因潜在空间为正就作买入结论。
            </small>
          </div>
          <div className="app-investment-metric-list">
            <div>
              <span>现有业务权益现值</span>
              <strong>{span(m.establishedEquityCny100m)}</strong>
            </div>
            <div>
              <span>当前市值隐含技术价值</span>
              <strong>{span(two?.impliedOpportunityCny100m)}</strong>
            </div>
            <div>
              <span>悲观情景现值变化</span>
              <strong>{amount(two?.downsidePct)}%</strong>
            </div>
            <div>
              <span>二状态隐含成功概率</span>
              <strong>{amount(a?.impliedSuccessPct)}%</strong>
            </div>
          </div>
          <p className="app-investment-context">
            历史交易锚点：{m.transaction.date}，交易后平台权益{" "}
            {span(m.transaction.postMoneyEquityCny100m)}；
            {m.transaction.limitations}。该锚点不是今日市价或会计公允价值。
          </p>
          <form
            className="app-investment-value-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (invalid) {
                setError(invalid);
                return;
              }
              if (!reason.trim()) {
                setError("请填写修订依据");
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
              概率与折现率 <small>本地重算</small>
            </h3>
            <div className="app-investment-control-grid">
              {milestoneKeys.map((key) =>
                field(
                  `scenarios.${key}.probabilityPct`,
                  `${labels[key]}概率 %`,
                  draft.scenarios[key].probabilityPct,
                  100,
                ),
              )}
              {field(
                "discountRatePct",
                "年折现率 %",
                draft.discountRatePct,
                50,
              )}
            </div>
            <details>
              <summary>现有业务、归属权益及情景边界</summary>
              <div className="app-early-parameter-grid">
                {bound(
                  "milestone.establishedEquityCny100m",
                  "现有业务权益 · 亿元",
                  m.establishedEquityCny100m,
                )}
                {bound(
                  "milestone.parentOwnershipPct",
                  "平台归属母公司 %",
                  m.parentOwnershipPct,
                  100,
                )}
                {milestoneKeys.map((key) => (
                  <div key={key}>
                    <h4>{labels[key]}</h4>
                    {bound(
                      `milestone.scenarios.${key}.platformExitEquityCny100m`,
                      "未来平台权益 · 亿元",
                      m.scenarios[key].platformExitEquityCny100m,
                    )}
                    {bound(
                      `milestone.scenarios.${key}.retainedSharePct`,
                      "原股东保留比例 %",
                      m.scenarios[key].retainedSharePct,
                      100,
                    )}
                    {bound(
                      `milestone.scenarios.${key}.currentHolderFundingPvCny100m`,
                      "原股东投入现值 · 亿元",
                      m.scenarios[key].currentHolderFundingPvCny100m,
                    )}
                    {bound(
                      `milestone.scenarios.${key}.establishedDamagePvCny100m`,
                      "现有业务损失现值 · 亿元",
                      m.scenarios[key].establishedDamagePvCny100m,
                    )}
                  </div>
                ))}
              </div>
            </details>
            <label>
              修订依据
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            {(error || invalid) && <p role="alert">{error || invalid}</p>}
            <button type="submit" disabled={busy}>
              保存参数并本地重估
            </button>
          </form>
          <details>
            <summary>参数来源与下一里程碑</summary>
            {Object.entries(m.evidence).map(([key, item]) => (
              <p key={key}>
                {key}：{item.explanation}（{item.kind}）
                {item.urls.map((url) => (
                  <a
                    key={url}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {" "}
                    原文 ↗
                  </a>
                ))}
              </p>
            ))}
            {m.nextMilestones.map((item, i) => (
              <p key={i}>
                {item.expectedBy} {item.event}；失效条件：{item.invalidates}
                {item.urls.map((url) => (
                  <a
                    key={url}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {" "}
                    原文 ↗
                  </a>
                ))}
              </p>
            ))}
          </details>
        </div>
      )}
      {tab === "history" && (
        <div className="app-investment-tab-panel">
          <h3>估值轨迹</h3>
          {history
            .filter((item) => item.profileId === profile.id)
            .map((item, i) => (
              <p key={i}>
                {item.recordedAt} · {item.assumptions.method || "earnings-v3"} ·
                当时市值 {amount(item.marketCapCny100m)}亿元
              </p>
            ))}
          <p className="app-investment-context">
            估值方法或参数变化会改变研究区间；历史记录按当时模型保存。
          </p>
        </div>
      )}
    </section>
  );
}
