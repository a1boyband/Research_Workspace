"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ExternalLink, RefreshCw } from "lucide-react";
import { candidateDecisionSummary, leaderRole, stageName } from "@/lib/v2/candidate-summary";
import { buildDemandMapView } from "@/lib/v2/demand-map";
import { buildIndustryChainScenes } from "@/lib/v2/industry-chain";
import { buildParticipantTiers, type ParticipantTier } from "@/lib/v2/industry-participants";
import { buildCommercialNecessity, type NecessityView, type NecessityState } from "@/lib/v2/commercial-necessity";
import { chipTone } from "@/lib/v2/tag-tone";
import { IndustryChainFlow } from "./industry-chain-flow";
import "./industry-workspace.css";

type Row = Record<string, any>;
type Portrait = {
  driver?: { text: string; sourceUrls: string[] } | null;
  bottlenecks?: Row[];
  routes?: Row[];
  actors?: Row[];
  sourceStatus?: string;
};
const STAGES = "ABCDEFGHIJK".split("");
const parsePortrait = (value: unknown): Portrait => {
  try { return JSON.parse(String(value || "{}")) as Portrait; } catch { return {}; }
};
const distinct = (values: string[]) => [...new Set(values.filter(Boolean))];
const cite = (urls?: string[]) => <span className="research-cites">{distinct(urls || []).filter((url) => /^https:\/\//i.test(url)).slice(0, 3).map((url, index) =>
  <a key={url} href={url} target="_blank" rel="noopener noreferrer" title={url}>原文 {index + 1}<ExternalLink size={12} aria-hidden="true" /></a>
)}</span>;

function IndustryParticipants({ tiers }: { tiers: ParticipantTier[] }) {
  const [selected, setSelected] = useState("");
  const current = tiers.flatMap((tier) => tier.companies.map((company) => ({ ...company, level: tier.level })))
    .find((company) => `${company.level}:${company.name}` === selected);
  return <section className="research-card research-participants">
    <div className="research-card-head"><h4>产业参与者</h4><span className="research-pill blue">按路线分层</span></div>
    <p className="research-panel-intro">谁提出需求、谁推动产业化、谁补齐关键环节</p>
    <div className="research-participant-legend" aria-label="企业标签颜色说明">
      <span className="sourced">本轮有来源</span>
      <span className="carried_forward">历史有来源，本轮未复核</span>
      <span className="candidate">观察候选，角色待核验</span>
    </div>
    <div className="research-participant-tiers">{tiers.map((tier) => <div className="research-participant-tier" key={tier.level}>
      <div className="research-tier-heading"><b>{tier.level}</b><div><strong>{tier.title}</strong><small>{tier.focus}</small></div></div>
      {tier.companies.length ? <div className="research-participant-chips">{tier.companies.map((company) => <button type="button" key={company.name} className={`research-participant-chip ${company.status}${selected === `${tier.level}:${company.name}` ? " active" : ""}`} aria-pressed={selected === `${tier.level}:${company.name}`} onClick={() => setSelected(selected === `${tier.level}:${company.name}` ? "" : `${tier.level}:${company.name}`)}>{company.name}</button>)}</div> : <small>该层参与企业待核验</small>}
    </div>)}</div>
    {current ? <div className="research-participant-detail" aria-live="polite"><strong>{current.name} · {current.level} · {current.role}</strong><p>{current.scope}</p><small>{current.status === "sourced" ? "本轮画像有对应来源；角色仍限定在所述路线。" : current.status === "carried_forward" ? "沿用历史来源，本轮未取得新的角色证据；原有定位尚待复核。" : "来自研究名单，尚无当前画像中的角色证据。"}</small>{cite(current.sourceUrls)}</div> : <p className="research-panel-foot">点击企业查看定位；候选名单不等于已证实的产业角色。</p>}
  </section>;
}

