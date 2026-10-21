"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { InvestmentValueAssumptions } from "@/lib/stock/investment-value";

export type ValuationControls = {
  bear: number; base: number; bull: number; discount: number;
  dilution: number | null; failureLoss: number | null;
  horizon: number; bearProfit: number; baseProfit: number; bullProfit: number;
};

export function InvestmentValueEditor({ model, busy, onChange, onSave }: {
  model: InvestmentValueAssumptions | undefined;
  busy: boolean;
  onChange: (controls: ValuationControls | null) => void;
  onSave: (payload: Record<string, unknown>) => Promise<boolean>;
}) {
  const [error, setError] = useState("");
  const [revisionReason, setRevisionReason] = useState("");
  const [controls, setControls] = useState<ValuationControls>({ bear: 30, base: 50, bull: 20, discount: 15, dilution: null, failureLoss: null, horizon: 5, bearProfit: 0, baseProfit: 0, bullProfit: 0 });
  useEffect(() => {
    const next = {
      bear: model?.scenarios.bear.probabilityPct ?? 30,
      base: model?.scenarios.base.probabilityPct ?? 50,
      bull: model?.scenarios.bull.probabilityPct ?? 20,
      discount: model?.discountRatePct ?? 15,
      dilution: model?.dilutionPct ?? null,
      failureLoss: model?.failureLossCny100m ?? null,
      horizon: model?.horizonYears ?? 5,
      bearProfit: model?.scenarios.bear.profitCny100m ?? 0,
      baseProfit: model?.scenarios.base.profitCny100m ?? 0,
      bullProfit: model?.scenarios.bull.profitCny100m ?? 0,
    };
    setControls(next);
    onChange(null);
    setError("");
    setRevisionReason("");
  }, [model?.profileId, model?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const update = (key: keyof ValuationControls, value: string) => {
    const next = { ...controls, [key]: value === ""
      ? (key === "dilution" || key === "failureLoss" ? null : NaN)
      : Number(value) };
    setControls(next);
    const valid = Object.values(next).every((value) => value == null || Number.isFinite(value))
      && next.bear >= 0 && next.base >= 0 && next.bull >= 0
      && next.discount >= 0 && next.discount <= 50
      && Number.isInteger(next.horizon) && next.horizon >= 1 && next.horizon <= 15
      && next.bearProfit >= 0 && next.baseProfit >= 0 && next.bullProfit >= 0
      && next.bearProfit * (model?.scenarios.bear.pe || 0) <= next.baseProfit * (model?.scenarios.base.pe || 0)
      && next.baseProfit * (model?.scenarios.base.pe || 0) <= next.bullProfit * (model?.scenarios.bull.pe || 0)
      && (next.dilution == null || (next.dilution >= 0 && next.dilution <= 95))
      && (next.failureLoss == null || (next.failureLoss >= 0 && next.failureLoss <= (model?.baseEquityValueCny100m ?? 0)))
      && Math.abs(next.bear + next.base + next.bull - 100) < 0.01;
    onChange(valid ? next : null);
    setError(valid ? "" : "检查概率合计、兑现年数、三情景利润顺序及风险参数范围。");
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!model || error || Object.values(controls).some((value) => value != null && !Number.isFinite(value))) return;
    if (Math.abs(controls.bear + controls.base + controls.bull - 100) > 0.01) {
      setError("三种情景概率之和须为 100%。"); return;
    }
    const structuralChanged = controls.horizon !== model.horizonYears ||
      controls.bearProfit !== model.scenarios.bear.profitCny100m ||
      controls.baseProfit !== model.scenarios.base.profitCny100m ||
      controls.bullProfit !== model.scenarios.bull.profitCny100m;
    if (structuralChanged && !revisionReason.trim()) {
      setError("调整兑现年数或利润时，请记录原文依据和修订理由。"); return;
    }
    try {
      await onSave({ ...model, origin: "user", horizonYears: controls.horizon, discountRatePct: controls.discount,
        rationale: structuralChanged ? `${model.rationale}\n人工情景修订（${new Date().toISOString().slice(0, 10)}）：${revisionReason.trim()}`.slice(0, 2000) : model.rationale,
        dilutionPct: controls.dilution, failureLossCny100m: controls.failureLoss, scenarios: {
        bear: { ...model.scenarios.bear, probabilityPct: controls.bear, profitCny100m: controls.bearProfit },
        base: { ...model.scenarios.base, probabilityPct: controls.base, profitCny100m: controls.baseProfit },
        bull: { ...model.scenarios.bull, probabilityPct: controls.bull, profitCny100m: controls.bullProfit },
      } });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "保存失败"); }
  };
  if (!model) return <p className="app-investment-context">等待 AI 基于公告与财报生成估值假设；没有可核对依据时保持待估值。</p>;
  return <form className="app-investment-value-form app-investment-controls" onSubmit={submit}>
    <h3>情景概率与折现率 <small>研究假设，可调整并本地重算</small></h3>
    <div className="app-investment-control-grid">
      {([ ["bear", "悲观概率 %"], ["base", "中性概率 %"], ["bull", "乐观概率 %"], ["discount", "年折现率 %"] ] as const).map(([key, label]) =>
        <label key={key}>{label}<input type="number" min="0" max={key === "discount" ? "50" : "100"} step="any" value={Number.isNaN(controls[key]) ? "" : controls[key]} onChange={(event) => update(key, event.target.value)} /></label>)}
    </div>
    <div className="app-investment-control-grid app-investment-risk-controls">
      <label>预计融资稀释 %<input type="number" min="0" max="95" step="any" placeholder="待核实" value={controls.dilution ?? ""} onChange={(event) => update("dilution", event.target.value)} /></label>
      <label>悲观失败损失 · 亿元<input type="number" min="0" max={model.baseEquityValueCny100m} step="any" placeholder="待核实" value={controls.failureLoss ?? ""} onChange={(event) => update("failureLoss", event.target.value)} /></label>
    </div>
    <h3>产业兑现情景 <small>发生订单、延期或竞争变化后，复核原文再调整</small></h3>
    <div className="app-investment-control-grid">
      {([ ["horizon", "兑现年数"], ["bearProfit", "悲观年利润 · 亿元"], ["baseProfit", "中性年利润 · 亿元"], ["bullProfit", "乐观年利润 · 亿元"] ] as const).map(([key, label]) =>
        <label key={key}>{label}<input type="number" min={key === "horizon" ? 1 : 0} max={key === "horizon" ? 15 : undefined} step={key === "horizon" ? 1 : "any"} value={Number.isNaN(controls[key]) ? "" : controls[key]} onChange={(event) => update(key, event.target.value)} /></label>)}
    </div>
    <label>情景修订依据（改变兑现年数或利润时必填）<textarea value={revisionReason} maxLength={500} onChange={(event) => { setRevisionReason(event.target.value); if (error.includes("修订理由")) setError(""); }} placeholder="说明订单、客户、延期或竞争事件及对应原文" /></label>
    <p className="app-investment-context">稀释影响现有股东对新业务的权益；失败损失只在悲观情景扣减现有业务价值。未知请留空。</p>
    {error && <p className="app-investment-form-error" role="alert">{error}</p>}
    <button type="submit" disabled={busy || Boolean(error)}>{busy ? "保存中…" : "保存调整后的估值"}</button>
  </form>;
}
