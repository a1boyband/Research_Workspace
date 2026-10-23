"use client";

import type { InvestmentValueAssumptions, InvestmentValueZone } from "@/lib/stock/investment-value";
import { assessOpportunity } from "@/lib/stock/opportunity-judgment";
import type { StockQuote } from "@/lib/stock/stock-market";

const zones: InvestmentValueZone[] = ["黄金机会区", "赢家/等待区", "潜伏观察区", "预期透支区"];
const names: Record<InvestmentValueZone, string> = { 黄金机会区: "黄金机会区", "赢家/等待区": "赢家等待区", 潜伏观察区: "潜伏观察区", 预期透支区: "预期透支区" };
const basisNames = { existingBusiness: "现有业务", companyAnchor: "公司产品关联", serviceableMarket: "可服务市场", profitability: "盈利能力", multiple: "估值倍数", scenarioWeights: "情景权重" } as const;
const sourceNames = { observed: "直接观测", derived: "公式推导", inferred: "间接推断", assumed: "主观假设", unknown: "未知" } as const;

export function OpportunityJudgmentCard({ model, quote, missing }: {
  model?: InvestmentValueAssumptions;
  quote?: StockQuote;
  missing?: string[];
}) {
  const judgment = assessOpportunity(model, quote);
  const result = judgment?.result;
  const modelTier = model?.method === "earnings-v3" ? "基本面情景" : model?.method === "opportunity-v4" ? "有条件情景" : model?.method === "conservative-base-v6" ? "现有业务局部估值" : model ? "里程碑或增长期权" : "待建立模型";
  return <section className="app-opportunity-judgment" aria-label="投资机会判断">
    <div className="app-opportunity-judgment-head"><h4>投资机会判断</h4><strong>{judgment?.status || "关联或估值待判断"}</strong></div>
    <p className="app-opportunity-note">模型层级：{modelTier}</p>
    {judgment ? <>
      <div className="app-opportunity-judgment-grid">
        <div><small>增量价值空间</small><strong>{result!.y >= 50 ? "较大" : "有限或待扩展"}</strong></div>
        <div><small>当前增长预期</small><strong>{result!.x >= 50 ? "偏高候选" : "相对合理候选"}</strong></div>
        <div><small>主象限</small><strong>{names[judgment.primary]}</strong></div>
        <div><small>模型可信度</small><strong>{judgment.credibility.level}</strong></div>
      </div>
      <p className="app-opportunity-note">主象限情景权重 {judgment.weights[judgment.primary]}%；这些是研究模型权重，未经历史校准，不代表股票未来的统计概率。</p>
      <div className="app-opportunity-weights" aria-label="四象限情景权重">{zones.map((zone) => <div key={zone}><span>{names[zone]}</span><meter min="0" max="100" value={judgment.weights[zone]} aria-label={`${names[zone]}情景权重`} /><strong>{judgment.weights[zone]}%</strong></div>)}</div>
      <dl className="app-opportunity-expectation">
        <div><dt>市场隐含增量价值</dt><dd>{result!.impliedNewBusinessValueCny100m} 亿元</dd></div>
        <div><dt>所需远期年利润</dt><dd>{result!.impliedFutureProfitCny100m} 亿元</dd></div>
        {result!.impliedMarketSharePct != null && <div><dt>隐含市场份额</dt><dd>{result!.impliedMarketSharePct}%</dd></div>}
      </dl>
      <p className="app-opportunity-note">市场隐含值依赖现有业务独立估值，并非已确认的新业务市场报价；虚线框表示三情景位置范围，不是置信区间。</p>
      {model?.valueTransmission && <div className="app-opportunity-transmission"><strong>产业价值传导</strong><p>{model.valueTransmission.role}：{model.valueTransmission.revenueDriver}</p><small>可服务口径：{model.valueTransmission.marketScope}；排除：{model.valueTransmission.excludes}</small></div>}
      <div className="app-opportunity-reasons">
        <strong>为什么这样判断</strong><p>{model?.rationale || "按现有业务价值与新机会的情景差额判断。"}</p>
        <strong>进入黄金区的条件</strong><p>{model?.goldenTrigger || "需有更强的客户、量产或盈利证据，或在基本面未恶化时重新评估现价。"}</p>
        <strong>推翻判断的条件</strong><p>{model?.invalidation || "产品路线、客户验证或单位经济性与模型假设相反。"}</p>
        <strong>下一步验证</strong><p>{model?.nextVerification || missing?.[0] || "核实关键假设的独立来源。"}</p>
      </div>
      {model?.inputBasis && <details className="app-opportunity-basis"><summary>查看参数来源与假设</summary><ul>{Object.entries(model.inputBasis).map(([key, basis]) => <li key={key}><b>{basisNames[key as keyof typeof basisNames] || key}</b> · {sourceNames[basis.sourceType]}：{basis.explanation}{basis.sourceUrls.map((url) => <a key={url} href={url} target="_blank" rel="noopener noreferrer">来源</a>)}</li>)}</ul></details>}
    </> : <p className="app-opportunity-note">{missing?.length ? missing.join("；") : "需要近期市值、公司与具体产品的可追溯关联，以及独立的现有业务估值，才可形成暂定落位。"}</p>}
  </section>;
}
