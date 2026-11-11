"use client";

import { useEffect, useState } from "react";
import { ArrowDown, ExternalLink } from "lucide-react";
import { defaultDemandLayout, defaultParticipantLayout, hydrateParticipantLayout, mergeConfirmedDemand, parseMapEdit, participantAdditionKey, participantAdditions, unplacedChainCompanies, type DemandLayout, type MapEditRow, type MapPanel, type ParticipantLayout } from "@/lib/v2/industry-map-edits";
import type { DemandMapNode, DemandMapView } from "@/lib/v2/demand-map";
import type { ChainScene } from "@/lib/v2/industry-chain";
import type { Participant, ParticipantTier } from "@/lib/v2/industry-participants";

type SaveMap = (panel: MapPanel, layout: DemandLayout | ParticipantLayout, confirmed: boolean) => Promise<unknown>;
const uid = () => `manual-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`}`;
const cite = (urls: string[]) => <span className="research-cites">{[...new Set(urls)].filter((url) => /^https:\/\//i.test(url)).slice(0, 3).map((url, index) =>
  <a key={url} href={url} target="_blank" rel="noopener noreferrer">原文 {index + 1}<ExternalLink size={12} aria-hidden="true" /></a>)}</span>;

function ConfirmSwitch({ checked, busy, onChange, label }: { checked: boolean; busy: boolean; onChange: (checked: boolean) => void; label: string }) {
  return <label className="research-confirm-switch" title={checked ? "人工已确认；后续 AI 画像基于此结构继续研究" : "可编辑草稿；下次 AI 画像可覆盖"}>
    <span>{checked ? "人工已确认" : "编辑草稿"}</span>
    <input type="checkbox" role="switch" aria-label={`${label}人工已确认`} checked={checked} disabled={busy} onChange={(event) => onChange(event.target.checked)} />
    <i aria-hidden="true" />
  </label>;
}

export function DemandMapPanel({ view, portraitVersion, edit, busy, onSave }: { view: DemandMapView; portraitVersion: number; edit?: MapEditRow; busy: boolean; onSave: SaveMap }) {
  const fallback = defaultDemandLayout(view);
  const [layout, setLayout] = useState<DemandLayout>(() => parseMapEdit<DemandLayout>(edit) || fallback);
  const [selectedId, setSelectedId] = useState("");
  const [saving, setSaving] = useState(false);
  const confirmed = edit?.confirmed === 1;
  useEffect(() => { const manual = parseMapEdit<DemandLayout>(edit); const generated = defaultDemandLayout(view);
    setLayout(edit?.confirmed === 1 && manual ? mergeConfirmedDemand(manual, generated) : manual || generated);
    setSelectedId(""); }, [edit?.updated_at, portraitVersion]);
  const node = layout.layers.flatMap((layer) => layer.nodes).find((item) => item.id === selectedId);
  const change = (layerIndex: number, nodeIndex: number, patch: Partial<DemandMapNode>) => setLayout((current) => ({ layers: current.layers.map((layer, i) => i !== layerIndex ? layer : {
    ...layer, nodes: layer.nodes.map((item, j) => j === nodeIndex ? { ...item, ...patch, sourceUrls: patch.title !== undefined || patch.note !== undefined || patch.detail !== undefined ? [] : item.sourceUrls } : item),
  }) }));
  const persist = async (nextConfirmed: boolean) => { setSaving(true); try { await onSave("demand", layout, nextConfirmed); } finally { setSaving(false); } };
  return <section className="research-card">
    <div className="research-card-head"><h4>产业逻辑</h4><ConfirmSwitch label="产业逻辑" checked={confirmed} busy={busy || saving} onChange={(value) => void persist(value)} /></div>
    <div className="research-demand">
      {layout.layers.map((layer, layerIndex) => <div className="research-edit-layer" key={layer.id}>
        {layerIndex > 0 && <ArrowDown size={18} aria-hidden="true" />}
        {!confirmed && <div className="research-layer-tools"><input aria-label={`第 ${layerIndex + 1} 层名称`} value={layer.title} maxLength={40} onChange={(event) => setLayout((current) => ({ layers: current.layers.map((item, i) => i === layerIndex ? { ...item, title: event.target.value } : item) }))} />
          {!(["demand", "bottlenecks", "scenes"].includes(layer.id)) && <button type="button" onClick={() => setLayout((current) => ({ layers: current.layers.filter((item) => item.id !== layer.id) }))}>删除此层</button>}</div>}
        <div className={`research-node-grid${layer.nodes.length === 1 ? " single" : ""}`}>
          {layer.nodes.map((item, nodeIndex) => !confirmed ? <div className="research-node-editor" key={item.id}>
            <input aria-label={`${layer.title}节点名称 ${nodeIndex + 1}`} value={item.title} maxLength={120} placeholder="节点名称" onChange={(event) => change(layerIndex, nodeIndex, { title: event.target.value })} />
            <textarea aria-label={`${item.title || layer.title}简短说明`} value={item.note || ""} maxLength={200} rows={2} placeholder="简短说明" onChange={(event) => change(layerIndex, nodeIndex, { note: event.target.value })} />
            <textarea aria-label={`${item.title || layer.title}详细解释`} value={item.detail || ""} maxLength={1000} placeholder="详细解释（可选）" onChange={(event) => change(layerIndex, nodeIndex, { detail: event.target.value })} />
            <div className="research-editor-actions"><button type="button" disabled={nodeIndex === 0} aria-label={`将${item.title}前移`} onClick={() => setLayout((current) => ({ layers: current.layers.map((entry, i) => i !== layerIndex ? entry : { ...entry, nodes: entry.nodes.map((node, j, arr) => j === nodeIndex - 1 ? arr[nodeIndex] : j === nodeIndex ? arr[nodeIndex - 1] : node) }) }))}>←</button>
              <button type="button" disabled={nodeIndex === layer.nodes.length - 1} aria-label={`将${item.title}后移`} onClick={() => setLayout((current) => ({ layers: current.layers.map((entry, i) => i !== layerIndex ? entry : { ...entry, nodes: entry.nodes.map((node, j, arr) => j === nodeIndex + 1 ? arr[nodeIndex] : j === nodeIndex ? arr[nodeIndex + 1] : node) }) }))}>→</button>
              <button type="button" aria-label={`删除${item.title}`} onClick={() => setLayout((current) => ({ layers: current.layers.map((entry, i) => i !== layerIndex ? entry : { ...entry, nodes: entry.nodes.filter((node) => node.id !== item.id) }) }))}>删除</button></div>
          </div> : <button type="button" className={`research-node ${selectedId === item.id ? "active" : ""}`} key={item.id} onClick={() => setSelectedId(selectedId === item.id ? "" : item.id)}><strong>{item.title}</strong><em>{item.note || layer.title}</em></button>)}
        </div>
        {!confirmed && <button type="button" className="research-add-link" onClick={() => setLayout((current) => ({ layers: current.layers.map((entry, i) => i === layerIndex ? { ...entry, nodes: [...entry.nodes, { id: uid(), title: "新节点", note: "", detail: "", sourceUrls: [] }] } : entry) }))}>＋ 添加{layer.title}节点</button>}
      </div>)}
      {!confirmed && layout.layers.length < 5 && <button type="button" className="research-add-link" onClick={() => setLayout((current) => ({ layers: [...current.layers.slice(0, -1), { id: uid(), title: "新层级", nodes: [] }, current.layers[current.layers.length - 1]] }))}>＋ 在落地场景前增加第 {layout.layers.length + 1} 层</button>}
    </div>
    {!confirmed && <div className="research-map-save"><button type="button" className="research-primary" disabled={busy || saving} onClick={() => void persist(false)}>{saving ? "保存中" : "保存草稿"}</button><small>草稿可在下次生成画像时被 AI 结果覆盖；向右打开开关可确认并锁定。</small></div>}
    {confirmed && node && <div className="research-insight"><strong>{node.title}</strong><p>{node.detail || node.note || "人工已确认"}</p>{cite(node.sourceUrls || [])}</div>}
    {view.rawRouteCount > 0 && <details className="research-map-details"><summary>查看完整研究资料 · {view.rawRouteCount} 项</summary><p>原始研究资料独立保留，人工布局不会改写原文。</p>{view.details.map((group) => <div className="research-map-group" key={group.title}><h5>{group.title}</h5>{group.routes.map((route) => <div className="research-route-row" key={route.id}><strong>{route.name}</strong><span>{route.application || "应用待核验"}</span></div>)}</div>)}</details>}
  </section>;
}

export function ParticipantMapPanel({ initialTiers, actors, chainScenes, edit, busy, onSave }: { initialTiers: ParticipantTier[]; actors: Record<string, unknown>[]; chainScenes: ChainScene[]; edit?: MapEditRow; busy: boolean; onSave: SaveMap }) {
  const [layout, setLayout] = useState<ParticipantLayout>(() => hydrateParticipantLayout(parseMapEdit<ParticipantLayout>(edit) || defaultParticipantLayout(initialTiers)));
  const [dismissedAdditions, setDismissedAdditions] = useState<string[]>(() => parseMapEdit<ParticipantLayout>(edit)?.dismissedAdditions || []);
  const [selected, setSelected] = useState("");
  const [newName, setNewName] = useState("");
  const [newLevel, setNewLevel] = useState<ParticipantTier["level"]>("L2");
  const [newImportance, setNewImportance] = useState<NonNullable<Participant["importance"]>>("L3");
  const [pendingImportance, setPendingImportance] = useState<Record<string, NonNullable<Participant["importance"]>>>({});
  const [saving, setSaving] = useState(false);
  const confirmed = edit?.confirmed === 1;
  useEffect(() => { const saved = parseMapEdit<ParticipantLayout>(edit); setLayout(hydrateParticipantLayout(saved || defaultParticipantLayout(initialTiers))); setDismissedAdditions(saved?.dismissedAdditions || []); setSelected(""); }, [edit?.updated_at, initialTiers]);
  const additions = participantAdditions({ ...layout, dismissedAdditions }, actors);
  const chainOnly = unplacedChainCompanies({ ...layout, dismissedAdditions }, actors, chainScenes);
  const displayTiers = confirmed ? layout.tiers.map((tier, index) => ({ ...tier, companies: [...tier.companies, ...additions.filter((item) => item.tierIndex === index).map((item) => item.company)] })) : layout.tiers;
  const current = displayTiers.flatMap((tier) => tier.companies.map((company) => ({ ...company, level: tier.level }))).find((company) => `${company.level}:${company.name}` === selected)
    || additions.filter((item) => item.tierIndex === null).map((item) => ({ ...item.company, level: "AI" })).find((company) => `${company.level}:${company.name}` === selected);
  const persist = async (nextConfirmed: boolean) => { setSaving(true); try { await onSave("participants", { ...layout, dismissedAdditions }, nextConfirmed); } finally { setSaving(false); } };
  const move = (name: string, from: string, to: string) => {
    if (from === to) return;
    setLayout((current) => {
      const company = current.tiers.find((tier) => tier.level === from)?.companies.find((item) => item.name === name);
      if (!company || current.tiers.find((tier) => tier.level === to)?.companies.some((item) => item.name === name)) return current;
      return { tiers: current.tiers.map((tier) => ({ ...tier, companies: tier.level === from ? tier.companies.filter((item) => item.name !== name) : tier.level === to ? [...tier.companies, company] : tier.companies })) };
    });
    setSelected("");
  };
  return <section className="research-card research-participants">
    <div className="research-card-head"><h4>产业参与者</h4><ConfirmSwitch label="产业参与者" checked={confirmed} busy={busy || saving} onChange={(value) => void persist(value)} /></div>
    <p className="research-panel-intro">自定义产业环节；企业所在层与重要性 L1–L3 分开记录</p>
    <div className="research-participant-legend" aria-label="企业重要性颜色图例"><span className="importance-l1">L1 核心</span><span className="importance-l2">L2 重要</span><span className="importance-l3">L3 生态</span><span className="importance-l4">L4 无法研判</span></div>
    {!confirmed && <form className="research-add-company" onSubmit={(event) => { event.preventDefault(); const name = newName.trim(); if (!name) return; setLayout((current) => ({ tiers: current.tiers.map((tier) => tier.level === newLevel && !tier.companies.some((item) => item.name.normalize("NFKC").toLocaleLowerCase() === name.normalize("NFKC").toLocaleLowerCase()) ? { ...tier, companies: [...tier.companies, { name, role: "人工添加", scope: "人工定义", sourceUrls: [], status: "manual", importance: newImportance }] } : tier) })); setNewName(""); }}>
      <input aria-label="新增企业名称" placeholder="新增企业标签" value={newName} maxLength={120} onChange={(event) => setNewName(event.target.value)} />
      <select aria-label="新增企业所在层级" value={newLevel} onChange={(event) => setNewLevel(event.target.value as ParticipantTier["level"])}>{layout.tiers.map((tier, index) => <option key={tier.level} value={tier.level}>第 {index + 1} 层 · {tier.title}</option>)}</select>
      <select aria-label="新增企业重要性" value={newImportance} onChange={(event) => setNewImportance(event.target.value as NonNullable<Participant["importance"]>)}><option value="L1">L1 核心</option><option value="L2">L2 重要</option><option value="L3">L3 生态</option><option value="L4">L4 无法研判</option></select>
      <button type="submit">添加</button>
    </form>}
    <div className="research-participant-tiers">{displayTiers.map((tier, index) => <div className="research-participant-tier" key={tier.level} onDragOver={(event) => { if (!confirmed) event.preventDefault(); }} onDrop={(event) => { event.preventDefault(); if (confirmed) return; try { const item = JSON.parse(event.dataTransfer.getData("application/json")) as { name: string; level: string }; move(item.name, item.level, tier.level); } catch { /* ignore external drops */ } }}>
      <div className="research-tier-heading"><b>{index + 1}</b><div>{confirmed ? <><strong>{tier.title}</strong><small>{tier.focus}</small></> : <><input aria-label={`第${index + 1}层名称`} value={tier.title} maxLength={80} onChange={(event) => setLayout((current) => ({ tiers: current.tiers.map((item, i) => i === index ? { ...item, title: event.target.value } : item) }))} /><textarea aria-label={`第${index + 1}层解释`} value={tier.focus} maxLength={200} rows={2} onChange={(event) => setLayout((current) => ({ tiers: current.tiers.map((item, i) => i === index ? { ...item, focus: event.target.value } : item) }))} /></>}</div>{!confirmed && index >= 3 && index === layout.tiers.length - 1 && <button type="button" disabled={tier.companies.length > 0} title={tier.companies.length ? "请先移走或删除本层企业" : undefined} onClick={() => { setLayout((current) => ({ tiers: current.tiers.slice(0, -1) })); if (newLevel === tier.level) setNewLevel("L2"); }}>删除此层</button>}</div>
      {tier.companies.length ? <div className="research-participant-chips">{tier.companies.map((company) => confirmed ? <button type="button" key={company.name} className={`research-participant-chip importance-${(company.importance || "L3").toLowerCase()}${selected === `${tier.level}:${company.name}` ? " active" : ""}`} aria-label={`${company.name}，重要性 ${company.importance || "L3"}`} onClick={() => setSelected(selected === `${tier.level}:${company.name}` ? "" : `${tier.level}:${company.name}`)}>{company.name}</button> : <div className={`research-participant-chip importance-${(company.importance || "L3").toLowerCase()} research-draggable-chip`} key={company.name} draggable onDragStart={(event) => event.dataTransfer.setData("application/json", JSON.stringify({ name: company.name, level: tier.level }))}>
        <button type="button" aria-label={`编辑${company.name}的定位`} onClick={() => setSelected(selected === `${tier.level}:${company.name}` ? "" : `${tier.level}:${company.name}`)}>{company.name}</button><select aria-label={`移动${company.name}到其他层级`} value={tier.level} onChange={(event) => move(company.name, tier.level, event.target.value)}>{layout.tiers.map((target, targetIndex) => <option key={target.level} value={target.level}>第{targetIndex + 1}层</option>)}</select><button type="button" aria-label={`从第${index + 1}层删除${company.name}`} onClick={() => setLayout((current) => ({ tiers: current.tiers.map((item) => item.level === tier.level ? { ...item, companies: item.companies.filter((entry) => entry.name !== company.name) } : item) }))}>×</button>
      </div>)}</div> : <small>本层暂无企业</small>}
    </div>)}</div>
    {(additions.length > 0 || chainOnly.length > 0) && <div className="research-discovered-companies"><strong>{confirmed ? "待定位的产业参与者" : "将待定位企业加入人工布局"}</strong>
      <p>{confirmed ? "有来源的新企业已按匹配位置显示；位置尚不能确定的企业列在下方。人工确认的原有内容保持不变。" : "选择位置或点击标签上的 × 移除建议，再保存草稿；企业重要性 L1–L3 与所选位置独立。"}</p>
      {(confirmed ? additions.filter((item) => item.tierIndex === null) : additions).map(({ company, tierIndex }) => <div className="research-discovery-row" key={participantAdditionKey(company.name, tierIndex)}>
        <span className={`research-participant-chip research-discovery-chip importance-${(company.importance || "L4").toLowerCase()}`} aria-label={`${company.name}，重要性 ${company.importance || "L4"}`}>{company.name}{tierIndex === null && <small>{company.importance === "L4" ? "L4 无法研判" : `${company.importance || "L4"} 已研判`} · 位置待研判</small>}
          {!confirmed && <button type="button" className="research-discovery-remove" aria-label={`删除${company.name}${tierIndex === null ? "待定位" : `第${tierIndex + 1}层`}的建议`} title="删除此建议" onClick={() => setDismissedAdditions((current) => [...new Set([...current, participantAdditionKey(company.name, tierIndex)])])}>×</button>}
        </span>
        {!confirmed && <select aria-label={`将${company.name}加入位置层`} value="" onChange={(event) => { const level = event.target.value; setLayout((value) => ({ tiers: value.tiers.map((tier) => tier.level === level ? { ...tier, companies: [...tier.companies, company] } : tier) })); setSelected(""); }}><option value="" disabled>{tierIndex === null ? "选择位置" : `建议第 ${tierIndex + 1} 层`}</option>{layout.tiers.map((tier, index) => <option key={tier.level} value={tier.level}>第 {index + 1} 层 · {tier.title}</option>)}</select>}
      </div>)}
      {chainOnly.map((name) => <div className="research-discovery-row" key={`chain-${name}`}>
        <span className="research-participant-chip research-discovery-chip importance-l4">{name}<small>L4 无法研判 · 位置待研判</small>
          {!confirmed && <button type="button" className="research-discovery-remove" aria-label={`删除${name}的待定位建议`} onClick={() => setDismissedAdditions((current) => [...new Set([...current, participantAdditionKey(name, null)])])}>×</button>}
        </span>
        {!confirmed && <><select aria-label={`设置${name}的重要性`} value={pendingImportance[name] || "L4"} onChange={(event) => setPendingImportance((current) => ({ ...current, [name]: event.target.value as NonNullable<Participant["importance"]> }))}><option value="L1">L1 核心</option><option value="L2">L2 重要</option><option value="L3">L3 生态</option><option value="L4">L4 无法研判（默认）</option></select>
          <select aria-label={`将${name}加入位置层`} value="" onChange={(event) => { const importance = pendingImportance[name] || "L4"; const level = event.target.value; setLayout((value) => ({ ...value, tiers: value.tiers.map((tier) => tier.level === level ? { ...tier, companies: [...tier.companies, { name, role: "产业链节点参与企业", scope: "人工定位", sourceUrls: [], status: "manual" as const, importance }] } : tier) })); }}><option value="" disabled>选择位置</option>{layout.tiers.map((tier, index) => <option key={tier.level} value={tier.level}>第 {index + 1} 层 · {tier.title}</option>)}</select></>}
      </div>)}
    </div>}
    {!confirmed && layout.tiers.length < 10 && <button type="button" className="research-add-link" onClick={() => setLayout((current) => ({ tiers: [...current.tiers, { level: `L${current.tiers.length + 1}` as ParticipantTier["level"], title: "新参与层级", focus: "", companies: [] }] }))}>＋ 添加第 {layout.tiers.length + 1} 层</button>}
    {!confirmed && <div className="research-map-save"><button type="button" className="research-primary" disabled={busy || saving} onClick={() => void persist(false)}>{saving ? "保存中" : "保存草稿"}</button><small>可拖动企业到其他层级，也可使用标签旁的下拉框。</small></div>}
    {!confirmed && current && current.level !== "AI" && <div className="research-participant-detail research-company-editor"><strong>{current.name} · 第 {layout.tiers.findIndex((tier) => tier.level === current.level) + 1} 层</strong>
      <label>企业重要性<select value={current.importance || "L4"} onChange={(event) => setLayout((value) => ({ tiers: value.tiers.map((tier) => tier.level === current.level ? { ...tier, companies: tier.companies.map((company) => company.name === current.name ? { ...company, importance: event.target.value as NonNullable<Participant["importance"]> } : company) } : tier) }))}><option value="L1">L1 核心</option><option value="L2">L2 重要</option><option value="L3">L3 生态</option><option value="L4">L4 无法研判</option></select></label>
      <label>企业角色<input value={current.role} maxLength={160} onChange={(event) => setLayout((value) => ({ tiers: value.tiers.map((tier) => tier.level === current.level ? { ...tier, companies: tier.companies.map((company) => company.name === current.name ? { ...company, role: event.target.value, status: "manual" as const } : company) } : tier) }))} /></label>
      <label>定位解释<textarea value={current.scope} maxLength={300} rows={3} onChange={(event) => setLayout((value) => ({ tiers: value.tiers.map((tier) => tier.level === current.level ? { ...tier, companies: tier.companies.map((company) => company.name === current.name ? { ...company, scope: event.target.value, status: "manual" as const } : company) } : tier) }))} /></label>
    </div>}
    {confirmed && current && <div className="research-participant-detail" aria-live="polite"><strong>{current.name} · 重要性 {current.importance || "L3"} · {current.role}</strong>{current.scope && !/待核验|缺少角色证据|待复核/.test(current.scope) && <p>{current.scope}</p>}{cite(current.sourceUrls)}</div>}
  </section>;
}
