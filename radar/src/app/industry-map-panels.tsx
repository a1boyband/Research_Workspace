"use client";

import { useEffect, useState } from "react";
import { ArrowDown, ExternalLink } from "lucide-react";
import { defaultDemandLayout, defaultParticipantLayout, parseMapEdit, type DemandLayout, type MapEditRow, type MapPanel, type ParticipantLayout } from "@/lib/v2/industry-map-edits";
import type { DemandMapNode, DemandMapView } from "@/lib/v2/demand-map";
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
  useEffect(() => { setLayout(parseMapEdit<DemandLayout>(edit) || defaultDemandLayout(view)); setSelectedId(""); }, [edit?.updated_at, portraitVersion]);
  const node = layout.layers.flatMap((layer) => layer.nodes).find((item) => item.id === selectedId);
  const change = (layerIndex: number, nodeIndex: number, patch: Partial<DemandMapNode>) => setLayout((current) => ({ layers: current.layers.map((layer, i) => i !== layerIndex ? layer : {
    ...layer, nodes: layer.nodes.map((item, j) => j === nodeIndex ? { ...item, ...patch, sourceUrls: patch.title !== undefined || patch.note !== undefined || patch.detail !== undefined ? [] : item.sourceUrls } : item),
  }) }));
  const persist = async (nextConfirmed: boolean) => { setSaving(true); try { await onSave("demand", layout, nextConfirmed); } finally { setSaving(false); } };
  return <section className="research-card">
    <div className="research-card-head"><h4>{layout.layers.map((layer) => layer.title).join(" → ")}</h4><ConfirmSwitch label="需求地图" checked={confirmed} busy={busy || saving} onChange={(value) => void persist(value)} /></div>
    <div className="research-demand">
      {layout.layers.map((layer, layerIndex) => <div className="research-edit-layer" key={layer.id}>
        {layerIndex > 0 && <ArrowDown size={18} aria-hidden="true" />}
        {!confirmed && <div className="research-layer-tools"><input aria-label={`第 ${layerIndex + 1} 层名称`} value={layer.title} maxLength={40} onChange={(event) => setLayout((current) => ({ layers: current.layers.map((item, i) => i === layerIndex ? { ...item, title: event.target.value } : item) }))} />
          {layerIndex === 3 && <button type="button" onClick={() => setLayout((current) => ({ layers: current.layers.filter((_, i) => i !== layerIndex) }))}>删除此层</button>}</div>}
        <div className={`research-node-grid${layerIndex === 0 && layer.nodes.length === 1 ? " single" : ""}`}>
          {layer.nodes.map((item, nodeIndex) => !confirmed ? <div className="research-node-editor" key={item.id}>
            <input aria-label={`${layer.title}节点名称 ${nodeIndex + 1}`} value={item.title} maxLength={120} placeholder="节点名称" onChange={(event) => change(layerIndex, nodeIndex, { title: event.target.value })} />
            <input aria-label={`${item.title || layer.title}简短说明`} value={item.note || ""} maxLength={200} placeholder="简短说明" onChange={(event) => change(layerIndex, nodeIndex, { note: event.target.value })} />
            <textarea aria-label={`${item.title || layer.title}详细解释`} value={item.detail || ""} maxLength={1000} placeholder="详细解释（可选）" onChange={(event) => change(layerIndex, nodeIndex, { detail: event.target.value })} />
            <div className="research-editor-actions"><button type="button" disabled={nodeIndex === 0} aria-label={`将${item.title}前移`} onClick={() => setLayout((current) => ({ layers: current.layers.map((entry, i) => i !== layerIndex ? entry : { ...entry, nodes: entry.nodes.map((node, j, arr) => j === nodeIndex - 1 ? arr[nodeIndex] : j === nodeIndex ? arr[nodeIndex - 1] : node) }) }))}>←</button>
              <button type="button" disabled={nodeIndex === layer.nodes.length - 1} aria-label={`将${item.title}后移`} onClick={() => setLayout((current) => ({ layers: current.layers.map((entry, i) => i !== layerIndex ? entry : { ...entry, nodes: entry.nodes.map((node, j, arr) => j === nodeIndex + 1 ? arr[nodeIndex] : j === nodeIndex ? arr[nodeIndex + 1] : node) }) }))}>→</button>
              <button type="button" aria-label={`删除${item.title}`} onClick={() => setLayout((current) => ({ layers: current.layers.map((entry, i) => i !== layerIndex ? entry : { ...entry, nodes: entry.nodes.filter((node) => node.id !== item.id) }) }))}>删除</button></div>
          </div> : <button type="button" className={`research-node ${selectedId === item.id ? "active" : ""}`} key={item.id} onClick={() => setSelectedId(selectedId === item.id ? "" : item.id)}><strong>{item.title}</strong><em>{item.note || layer.title}</em></button>)}
        </div>
        {!confirmed && <button type="button" className="research-add-link" onClick={() => setLayout((current) => ({ layers: current.layers.map((entry, i) => i === layerIndex ? { ...entry, nodes: [...entry.nodes, { id: uid(), title: "新节点", note: "", detail: "", sourceUrls: [] }] } : entry) }))}>＋ 添加{layer.title}节点</button>}
      </div>)}
      {!confirmed && layout.layers.length < 4 && <button type="button" className="research-add-link" onClick={() => setLayout((current) => ({ layers: [...current.layers.slice(0, -1), { id: uid(), title: "解决方案", nodes: [] }, current.layers[current.layers.length - 1]] }))}>＋ 在落地场景前增加第四层</button>}
    </div>
    {!confirmed && <div className="research-map-save"><button type="button" className="research-primary" disabled={busy || saving} onClick={() => void persist(false)}>{saving ? "保存中" : "保存草稿"}</button><small>草稿可在下次生成画像时被 AI 结果覆盖；向右打开开关可确认并锁定。</small></div>}
    {confirmed && node && <div className="research-insight"><strong>{node.title}</strong><p>{node.detail || node.note || "人工已确认"}</p>{cite(node.sourceUrls || [])}</div>}
    {view.rawRouteCount > 0 && <details className="research-map-details"><summary>查看完整研究资料 · {view.rawRouteCount} 项</summary><p>原始研究资料独立保留，人工布局不会改写原文。</p>{view.details.map((group) => <div className="research-map-group" key={group.title}><h5>{group.title}</h5>{group.routes.map((route) => <div className="research-route-row" key={route.id}><strong>{route.name}</strong><span>{route.application || "应用待核验"}</span></div>)}</div>)}</details>}
  </section>;
}

