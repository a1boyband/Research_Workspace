import type { DemandMapNode, DemandMapView } from "./demand-map";
import type { Participant, ParticipantTier } from "./industry-participants";

export type DemandLayer = { id: string; title: string; nodes: DemandMapNode[] };
export type DemandLayout = { layers: DemandLayer[] };
export type ParticipantLayout = { tiers: ParticipantTier[] };
export type MapPanel = "demand" | "participants";
export type MapEditRow = { technology_id: string; panel: MapPanel; data_json: string; confirmed: number; updated_at: string };

const trimmed = (value: unknown, max = 160) => String(value ?? "").trim().slice(0, max);
const unique = <T,>(items: T[]) => [...new Set(items)];

export function defaultDemandLayout(view: DemandMapView): DemandLayout {
  return { layers: [
    { id: "demand", title: "需求", nodes: [view.demand] },
    { id: "bottlenecks", title: "瓶颈", nodes: view.bottlenecks },
    { id: "scenes", title: "落地场景", nodes: view.paths },
  ] };
}

export function defaultParticipantLayout(tiers: ParticipantTier[]): ParticipantLayout {
  return { tiers };
}

export function parseMapEdit<T>(row: MapEditRow | undefined): T | null {
  if (!row) return null;
  try { return JSON.parse(row.data_json) as T; } catch { return null; }
}

export function validateDemandLayout(value: unknown): DemandLayout {
  if (!value || typeof value !== "object" || !Array.isArray((value as DemandLayout).layers)) throw new Error("需求地图格式无效");
  const layers = (value as DemandLayout).layers;
  if (layers.length < 2 || layers.length > 4) throw new Error("需求地图只能有 2 至 4 层");
  const ids = new Set<string>();
  return { layers: layers.map((layer, index) => {
    const id = trimmed(layer?.id, 80);
    const title = trimmed(layer?.title, 40);
    if (!id || !title || ids.has(id) || !Array.isArray(layer?.nodes) || layer.nodes.length > 24) throw new Error(`第 ${index + 1} 层内容无效`);
    ids.add(id);
    return { id, title, nodes: layer.nodes.map((node) => {
      const nodeId = trimmed(node?.id, 80);
      const nodeTitle = trimmed(node?.title, 120);
      if (!nodeId || !nodeTitle || ids.has(nodeId)) throw new Error("需求地图节点名称或 ID 无效");
      ids.add(nodeId);
      return { id: nodeId, title: nodeTitle, note: trimmed(node?.note, 200), detail: trimmed(node?.detail, 1000),
        sourceUrls: unique((Array.isArray(node?.sourceUrls) ? node.sourceUrls : []).filter((url): url is string => typeof url === "string" && /^https:\/\//i.test(url))).slice(0, 8),
        status: node?.status === "to_verify" ? "to_verify" as const : "sourced" as const,
        routeIds: unique((Array.isArray(node?.routeIds) ? node.routeIds : []).map(String)).slice(0, 20) };
    }) };
  }) };
}

export function validateParticipantLayout(value: unknown): ParticipantLayout {
  if (!value || typeof value !== "object" || !Array.isArray((value as ParticipantLayout).tiers)) throw new Error("产业参与者格式无效");
  const tiers = (value as ParticipantLayout).tiers;
  if (tiers.length !== 3 || tiers.some((tier, index) => tier?.level !== `L${index + 1}`)) throw new Error("产业参与者须保持 L1–L3 三层");
  return { tiers: tiers.map((tier) => {
    const title = trimmed(tier.title, 80);
    if (!title || !Array.isArray(tier.companies) || tier.companies.length > 100) throw new Error("参与者层级内容无效");
    const names = new Set<string>();
    const companies: Participant[] = tier.companies.map((company) => {
      const name = trimmed(company?.name, 120);
      const key = name.normalize("NFKC").toLocaleLowerCase();
      if (!name || names.has(key)) throw new Error("同一层级不能有重复企业");
      names.add(key);
      return { name, role: trimmed(company?.role, 160), scope: trimmed(company?.scope, 300),
        sourceUrls: unique((Array.isArray(company?.sourceUrls) ? company.sourceUrls : []).filter((url): url is string => typeof url === "string" && /^https:\/\//i.test(url))).slice(0, 8),
        status: (["sourced", "manual", "candidate", "carried_forward"] as const).includes(company?.status) ? company.status : "manual" };
    });
    return { level: tier.level, title, focus: trimmed(tier.focus, 200), companies };
  }) };
}

export function confirmedMapPrompt(demand: DemandLayout | null, participants: ParticipantLayout | null) {
  const demandLines = demand?.layers.map((layer) => `${layer.title}：${layer.nodes.map((node) => `${node.title}${node.note ? `（${node.note.slice(0, 50)}）` : ""}`).join("、") || "空"}`) || [];
  const participantLines = participants?.tiers.map((tier) => `${tier.level} ${tier.title}（${tier.focus}）：${tier.companies.map((item) => `${item.name}${item.role ? `（${item.role.slice(0, 40)}）` : ""}`).join("、") || "空"}`) || [];
  return [demandLines.length ? `人工已确认的需求地图（保持层级与节点，不重新核验这些人工定义）：${demandLines.join("；")}` : "",
    participantLines.length ? `人工已确认的产业参与者（保持人工指定层级，可在这些企业基础上寻找新增事实）：${participantLines.join("；")}` : ""]
    .filter(Boolean).join("\n").slice(0, 3500);
}
