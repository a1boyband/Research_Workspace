import type { ChainItem, ChainScene } from "../v2/industry-chain";
import type { ProductActor } from "./product-timeline";
import { directionStage } from "./product-timeline";
import { companyIdentityKey } from "../v2/company-identity";

export type CompanyChainDirection = {
  id: string;
  name: string;
  label: string;
  sceneTitle: string;
  stage: ChainItem["stage"];
  item: ChainItem;
  actors: ProductActor[];
};

export const chainCompanyKey = (value: unknown) => companyIdentityKey(String(value || ""))
  .replace(/股份有限公司|有限责任公司|有限公司|集团/g, "")
  .replace(/(?<=\p{Script=Han})[Aa]$/u, "").replace(/\s/g, "");
const textKey = (value: unknown) => String(value || "").normalize("NFKC")
  .toLocaleLowerCase().replace(/[\s·・_／/（）()【】\[\]：:，,。;；.-]+/g, "");

/** Match a stock's legal name and A-share display name to one company in the visible chain. */
export function resolveChainCompanyName(scenes: ChainScene[], company: string, actors: ProductActor[], aliases: string[] = []): string {
  const names = [...new Set([...scenes.flatMap((scene) => scene.items.flatMap((item) =>
    [...item.companies, ...(item.historicalCompanies || [])].filter(name =>
      !(item.dismissedCompanies || []).some(removed => chainCompanyKey(removed) === chainCompanyKey(name))))),
    ...actors.map((actor) => actor.company)].filter(Boolean))];
  for (const alias of [company, ...aliases]) {
    const key = chainCompanyKey(alias);
    if (!key) continue;
    const exact = names.find((name) => chainCompanyKey(name) === key);
    if (exact) return exact;
  }
  // A legal name may contain an extra business descriptor (for example 科技)
  // after the shorter stock and chain name. Accept only one unambiguous match.
  if (/股份有限公司|有限责任公司|有限公司/u.test(company)) {
    const legal = chainCompanyKey(company);
    const matching = names.filter((name) => {
      const key = chainCompanyKey(name);
      return key.length >= 3 && /\p{Script=Han}/u.test(key) && legal.startsWith(key);
    });
    if (new Set(matching.map(chainCompanyKey)).size === 1 && matching.length) return matching[0]!;
  }
  return company;
}

/** Node identity comes exclusively from the visible industry-chain portrait. */
export function companyChainDirections(scenes: ChainScene[], company: string, actors: ProductActor[], aliases: string[] = []): CompanyChainDirection[] {
  const target = chainCompanyKey(resolveChainCompanyName(scenes, company, actors, aliases));
  if (!target) return [];
  const ownActors = actors.filter(actor => chainCompanyKey(actor.company) === target);
  const directions: CompanyChainDirection[] = [];
  for (const scene of scenes) for (const item of scene.items) {
    if ((item.dismissedCompanies || []).some(name => chainCompanyKey(name) === target) ||
      ![...item.companies, ...(item.historicalCompanies || [])].some(name => chainCompanyKey(name) === target)) continue;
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

/** Opportunity pricing may use an existing company node at the neutral A factor while its stage is unknown. */
export function opportunityDirection(directions: CompanyChainDirection[]) {
  const evidenced=latestStagedDirection(directions);
  if(evidenced)return {...evidenced,stageAssumed:false};
  const stagePriority:Record<string,number>={product:5,process:4,equipment:3,material:2,application:1};
  const fallback=[...directions].sort((a,b)=>{
    const sourced=(direction:CompanyChainDirection)=>direction.actors.filter(actor=>actor.sourceUrls?.some(url=>/^https:\/\//i.test(url))).length;
    return sourced(b)-sourced(a)||(stagePriority[b.stage]||0)-(stagePriority[a.stage]||0)||a.id.localeCompare(b.id);
  })[0];
  return fallback?{direction:fallback,currentStage:null,stageFromDisplay:false,stageAssumed:true}:null;
}