const necessityStateLabel: Record<NecessityState, string> = {
  supported: "有来源", partial: "部分证据", missing: "关键证据缺失", negative: "反向证据",
};
function CommercialNecessityPanel({ name, view }: { name: string; view: NecessityView }) {
  return <section className="research-card research-necessity">
    <div className="research-card-head"><div><h4>商业必要性验证</h4><small>{name} · 六维证据诊断</small></div><span className={`research-necessity-badge ${view.verdict === "商业逻辑成立" ? "supported" : view.verdict === "商业逻辑被削弱/证伪" ? "negative" : "partial"}`}>{view.badge}</span></div>
    <p className="research-panel-intro">{/^物理\s*AI$/i.test(name) ? "不部署会损失什么？真实任务的收益足以覆盖部署和运维成本吗？" : "不采用会损失什么？采用后的收益足以支撑量产吗？"}</p>
    <div className="research-necessity-dimensions">{view.dimensions.map((item) => <div className="research-necessity-row" key={item.id}>
      <div className="research-necessity-row-head"><strong>{item.title}</strong><span className={item.state}>{necessityStateLabel[item.state]}</span></div>
      <div className={`research-necessity-track ${item.state}`} aria-hidden="true" />
      <p>{item.explanation}</p>{cite(item.sourceUrls)}
    </div>)}</div>
    <div className="research-necessity-verdict"><strong>当前判断：{view.verdict}</strong><p>{view.explanation}</p>{view.missingGates.length > 0 && <small>强制门禁：{view.missingGates.join("、")}尚未通过；不以其他维度抵消。</small>}</div>
    <p className="research-panel-foot">仅显示证据状态；尚无经过校准的 0–100 评分模型。</p>
  </section>;
}

