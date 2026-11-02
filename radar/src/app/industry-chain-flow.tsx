"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ReactFlow, Background, Controls, MarkerType, type Edge, type Node, type ReactFlowInstance } from "@xyflow/react";
import { ExternalLink } from "lucide-react";
import type { ChainItem, ChainScene, ChainStage } from "@/lib/v2/industry-chain";
import { chainCompanyLabelKey, parseMapEdit, type ChainLayout, type MapEditRow } from "@/lib/v2/industry-map-edits";
import { layoutChainColumns } from "@/lib/v2/chain-flow-layout";
import { companyIdentityKey, distinctCompanyNames } from "@/lib/v2/company-identity";
import { dedupeChainCompanies } from "@/lib/v2/industry-chain";

const columns: { key: ChainStage; title: string }[] = [
  { key: "material", title: "上游 · 材料" },
  { key: "equipment", title: "上游 · 设备" },
  { key: "process", title: "核心工艺 / 技术方案" },
  { key: "product", title: "中游 · 产品形态" },
  { key: "application", title: "下游 · 应用场景" },
];
type FlowData = { label: React.ReactNode; item: ChainItem };
const companyLabel = (item: ChainItem, name: string) => item.historicalCompanies?.some((old) => companyIdentityKey(old) === companyIdentityKey(name)) ? `${name}（历史）` : name;
const visibleCompanies = distinctCompanyNames;
const placeholder = (stage: ChainStage, sceneId: string): ChainItem => ({
  id: `${sceneId}:${stage}:empty`, stage, title: "环节待核验", detail: "尚无可追溯的参与者或产品关系",
  companies: [], sourceUrls: [], routeIds: [], status: "to_verify",
});

