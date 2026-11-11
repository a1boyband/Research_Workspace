"use client";

import { useEffect, useMemo, useState } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import { candidateDecisionSummary, leaderRole, stageName } from "@/lib/v2/candidate-summary";
import { buildDemandMapView } from "@/lib/v2/demand-map";
import { buildIndustryChainScenes } from "@/lib/v2/industry-chain";
import { buildParticipantTiers } from "@/lib/v2/industry-participants";
import { mergeConfirmedChain, parseMapEdit, type ChainLayout, type DemandLayout, type MapEditRow, type MapPanel, type ParticipantLayout } from "@/lib/v2/industry-map-edits";
import { DemandMapPanel, ParticipantMapPanel } from "./industry-map-panels";
import { buildCommercialNecessity, type NecessityView, type NecessityState } from "@/lib/v2/commercial-necessity";
import { chipTone } from "@/lib/v2/tag-tone";
import { IndustryChainFlow } from "./industry-chain-flow";
import { portraitGeneratedTime } from "@/lib/v2/portrait-time";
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

export function IndustryWorkspace({ technologies, domains, portraits, industryIndexLinks, mapEdits, evidence, jobs, portraitRuns, selectedId, onSelect, activeJob, activeStageJob, busy, onAnalyze, onSaveMap }: {
  technologies: Row[]; domains: Row[]; portraits: Row[]; mapEdits: MapEditRow[]; evidence: Row[]; jobs: Row[]; portraitRuns: Row[];
  industryIndexLinks: {technologyId:string;indexId:string}[];
  selectedId: string; onSelect: (id: string) => void; activeJob?: Row; activeStageJob?: Row; busy: boolean; onAnalyze: (id: string) => void;
  onSaveMap: (id: string, panel: MapPanel, layout: DemandLayout | ParticipantLayout | ChainLayout, confirmed: boolean) => Promise<unknown>;
}) {
  const watched = technologies.filter((item) => item.watch_state === "watched");
  const technology = watched.find((item) => item.id === selectedId) || watched[0];
  const [selectionRestored, setSelectionRestored] = useState(false);
  const [linkedIndices,setLinkedIndices] = useState<{id:string;name:string;kind:string}[]>([]);
  useEffect(() => {
    if (selectionRestored || !watched.length) return;
    const lastId = new URL(window.location.href).searchParams.get("industry") || window.localStorage.getItem("radar-v2-last-watched-industry");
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
  const linkedIds = industryIndexLinks.filter(link=>link.technologyId===technology?.id).map(link=>link.indexId).join(",");
  useEffect(()=>{
    if(!technology?.id){setLinkedIndices([]);return;}
    let active=true;
    fetch(`/api/v2/industry-indices?technologyId=${encodeURIComponent(technology.id)}`,{cache:"no-store"})
      .then(response=>response.json()).then(body=>{if(active)setLinkedIndices(Array.isArray(body.items)?body.items:[]);})
      .catch(()=>{if(active)setLinkedIndices([]);});
    return ()=>{active=false;};
  },[technology?.id,linkedIds]);
  const portrait = useMemo(() => parsePortrait(saved?.portrait_json), [saved?.portrait_json]);
  const actors = portrait.actors || [];
  const domain = domains.find((item) => item.id === technology?.domain_id);
  const summary = candidateDecisionSummary(technology || {});
  const aiLeaders = useMemo(() => {
    try { const value = JSON.parse(String(technology?.core_leaders_json || "[]")); return Array.isArray(value) ? value : []; }
    catch { return []; }
  }, [technology?.core_leaders_json]);
  const participantTiers = useMemo(() => buildParticipantTiers(String(technology?.name || ""), summary.leaders, aiLeaders, actors), [technology?.name, technology?.leaders_json, technology?.manual_core_leaders_json, technology?.core_leaders_json, portrait.actors]);
  const commercialNecessity = technology?.research_mode === "mature" ? null : buildCommercialNecessity(portrait, summary.leaders, String(technology?.name || ""));
  const knownEvidence = evidence.filter((item) => item.technology_id === technology?.id);
  const demandMap = useMemo(() => buildDemandMapView(String(technology?.name || ""), portrait, knownEvidence), [technology?.name, portrait, evidence]);
  const chainScenes = useMemo(() => buildIndustryChainScenes(String(technology?.name || ""), portrait, demandMap), [technology?.name, portrait, demandMap]);
  const [selectedLeaderName, setSelectedLeaderName] = useState("");
  useEffect(() => { setSelectedLeaderName(""); }, [technology?.id]);
  const selectedLeader = summary.leaders.find((item) => item.name === selectedLeaderName);
  const demandEdit = mapEdits.find((item) => item.technology_id === technology?.id && item.panel === "demand");
  const participantEdit = mapEdits.find((item) => item.technology_id === technology?.id && item.panel === "participants");
  const chainEdit = mapEdits.find((item) => item.technology_id === technology?.id && item.panel === "chain");
  const confirmedChain = chainEdit?.confirmed === 1 ? parseMapEdit<ChainLayout>(chainEdit) : null;
  const displayedChainScenes = confirmedChain ? mergeConfirmedChain(confirmedChain, chainScenes, actors) : chainScenes;
  const latestJob = jobs.find((item) => item.kind === "industry-portrait" && item.subject_id === technology?.id);
  const lastGenerated = portraitGeneratedTime(portraitRuns.find((item) => item.kind === "industry-portrait" && item.subject_id === technology?.id)?.completed_at || saved?.created_at);
  const running = activeJob?.status === "running";
  const stepTotal = Number(activeJob?.steps_total || 0);
  const stepCompleted = Math.min(stepTotal, Math.max(0, Number(activeJob?.steps_completed || 0)));
  const stageProgress = String(activeStageJob?.progress || "").match(/逐篇研判\s+(\d+)\/(\d+)/);
  const stageDone = Number(stageProgress?.[1] || 0);
  const stageTotal = Number(stageProgress?.[2] || 0);
  const stageReused = String(activeStageJob?.progress || "").match(/复用\s+(\d+)\s+篇/);
  const stageAiRequests = String(activeStageJob?.progress || "").match(/AI请求\s+(\d+)\s+次/);
  const stageRunning = activeStageJob?.status === "running";
  const analysisBusy = Boolean(activeJob || activeStageJob);
  return <div className="research-workspace">
    <div className="research-top"><div><div className="research-eyebrow">INDUSTRY INTELLIGENCE / INDUSTRIAL RESEARCH</div><h2>产业研究工作台</h2><p>产业需求 → 产业参与者 → 商业必要性</p></div><div className="research-tools"><select aria-label="选择已观察的研究方向" value={technology?.id || ""} disabled={!watched.length} onChange={(event) => onSelect(event.target.value)}>{!watched.length && <option value="">暂无已观察产业</option>}{watched.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div></div>
    {!watched.length && <div className="research-alert">请先在产业候选池将一个产业方向加入观察，再进行产业研究。</div>}
    {technology && <>
      <div className="research-hero"><div><div className="research-pills"><span className="blue">{domain?.name || "产业研究"}</span><span>已加入观察</span></div><h3>{technology.name} · 产业研究</h3><p>{technology.definition || "产业方向介绍待补充。"}</p></div><div className="research-hero-actions"><button type="button" className="research-primary" disabled={busy || analysisBusy} aria-busy={analysisBusy} title={activeStageJob ? "企业产业阶段逐篇研判完成后可重新生成画像" : undefined} onClick={() => onAnalyze(technology.id)}><RefreshCw size={15} aria-hidden="true" />{activeJob ? running ? "画像分析中" : "画像排队中" : activeStageJob ? stageRunning ? "阶段研判中" : "阶段研判排队中" : busy ? "提交中" : saved ? "重新生成画像" : "AI 分析画像"}</button><small>上次生成：{lastGenerated || "尚未生成"}</small></div></div>
      {activeJob && <div className="research-alert research-job-progress" role="status" aria-live="polite">
        <div className="research-job-progress-head"><strong>{running ? "画像分析进度" : "画像排队中"}</strong>
          <span>{stepTotal > 0 ? `已完成 ${stepCompleted}/${stepTotal} · 剩余 ${stepTotal - stepCompleted} 项` : "开始后显示任务数"}</span></div>
        <progress value={stepTotal > 0 ? stepCompleted : undefined} max={stepTotal || undefined} aria-label="产业画像研究进度" />
        <small>按研究步骤统计；发现新的待研究企业时，总数会增加。每步可能包含多次联网请求。</small>
      </div>}
      {activeStageJob && <div className="research-alert research-job-progress" role="status" aria-live="polite">
        <div className="research-job-progress-head"><strong>企业产业阶段逐篇研判</strong><span>{stageTotal > 0 ? `候选扫描 ${stageDone}/${stageTotal} 篇${stageReused ? ` · 复用 ${stageReused[1]} 篇` : ""}${stageAiRequests ? ` · AI 请求 ${stageAiRequests[1]} 次` : ""}` : "排队中"}</span></div>
        <progress value={stageTotal > 0 ? stageDone : undefined} max={stageTotal || undefined} aria-label="企业产业阶段文章研判进度" />
        <small>候选篇数包含旧文章；已复用文章不再调用 AI。新增企业只核查与其相关的原文，每篇结论保留来源。</small>
      </div>}
      {!activeJob && ["error", "interrupted", "partial"].includes(String(latestJob?.status)) && <div className="research-alert error" role="alert">{latestJob?.status === "partial" ? "上次画像部分完成" : "上次画像未完成"}：{latestJob?.error || "请查看 AI 运行日志"}。已有成果保留；重新生成会复用有效检查点。</div>}
      <div className="research-metrics" aria-label="产业研究速览">
        <article className="research-metric-card">
          <div className="research-metric-title"><h4>未来市场预估</h4><span>{technology.research_mode === "mature" ? "成熟行业" : `${summary.market.sourceCount} 条来源`}</span></div>
          <strong>{summary.market.headline}</strong>
          {technology.research_mode === "mature" ? <small>成熟行业不做未来市场规模预估。</small> : <>
          {(summary.market.scope || summary.market.period) && <p>{[summary.market.scope, summary.market.period].filter(Boolean).join(" · ")}</p>}
          {summary.market.institutions.length > 0 && <small>机构：{summary.market.institutions.slice(0, 2).join(" / ")}{summary.market.institutions.length > 2 ? ` 等 ${summary.market.institutions.length} 家` : ""}</small>}
          <small>{summary.market.note || "暂无连续三年同口径数据，不绘制趋势图"}</small>
          {cite(summary.market.sources)}
          </>}
        </article>
        <article className="research-metric-card">
          <div className="research-metric-title"><h4>研究口径</h4><span>{technology.research_mode === "mature" ? "成熟行业" : "新技术方向"}</span></div>
          <strong>{technology.research_mode === "mature" ? "成熟行业" : "新技术方向"}</strong>
          {technology.research_mode === "mature" ? <small>A–K 用于具体技术路线，不用于成熟行业整体。</small> : <>
          <div className="research-stage-rail" role="img" aria-label={summary.stage ? `产业阶段研判 ${summary.stage}，${stageName(summary.stage)}` : "产业阶段尚待判断"}>
            {STAGES.map((stage) => <span key={stage} className={stage === summary.stage ? "active" : ""} title={`${stage} · ${stageName(stage)}`}>{stage}</span>)}
          </div>
          <small>产业技术阶段：{summary.stage ? `${summary.stage} · ${stageName(summary.stage)}` : "待核验"}</small>
          </>}
        </article>
        <article className="research-metric-card">
          <div className="research-metric-title"><h4>核心企业</h4><span>{summary.leaders.length} 家</span></div>
          {summary.leaders.length ? <div className="research-leader-chips">{summary.leaders.map((leader) => <button key={leader.name} type="button" className={`v2-color-chip tone-${chipTone(leader.name)}${selectedLeaderName === leader.name ? " active" : ""}`} aria-pressed={selectedLeaderName === leader.name} onClick={() => setSelectedLeaderName(selectedLeaderName === leader.name ? "" : leader.name)}>{leader.name}<small>{leaderRole(leader.influence)}</small></button>)}</div> : <strong>核心企业待核验</strong>}
          {selectedLeader ? <div className="research-leader-detail"><b>{selectedLeader.name} · {leaderRole(selectedLeader.influence)}</b><p>{selectedLeader.scope}</p><small>{selectedLeader.basis}</small>{cite(selectedLeader.sourceUrls)}</div> : <small>人工指定的企业同步展示；点击企业查看角色依据</small>}
        </article>
        <article className="research-metric-card">
          <div className="research-metric-title"><h4>产业指数</h4><span>{linkedIndices.length} 个已关联</span></div>
          {linkedIndices.length ? <div className="research-index-chips">{linkedIndices.map(item=><span key={item.id} title={item.id}>{item.name}<small>{item.kind==="concept"?"概念":"行业"}</small></span>)}</div> : <p>尚未关联产业指数。请在产业发现 → 产业指数中选择。</p>}
        </article>
      </div>

      <div className="research-section" id="research-demand-map"><h3>01 / 产业需求地图</h3><small>点击节点，查看商业假设、反证与原始来源</small></div>
      <div className="research-grid3"><DemandMapPanel key={`demand-${technology.id}`} view={demandMap} portraitVersion={Number(saved?.version || 0)} edit={demandEdit} busy={busy} onSave={(panel, layout, confirmed) => onSaveMap(technology.id, panel, layout, confirmed)} /><ParticipantMapPanel key={`participants-${technology.id}`} initialTiers={participantTiers} actors={actors} chainScenes={displayedChainScenes} edit={participantEdit} busy={busy} onSave={(panel, layout, confirmed) => onSaveMap(technology.id, panel, layout, confirmed)} />{commercialNecessity ? <CommercialNecessityPanel name={technology.name} view={commercialNecessity} /> : <article className="research-card"><div className="research-card-head"><h4>商业必要性验证</h4><span className="research-necessity-badge not-applicable">不适用</span></div><p>成熟行业不进行新技术商业必要性验证。</p></article>}</div>
      <IndustryChainFlow key={technology.id} scenes={displayedChainScenes} portraitVersion={Number(saved?.version || 0)} edit={chainEdit} busy={busy} onSave={(panel, layout, confirmed) => onSaveMap(technology.id, panel, layout, confirmed)} />
      <div className="research-footer">{saved ? `画像 v${saved.version} · ${new Date(saved.created_at).toLocaleString("zh-CN")} · ` : "尚未生成画像 · "}{portrait.sourceStatus || "正向资料自动入库；反向线索待人工核验"}。</div>
    </>}
  </div>;
}


