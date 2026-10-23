"use client";

import { useEffect, useState } from "react";
import {
  Activity,
  BarChart3,
  ExternalLink,
  Eye,
  EyeOff,
  History,
  Info,
} from "lucide-react";
import type { StockProfile as AiCompanyProfile } from "@/lib/stock/store";
import {
  calculateInvestmentValue,
  currentInvestmentValue,
  valuationCredibility,
  valuationEvidenceLabels,
  type InvestmentValueAssumptions,
  type InvestmentValueHistoryPoint,
  type InvestmentValueResult,
} from "@/lib/stock/investment-value";
import type { StockQuote } from "@/lib/stock/stock-market";
import { xueqiuStockUrl } from "@/lib/stock/a-share";
import {
  InvestmentValueEditor,
  type ValuationControls,
} from "./investment-value-editor";
import { EarlyValuePanel } from "./early-value-panel";
import { MilestoneValuePanel } from "./milestone-value-panel";
import { ConservativeValuePanel } from "./conservative-value-panel";

type Tab = "overview" | "valuation" | "history";
const tabs = [
  { id: "overview", label: "总览", icon: Activity },
  { id: "valuation", label: "估值分析", icon: BarChart3 },
  { id: "history", label: "轨迹分析", icon: History },
] as const;
const names = { bear: "悲观", base: "中性", bull: "乐观" } as const;
const fmt = (value: number | null | undefined, suffix = "") =>
  value == null ? "待估值" : `${value}${suffix}`;

function explain(result: InvestmentValueResult) {
  const premium = Math.abs(result.safetyMarginPct);
  switch (result.zone) {
    case "黄金机会区":
      return `风险调整后的新业务现值为 ${result.newBusinessPresentValueCny100m} 亿元，模型估算权益价值较当前市值高 ${premium}%。仍需核实订单兑现、情景概率与悲观情景损失。`;
    case "赢家/等待区":
      return `新业务空间较大，但当前市值较模型估算权益价值高 ${premium}%。现价要求远期新业务年利润达到约 ${result.impliedFutureProfitCny100m} 亿元，需要等待盈利上修或定价回落。`;
    case "潜伏观察区":
      return `当前定价相对模型估值合理，但风险调整后的新业务现值仅 ${result.newBusinessPresentValueCny100m} 亿元。先跟踪产业规模、份额和订单能否扩张。`;
    case "预期透支区":
      return `风险调整后的新业务价值空间有限，当前市值却较模型估算权益价值高 ${premium}%。应核查中性情景假设与悲观情景下的回撤。`;
  }
}

