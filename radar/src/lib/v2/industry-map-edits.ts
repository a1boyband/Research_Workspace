import type { DemandMapNode, DemandMapView } from "./demand-map";
import type { Participant, ParticipantTier } from "./industry-participants";
import { coalesceChainScenes, type ChainScene } from "./industry-chain";
import { companyIdentityKey, distinctCompanyNames } from "./company-identity";

export type DemandLayer = { id: string; title: string; nodes: DemandMapNode[] };
export type DemandLayout = { layers: DemandLayer[] };
export type ParticipantLayout = { tiers: ParticipantTier[]; dismissedAdditions?: string[] };
export type ChainLayout = { scenes: ChainScene[]; removedSceneIds?: string[]; removedItemIds?: string[] };
export type MapPanel = "demand" | "participants" | "chain";
export type MapEditRow = { technology_id: string; panel: MapPanel; data_json: string; confirmed: number; updated_at: string };

const trimmed = (value: unknown, max = 160) => String(value ?? "").trim().slice(0, max);
const unique = <T,>(items: T[]) => [...new Set(items)];
const nodeTitleKey = (value: string) => value.normalize("NFKC").replace(/\s+/g, "").toLocaleLowerCase();

export function defaultDemandLayout(view: DemandMapView): DemandLayout {
  return { layers: [
    { id: "demand", title: "需求", nodes: [view.demand] },
    { id: "bottlenecks", title: "瓶颈", nodes: view.bottlenecks },
    { id: "scenes", title: "落地场景", nodes: view.paths },
  ] };
}

/** Keep a confirmed logic map's structure while attaching newer evidence to matching nodes. */
export function mergeConfirmedDemand(layout: DemandLayout, generated: DemandLayout): DemandLayout {
  return { layers: layout.layers.map(layer => ({ ...layer, nodes: layer.nodes.map(node => {
    const fresh = generated.layers.flatMap(item => item.nodes).find(item => item.id === node.id ||
      item.title.normalize("NFKC").trim() === node.title.normalize("NFKC").trim());
    return fresh ? { ...node,
      note: node.note || fresh.note,
      detail: node.detail || fresh.detail,
      sourceUrls: unique([...(node.sourceUrls || []), ...(fresh.sourceUrls || [])]),
      routeIds: unique([...(node.routeIds || []), ...(fresh.routeIds || [])]),
    } : node;
  }) })) };
}

export function defaultParticipantLayout(tiers: ParticipantTier[]): ParticipantLayout {
  return hydrateParticipantLayout({ tiers });
}

export function hydrateParticipantLayout(layout: ParticipantLayout): ParticipantLayout {
  return { ...layout, tiers: layout.tiers.map((tier) => ({ ...tier, companies: tier.companies.map((company) => ({ ...company,
    importance: company.importance || (["L1", "L2", "L3"].includes(tier.level) ? tier.level as Participant["importance"] : "L4"),
  })) })) };
}

type PortraitActor = Record<string, unknown>;
export type ParticipantAddition = { company: Participant; tierIndex: number | null };
const companyKey = companyIdentityKey;
export const chainCompanyLabelKey = (name: string) => name.normalize("NFKC").trim().toLocaleLowerCase();
export const participantAdditionKey = (name: string, tierIndex: number | null) => `${companyKey(name)}:${tierIndex ?? "unplaced"}`;

/** A confirmed importance wins; otherwise use the strongest current sourced role. */
export function participantImportance(layout: ParticipantLayout, actors: PortraitActor[], name: string): Participant["importance"] | null {
  const target = companyKey(name);
  if (!target) return null;
  const manual = new Map(layout.tiers.flatMap((tier) => tier.companies
    .filter((company) => ["L1", "L2", "L3", "L4"].includes(String(company.importance)))
    .map((company) => [companyKey(company.name), company.importance] as const))).get(target);
  if (manual) return manual;
  const matching = actors.filter((actor) => companyKey(String(actor.company || "")) === target);
  const levels = (rows: PortraitActor[]) => rows.map((actor) => String(actor.participantLevel))
    .filter((level): level is NonNullable<Participant["importance"]> => ["L1", "L2", "L3", "L4"].includes(level))
    .sort();
  return levels(matching.filter((actor) => actor.reviewState !== "carried_forward"))[0]
    || levels(matching)[0] || null;
}

