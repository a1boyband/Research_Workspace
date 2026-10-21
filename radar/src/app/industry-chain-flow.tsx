"use client";

import { useMemo, useState } from "react";
import { ReactFlow, Background, Controls, MarkerType, type Edge, type Node } from "@xyflow/react";
import { ExternalLink } from "lucide-react";
import type { ChainItem, ChainScene, ChainStage } from "@/lib/v2/industry-chain";

const columns: { key: ChainStage; title: string }[] = [
  { key: "material", title: "上游 · 材料" },
  { key: "equipment", title: "上游 · 设备" },
  { key: "process", title: "核心工艺 / 技术方案" },
  { key: "product", title: "中游 · 产品形态" },
  { key: "application", title: "下游 · 应用场景" },
];
type FlowData = { label: React.ReactNode; item: ChainItem };
const companyLabel = (item: ChainItem, name: string) => item.historicalCompanies?.includes(name) ? `${name}（历史）` : name;
const placeholder = (stage: ChainStage, sceneId: string): ChainItem => ({
  id: `${sceneId}:${stage}:empty`, stage, title: "环节待核验", detail: "尚无可追溯的参与者或产品关系",
  companies: [], sourceUrls: [], routeIds: [], status: "to_verify",
});

export function IndustryChainFlow({ scenes }: { scenes: ChainScene[] }) {
  const [sceneId, setSceneId] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const scene = scenes.find((item) => item.id === sceneId) || scenes[0];
  const graph = useMemo(() => {
    if (!scene) return { nodes: [] as Node<FlowData>[], edges: [] as Edge[], items: [] as ChainItem[] };
    const grouped = columns.map(({ key }) => {
      const entries = scene.items.filter((item) => item.stage === key);
      return entries.length ? entries.slice(0, 3) : [placeholder(key, scene.id)];
    });
    const items = grouped.flat();
    const nodes: Node<FlowData>[] = grouped.flatMap((group, column) => group.map((item, row) => ({
      id: item.id,
      type: "default",
      position: { x: column * 270, y: row * 132 + (3 - group.length) * 38 },
      data: { item, label: <div className="research-flow-node-label"><strong>{item.title}</strong>
        <small>{item.companies.length ? `${item.companies.slice(0, 8).map((name) => companyLabel(item, name)).join(" / ")}${item.companies.length > 8 ? ` 等 ${item.companies.length} 家` : ""}` : item.status === "sourced" ? `${item.sourceUrls.length} 条来源` : "待核验"}</small></div> },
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
    return { nodes, edges, items };
  }, [scene]);
  if (!scene) return <div className="research-placeholder">当前画像尚无可展示的落地场景。</div>;
  const selected = graph.items.find((item) => item.id === selectedId);
  return <section className="research-card research-flow-panel" aria-label="基于落地场景的产业链画像">
    <div className="research-card-head"><div><h4>基于落地场景的产业链画像</h4><small>{scene.columns ? "输入 → 平台或硬件 → 核心技术 → 产品或工具 → 真实任务" : "材料 → 设备 → 核心工艺 → 产品形态 → 下游应用"}</small></div><span className="research-pill blue">React Flow</span></div>
    <div className="research-flow-scenes" role="group" aria-label="选择落地场景">{scenes.map((item) =>
      <button type="button" key={item.id} className={scene.id === item.id ? "active" : ""} aria-pressed={scene.id === item.id}
        onClick={() => { setSceneId(item.id); setSelectedId(""); }}>{item.title}</button>)}</div>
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
    <div className="research-flow-canvas" role="group" aria-label={`${scene.title}的产业链图，点击节点查看详情`}>
      <ReactFlow key={scene.id} nodes={graph.nodes} edges={graph.edges} fitView fitViewOptions={{ padding: 0.08, maxZoom: 1 }}
        nodesDraggable={false} nodesConnectable={false} edgesReconnectable={false}
        onNodeClick={(_, node) => setSelectedId(node.id)} onPaneClick={() => setSelectedId("")}
        minZoom={0.5} maxZoom={1.6} proOptions={{ hideAttribution: true }}>
        <Background color="#dce8e1" gap={22} size={1} />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
    {selected && <div className="research-flow-detail" aria-live="polite"><strong>{selected.title}</strong><p>{selected.detail}</p>
      {selected.companies.length > 0 && <small>关联企业：{selected.companies.map((name) => companyLabel(selected, name)).join("、")}</small>}
      <small>{selected.status === "sourced" ? "该节点有本地画像来源；具体上下游关系仍须逐条核验。" : "研究占位，尚无直接证据。"}</small>
      <div className="research-cites">{selected.sourceUrls.slice(0, 3).map((url, index) => <a key={url} href={url} target="_blank" rel="noopener noreferrer">原文 {index + 1}<ExternalLink size={12} aria-hidden="true" /></a>)}</div>
    </div>}
  </section>;
}