export function InvestmentValuePanel({
  profile,
  quote,
  technologyName,
  technologyStage,
  model,
  valuationGap,
  history,
  busy,
  onSave,
  watched,
  onWatch,
}: {
  profile: AiCompanyProfile;
  quote: StockQuote | undefined;
  technologyName: string;
  technologyStage: string;
  model: InvestmentValueAssumptions | undefined;
  valuationGap: { missingEvidence: string[]; updatedAt: string } | undefined;
  history: InvestmentValueHistoryPoint[];
  busy: boolean;
  onSave: (payload: Record<string, unknown>) => Promise<boolean>;
  watched: boolean;
  onWatch: () => void;
}) {
  const [tab, setTab] = useState<Tab>("overview");
  const [controls, setControls] = useState<ValuationControls | null>(null);
  useEffect(() => setTab("overview"), [profile.id]);
  const displayModel =
    model && controls
      ? {
          ...model,
          horizonYears: controls.horizon,
          discountRatePct: controls.discount,
          dilutionPct: controls.dilution,
          failureLossCny100m: controls.failureLoss,
          scenarios: {
            bear: {
              ...model.scenarios.bear,
              probabilityPct: controls.bear,
              profitCny100m: controls.bearProfit,
            },
            base: {
              ...model.scenarios.base,
              probabilityPct: controls.base,
              profitCny100m: controls.baseProfit,
            },
            bull: {
              ...model.scenarios.bull,
              probabilityPct: controls.bull,
              profitCny100m: controls.bullProfit,
            },
          },
        }
      : model;
  const credibility = valuationCredibility(displayModel);
  const result = currentInvestmentValue(displayModel, quote);
  const sensitivity =
    result && displayModel && quote?.marketCapCny100m
      ? (() => {
          try {
            const lowerDiscount = calculateInvestmentValue(
              {
                ...displayModel,
                discountRatePct: Math.max(0, displayModel.discountRatePct - 3),
              },
              quote.marketCapCny100m!,
            );
            const higherDiscount = calculateInvestmentValue(
              {
                ...displayModel,
                discountRatePct: Math.min(50, displayModel.discountRatePct + 3),
              },
              quote.marketCapCny100m!,
            );
            return {
              lower: lowerDiscount.fairEquityValueCny100m,
              higher: higherDiscount.fairEquityValueCny100m,
            };
          } catch {
            return null;
          }
        })()
      : null;
  const missingReason = !quote?.marketCapCny100m
    ? "缺少近期股票总市值，请先更新行情。"
    : !model
      ? valuationGap
        ? `估值证据不足：${valuationGap.missingEvidence.length ? valuationGap.missingEvidence.join("；") : "尚无法可靠拆分现有业务价值或建立有依据的三情景"}。证据未变化时沿用此结论。`
        : "已有行情，但缺少基于财报与产业证据的分部估值和三情景假设。请在行情可用后重新生成赢家画像。"
      : credibility.level !== "较高"
        ? `估值证据覆盖 ${credibility.covered}/5，${!credibility.hasRiskInputs ? "融资稀释或失败损失尚未核实；" : ""}暂不输出精确估算价值或投资象限。`
        : "估值模型缺少有效输入，请检查情景概率和行情日期。";
  const valuationStatus =
    result?.zone || (!model && valuationGap ? "估值证据不足" : "待估值");
  const scenarioEquity = result?.scenarioPresentEquityValuesCny100m;
  const stockUrl = xueqiuStockUrl(profile.ticker);
  const name = quote?.name || profile.companyName;
  const historyResults = history
    .filter((point) => point.profileId === profile.id)
    .flatMap((point) => {
      if (
        point.marketCapCny100m == null ||
        valuationCredibility(point.assumptions).level !== "较高"
      )
        return [];
      try {
        return [
          {
            ...point,
            result: calculateInvestmentValue(
              point.assumptions,
              point.marketCapCny100m,
            ),
          },
        ];
      } catch {
        return [];
      }
    });
  if (model?.method === "early-milestone-v4" && model.early)
    return (
      <EarlyValuePanel
        profile={profile}
        quote={quote}
        model={model}
        history={history}
        busy={busy}
        onSave={onSave}
        watched={watched}
        onWatch={onWatch}
        technologyName={technologyName}
      />
    );
  if (model?.method === "milestone-scenario-v5" && model.milestone)
    return (
      <MilestoneValuePanel
        profile={profile}
        quote={quote}
        model={model}
        history={history}
        busy={busy}
        onSave={onSave}
        watched={watched}
        onWatch={onWatch}
        technologyName={technologyName}
      />
    );
  if (model?.method === "conservative-base-v6" && model.baseOnly)
    return <ConservativeValuePanel profile={profile} quote={quote} model={model} history={history} technologyName={technologyName} watched={watched} onWatch={onWatch} />;
  return (
    <section
      className="app-quadrant-detail app-investment-drawer app-investment-panel"
      aria-label={`${name} 产业兑现详情`}
    >
      <div className="eyebrow">
        {technologyName} · INVESTMENT VALUE RADAR V3
      </div>
      <div className="app-investment-drawer-head">
        <div>
          <h2>
            {stockUrl ? (
              <a
                className="app-stock-name-link"
                href={stockUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`在雪球查看${name}行情`}
              >
                {name}
                <ExternalLink size={16} aria-hidden="true" />
              </a>
            ) : (
              name
            )}
          </h2>
          <p>
            {profile.ticker || "代码待核对"} · 技术阶段 {technologyStage}
            {quote?.board ? ` · ${quote.board}` : ""}
          </p>
        </div>
        <div className="app-stock-watch-controls">
          <button
            type="button"
            aria-pressed={watched}
            className={watched ? "watched" : ""}
            onClick={onWatch}
          >
            {watched ? <EyeOff size={16} /> : <Eye size={16} />}{" "}
            {watched ? "取消观察" : "观察"}
          </button>
          <span className="app-investment-zone" data-zone={valuationStatus}>
            {valuationStatus}
          </span>
        </div>
      </div>
      <nav className="app-investment-tabs" aria-label="产业兑现详情模块">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={tab === id ? "active" : ""}
            aria-current={tab === id ? "page" : undefined}
            onClick={() => setTab(id)}
          >
            <Icon size={16} aria-hidden="true" />
            {label}
          </button>
        ))}
      </nav>
      {tab === "overview" && (
        <div className="app-investment-tab-panel">
          <div className="app-investment-kpis">
            <div>
              <span>当前市值</span>
              <strong>{fmt(quote?.marketCapCny100m)}</strong>
              {quote?.marketCapCny100m != null && <small>亿元</small>}
            </div>
            <div>
              <span>情景权重估算价值</span>
              <strong>{fmt(result?.fairEquityValueCny100m)}</strong>
              {result && <small>亿元</small>}
            </div>
            <div>
              <span>估值安全边际</span>
              <strong>{fmt(result?.safetyMarginPct, "%")}</strong>
            </div>
          </div>
          <div className="app-investment-conclusion">
            <strong>投资结论</strong>
            <p>
              {result
                ? result.safetyMarginPct < 0
                  ? `当前市值已反映较高的新技术盈利预期，模型估算价值低于现价 ${Math.abs(result.safetyMarginPct)}%，暂缺安全边际。`
                  : `概率加权模型估算价值高于当前市值 ${result.safetyMarginPct}%；仍需核实订单和利润是否兑现。`
                : missingReason}
            </p>
            <strong>为什么这样判断</strong>
            <p>
              {result
                ? `当前市值 ${result.marketCapCny100m} 亿元，模型估算权益价值 ${result.fairEquityValueCny100m} 亿元；市场隐含新业务价值 ${result.impliedNewBusinessValueCny100m} 亿元。${explain(result)}`
                : missingReason}
            </p>
            <strong>进入下一层的条件</strong>
            <p>
              {result
                ? `核实新技术业务客户订单、可持续年利润能否达到约 ${result.impliedFutureProfitCny100m} 亿元，并在下一次公告后更新三情景假设。`
                : valuationGap?.missingEvidence.length
                  ? `补足或复核：${valuationGap.missingEvidence.join("；")}。`
                  : "补足现有业务财务、订单、利润率、产能和净债务的原文证据，明确融资稀释与失败损失，再重估三种情景。"}
            </p>
          </div>
          {result && (
            <div className="app-investment-metric-list">
              <div>
                <span>当前隐含新技术价值</span>
                <strong>{result.impliedNewBusinessValueCny100m} 亿元</strong>
              </div>
              <div>
                <span>风险调整后新业务现值</span>
                <strong>{result.newBusinessPresentValueCny100m} 亿元</strong>
              </div>
              <div>
                <span>悲观情景相对现价</span>
                <strong>{result.bearDownsidePct}%</strong>
              </div>
            </div>
          )}
          <p className="app-investment-context">
            {model
                ? `估值假设更新于 ${new Date(model.updatedAt).toLocaleString("zh-CN")}；行情日期 ${quote?.asOf || "暂无"}。坐标为条件性情景推导，权重未经历史校准，不是市场一致预期或买卖建议。`
              : "缺少可追溯的公司产品关联或现有业务独立估值时不绘制投资象限点。"}
          </p>
        </div>
      )}
      {tab === "valuation" && (
        <div className="app-investment-tab-panel">
          <h3>情景估值与反向估值</h3>
          <div className="app-investment-template-card">
            <div className="app-investment-template-title">
              <strong>Valuation Lab · 估值实验室</strong>
              <span>研究假设 · 非模拟行情</span>
            </div>
            <div className="app-investment-template-head">
              <div>
                <span>当前市值</span>
                <strong>{fmt(quote?.marketCapCny100m, "亿元")}</strong>
              </div>
              <div>
                <span>情景权重估算现值</span>
                <strong>{fmt(result?.fairEquityValueCny100m, "亿元")}</strong>
              </div>
            </div>
            <p>三种情景对应的公司整体估算现值，单位：亿元</p>
            <div className="app-investment-template-scenarios">
              {(["bear", "base", "bull"] as const).map((key) => (
                <div key={key} data-scenario={key}>
                  <span>{names[key]}</span>
                  <strong>
                    {scenarioEquity ? `${scenarioEquity[key]}亿` : "待估值"}
                  </strong>
                </div>
              ))}
            </div>
            <div className="app-investment-template-upside">
              <span>相对估算现值的潜在空间</span>
              <strong
                data-negative={Boolean(result && result.safetyMarginPct < 0)}
              >
                {result
                  ? `${result.safetyMarginPct > 0 ? "+" : ""}${result.safetyMarginPct}%`
                  : "待估值"}
              </strong>
            </div>
            <small>
              需结合悲观情景损失、估值敏感性和预测可信度判断；单凭潜在空间不能得出买入结论。三情景现值均按同一折现率计算。
            </small>
          </div>
          <div className="app-investment-credibility">
            <strong>
              估值可信度：{credibility.level} · {model?.method === "opportunity-v4" ? "参数间接依据" : "原文覆盖"} {credibility.covered}/{model?.method === "opportunity-v4" ? 6 : 5}
            </strong>
            <p>
              {credibility.missing.length
                ? `待补：${credibility.missing.map((key) => valuationEvidenceLabels[key]).join("、")}。`
                : model?.method === "opportunity-v4" ? "公司产品关联和现有业务价值须有直接依据；其余参数保留假设边界。" : "五类关键依据均有引用。"}
              {!credibility.hasRiskInputs
                ? " 融资稀释与失败损失仍有未知项。"
                : ""}
              引用覆盖不等于事实已被人工核验。
            </p>
          </div>
          <InvestmentValueEditor
            model={model}
            busy={busy}
            onChange={setControls}
            onSave={onSave}
          />
          {result && model && (
            <>
              <h3>分部估值与反向门槛</h3>
              <div className="app-investment-metric-list">
                <div>
                  <span>现有业务当前权益价值</span>
                  <strong>{result.baseEquityValueCny100m} 亿元</strong>
                  <small>已考虑净债务，不再重复扣减</small>
                </div>
                <div>
                  <span>市场隐含新业务价值</span>
                  <strong>{result.impliedNewBusinessValueCny100m} 亿元</strong>
                  <small>当前市值－现有业务权益价值</small>
                </div>
                <div>
                  <span>概率加权远期新业务价值</span>
                  <strong>{result.expectedFutureValueCny100m} 亿元</strong>
                </div>
                <div>
                  <span>折现后新业务现值</span>
                  <strong>{result.newBusinessPresentValueCny100m} 亿元</strong>
                </div>
                <div>
                  <span>市场隐含远期年利润门槛</span>
                  <strong>{result.impliedFutureProfitCny100m} 亿元</strong>
                </div>
                {result.impliedFutureRevenueCny100m != null && (
                  <div>
                    <span>按假设净利率反推的远期收入门槛</span>
                    <strong>{result.impliedFutureRevenueCny100m} 亿元</strong>
                  </div>
                )}
                {result.impliedMarketSharePct != null && (
                  <div>
                    <span>按假设市场规模反推的份额门槛</span>
                    <strong>{result.impliedMarketSharePct}%</strong>
                  </div>
                )}
              </div>
              <h3>三种产业化情景</h3>
              <div className="app-investment-scenario-results">
                {(["bear", "base", "bull"] as const).map((key) => (
                  <div key={key}>
                    <strong>{names[key]}情景</strong>
                    <span>
                      年收入{" "}
                      {model.scenarios[key].revenueCny100m == null
                        ? "待核实"
                        : `${model.scenarios[key].revenueCny100m} 亿`}{" "}
                      · 年利润 {model.scenarios[key].profitCny100m} 亿 ×{" "}
                      {model.scenarios[key].pe} 倍
                    </span>
                    <b>{result.scenarioFutureValuesCny100m[key]} 亿</b>
                    <small>
                      概率 {displayModel?.scenarios[key].probabilityPct}% · 第{" "}
                      {model.horizonYears} 年归属现有股东的新业务价值
                    </small>
                  </div>
                ))}
              </div>
              <h3>风险调整与敏感性</h3>
              <div className="app-investment-metric-list">
                <div>
                  <span>悲观情景相对现价</span>
                  <strong>{result.bearDownsidePct}%</strong>
                  <small>含失败损失与融资稀释假设</small>
                </div>
                {sensitivity && (
                  <div>
                    <span>折现率 ±3 个百分点</span>
                    <strong>
                      {sensitivity.higher}–{sensitivity.lower} 亿元
                    </strong>
                    <small>仅改变折现率，其余假设不变</small>
                  </div>
                )}
              </div>
              <div
                className="app-investment-value-bars"
                aria-label="新技术业务情景价值比较，单位亿元"
              >
                <strong>新业务远期价值与当前隐含价值</strong>
                {(
                  [
                    [
                      "当前隐含",
                      Math.max(0, result.impliedNewBusinessValueCny100m),
                    ],
                    ["悲观", result.scenarioFutureValuesCny100m.bear],
                    ["中性", result.scenarioFutureValuesCny100m.base],
                    ["乐观", result.scenarioFutureValuesCny100m.bull],
                  ] as const
                ).map(([label, value]) => (
                  <div className="app-investment-value-bar-row" key={label}>
                    <span>{label}</span>
                    <div>
                      <i
                        style={{
                          width: `${Math.max(2, (value / Math.max(1, result.impliedNewBusinessValueCny100m, ...Object.values(result.scenarioFutureValuesCny100m))) * 100)}%`,
                        }}
                      />
                    </div>
                    <b>{value} 亿</b>
                  </div>
                ))}
                <small>
                  情景柱为第 {model.horizonYears}{" "}
                  年估算值；当前隐含价值为现时简化剩余价值，口径不同，比较时须考虑折现。
                </small>
              </div>
              <p className="app-investment-context">
                现有业务权益价值 {model.baseEquityValueCny100m} 亿元；
                {model.horizonYears} 年后新业务按{" "}
                {displayModel?.discountRatePct}% 年折现，稀释{" "}
                {displayModel?.dilutionPct ?? 0}%，悲观情景额外损失{" "}
                {displayModel?.failureLossCny100m ?? 0} 亿元。未知风险项不应填为
                0；现有业务不重复折现或扣债。概率未经统计校准，潜在空间不是目标价。
              </p>
              <h3>假设与失效条件</h3>
              <p>{model.rationale}</p>
              {model.sourceUrls.map((url) => (
                <a
                  className="app-investment-source-link"
                  key={url}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {url} <ExternalLink size={14} aria-hidden="true" />
                </a>
              ))}
            </>
          )}
          {model && !result && (
            <div className="app-investment-uncertain-model">
              <h3>现有研究假设</h3>
              <p>
                现有业务估算权益价值 {model.baseEquityValueCny100m}{" "}
                亿元；以下仅列输入，不展示精确整体估值或价格空间。
              </p>
              <div className="app-investment-scenario-results">
                {(["bear", "base", "bull"] as const).map((key) => (
                  <div key={key}>
                    <strong>{names[key]}</strong>
                    <span>
                      第 {model.horizonYears} 年收入{" "}
                      {model.scenarios[key].revenueCny100m == null
                        ? "待核实"
                        : `${model.scenarios[key].revenueCny100m} 亿`}{" "}
                      · 年利润 {model.scenarios[key].profitCny100m} 亿
                    </span>
                    <b>{model.scenarios[key].pe} 倍</b>
                    <small>研究假设，尚未通过估值可信度门槛</small>
                  </div>
                ))}
              </div>
              <p>{model.rationale}</p>
              {model.sourceUrls.map((url) => (
                <a
                  className="app-investment-source-link"
                  key={url}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {url} <ExternalLink size={14} aria-hidden="true" />
                </a>
              ))}
            </div>
          )}
          {!result && (
            <div className="app-investment-disclosure">
              <Info size={18} aria-hidden="true" />
              <span>{missingReason} 历史股价涨跌幅不作为贵贱判断。</span>
            </div>
          )}
        </div>
      )}
      {tab === "history" && (
        <div className="app-investment-tab-panel">
          <h3>估值轨迹</h3>
          {historyResults.length ? (
            <div className="app-investment-timeline">
              {historyResults.map((point) => (
                <div key={point.recordedAt}>
                  <time>
                    {new Date(point.recordedAt).toLocaleString("zh-CN")}
                  </time>
                  <span>
                    市值 {point.marketCapCny100m} 亿 · 概率加权价值{" "}
                    {point.result.fairEquityValueCny100m} 亿 · 安全边际{" "}
                    {point.result.safetyMarginPct}%
                  </span>
                  <small>{point.result.zone} · 情景假设快照</small>
                </div>
              ))}
            </div>
          ) : (
            <div className="app-investment-empty">
              <History size={24} aria-hidden="true" />
              <strong>暂无 V2 估值快照</strong>
              <p>
                保存情景时，如有近期市值快照，系统会记录可复算结果；旧版价格热度轨迹不会混入。
              </p>
            </div>
          )}
        </div>
      )}
      <p className="app-investment-drawer-foot">
        investment-value-v3 · 事实、假设与推导分开呈现；估值模型须独立核验。
      </p>
    </section>
  );
}
