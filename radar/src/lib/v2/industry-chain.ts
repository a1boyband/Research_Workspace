import type { DemandMapView } from "./demand-map";

type Row = Record<string, any>;
export type ChainStage = "material" | "equipment" | "process" | "product" | "application";
export type ChainItem = {
  id: string;
  stage: ChainStage;
  title: string;
  detail: string;
  companies: string[];
  historicalCompanies?: string[];
  sourceUrls: string[];
  routeIds: string[];
  status: "sourced" | "to_verify";
};
export type ChainScene = {
  id: string;
  title: string;
  note: string;
  items: ChainItem[];
};

const stages: ChainStage[] = ["material", "equipment", "process", "product", "application"];
const unique = (values: string[]) => [...new Set(values.filter(Boolean))];
const urls = (value: unknown) => Array.isArray(value)
  ? unique(value.filter((item): item is string => typeof item === "string" && /^https:\/\//i.test(item))) : [];
const clean = (value: unknown) => String(value || "").trim();
const routeStage = (route: Row): ChainStage | null => {
  const category = clean(route.category);
  const title = clean(route.name);
  if (/玻璃芯基板|玻璃中介层/.test(title)) return "product";
  if (category === "材料与组件" || /材料|玻璃陶瓷/.test(title) && !/设备|工艺/.test(title)) return "material";
  if (category === "设备与检测" || /设备|AOI|检测/.test(title)) return "equipment";
  if (category === "制造加工工艺" || /工艺|加工|成孔|蚀刻|刻蚀|金属化|电镀/.test(title)) return "process";
  if (category === "方案级路径" || /芯基板|中介层|封装架构/.test(title)) return "product";
  if (category === "下游应用") return "application";
  return null;
};
export const actorStages = (actor: Row): ChainStage[] => {
  const explicit = Array.isArray(actor.chainStages) ? actor.chainStages.filter((value: unknown): value is ChainStage => stages.includes(value as ChainStage)) : [];
  if (explicit.length) return unique(explicit) as ChainStage[];
  const description = `${actor.segment || ""} ${actor.role || ""}`;
  const result: ChainStage[] = [];
  if (/原材料|电子级玻璃|玻璃晶圆|载板玻璃|玻璃芯板|高纯石英|玻璃材料|玻璃基材|金属化材料|化学品|药液/.test(description)) result.push("material");
  if (/设备|检测|AOI/.test(description)) result.push("equipment");
  if (/成孔|金属化|镀膜|加工|蚀刻|刻蚀|电镀|工艺/.test(description)) result.push("process");
  if (/基板|中介层|封装架构|产品|器件|载板/.test(description) && !result.includes("equipment")) result.push("product");
  return result;
};

/** Presentation data only. A diagram edge must not turn a conceptual sequence into a supplier claim. */
export function buildIndustryChainScenes(name: string, portrait: Row, demandMap: DemandMapView): ChainScene[] {
  const routes: Row[] = Array.isArray(portrait.routes) ? portrait.routes : [];
  const actors: Row[] = Array.isArray(portrait.actors) ? portrait.actors : [];
  const scenes = demandMap.paths.map((path, pathIndex): ChainScene => {
    const focus = new Set(path.routeIds || []);
    const isGlass = /玻璃基板|TGV/i.test(name) && path.id === "p-glass";
    const sceneRoutes = routes.filter((route) => focus.has(clean(route.id)) ||
      (isGlass && /玻璃|TGV|成孔|金属化|镀膜|AOI|蚀刻|刻蚀/.test(`${route.name || ""} ${route.application || ""}`)));
    const sceneRouteIds = new Set(sceneRoutes.map((route) => clean(route.id)));
    // Reuse only an explicitly mapped route. Historical placements remain visible
    // as historical; their edges never assert a newly confirmed supplier relation.
    // An actor may have a sourced historical placement but no route ID after
    // a later portrait changes its route taxonomy. Keep it in the first scene
    // as an unlinked participant, never as a confirmed route relationship.
    const sceneActors = actors.filter((actor) => {
      if (Array.isArray(actor.routeIds) && actor.routeIds.some((id: unknown) => sceneRouteIds.has(clean(id)))) return true;
      return pathIndex === 0 && urls(actor.sourceUrls).length > 0 &&
        (!Array.isArray(actor.routeIds) || actor.routeIds.length === 0);
    });
    const items: ChainItem[] = [];
    for (const stage of stages) {
      for (const route of sceneRoutes.filter((row) => routeStage(row) === stage).slice(0, ["material", "equipment", "process"].includes(stage) ? 2 : 3)) {
        const linked = sceneActors.filter((actor) => actorStages(actor).includes(stage) &&
          Array.isArray(actor.routeIds) && actor.routeIds.includes(route.id));
        items.push({ id: `${path.id}:${stage}:${route.id}`, stage, title: clean(route.name),
          detail: `${route.reviewState === "carried_forward" ? "历史路线来源，本轮未复核。" : ""}${clean(route.description || route.application || "对应业务尚待核验")}`,
          companies: unique(linked.map((actor) => clean(actor.company))), sourceUrls: urls(route.sourceUrls),
          historicalCompanies: unique(linked.filter((actor) => actor.reviewState === "carried_forward").map((actor) => clean(actor.company))),
          routeIds: [clean(route.id)], status: route.reviewState !== "carried_forward" && urls(route.sourceUrls).length ? "sourced" : "to_verify" });
      }
      if (stage === "equipment" || stage === "material" || stage === "process") {
        const placed = new Set(items.filter((item) => item.stage === stage).flatMap((item) => item.companies));
        const unplaced = sceneActors.filter((row) => actorStages(row).includes(stage) && !placed.has(clean(row.company)));
        if (unplaced.length) {
          const companies = unique(unplaced.map((actor) => clean(actor.company)));
          items.push({ id: `${path.id}:${stage}:unlinked`, stage,
            title: companies.length <= 2 ? companies.join(" / ") : `${companies.slice(0, 2).join(" / ")} 等 ${companies.length} 家`,
            detail: "这些企业有产业参与资料，但当前未能逐一关联到此场景的具体技术路线；请查看各自来源后再判断上下游关系。",
            companies, historicalCompanies: unique(unplaced.filter((actor) => actor.reviewState === "carried_forward").map((actor) => clean(actor.company))),
            sourceUrls: unique(unplaced.flatMap((actor) => urls(actor.sourceUrls))), routeIds: [], status: "to_verify" });
        }
      }
    }
    // The scene is a research hypothesis until a sourced company position ties a
    // product/route to the downstream application. Do not fill missing tiers from the reference mockup.
    const applications = unique(sceneActors.map((actor) => clean(actor.application))).filter((value) => value.length <= 75).slice(0, 2);
    for (const [index, application] of applications.entries()) {
      const linked = sceneActors.filter((actor) => clean(actor.application) === application);
      items.push({ id: `${path.id}:application:${index}`, stage: "application", title: application,
        detail: linked.map((actor) => clean(actor.claim)).filter(Boolean).join("；") || "应用关系待进一步核验",
        companies: unique(linked.map((actor) => clean(actor.company))), sourceUrls: unique(linked.flatMap((actor) => urls(actor.sourceUrls))),
        historicalCompanies: unique(linked.filter((actor) => actor.reviewState === "carried_forward").map((actor) => clean(actor.company))),
        routeIds: unique(linked.flatMap((actor) => Array.isArray(actor.routeIds) ? actor.routeIds.map(clean) : [])),
        status: linked.some((actor) => actor.reviewState !== "carried_forward" && urls(actor.sourceUrls).length) ? "sourced" : "to_verify" });
    }
    if (!items.some((item) => item.stage === "application")) items.push({
      id: `${path.id}:application:hypothesis`, stage: "application", title: path.title,
      detail: path.detail, companies: [], sourceUrls: path.sourceUrls, routeIds: path.routeIds || [],
      status: path.status || "to_verify",
    });
    return { id: path.id, title: path.title, note: path.status === "to_verify" ? "该场景与本产业的直接采用关系待核验" : "包含本轮与历史画像中有来源的参与者", items };
  });
  if (/玻璃基板|TGV/i.test(name)) {
    const pending = (sceneId: string, stage: ChainStage, title: string): ChainItem => ({
      id: `${sceneId}:${stage}:hypothesis`, stage, title,
      detail: "来自场景研究示意，当前画像尚无证明本环节与该落地场景直接相连的来源。",
      companies: [], sourceUrls: [], routeIds: [], status: "to_verify",
    });
    const optical = scenes.find((scene) => scene.id === "p-optical");
    if (optical && optical.items.every((item) => item.status === "to_verify")) {
      optical.items.unshift(
        pending(optical.id, "material", "电子级玻璃"),
        pending(optical.id, "equipment", "高精度成孔设备"),
        pending(optical.id, "process", "高精度 TGV 加工"),
        pending(optical.id, "product", "小尺寸 TGV 器件"),
      );
      optical.note = "CPO 场景链条取自研究示意；尚未证实玻璃基板/TGV被直接采用，所有中间环节均待核验";
    }
    scenes.push({ id: "p-rf-mems", title: "射频 / MEMS 器件（研究场景）",
      note: "该场景取自研究示意，当前产业画像缺少直接采用及企业角色证据",
      items: [
        pending("p-rf-mems", "material", "电子级玻璃"),
        pending("p-rf-mems", "equipment", "玻璃精密加工设备"),
        pending("p-rf-mems", "process", "高精度 TGV 加工"),
        pending("p-rf-mems", "product", "小尺寸 TGV 器件"),
        pending("p-rf-mems", "application", "射频 / MEMS 器件"),
      ] });
  }
  return scenes;
}