export function IndustryWorkspace({ technologies, domains, portraits, evidence, jobs, selectedId, onSelect, activeJob, busy, onAnalyze }: {
  technologies: Row[]; domains: Row[]; portraits: Row[]; evidence: Row[]; jobs: Row[];
  selectedId: string; onSelect: (id: string) => void; activeJob?: Row; busy: boolean; onAnalyze: (id: string) => void;
}) {
  const watched = technologies.filter((item) => item.watch_state === "watched");
  const technology = watched.find((item) => item.id === selectedId) || watched[0];
  const [selectionRestored, setSelectionRestored] = useState(false);
  useEffect(() => {
    if (selectionRestored || !watched.length) return;
    const lastId = window.localStorage.getItem("radar-v2-last-watched-industry");
    const restored = watched.find((item) => item.id === lastId) || watched[0];
    if (selectedId !== restored.id) onSelect(restored.id);
    setSelectionRestored(true);
  }, [selectionRestored, watched, selectedId, onSelect]);
  useEffect(() => {
    if (!selectionRestored || !technology) return;
    if (selectedId !== technology.id) onSelect(technology.id);
    else window.localStorage.setItem("radar-v2-last-watched-industry", technology.id);
  }, [selectionRestored, selectedId, technology?.id, onSelect]);
  const saved = portraits.find((item) => item.technology_id === technology?.id);
  const portrait = useMemo(() => parsePortrait(saved?.portrait_json), [saved?.portrait_json]);
  const routes = portrait.routes || [];
  const actors = portrait.actors || [];
  const domain = domains.find((item) => item.id === technology?.domain_id);
  const summary = candidateDecisionSummary(technology || {});
  const aiLeaders = useMemo(() => {
    try { const value = JSON.parse(String(technology?.core_leaders_json || "[]")); return Array.isArray(value) ? value : []; }
    catch { return []; }
  }, [technology?.core_leaders_json]);
  const participantTiers = buildParticipantTiers(String(technology?.name || ""), summary.leaders, aiLeaders, actors);
  const commercialNecessity = buildCommercialNecessity(portrait, summary.leaders, String(technology?.name || ""));
  const knownEvidence = evidence.filter((item) => item.technology_id === technology?.id);
  const demandMap = useMemo(() => buildDemandMapView(String(technology?.name || ""), portrait, knownEvidence), [technology?.name, portrait, evidence]);
  const chainScenes = useMemo(() => buildIndustryChainScenes(String(technology?.name || ""), portrait, demandMap), [technology?.name, portrait, demandMap]);
  const [nodeKey, setNodeKey] = useState("");
  const [selectedLeaderName, setSelectedLeaderName] = useState("");
  useEffect(() => { setNodeKey(""); setSelectedLeaderName(""); }, [technology?.id]);
  const selectedLeader = summary.leaders.find((item) => item.name === selectedLeaderName);
  const mapNode = [demandMap.demand, ...demandMap.bottlenecks, ...demandMap.paths].find((item) => item.id === nodeKey);
  const rawRoute = routes.find((route) => route.id === nodeKey);
  const selectedNode = mapNode
    ? { title: mapNode.title, detail: mapNode.detail, urls: mapNode.sourceUrls, status: mapNode.status }
    : { title: rawRoute?.name || "候选路线", detail: `${rawRoute?.description || ""} ${rawRoute?.advantage ? `相对优势：${rawRoute.advantage}` : ""} ${rawRoute?.risk ? `关键风险：${rawRoute.risk}` : ""}`.trim() || "待核验", urls: rawRoute?.sourceUrls || [], status: "sourced" };
  const latestJob = jobs.find((item) => item.kind === "industry-portrait" && item.subject_id === technology?.id);
  const running = activeJob?.status === "running";
  const stepTotal = Number(activeJob?.steps_total || 0);
  const stepCompleted = Math.min(stepTotal, Math.max(0, Number(activeJob?.steps_completed || 0)));
  return <div className="research-workspace">
    <div className="research-top"><div><div className="research-eyebrow">INDUSTRY INTELLIGENCE / INDUSTRIAL RESEARCH</div><h2>产业研究工作台</h2><p>产业需求 → 产业参与者 → 商业必要性</p></div><div className="research-tools"><select aria-label="选择已观察的研究方向" value={technology?.id || ""} disabled={!watched.length} onChange={(event) => onSelect(event.target.value)}>{!watched.length && <option value="">暂无已观察产业</option>}{watched.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div></div>
    {!watched.length && <div className="research-alert">请先在产业候选池将一个产业方向加入观察，再进行产业研究。</div>}
    {technology && <>
      <div className="research-hero"><div><div className="research-pills"><span className="blue">{domain?.name || "产业研究"}</span><span>已加入观察</span></div><h3>{technology.name} · 产业研究</h3><p>{technology.definition || "产业方向介绍待补充。"}</p><small>研究原则：需求已验证 ≠ 某条技术路线胜出 ≠ 具体公司盈利兑现</small></div><div className="research-hero-actions"><button type="button" className="research-primary" disabled={busy || Boolean(activeJob)} aria-busy={Boolean(activeJob)} onClick={() => onAnalyze(technology.id)}><RefreshCw size={15} aria-hidden="true" />{activeJob ? running ? "画像分析中" : "画像排队中" : busy ? "提交中" : saved ? "重新生成画像" : "AI 分析画像"}</button></div></div>
      {activeJob && <div className="research-alert research-job-progress" role="status" aria-live="polite">
        <div className="research-job-progress-head"><strong>{running ? "画像分析进度" : "画像排队中"}</strong>
          <span>{stepTotal > 0 ? `已完成 ${stepCompleted}/${stepTotal} · 剩余 ${stepTotal - stepCompleted} 项` : "开始后显示任务数"}</span></div>
        <progress value={stepTotal > 0 ? stepCompleted : undefined} max={stepTotal || undefined} aria-label="产业画像研究进度" />
        <small>按研究步骤统计；发现新的待研究企业时，总数会增加。每步可能包含多次联网请求。</small>
      </div>}
      {!activeJob && ["error", "interrupted"].includes(String(latestJob?.status)) && <div className="research-alert error" role="alert">上次画像未完成：{latestJob?.error || "请查看 AI 运行日志"}。已有版本保留。</div>}
      <div className="research-metrics" aria-label="产业研究速览">
        <article className="research-metric-card">
          <div className="research-metric-title"><h4>未来市场预估</h4><span>{summary.market.sourceCount} 条来源</span></div>
          <strong>{summary.market.headline}</strong>
          {(summary.market.scope || summary.market.period) && <p>{[summary.market.scope, summary.market.period].filter(Boolean).join(" · ")}</p>}
          {summary.market.institutions.length > 0 && <small>机构：{summary.market.institutions.slice(0, 2).join(" / ")}{summary.market.institutions.length > 2 ? ` 等 ${summary.market.institutions.length} 家` : ""}</small>}
          <small>{summary.market.note || "暂无连续三年同口径数据，不绘制趋势图"}</small>
          {cite(summary.market.sources)}
        </article>
        <article className="research-metric-card">
          <div className="research-metric-title"><h4>产业技术阶段</h4><span>A–K</span></div>
          <strong>{summary.stage ? `${summary.stage} · ${stageName(summary.stage)}` : "阶段待判断"}</strong>
          <div className="research-stage-rail" role="img" aria-label={summary.stage ? `产业阶段研判 ${summary.stage}，${stageName(summary.stage)}` : "产业阶段尚待判断"}>
            {STAGES.map((stage) => <span key={stage} className={stage === summary.stage ? "active" : ""} title={`${stage} · ${stageName(stage)}`}>{stage}</span>)}
          </div>
          <small>产业整体研判：{summary.stage || "待核验"} · 广泛采用阶段：待独立研判</small>
        </article>
        <article className="research-metric-card">
          <div className="research-metric-title"><h4>核心企业</h4><span>{summary.leaders.length} 家</span></div>
          {summary.leaders.length ? <div className="research-leader-chips">{summary.leaders.map((leader) => <button key={leader.name} type="button" className={`v2-color-chip tone-${chipTone(leader.name)}${selectedLeaderName === leader.name ? " active" : ""}`} aria-pressed={selectedLeaderName === leader.name} onClick={() => setSelectedLeaderName(selectedLeaderName === leader.name ? "" : leader.name)}>{leader.name}<small>{leaderRole(leader.influence)}</small></button>)}</div> : <strong>核心企业待核验</strong>}
          {selectedLeader ? <div className="research-leader-detail"><b>{selectedLeader.name} · {leaderRole(selectedLeader.influence)}</b><p>{selectedLeader.scope}</p><small>{selectedLeader.basis}</small>{cite(selectedLeader.sourceUrls)}</div> : <small>人工指定的企业同步展示；点击企业查看角色依据</small>}
        </article>
        <article className="research-metric-card">
          <div className="research-metric-title"><h4>关键催化 / 下一验证门禁</h4><span>{summary.catalysts.length} 项催化</span></div>
          <strong>{summary.nextGate?.criterion || "下一验证门禁待明确"}</strong>
          {summary.catalysts.length > 0 && <ul className="research-catalyst-list">{summary.catalysts.map((item) => <li key={item.title}>{item.title}</li>)}</ul>}
          {summary.catalysts.length === 0 && <small>暂无带来源的关键催化</small>}
          {cite(summary.nextGate?.sourceUrls)}
        </article>
      </div>

      <div className="research-section" id="research-demand-map"><h3>01 / 产业需求地图</h3><small>点击节点，查看商业假设、反证与原始来源</small></div>
      <div className="research-grid3"><section className="research-card"><div className="research-card-head"><h4>需求 → 瓶颈 → 落地场景</h4><span className="research-pill blue">因果推演</span></div>
        <div className="research-demand">
          <button type="button" className={`research-node root ${nodeKey === "driver" ? "active" : ""}`} onClick={() => setNodeKey("driver")}> <strong>{demandMap.demand.title}</strong><em>下游系统需求</em></button>
          <ArrowDown size={18} aria-hidden="true" />
          <div className="research-node-grid">{demandMap.bottlenecks.map((item) => <button type="button" className={`research-node ${item.status === "to_verify" ? "pending" : ""} ${nodeKey === item.id ? "active" : ""}`} key={item.id} onClick={() => setNodeKey(item.id)}><strong>{item.title}</strong><em>{item.note || item.detail}</em></button>)}{!demandMap.bottlenecks.length && <div className="research-placeholder">工程瓶颈待核验</div>}</div>
          <ArrowDown size={18} aria-hidden="true" />
          <div className="research-node-grid">{demandMap.paths.map((item) => <button type="button" className={`research-node ${item.status === "to_verify" ? "pending" : ""} ${nodeKey === item.id ? "active" : ""}`} key={item.id} onClick={() => setNodeKey(item.id)}><strong>{item.title}</strong><em>{item.note || "候选落地场景"}</em></button>)}{!demandMap.paths.length && <div className="research-placeholder">方案级路径待核验；原始工艺资料可在下方查看。</div>}</div>
        </div>
        {nodeKey && <div className="research-insight" aria-live="polite"><strong>{selectedNode.title}</strong>{selectedNode.status === "to_verify" && <span className="research-pending-label">研究场景 · 待补证</span>}<p>{selectedNode.detail}</p>{cite(selectedNode.urls)}</div>}
        {demandMap.rawRouteCount > 0 && <details className="research-map-details"><summary>查看完整研究资料 · {demandMap.rawRouteCount} 项</summary><p>以下按方案、工艺、设备和应用归类；不把每项工艺当作独立落地场景。</p>{demandMap.details.map((group) => <div className="research-map-group" key={group.title}><h5>{group.title}</h5>{group.routes.map((route) => <button type="button" key={route.id} className={nodeKey === route.id ? "active" : ""} onClick={() => setNodeKey(route.id)}><strong>{route.name}</strong><span>{route.reviewState === "carried_forward" ? "历史来源·本轮未复核" : route.application || "应用待核验"}</span></button>)}</div>)}</details>}
      </section>
        <IndustryParticipants key={technology.id} tiers={participantTiers} />
        <CommercialNecessityPanel name={technology.name} view={commercialNecessity} /></div>
      <IndustryChainFlow key={technology.id} scenes={chainScenes} />
      <div className="research-footer">{saved ? `画像 v${saved.version} · ${new Date(saved.created_at).toLocaleString("zh-CN")} · ` : "尚未生成画像 · "}{portrait.sourceStatus || "正向资料自动入库；反向线索待人工核验"}。</div>
    </>}
  </div>;
}


