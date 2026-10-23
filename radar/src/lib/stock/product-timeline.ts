export type ProductActor = {
  company?: string;
  segment?: string;
  product?: string;
  application?: string;
  claim?: string;
  stage?: string | null;
  sourceUrls?: string[];
  reviewState?: string;
};

export type ProductDirection = { name: string; actors: ProductActor[] };

const sourced = (actor: ProductActor) => actor.sourceUrls?.some((url) => /^https:\/\//i.test(url));
const stageLetter = (value?: string | null) => value && /^[A-K]$/.test(value) ? value : null;

// Product names are presentation groups. Process names and industry-wide route names are not products.
export function productDirectionName(actor: ProductActor): string | null {
  const product = String(actor.product || "").trim();
  if (!product || /^(未明确|待核验|暂无)/.test(product)) return null;
  const application = String(actor.application || "");
  if (/玻璃基|玻璃芯|GCP|TGV/i.test(product)) {
    if (/CPO|光模块|共封装光学/i.test(product)) return "光模块/CPO玻璃基封装载板";
    if (/灯板|显示|Micro\s*LED|Mini\s*LED/i.test(product) ||
      (/玻璃基线路板|TGV玻璃基线路板/i.test(product) && !/多领域|、/.test(application) && /Micro\s*LED|Mini\s*LED|显示器/i.test(application)))
      return "显示用玻璃基线路板/灯板";
    if (/三维集成封装|全玻璃基载板|大算力芯片|先进封装用/i.test(product))
      return "先进封装用玻璃基载板";
    if (/玻璃基线路板|GCP|玻璃芯基板|TGV玻璃基板|玻璃基TGV多层精密线路板/i.test(product)) return "玻璃基线路板（GCP/TGV）";
  }
  if (/^(?:TGV|激光|金属化|布线).*(?:工艺|能力|加工)$/.test(product)) return null;
  const first = product.split(/[；;]/)[0].trim();
  if (!first || first.length > 42 || /^(未明确|待核验|暂无)/.test(first)) return null;
  // Other industries retain their sourced product label instead of borrowing glass-specific categories.
  return first;
}

export function groupProductDirections(actors: ProductActor[]): ProductDirection[] {
  const groups = new Map<string, ProductActor[]>();
  for (const actor of actors) {
    if (!sourced(actor)) continue;
    const name = productDirectionName(actor);
    if (!name) continue;
    groups.set(name, [...(groups.get(name) || []), actor]);
  }
  return [...groups].map(([name, entries]) => ({ name, actors: entries }));
}

export function sourcePublishedDate(urls?: string[]): string | null {
  for (const url of urls || []) {
    const dashed = url.match(/(?:\/|^)(20\d{2})-(\d{2})-(\d{2})(?:\/|\b)/);
    const compact = url.match(/\/a\/(20\d{2})(\d{2})(\d{2})\d+|(?:\/|^)(20\d{2})(\d{2})(\d{2})(?:\/|\b)/);
    const parts = dashed || compact;
    if (!parts) continue;
    const date = `${parts[1] || parts[4]}-${parts[2] || parts[5]}-${parts[3] || parts[6]}`;
    if (!Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return date;
  }
  return null;
}

export function actorStage(actor: ProductActor): { letter: string; inferred: boolean } | null {
  if (!sourced(actor)) return null;
  const recorded = stageLetter(actor.stage);
  if (recorded) return { letter: recorded, inferred: false };
  const claim = String(actor.claim || "");
  if (/小批量(?:交付|供货|生产)|批量(?:交付|生产(?:和)?商用)/.test(claim)) return { letter: "G", inferred: true };
  if (/(?:首批|首次)(?:商业)?(?:订单|出货)/.test(claim)) return { letter: "F", inferred: true };
  if (/送样|客户验证|客户认证|方案验证/.test(claim)) return { letter: "E", inferred: true };
  return null;
}

export function directionStage(actors: ProductActor[]): { letter: string; inferred: boolean } | null {
  const stages = actors.map(actorStage).filter((item): item is { letter: string; inferred: boolean } => Boolean(item));
  if (!stages.length) return null;
  const recorded = stages.filter((item) => !item.inferred);
  return (recorded.length ? recorded : stages).sort((a, b) => b.letter.localeCompare(a.letter))[0];
}

export function productTimeline(actors: ProductActor[]): ProductActor[] {
  const seen = new Set<string>();
  return [...actors].filter((actor) => {
    const key = `${actor.product || ""}|${actor.claim || ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => {
    const date = (sourcePublishedDate(b.sourceUrls) || "").localeCompare(sourcePublishedDate(a.sourceUrls) || "");
    return date || Number(a.reviewState === "carried_forward") - Number(b.reviewState === "carried_forward");
  }).slice(0, 4);
}