export function IndustryChainFlow({ scenes, portraitVersion, edit, busy, onSave }: { scenes: ChainScene[]; portraitVersion: number; edit?: MapEditRow; busy: boolean; onSave: (panel: "chain", layout: ChainLayout, confirmed: boolean) => Promise<unknown> }) {
  const [layout, setLayout] = useState<ChainLayout>(() => {
    const saved = parseMapEdit<ChainLayout>(edit) || { scenes };
    return { ...saved, scenes: dedupeChainCompanies(saved.scenes) };
  });
  const [sceneId, setSceneId] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [stockName, setStockName] = useState("");
  const [saving, setSaving] = useState(false);
  const [nodeHeights, setNodeHeights] = useState<Record<string, number>>({});
  const flowRef = useRef<ReactFlowInstance<Node<FlowData>, Edge> | null>(null);
  const confirmed = edit?.confirmed === 1;
  useEffect(() => { const saved = confirmed ? { scenes } : parseMapEdit<ChainLayout>(edit) || { scenes }; setLayout({ ...saved, scenes: dedupeChainCompanies(saved.scenes) }); setSelectedId(""); }, [edit?.updated_at, portraitVersion]);
  const scene = layout.scenes.find((item) => item.id === sceneId) || layout.scenes[0];
  const addScene = () => {
    const id = `manual-${crypto.randomUUID()}`;
    setLayout((current) => ({ ...current, scenes: [...current.scenes, { id, title: "新落地场景", note: "", items: [] }] }));
    setSceneId(id);
    setSelectedId("");
  };
  const updateScene = (patch: Partial<ChainScene>) => setLayout((current) => ({ ...current, scenes: current.scenes.map((item) => item.id === scene.id ? { ...item, ...patch } : item) }));
  const updateItem = (itemId: string, patch: Partial<ChainItem>) => setLayout((current) => ({ ...current, scenes: current.scenes.map((item) => item.id === scene.id ? {
    ...item, items: item.items.map((entry) => {
      if(entry.id!==itemId)return entry;
      const nextNames=patch.companies?.map(name=>name.trim()).filter(Boolean);
      const dismissed=nextNames ? [...new Set([...(entry.dismissedCompanies||[]),
        ...entry.companies.filter(name=>!nextNames.some(next=>chainCompanyLabelKey(next)===chainCompanyLabelKey(name)))]
        .filter(name=>!nextNames.some(next=>chainCompanyLabelKey(next)===chainCompanyLabelKey(name))))] : entry.dismissedCompanies;
      return { ...entry, ...patch, dismissedCompanies:dismissed, status: "manual" as const, sourceUrls: [], routeIds: [], historicalCompanies: [] };
    }),
    links: item.links?.filter((link) => link.source !== itemId && link.target !== itemId),
  } : item) }));
  const addItem = (stage: ChainStage) => {
    const id = `manual-${crypto.randomUUID()}`;
    updateScene({ items: [...scene.items, { id, stage, title: "新环节", detail: "", companies: [], sourceUrls: [], routeIds: [], status: "manual" }] });
    setSelectedId(id);
  };
  const removeSelectedItem = () => {
    if (!scene || !selectedId) return;
    setLayout((current) => ({ ...current,
      removedItemIds: [...(current.removedItemIds || []), selectedId],
      scenes: current.scenes.map((item) => item.id === scene.id ? {
        ...item,
        items: item.items.filter((entry) => entry.id !== selectedId),
        links: item.links?.filter((link) => link.source !== selectedId && link.target !== selectedId),
      } : item),
    }));
    setSelectedId("");
  };
  const persist = async (nextConfirmed: boolean) => { setSaving(true); try { await onSave("chain", layout, nextConfirmed); } finally { setSaving(false); } };
  const addConfirmedStock = async () => {
    const name = stockName.trim();
    if (!scene || !selectedId || !name || saving || busy || selectedId.endsWith(":empty")) return;
    const next = { ...layout, scenes: layout.scenes.map(current => ({ ...current,
      items: current.items.map(item => item.id === selectedId && current.id === scene.id
        ? { ...item, companies: distinctCompanyNames([...item.companies, name]) } : item),
    })) };
    setSaving(true);
    try { const saved = await onSave("chain", next, true); if (saved !== null) { setLayout(next); setStockName(""); } }
    finally { setSaving(false); }
  };
  const graph = useMemo(() => {
    if (!scene) return { nodes: [] as Node<FlowData>[], edges: [] as Edge[], items: [] as ChainItem[], height: 490 };
    const grouped = columns.map(({ key }) => {
      const entries = scene.items.filter((item) => item.stage === key);
      return entries.length ? entries : [placeholder(key, scene.id)];
    });
    const arrangement = layoutChainColumns(grouped, nodeHeights);
    const items = grouped.flat();
    const nodes: Node<FlowData>[] = grouped.flatMap((group, column) => group.map((item, row) => ({
      id: item.id,
      type: "default",
      position: arrangement.positions.get(item.id) || { x: column * 270, y: row * 132 },
      data: { item, label: <div className="research-flow-node-label"><strong>{item.title}</strong>
        <small>{visibleCompanies(item.companies).length ? `${visibleCompanies(item.companies).slice(0, 8).map((name) => companyLabel(item, name)).join(" / ")}${visibleCompanies(item.companies).length > 8 ? ` 等 ${visibleCompanies(item.companies).length} 家` : ""}` : item.status === "manual" ? "人工定义" : item.status === "sourced" ? `${item.sourceUrls.length} 条来源` : "待核验"}</small></div> },
      className: `research-flow-node stage-${item.stage}${item.status === "to_verify" ? " pending" : ""}`,
      style: { width: 226, minHeight: 84 },
    })));
    const edges: Edge[] = [];
    if (scene.links) {
      const visible = new Set(items.map((item) => item.id));
      for (const link of scene.links.filter((item) => visible.has(item.source) && visible.has(item.target) && item.sourceUrls.length)) {
        edges.push({ id: `${link.source}->${link.target}`, source: link.source, target: link.target,
          type: "smoothstep", markerEnd: { type: MarkerType.ArrowClosed, color: "#267861" },
          style: { stroke: "#267861", strokeWidth: 1.8 }, data: { sourceUrls: link.sourceUrls } });
      }
    } else for (let column = 0; column < grouped.length - 1; column++) {
      const next = grouped[column + 1];
      for (const source of grouped[column]) {
        const targets = next.filter((target) => source.routeIds.some((id) => target.routeIds.includes(id)));
        const chosen = targets.length ? targets : [next[0]];
        for (const target of chosen) {
          const linked = targets.length > 0 && source.status === "sourced" && target.status === "sourced";
          const related = targets.length > 0;
          edges.push({ id: `${source.id}->${target.id}`, source: source.id, target: target.id,
            type: "smoothstep", markerEnd: { type: MarkerType.ArrowClosed, color: linked ? "#267861" : "#9db4a9" },
            style: { stroke: linked ? "#267861" : "#9db4a9", strokeWidth: linked ? 1.8 : 1.3, strokeDasharray: linked ? undefined : related ? "6 5" : "2 5" },
            data: { evidenceState: linked ? "共同技术路线" : related ? "路线关联待核验" : "相邻环节示意" },
          });
        }
      }
    }
    return { nodes, edges, items, height: arrangement.height };
  }, [scene, nodeHeights]);
  useEffect(() => {
    const frame = requestAnimationFrame(() => { void flowRef.current?.fitView({ padding: 0.08, maxZoom: 1, duration: 0 }); });
    return () => cancelAnimationFrame(frame);
  }, [scene?.id, graph.height]);
  if (!scene) return <section className="research-card research-flow-panel" aria-label="基于落地场景的产业链画像">
    <div className="research-card-head"><div><h4>基于落地场景的产业链画像</h4><small>材料 → 设备 → 核心工艺 → 产品形态 → 下游应用</small></div></div>
    <div className="research-chain-empty"><p>尚无落地场景。可以从空白画像开始，先创建场景，再添加各环节的节点和企业。</p>
      <button type="button" className="research-primary" disabled={busy || saving} onClick={addScene}>＋ 创建第一个落地场景</button>
    </div>
  </section>;
  const selected = graph.items.find((item) => item.id === selectedId);
  return <section className="research-card research-flow-panel" aria-label="基于落地场景的产业链画像">
    <div className="research-card-head"><div><h4>基于落地场景的产业链画像</h4><small>{scene.columns ? "输入 → 平台或硬件 → 核心技术 → 产品或工具 → 真实任务" : "材料 → 设备 → 核心工艺 → 产品形态 → 下游应用"}</small></div><label className="research-confirm-switch" title={confirmed ? "人工已确认；场景和节点锁定，可在现有节点添加企业" : "可编辑草稿；下次生成画像可覆盖"}><span>{confirmed ? "人工已确认" : "编辑草稿"}</span><input type="checkbox" role="switch" aria-label="产业链画像人工已确认" checked={confirmed} disabled={busy || saving} onChange={(event) => void persist(event.target.checked)} /><i aria-hidden="true" /></label></div>
    <div className="research-flow-scenes" role="group" aria-label="选择落地场景">{layout.scenes.map((item) =>
      <button type="button" key={item.id} className={scene.id === item.id ? "active" : ""} aria-pressed={scene.id === item.id}
        onClick={() => { setSceneId(item.id); setSelectedId(""); }}>{item.title}</button>)}{!confirmed && layout.scenes.length < 20 && <button type="button" onClick={addScene}>＋ 添加场景</button>}</div>
    {!confirmed && <div className="research-chain-scene-editor"><label>场景名称<input aria-label="场景名称" value={scene.title} maxLength={120} onChange={(event) => updateScene({ title: event.target.value })} /></label><label>场景说明<textarea aria-label="场景说明" value={scene.note} maxLength={300} rows={3} onChange={(event) => updateScene({ note: event.target.value })} /></label>{layout.scenes.length > 1 && <button type="button" onClick={() => { setLayout((current) => ({ ...current, scenes: current.scenes.filter((item) => item.id !== scene.id), removedSceneIds: [...(current.removedSceneIds || []), scene.id] })); setSceneId(""); setSelectedId(""); }}>删除场景</button>}</div>}
    <p className="research-flow-note">{scene.note}</p>
    <div className="research-flow-legend" aria-label="产业链图例">
      <div className="research-flow-line-legend" aria-label="连线含义">
        <span><i className="research-flow-line" aria-hidden="true" />{scene.links ? "有来源的集成或任务验证" : "共同技术路线"}</span>
        {!scene.links && <><span><i className="research-flow-line pending" aria-hidden="true" />路线关联待核验</span>
        <span><i className="research-flow-line conceptual" aria-hidden="true" />相邻环节示意</span></>}
      </div>
      <div className="research-flow-node-legend" aria-label="节点边框含义">
        <span className="sourced"><i aria-hidden="true" />实框：本轮有来源</span>
        <span className="pending"><i aria-hidden="true" />虚框：历史沿用或待核验</span>
      </div>
      <small>{scene.links ? "未画线表示现有资料未确认关系；连线不代表供货或采购。" : "连线不代表已确认的供货或客户关系"}</small>
    </div>
    <div className="research-flow-headings">{columns.map(({ key, title }) => <strong key={key} className={`stage-${key}`}>{scene.columns?.[key] || title}</strong>)}</div>
    {!confirmed && <div className="research-chain-columns">{columns.map(({ key, title }) => <div key={key}><input aria-label={`${title}列名`} value={scene.columns?.[key] || title} maxLength={60} onChange={(event) => updateScene({ columns: { ...scene.columns, [key]: event.target.value } })} /><button type="button" onClick={() => addItem(key)}>＋ 添加环节</button></div>)}</div>}
    <div className="research-flow-canvas" role="group" aria-label={`${scene.title}的产业链图，点击节点查看详情`} style={{ height: Math.max(490, graph.height) }}>
      <ReactFlow key={scene.id} nodes={graph.nodes} edges={graph.edges} fitView fitViewOptions={{ padding: 0.08, maxZoom: 1 }}
        onInit={(instance) => { flowRef.current = instance; }}
        onNodesChange={(changes) => {
          const measured = changes.filter((change) => change.type === "dimensions" && change.dimensions?.height);
          if (!measured.length) return;
          setNodeHeights((current) => {
            const next = { ...current };
            let changed = false;
            for (const change of measured) {
              if (change.type !== "dimensions" || !change.dimensions?.height) continue;
              const height = Math.ceil(change.dimensions.height);
              if (next[change.id] !== height) { next[change.id] = height; changed = true; }
            }
            return changed ? next : current;
          });
        }}
        nodesDraggable={false} nodesConnectable={false} edgesReconnectable={false}
        onNodeClick={(_, node) => setSelectedId(node.id)} onPaneClick={() => setSelectedId("")}
        minZoom={0.5} maxZoom={1.6} proOptions={{ hideAttribution: true }}>
        <Background color="#dce8e1" gap={22} size={1} />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
    {selected && <div className="research-flow-detail" aria-live="polite"><strong>{selected.title}</strong><p>{selected.detail}</p>
      {visibleCompanies(selected.companies).length > 0 && <small>关联企业：{visibleCompanies(selected.companies).map((name) => companyLabel(selected, name)).join("、")}</small>}
      <small>{selected.status === "manual" ? "人工定义的环节" : selected.status === "sourced" ? "该节点有本地画像来源；具体上下游关系仍须逐条核验。" : "研究占位，尚无直接证据。"}</small>
      <div className="research-cites">{selected.sourceUrls.slice(0, 3).map((url, index) => <a key={url} href={url} target="_blank" rel="noopener noreferrer">原文 {index + 1}<ExternalLink size={12} aria-hidden="true" /></a>)}</div>
      {confirmed && scene.items.some(item => item.id === selected.id) && <div className="research-confirmed-stock-form"><label>添加股票对应企业<input aria-label={`添加到${selected.title}的企业`} value={stockName} maxLength={120} onChange={event => setStockName(event.target.value)} placeholder="输入 A 股公司名称" /></label><button type="button" className="research-primary" disabled={busy || saving || !stockName.trim() || selected.companies.some((name) => companyIdentityKey(name) === companyIdentityKey(stockName))} onClick={() => void addConfirmedStock()}>{saving ? "保存中" : "添加到当前节点"}</button></div>}
    </div>}
    {!confirmed && selected && scene.items.some((item) => item.id === selected.id) && <div className="research-chain-item-editor"><label>所属环节<select aria-label="节点所属环节" value={selected.stage} onChange={(event) => updateItem(selected.id, { stage: event.target.value as ChainStage })}>{columns.map(({ key, title }) => <option key={key} value={key}>{scene.columns?.[key] || title}</option>)}</select></label><label>节点名称<input aria-label="节点名称" value={selected.title} maxLength={120} onChange={(event) => updateItem(selected.id, { title: event.target.value })} /></label><label>说明<textarea aria-label="节点说明" value={selected.detail} maxLength={1000} onChange={(event) => updateItem(selected.id, { detail: event.target.value })} /></label><label>关联企业（每行一家）<textarea aria-label="关联企业" value={selected.companies.join("\n")} onChange={(event) => updateItem(selected.id, { companies: event.target.value.replace(/\r\n?/g, "\n").split("\n") })} /></label></div>}
    {!confirmed && <div className="research-map-save research-chain-actions">
      {selected && scene.items.some((item) => item.id === selected.id) && <button type="button" disabled={busy || saving} onClick={removeSelectedItem}>删除节点</button>}
      <button type="button" disabled={busy || saving} onClick={() => void persist(false)}>{saving ? "保存中" : "保存草稿"}</button>
      <small>草稿可被下次 AI 画像覆盖；打开开关后，人工确认的场景和环节会锁定。</small>
    </div>}
  </section>;
}
