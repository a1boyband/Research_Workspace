export type ProductActor = {
  company?: string;
  segment?: string;
  product?: string;
  application?: string;
  claim?: string;
  stage?: string | null;
  stageLocked?: boolean;
  sourceUrls?: string[];
  reviewState?: string;
};

export type ProductDirection = { name: string; actors: ProductActor[] };

type DatedSource = { url?: string | null; disclosed_at?: string | null; published_at?: string | null };

function sourceUrlKey(value: string) {
  try {
    const url = new URL(value);
    return `${url.hostname.toLowerCase().replace(/^www\./, "")}${url.pathname.replace(/\/$/, "")}${url.search}`;
  } catch { return value.trim(); }
}

function validSourceDate(value?: string | null) {
  const date = String(value || "").slice(0, 10);
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === date ? date : null;
}

/** Publication dates from the information library, never ingestion timestamps. */
export function timelineSourceDates(sources: DatedSource[]) {
  const dates = new Map<string, string>();
  for (const source of sources) {
    if (!source.url) continue;
    const date = validSourceDate(source.published_at) || validSourceDate(source.disclosed_at);
    if (!date) continue;
    const key = sourceUrlKey(source.url);
    if (!dates.has(key) || date < dates.get(key)!) dates.set(key, date);
  }
  return dates;
}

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

export function sourcePublishedDate(urls?: string[], dates?: Map<string, string>): string | null {
  for (const url of urls || []) {
    const known = dates?.get(sourceUrlKey(url));
    if (known) return known;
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
  if (actor.stageLocked) return null;
  const claim = String(actor.claim || "");
  if (/小批量(?:交付|供货|生产)|批量(?:交付|生产(?:和)?商用)/.test(claim) &&
    !/部分产品|部分品类|若干产品/.test(claim)) return { letter: "G", inferred: true };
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

export function productTimeline(actors: ProductActor[], dates?: Map<string, string>): ProductActor[] {
  const seen = new Set<string>();
  return [...actors].filter((actor) => {
    const key = `${actor.product || ""}|${actor.claim || ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => {
    const date = (sourcePublishedDate(b.sourceUrls, dates) || "").localeCompare(sourcePublishedDate(a.sourceUrls, dates) || "");
    return date || Number(a.reviewState === "carried_forward") - Number(b.reviewState === "carried_forward");
  }).slice(0, 4);
}

export type ProductNextGate = { target: string | null; checks: string[]; focus: string };

export function nextProductGate(name: string, currentStage: string | null): ProductNextGate {
  const isCpo = /CPO|光模块|共封装光学/i.test(name);
  const isAdvanced = /先进封装|芯片封装|Chiplet|高性能计算/i.test(name);
  const isDisplay = /显示|灯板|Micro\s*LED|Mini\s*LED/i.test(name);
  const isTgv = /TGV|玻璃基线路板|GCP/i.test(name);
  const productCheck = isCpo ? "目标光模块或 CPO 系统的客户认证与可靠性结果" :
    isAdvanced ? "明确芯片封装应用的互连、良率与可靠性测试结果" :
    isDisplay ? "终端显示产品的批次良率、可靠性与交付记录" :
    isTgv ? "TGV 通孔与多层线路的批次良率、可靠性数据" :
    `${name}在目标应用中的测试与客户验证结果`;
  if (!currentStage || !/^[A-K]$/.test(currentStage)) return {
    target: null,
    checks: [`公司明确披露${name}的具体产品及应用边界`, productCheck, "取得可追溯的送样、订单或交付进展"],
    focus: "先确认产品身份与目前进展，再判定 A–K 阶段",
  };
  const target = currentStage === "K" ? null : String.fromCharCode(currentStage.charCodeAt(0) + 1);
  if (currentStage === "E") return {
    target,
    checks: [productCheck, `${name}取得首批商业订单或出货证据`, "订单或交付须明确对应此产品方向"],
    focus: `${name}的客户认证结果与首批商业交付`,
  };
  if (currentStage === "G") return {
    target,
    checks: [`${name}获得第二家及以上独立客户的导入证据`, productCheck, "多客户交付具有可追溯的批次或收入记录"],
    focus: `${name}能否从小批量交付走向多客户导入`,
  };
  if (currentStage === "F") return {
    target,
    checks: [productCheck, `${name}形成重复批次生产与交付`, "公开资料能区分试样、首单与稳定小批量"],
    focus: `${name}的重复交付与良率稳定性`,
  };
  if (currentStage === "K") return { target: null, checks: [], focus: "继续跟踪产品竞争力与市场变化" };
  const checksByStage: Record<string, string[]> = {
    A: [`${name}的关键原理获得可重复的实验结果`, productCheck],
    B: [`${name}形成可检验的工程样机或工艺样件`, productCheck],
    C: [`${name}的样机获得关键产业链参与者测试或联合开发`, productCheck],
    D: [`${name}启动明确的客户送样或认证`, productCheck],
    H: [`${name}的产能、良率与单位成本支持大规模量产`, "多客户持续订单和规模交付可核实"],
    I: [`${name}在目标市场的销量与渗透率持续增长`, "量产经济性和跨客户采用可核实"],
    J: [`${name}在目标市场形成稳定渗透与持续需求`, "竞争格局和长期盈利能力可核实"],
  };
  return { target, checks: checksByStage[currentStage] || [productCheck], focus: checksByStage[currentStage]?.[0] || productCheck };
}