/** Add sourced AI discoveries to the displayed portrait without changing a confirmed manual layout. */
export function participantAdditions(layout: ParticipantLayout, actors: PortraitActor[]): ParticipantAddition[] {
  const dismissed = new Set(layout.dismissedAdditions || []);
  const existing = new Set(layout.tiers.flatMap((tier, index) => tier.companies.map((company) => `${companyKey(company.name)}:${index}`)));
  const placed = new Set(layout.tiers.flatMap((tier) => tier.companies.map((company) => companyKey(company.name))));
  const positioned = new Set(actors.filter((actor) => actor.displayTier != null && Number.isInteger(Number(actor.displayTier)) &&
    Number(actor.displayTier) >= 1 && Number(actor.displayTier) <= layout.tiers.length)
    .map((actor) => companyKey(String(actor.company || ""))));
  const preferredNames = new Map(layout.tiers.flatMap((tier) => tier.companies.map((company) => [companyKey(company.name), company.name] as const)));
  const grouped = new Map<string, { rows: PortraitActor[]; tierIndex: number | null }>();
  for (const actor of actors) {
    const name = String(actor.company || "").trim();
    const sourceUrls = Array.isArray(actor.sourceUrls) ? actor.sourceUrls : [];
    const key = companyKey(name);
    const displayTier = Number(actor.displayTier);
    if (!key ||
      !sourceUrls.some((url) => typeof url === "string" && /^https:\/\//i.test(url))) continue;
    // Importance can be sourced even when the position in a custom layout is unknown.
    const tierIndex = actor.displayTier != null && Number.isInteger(displayTier) && displayTier >= 1 && displayTier <= layout.tiers.length
      ? displayTier - 1 : null;
    if (tierIndex === null && (placed.has(key) || positioned.has(key))) continue;
    if (existing.has(`${key}:${tierIndex}`)) continue;
    if (dismissed.has(participantAdditionKey(name, tierIndex))) continue;
    const groupKey = `${key}:${tierIndex}`;
    const previous = grouped.get(groupKey);
    grouped.set(groupKey, { tierIndex, rows: [...(previous?.rows || []), actor] });
  }
  return [...grouped.values()].map(({ rows, tierIndex }) => {
    const current = rows.find((row) => row.reviewState !== "carried_forward") || rows[0];
    const importance = participantImportance(layout, actors, String(current.company)) ||
      (["L1", "L2", "L3"].includes(String(current.participantLevel)) ? current.participantLevel as Participant["importance"] : "L4");
    const company: Participant = { name: preferredNames.get(companyKey(String(current.company))) || String(current.company), role: String(current.role || "AI 发现"), scope: String(current.segment || "产业位置待归类"),
      sourceUrls: unique(rows.flatMap((row) => Array.isArray(row.sourceUrls) ? row.sourceUrls.filter((url): url is string => typeof url === "string" && /^https:\/\//i.test(url)) : [])),
      status: rows.some((row) => row.reviewState !== "carried_forward") ? "sourced" : "carried_forward", importance };
    return { company, tierIndex };
  });
}

/** Companies in current chain nodes remain visible even before a sourced importance review exists. */
export function unplacedChainCompanies(layout: ParticipantLayout, actors: PortraitActor[], scenes: ChainScene[]): string[] {
  const placed = new Set(layout.tiers.flatMap((tier) => tier.companies.map((company) => companyKey(company.name))));
  const reviewed = new Set(participantAdditions(layout, actors).map((item) => companyKey(item.company.name)));
  const dismissed = new Set(layout.dismissedAdditions || []);
  return distinctCompanyNames(scenes.flatMap((scene) => scene.items.flatMap((item) =>
    item.companies.filter((company) => !(item.dismissedCompanies || []).some((removed) => companyKey(removed) === companyKey(company))))))
    .filter((name) => !placed.has(companyKey(name)) && !reviewed.has(companyKey(name)) && !dismissed.has(participantAdditionKey(name, null)));
}

export function parseMapEdit<T>(row: MapEditRow | undefined): T | null {
  if (!row) return null;
  try { return JSON.parse(row.data_json) as T; } catch { return null; }
}

export function validatedChainPlacements(layout: ChainLayout | null, position: Record<string, unknown>) {
  if (!layout || !Array.isArray(position.chainPlacements) || !Array.isArray(position.chainStages)) return [];
  const allowed = new Set(position.chainStages.map(String));
  const placements: {sceneId: string; nodeId: string}[] = [];
  for (const requested of position.chainPlacements) {
    if (!requested || typeof requested !== "object") continue;
    const row = requested as {sceneId?: unknown; nodeId?: unknown};
    const scene = layout.scenes.find((item) => item.id === row.sceneId);
    const node = scene?.items.find((item) => item.id === row.nodeId);
    if (!scene || !node || !allowed.has(node.stage) || placements.some((item) => item.sceneId === scene.id && item.nodeId === node.id)) continue;
    placements.push({sceneId: scene.id, nodeId: node.id});
  }
  return placements;
}

/** A confirmed chain freezes scenes, columns, nodes and links; sourced actors may enter named existing nodes. */
export function mergeConfirmedChain(layout: ChainLayout, generated: ChainScene[], actors: PortraitActor[] = []): ChainScene[] {
  const generatedById = new Map(generated.map((scene) => [scene.id, scene]));
  const explicitlyMapped = new Set(actors.filter((actor) => Array.isArray(actor.chainPlacements)).map((actor) => companyKey(String(actor.company || ""))));
  const actorsByNode = new Map<string, PortraitActor[]>();
  const placementKey = (sceneId: string, nodeId: string) => JSON.stringify([sceneId, nodeId]);
  for (const actor of actors) {
    if (!Array.isArray(actor.chainPlacements) || !Array.isArray(actor.sourceUrls) ||
      !actor.sourceUrls.some((url) => typeof url === "string" && /^https:\/\//i.test(url))) continue;
    for (const position of actor.chainPlacements) {
      if (!position || typeof position !== "object") continue;
      const row = position as {sceneId?: unknown; nodeId?: unknown};
      if (typeof row.sceneId !== "string" || typeof row.nodeId !== "string") continue;
      const key = placementKey(row.sceneId, row.nodeId);
      actorsByNode.set(key, [...(actorsByNode.get(key) || []), actor]);
    }
  }
  return layout.scenes.map((scene) => {
    const incoming = generatedById.get(scene.id);
    const items = scene.items.map((item) => {
        const fresh = incoming?.items.find((entry) => entry.id === item.id ||
          (entry.stage === item.stage && nodeTitleKey(entry.title) === nodeTitleKey(item.title)));
        const explicitActors = actorsByNode.get(placementKey(scene.id, item.id)) || [];
        const dismissed = new Set((item.dismissedCompanies || []).map(chainCompanyLabelKey));
        const explicitNames = new Set(explicitActors.map((actor) => companyKey(String(actor.company || ""))));
        const generatedCompanies = (fresh?.companies || []).filter((company) =>
          !dismissed.has(chainCompanyLabelKey(company)) && (!explicitlyMapped.has(companyKey(company)) || explicitNames.has(companyKey(company))));
        return { ...item,
          companies: distinctCompanyNames([...item.companies, ...generatedCompanies, ...explicitActors.map((actor) => String(actor.company))]
            .filter(company=>!dismissed.has(chainCompanyLabelKey(company)))),
          historicalCompanies: distinctCompanyNames([...(item.historicalCompanies || []), ...(fresh?.historicalCompanies || []).filter((company) =>
            !dismissed.has(chainCompanyLabelKey(company)) && (!explicitlyMapped.has(companyKey(company)) || explicitNames.has(companyKey(company)))),
            ...explicitActors.filter((actor) => actor.reviewState === "carried_forward").map((actor) => String(actor.company))]
            .filter(company=>!dismissed.has(chainCompanyLabelKey(company)))),
        };
      });
    return { ...scene, items };
  });
}

export function validateChainLayout(value: unknown): ChainLayout {
  if (!value || typeof value !== "object" || !Array.isArray((value as ChainLayout).scenes)) throw new Error("产业链画像格式无效");
  const scenes = (value as ChainLayout).scenes;
  if (scenes.length < 1 || scenes.length > 20) throw new Error("落地场景数量须为 1 至 20 个");
  const sceneIds = new Set<string>();
  const rawRemovedScenes = (value as ChainLayout).removedSceneIds;
  const rawRemovedItems = (value as ChainLayout).removedItemIds;
  const removedSceneIds = unique((Array.isArray(rawRemovedScenes) ? rawRemovedScenes : []).map((id) => trimmed(id, 80)).filter(Boolean)).slice(0, 100);
  const removedItemIds = unique((Array.isArray(rawRemovedItems) ? rawRemovedItems : []).map((id) => trimmed(id, 100)).filter(Boolean)).slice(0, 500);
  return { removedSceneIds, removedItemIds, scenes: scenes.map((scene) => {
    const id = trimmed(scene.id, 80), title = trimmed(scene.title, 120);
    if (!id || !title || sceneIds.has(id) || !Array.isArray(scene.items) || scene.items.length > 100) throw new Error("场景名称、节点或 ID 无效");
    sceneIds.add(id);
    const itemIds = new Set<string>();
    const items = scene.items.map((item) => {
      const itemId = trimmed(item.id, 100), itemTitle = trimmed(item.title, 120);
      if (!itemId || !itemTitle || itemIds.has(itemId) || !["material", "equipment", "process", "product", "application"].includes(item.stage)) throw new Error("产业链环节无效");
      itemIds.add(itemId);
      return { id: itemId, title: itemTitle, stage: item.stage, detail: trimmed(item.detail, 1000),
        companies: distinctCompanyNames((Array.isArray(item.companies) ? item.companies : []).map((name) => trimmed(name, 120))).slice(0, 60),
        historicalCompanies: distinctCompanyNames((Array.isArray(item.historicalCompanies) ? item.historicalCompanies : []).map((name) => trimmed(name, 120))).slice(0, 60),
        dismissedCompanies: unique((Array.isArray(item.dismissedCompanies) ? item.dismissedCompanies : []).map((name) => trimmed(name, 120)).filter(Boolean)).slice(0, 120),
        sourceUrls: unique((Array.isArray(item.sourceUrls) ? item.sourceUrls : []).filter((url): url is string => typeof url === "string" && /^https:\/\//i.test(url))).slice(0, 12),
        routeIds: unique((Array.isArray(item.routeIds) ? item.routeIds : []).map((id) => trimmed(id, 100))).slice(0, 30),
        status: item.status === "manual" ? "manual" as const : item.status === "sourced" && item.sourceUrls?.length ? "sourced" as const : "to_verify" as const };
    });
    const links = (Array.isArray(scene.links) ? scene.links : []).filter((link) => itemIds.has(link.source) && itemIds.has(link.target)).map((link) => ({
      source: link.source, target: link.target,
      sourceUrls: unique((Array.isArray(link.sourceUrls) ? link.sourceUrls : []).filter((url): url is string => typeof url === "string" && /^https:\/\//i.test(url))).slice(0, 8),
    }));
    const columns = Object.fromEntries(Object.entries(scene.columns || {}).filter(([key]) => ["material", "equipment", "process", "product", "application"].includes(key)).map(([key, name]) => [key, trimmed(name, 60)])) as ChainScene["columns"];
    return { id, title, note: trimmed(scene.note, 300), items, columns, links: scene.links ? links : undefined };
  }) };
}

export function validateConfirmedChainAdditions(previous: ChainLayout, next: ChainLayout) {
  const shape = (layout: ChainLayout) => JSON.stringify({
    removedSceneIds: layout.removedSceneIds || [], removedItemIds: layout.removedItemIds || [],
    scenes: layout.scenes.map(scene => ({ ...scene, items: scene.items.map(item => ({ ...item,
      companies: [], historicalCompanies: [] })) })),
  });
  if (shape(previous) !== shape(next)) throw new Error("人工已确认后只能在现有节点添加企业；请先关闭开关再修改结构");
  for (let sceneIndex = 0; sceneIndex < previous.scenes.length; sceneIndex++)
    for (let itemIndex = 0; itemIndex < previous.scenes[sceneIndex].items.length; itemIndex++) {
      const before = previous.scenes[sceneIndex].items[itemIndex];
      const after = next.scenes[sceneIndex].items[itemIndex];
      if (before.companies.some(name => !after.companies.includes(name)) ||
        (before.historicalCompanies || []).some(name => !after.historicalCompanies?.includes(name)))
        throw new Error("人工已确认后不能删除已有企业；请先关闭开关再修改");
    }
}

export function validateDemandLayout(value: unknown): DemandLayout {
  if (!value || typeof value !== "object" || !Array.isArray((value as DemandLayout).layers)) throw new Error("需求地图格式无效");
  const layers = (value as DemandLayout).layers;
  if (layers.length < 2 || layers.length > 5) throw new Error("需求地图只能有 2 至 5 层");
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
  const dismissedAdditions = unique((Array.isArray((value as ParticipantLayout).dismissedAdditions) ? (value as ParticipantLayout).dismissedAdditions! : [])
    .filter((item): item is string => typeof item === "string").map((item) => trimmed(item, 160)).filter(Boolean)).slice(0, 500);
  if (tiers.length < 3 || tiers.length > 10 || tiers.some((tier, index) => tier?.level !== `L${index + 1}`)) throw new Error("产业参与者只能有连续的 3 至 10 层");
  return { dismissedAdditions, tiers: tiers.map((tier) => {
    const title = trimmed(tier.title, 80);
    if (!title || !Array.isArray(tier.companies) || tier.companies.length > 100) throw new Error("参与者层级内容无效");
    const names = new Set<string>();
    const companies: Participant[] = tier.companies.map((company) => {
      const name = trimmed(company?.name, 120);
      const key = name.normalize("NFKC").toLocaleLowerCase();
      if (!name || names.has(key)) throw new Error("同一层级不能有重复企业");
      names.add(key);
      return { name, role: trimmed(company?.role, 160), scope: trimmed(company?.scope, 300),
        importance: ["L1", "L2", "L3", "L4"].includes(String(company?.importance)) ? company.importance : ["L1", "L2", "L3"].includes(tier.level) ? tier.level as Participant["importance"] : "L4",
        sourceUrls: unique((Array.isArray(company?.sourceUrls) ? company.sourceUrls : []).filter((url): url is string => typeof url === "string" && /^https:\/\//i.test(url))).slice(0, 8),
        status: (["sourced", "manual", "candidate", "carried_forward"] as const).includes(company?.status) ? company.status : "manual" };
    });
    return { level: tier.level, title, focus: trimmed(tier.focus, 200), companies };
  }) };
}

export function confirmedMapPrompt(demand: DemandLayout | null, participants: ParticipantLayout | null) {
  const demandLines = demand?.layers.map((layer) => `${layer.title}：${layer.nodes.map((node) => `${node.title}${node.note ? `（${node.note.slice(0, 50)}）` : ""}`).join("、") || "空"}`) || [];
  const participantLines = participants?.tiers.map((tier, index) => `第${index + 1}层 ${tier.title}（${tier.focus}）：${tier.companies.map((item) => `${item.name}（重要性${item.importance || "L4"}${item.role ? `，${item.role.slice(0, 40)}` : ""}）`).join("、") || "空"}`) || [];
  return [demandLines.length ? `人工已确认的产业逻辑（不得新增或改动层级与节点，只给现有节点补充事实和来源；不重新核验这些人工定义）：${demandLines.join("；")}` : "",
    participantLines.length ? `人工已确认的产业参与者（不得新增或改动层级，只能在现有层级补充有来源的企业；保持人工指定的企业重要性与位置）：${participantLines.join("；")}` : ""]
    .filter(Boolean).join("\n").slice(0, 3500);
}