export function ParticipantMapPanel({ initialTiers, edit, busy, onSave }: { initialTiers: ParticipantTier[]; edit?: MapEditRow; busy: boolean; onSave: SaveMap }) {
  const [layout, setLayout] = useState<ParticipantLayout>(() => parseMapEdit<ParticipantLayout>(edit) || defaultParticipantLayout(initialTiers));
  const [selected, setSelected] = useState("");
  const [newName, setNewName] = useState("");
  const [newLevel, setNewLevel] = useState<ParticipantTier["level"]>("L2");
  const [saving, setSaving] = useState(false);
  const confirmed = edit?.confirmed === 1;
  useEffect(() => { setLayout(parseMapEdit<ParticipantLayout>(edit) || defaultParticipantLayout(initialTiers)); setSelected(""); }, [edit?.updated_at, initialTiers]);
  const current = layout.tiers.flatMap((tier) => tier.companies.map((company) => ({ ...company, level: tier.level }))).find((company) => `${company.level}:${company.name}` === selected);
  const persist = async (nextConfirmed: boolean) => { setSaving(true); try { await onSave("participants", layout, nextConfirmed); } finally { setSaving(false); } };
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
    <p className="research-panel-intro">谁提出需求、谁推动产业化、谁补齐关键环节</p>
    {!confirmed && <form className="research-add-company" onSubmit={(event) => { event.preventDefault(); const name = newName.trim(); if (!name) return; setLayout((current) => ({ tiers: current.tiers.map((tier) => tier.level === newLevel && !tier.companies.some((item) => item.name.normalize("NFKC").toLocaleLowerCase() === name.normalize("NFKC").toLocaleLowerCase()) ? { ...tier, companies: [...tier.companies, { name, role: "人工添加", scope: "人工定义", sourceUrls: [], status: "manual" }] } : tier) })); setNewName(""); }}>
      <input aria-label="新增企业名称" placeholder="新增企业标签" value={newName} maxLength={120} onChange={(event) => setNewName(event.target.value)} />
      <select aria-label="新增企业所在层级" value={newLevel} onChange={(event) => setNewLevel(event.target.value as ParticipantTier["level"])}>{layout.tiers.map((tier) => <option key={tier.level} value={tier.level}>{tier.level}</option>)}</select>
      <button type="submit">添加</button>
    </form>}
    <div className="research-participant-tiers">{layout.tiers.map((tier, index) => <div className="research-participant-tier" key={tier.level} onDragOver={(event) => { if (!confirmed) event.preventDefault(); }} onDrop={(event) => { event.preventDefault(); if (confirmed) return; try { const item = JSON.parse(event.dataTransfer.getData("application/json")) as { name: string; level: string }; move(item.name, item.level, tier.level); } catch { /* ignore external drops */ } }}>
      <div className="research-tier-heading"><b>{tier.level}</b><div>{confirmed ? <><strong>{tier.title}</strong><small>{tier.focus}</small></> : <><input aria-label={`${tier.level}层名称`} value={tier.title} maxLength={80} onChange={(event) => setLayout((current) => ({ tiers: current.tiers.map((item, i) => i === index ? { ...item, title: event.target.value } : item) }))} /><input aria-label={`${tier.level}层解释`} value={tier.focus} maxLength={200} onChange={(event) => setLayout((current) => ({ tiers: current.tiers.map((item, i) => i === index ? { ...item, focus: event.target.value } : item) }))} /></>}</div></div>
      {tier.companies.length ? <div className="research-participant-chips">{tier.companies.map((company) => confirmed ? <button type="button" key={company.name} className={`research-participant-chip ${company.status}${selected === `${tier.level}:${company.name}` ? " active" : ""}`} onClick={() => setSelected(selected === `${tier.level}:${company.name}` ? "" : `${tier.level}:${company.name}`)}>{company.name}</button> : <div className={`research-participant-chip ${company.status} research-draggable-chip`} key={company.name} draggable onDragStart={(event) => event.dataTransfer.setData("application/json", JSON.stringify({ name: company.name, level: tier.level }))}>
        <button type="button" aria-label={`编辑${company.name}的定位`} onClick={() => setSelected(selected === `${tier.level}:${company.name}` ? "" : `${tier.level}:${company.name}`)}>{company.name}</button><select aria-label={`移动${company.name}到其他层级`} value={tier.level} onChange={(event) => move(company.name, tier.level, event.target.value)}>{layout.tiers.map((target) => <option key={target.level} value={target.level}>{target.level}</option>)}</select><button type="button" aria-label={`从${tier.level}删除${company.name}`} onClick={() => setLayout((current) => ({ tiers: current.tiers.map((item) => item.level === tier.level ? { ...item, companies: item.companies.filter((entry) => entry.name !== company.name) } : item) }))}>×</button>
      </div>)}</div> : <small>本层暂无企业</small>}
    </div>)}</div>
    {!confirmed && <div className="research-map-save"><button type="button" className="research-primary" disabled={busy || saving} onClick={() => void persist(false)}>{saving ? "保存中" : "保存草稿"}</button><small>可拖动企业到其他层级，也可使用标签旁的下拉框。</small></div>}
    {!confirmed && current && <div className="research-participant-detail research-company-editor"><strong>{current.name} · {current.level}</strong>
      <label>企业角色<input value={current.role} maxLength={160} onChange={(event) => setLayout((value) => ({ tiers: value.tiers.map((tier) => tier.level === current.level ? { ...tier, companies: tier.companies.map((company) => company.name === current.name ? { ...company, role: event.target.value, status: "manual" as const } : company) } : tier) }))} /></label>
      <label>定位解释<input value={current.scope} maxLength={300} onChange={(event) => setLayout((value) => ({ tiers: value.tiers.map((tier) => tier.level === current.level ? { ...tier, companies: tier.companies.map((company) => company.name === current.name ? { ...company, scope: event.target.value, status: "manual" as const } : company) } : tier) }))} /></label>
    </div>}
    {confirmed && current && <div className="research-participant-detail" aria-live="polite"><strong>{current.name} · {current.level} · {current.role}</strong>{current.scope && !/待核验|缺少角色证据|待复核/.test(current.scope) && <p>{current.scope}</p>}{cite(current.sourceUrls)}</div>}
  </section>;
}
