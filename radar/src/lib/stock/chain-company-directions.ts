import type { ChainItem, ChainScene } from "../v2/industry-chain";
import type { ProductActor } from "./product-timeline";
import { directionStage } from "./product-timeline";

export type CompanyChainDirection = {
  id: string;
  name: string;
  label: string;
  sceneTitle: string;
  stage: ChainItem["stage"];
  item: ChainItem;
  actors: ProductActor[];
};

const companyKey = (value: unknown) => String(value || "").normalize("NFKC")
  .toLocaleLowerCase().replace(/股份有限公司|有限责任公司|有限公司|集团|\s/g, "");
const textKey = (value: unknown) => String(value || "").normalize("NFKC")
  .toLocaleLowerCase().replace(/[\s·・_／/（）()【】\[\]：:，,。;；.-]+/g, "");

/** Node identity comes exclusively from the visible industry-chain portrait. */
export function companyChainDirections(scenes: ChainScene[], company: string, actors: ProductActor[]): CompanyChainDirection[] {
  const target = companyKey(company);
  if (!target) return [];
  const ownActors = actors.filter(actor => companyKey(actor.company) === target);
  const directions: CompanyChainDirection[] = [];
  for (const scene of scenes) for (const item of scene.items) {
    if (!item.companies.some(name => companyKey(name) === target)) continue;
    const itemKey = textKey(item.title);
    const englishAlias = item.title.match(/[（(]([A-Za-z][A-Za-z\s-]{7,})[）)]/)?.[1];
    const aliasKey = englishAlias ? textKey(englishAlias) : "";
    const matched = ownActors.filter(actor => {
      const mapped = (actor as ProductActor & {chainPlacements?: {sceneId: string; nodeId: string}[]}).chainPlacements;
      if (Array.isArray(mapped) && mapped.some((placement) => placement.sceneId === scene.id && placement.nodeId === item.id)) return true;
      const actorRoutes = Array.isArray((actor as ProductActor & {routeIds?: string[]}).routeIds)
        ? (actor as ProductActor & {routeIds?: string[]}).routeIds || [] : [];
      if (item.routeIds.some(id => actorRoutes.includes(id))) return true;
      return Boolean(itemKey && [actor.segment, actor.product].some(value => {
        const candidate = textKey(value);
        return candidate === itemKey || Boolean(aliasKey && candidate.includes(aliasKey));
      }));
    });
    directions.push({ id: `${scene.id}:${item.id}`, name: item.title, label: `${scene.title} · ${item.title}`, sceneTitle: scene.title,
      stage: item.stage, item, actors: matched });
  }
  return directions;
}

/** One company-level opportunity result uses the latest evidenced A–K node stage. */
export function latestStagedDirection(directions: CompanyChainDirection[]) {
  return directions.map(direction => {
    const recorded=directionStage(direction.actors)?.letter || null;
    // A displayed, named product supports an engineering sample (C), not
    // commercial supply of that product. Keep this fallback on product nodes.
    const displayedProduct=direction.stage==="product" && direction.actors.some(actor =>
      actor.sourceUrls?.some(url=>/^https:\/\//i.test(url)) && Boolean(actor.product) &&
      String(actor.claim||"").includes(String(actor.product)) && /展示|展出|亮相/.test(String(actor.claim||"")));
    return {direction,currentStage:recorded||(displayedProduct?"C":null),stageFromDisplay:!recorded&&displayedProduct};
  })
    .filter((entry): entry is { direction: CompanyChainDirection; currentStage: string; stageFromDisplay: boolean } => entry.currentStage !== null)
    .sort((a, b) => b.currentStage.localeCompare(a.currentStage) || a.direction.id.localeCompare(b.direction.id))[0] || null;
}
