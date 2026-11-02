import type { DemandMapView } from "./demand-map";
import { distinctCompanyNames } from "./company-identity";

type Row = Record<string, any>;
export type ChainStage = "material" | "equipment" | "process" | "product" | "application";
export type ChainItem = {
  id: string;
  stage: ChainStage;
  title: string;
  detail: string;
  companies: string[];
  historicalCompanies?: string[];
  dismissedCompanies?: string[];
  sourceUrls: string[];
  routeIds: string[];
  status: "sourced" | "to_verify" | "manual";
};
export type ChainScene = {
  id: string;
  title: string;
  note: string;
  items: ChainItem[];
  columns?: Partial<Record<ChainStage, string>>;
  links?: { source: string; target: string; sourceUrls: string[] }[];
};

const stages: ChainStage[] = ["material", "equipment", "process", "product", "application"];
const unique = (values: string[]) => [...new Set(values.filter(Boolean))];
const urls = (value: unknown) => Array.isArray(value)
  ? unique(value.filter((item): item is string => typeof item === "string" && /^https:\/\//i.test(item))) : [];
const clean = (value: unknown) => String(value || "").trim();
const chainKey = (value: string) => value.normalize("NFKC").toLocaleLowerCase().replace(/[\s·・_／/（）()【】\[\]：:，,。.-]+/g, "");

/** Coalesce repeated nodes inside one scene without erasing their companies or evidence. */
export function coalesceChainScenes(scenes: ChainScene[]): ChainScene[] {
  return scenes.map((scene) => {
    const items: ChainItem[] = [];
    const canonical = new Map<string, string>();
    const ids = new Map<string, string>();
    for (const item of scene.items) {
      // Older portraits used a list of company names as a standalone node.
      if (item.id.endsWith(":unlinked") && item.status !== "manual") continue;
      const key = `${item.stage}:${chainKey(item.title)}`;
      const existingId = canonical.get(key);
      ids.set(item.id, existingId || item.id);
      if (!existingId) { canonical.set(key, item.id); items.push({ ...item,
        companies: distinctCompanyNames(item.companies),
        historicalCompanies: distinctCompanyNames(item.historicalCompanies || []),
      }); continue; }
      const index = items.findIndex((entry) => entry.id === existingId);
      const old = items[index];
      items[index] = { ...old,
        detail: old.detail || item.detail,
        companies: distinctCompanyNames([...old.companies, ...item.companies]),
        historicalCompanies: distinctCompanyNames([...(old.historicalCompanies || []), ...(item.historicalCompanies || [])]),
        sourceUrls: unique([...old.sourceUrls, ...item.sourceUrls]),
        routeIds: unique([...old.routeIds, ...item.routeIds]),
        status: old.status === "manual" ? "manual" : old.status === "sourced" || item.status === "sourced" ? "sourced" : "to_verify",
      };
    }
    const visible = new Set(items.map((item) => item.id));
    const links = scene.links?.reduce<NonNullable<ChainScene["links"]>>((result, link) => {
      const source = ids.get(link.source) || link.source;
      const target = ids.get(link.target) || link.target;
      if (source === target || !visible.has(source) || !visible.has(target)) return result;
      const existing = result.find((entry) => entry.source === source && entry.target === target);
      if (existing) existing.sourceUrls = unique([...existing.sourceUrls, ...link.sourceUrls]);
      else result.push({ source, target, sourceUrls: [...link.sourceUrls] });
      return result;
    }, []);
    return { ...scene, items, ...(links ? { links } : {}) };
  });
}

/** Normalize old manually edited company lists without changing any scene or node. */
export function dedupeChainCompanies(scenes: ChainScene[]): ChainScene[] {
  return scenes.map((scene) => ({ ...scene, items: scene.items.map((item) => ({ ...item,
    companies: distinctCompanyNames(item.companies),
    historicalCompanies: distinctCompanyNames(item.historicalCompanies || []),
  })) }));
}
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
  if (/^物理\s*AI$/i.test(name)) return coalesceChainScenes(buildPhysicalAiScenes(routes, actors));
  if (/^人形机器人$/.test(name)) return coalesceChainScenes(buildHumanoidScenes(actors));
  const scenes = demandMap.paths.map((path, pathIndex): ChainScene => {
    const focus = new Set(path.routeIds || []);
    const isGlass = /玻璃基板|TGV/i.test(name) && path.id === "p-glass";
    const sceneRoutes = routes.filter((route) => focus.has(clean(route.id)) ||
      (isGlass && /玻璃|TGV|成孔|金属化|镀膜|AOI|蚀刻|刻蚀/.test(`${route.name || ""} ${route.application || ""}`)));
    const sceneRouteIds = new Set(sceneRoutes.map((route) => clean(route.id)));
    // Reuse only an explicitly mapped route. Historical placements remain visible
    // as historical; their edges never assert a newly confirmed supplier relation.
    // A sourced actor without a route may still support a named product or
    // segment node, but must not become a company-name-only node.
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
        const groups = new Map<string, Row[]>();
        for (const actor of unplaced) {
          const title = clean(actor.product || actor.segment);
          if (!title || chainKey(title) === chainKey(clean(actor.company))) continue;
          groups.set(title, [...(groups.get(title) || []), actor]);
        }
        for (const [title, rows] of [...groups].slice(0, 3)) {
          items.push({ id: `${path.id}:${stage}:position:${chainKey(title)}`, stage, title,
            detail: "有来源的企业产品或业务环节；与此场景的具体技术路线及上下游关系仍待核验。",
            companies: unique(rows.map((actor) => clean(actor.company))),
            historicalCompanies: unique(rows.filter((actor) => actor.reviewState === "carried_forward").map((actor) => clean(actor.company))),
            sourceUrls: unique(rows.flatMap((actor) => urls(actor.sourceUrls))), routeIds: [], status: "to_verify" });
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
  return coalesceChainScenes(scenes);
}

function buildHumanoidScenes(actors: Row[]): ChainScene[] {
  const matching = (pattern: RegExp) => actors.filter((row) =>
    pattern.test(`${row.segment || ""} ${row.product || ""}`) && urls(row.sourceUrls).length);
  const item = (id: string, stage: ChainStage, title: string, rows: Row[], detail: string, verified = true): ChainItem => ({
    id, stage, title, detail,
    companies: unique(rows.map((row) => clean(row.company))),
    historicalCompanies: unique(rows.filter((row) => row.reviewState === "carried_forward").map((row) => clean(row.company))),
    sourceUrls: unique(rows.flatMap((row) => urls(row.sourceUrls))), routeIds: [],
    status: verified && rows.some((row) => row.reviewState !== "carried_forward") ? "sourced" : "to_verify",
  });
  const drive = matching(/无框电机|谐波减速器|关节模组/);
  const sensing = matching(/灵巧手|力矩传感器|六维力|触觉传感器|IMU/);
  const control = matching(/SRC-5000|具身智能控制器|视觉语义地图/);
  const x1 = matching(/X1-PRO/);
  const g2 = matching(/精灵G2|远征A3/);
  const scenes: ChainScene[] = [{
    id: "humanoid-tasks", title: "整机与真实作业", note: "先按产品组成和任务分类，再挂载有来源的企业。适用场景、产品展示和付费部署分别判断；当前资料未证实图中企业之间的供货关系。",
    columns: { material: "上游 · 材料", equipment: "上游 · 关键组件/制造设备", process: "核心 · 控制与整机集成", product: "中游 · 机器人产品", application: "下游 · 实际作业" },
    items: [
      item("h:material", "material", "永磁与结构材料（待补证）", [], "当前画像没有明确材料品类、供应商和对应机器人产品的来源。", false),
      item("h:drive", "equipment", "电机、减速器与关节模组", drive, "上游驱动与传动组件。企业产品有来源；对应整机客户及供货关系需单独证明。"),
      item("h:sensing", "equipment", "灵巧手与感知组件", sensing, "末端执行器、力/触觉和惯性感知组件；不得当作下游应用。"),
      item("h:control", "equipment", "具身控制器", control, "控制器属于关键组件；是否已集成到具体人形机器人型号须另证。"),
      item("h:motion", "process", "关节驱动与运动控制", drive, "技术类别来自有来源的电机及关节产品；不以公司名代替技术节点。"),
      item("h:perception", "process", "感知与操作控制", [...sensing, ...control], "感知和控制是整机能力；现有资料不足以证明不同企业产品已组成同一系统。"),
      item("h:integration", "process", "整机集成与任务适配", [...x1, ...g2], "整机产品与任务适配须分别核验；精灵 G2 的人形形态尚未在当前来源中确认。"),
      item("h:x1", "product", "X1-PRO 轮式人形机器人", x1, "有产品资料，拣选、搬运及检测属于适用场景；真实部署数量与付费验收待核验。"),
      item("h:g2", "product", "精灵 G2 机器人（形态待核验）", g2, "有工厂质检作业资料，但当前来源未确认该型号属于人形机器人。", false),
      item("h:logistics", "application", "物流拣选、搬运与检测", x1, "产品资料列为适用任务，尚无对应客户验收、连续运行或采购规模证据。", false),
      item("h:factory", "application", "工厂平板质检", g2, "有机器人作业资料；该型号是否属于人形机器人及部署经济性待核验。", false),
    ],
    // Product suitability does not prove deployment, and component compatibility
    // does not prove a supplier relationship. No inferred arrows are drawn.
    links: [],
  }];
  const scene = scenes[0];
  const placed = new Set(scene.items.flatMap((entry) => entry.companies.map((company) => `${company.normalize("NFKC").toLocaleLowerCase()}:${entry.stage}`)));
  const additional = new Map<string, Row[]>();
  for (const actor of actors) {
    const company = clean(actor.company);
    if (!company || !urls(actor.sourceUrls).length) continue;
    additional.set(company, [...(additional.get(company) || []), actor]);
  }
  const position = (actor: Row): ChainStage => {
    const description = `${actor.segment || ""} ${actor.role || ""} ${actor.product || ""}`;
    const segment = `${actor.segment || ""} ${actor.role || ""}`;
    if (/材料|永磁|骨骼/.test(segment)) return "material";
    if (/仓库|仓储|物流|工厂|作业|试点|应用方|运营方/.test(segment) && !/提供方|开发商|软件商/.test(segment)) return "application";
    if (/基础设施|使能方|参考平台/.test(segment)) return "process";
    if (/电机|减速器|传感器|灵巧手|芯片|Jetson|控制器|硬件组件/.test(description)) return "equipment";
    if (/模型|软件|仿真|算法|训练|Isaac|GR00T|安全系统/.test(description) && !/整机方案|人形机器人整机/.test(segment)) return "process";
    if (/整机|机器人产品|机器人制造/.test(segment)) return "product";
    return actorStages(actor)[0] || "process";
  };
  for (const [company, rows] of additional) {
    const byStage = new Map<ChainStage, Row[]>();
    for (const row of rows) {
      const stage = position(row);
      if (placed.has(`${company.normalize("NFKC").toLocaleLowerCase()}:${stage}`)) continue;
      byStage.set(stage, [...(byStage.get(stage) || []), row]);
    }
    for (const [stage, group] of byStage) {
      const first = group.find((row) => row.reviewState !== "carried_forward") || group[0];
      const title = /参考平台|基础设施/.test(clean(first.role)) && /整机方案/.test(clean(first.segment)) ? "机器人开发与参考平台" :
        clean(first.segment) || ({ material: "材料参与", equipment: "关键组件与设备", process: "模型、软件与系统技术", product: "机器人产品", application: "真实作业与应用验证" } as Record<ChainStage, string>)[stage];
      scene.items.push({ id: `h:additional:${stage}:${scene.items.length}`, stage, title: title === company ? `${title}的产业位置` : title,
        detail: `${unique(group.map((row) => clean(row.product || row.role))).slice(0, 3).join("；") || "具体产品与角色见来源"}。该节点仅表示该企业有此环节资料，不表示与图中其他企业存在供货关系。`,
        companies: [company], historicalCompanies: group.every((row) => row.reviewState === "carried_forward") ? [company] : [],
        sourceUrls: unique(group.flatMap((row) => urls(row.sourceUrls))), routeIds: unique(group.flatMap((row) => Array.isArray(row.routeIds) ? row.routeIds.map(clean) : [])),
        status: group.some((row) => row.reviewState !== "carried_forward") ? "sourced" : "to_verify" });
    }
  }
  return scenes;
}

function buildPhysicalAiScenes(routes: Row[], actors: Row[]): ChainScene[] {
  const actor = (pattern: RegExp) => actors.find((row) => pattern.test(`${row.company || ""} ${row.claim || ""} ${row.application || ""}`) && urls(row.sourceUrls).length);
  const route = (pattern: RegExp) => routes.find((row) => pattern.test(clean(row.name)) && urls(row.sourceUrls).length);
  const node = (id: string, stage: ChainStage, title: string, source?: Row, detail?: string): ChainItem => ({
    id, stage, title, detail: detail || clean(source?.claim || source?.description || "环节作用和实际采用关系待核验"),
    companies: source?.company ? [clean(source.company)] : [],
    sourceUrls: urls(source?.sourceUrls), routeIds: [],
    status: source && source.reviewState !== "carried_forward" && urls(source.sourceUrls).length ? "sourced" : "to_verify",
  });
  const nvidiaData = actor(/英伟达.*Cosmos|NVIDIA.*Cosmos|Cosmos.*模型|Cosmos.*数据/);
  const nvidiaSim = actor(/英伟达.*Isaac Sim|NVIDIA.*Isaac Sim|Isaac Sim|Omniverse/);
  const google = actor(/Google DeepMind.*Gemini Robotics|Gemini Robotics 2/);
  const softbank = actor(/软银.*线束|线束/);
  const abb = actor(/ABB.*RobotStudio|RobotStudio/);
  const kuka = actor(/库卡.*KUKA AMP|KUKA AMP/);
  const neura = actor(/NEURA.*4NE1|4NE1/);
  const foundation = route(/机器人基础模型/);
  const vla = route(/视觉语言动作|VLA/);
  const magnet = route(/磁体/);
  const scenes: ChainScene[] = [
    { id: "physical-model", title: "模型与软件 → 真实任务", note: "模型类型是互补维度，不把基础模型、VLA 和世界模型当作互斥路线。演示不等于规模化部署。",
      columns: { material: "输入 · 操作与训练数据", equipment: "支撑 · 训练算力", process: "核心 · 模型架构", product: "输出 · 动作与控制", application: "验证 · 真实任务" },
      items: [
        node("model:data", "material", "操作与合成训练数据", nvidiaData),
        node("model:compute", "equipment", "模型训练与推理算力", undefined, "现有画像尚未把具体算力产品与本场景的训练流程逐一对应。"),
        node("model:foundation", "process", "机器人基础模型", foundation),
        node("model:vla", "process", "视觉—语言—动作模型（VLA）", vla),
        node("model:action", "product", "Gemini Robotics 2 动作模型", google),
        node("model:task", "application", "机器人抓取与放置演示", google, "有机器人抓取与放置演示来源，客户采购和生产线部署待验证。"),
      ], links: google?.reviewState !== "carried_forward" && google ? [{ source: "model:action", target: "model:task", sourceUrls: urls(google.sourceUrls) }] : [] },
    { id: "physical-hardware", title: "机器人硬件 → 工业任务", note: "整机是产品，汽车工厂和物流作业才是应用；磁材与具体机器人产品的供应关系尚未建立。",
      columns: { material: "输入 · 零部件材料", equipment: "支撑 · 执行与感知", process: "核心 · 整机集成", product: "输出 · 机器人产品", application: "验证 · 工业任务" },
      items: [
        { ...node("hardware:magnet", "material", "磁性材料（用途待核验）", magnet), status: "to_verify" },
        node("hardware:actuator", "equipment", "执行器与传感器", undefined, "当前画像缺少具体部件、供应商及其应用证据。"),
        node("hardware:integration", "process", "机器人整机与系统集成", undefined),
        node("hardware:robot", "product", "4NE1 人形机器人", neura),
        node("hardware:factory", "application", "汽车工厂机器人调度", kuka),
      ], links: [] },
    { id: "physical-simulation", title: "仿真与数据 → 部署验证", note: "仿真平台和数据工具是支撑设施，不将其当作下游应用。仅画已有来源明确描述的集成或任务验证关系。",
      columns: { material: "输入 · 真实与合成数据", equipment: "平台 · 仿真工具", process: "核心 · 训练与评估", product: "输出 · 开发工具", application: "验证 · 真实任务" },
      items: [
        node("simulation:data", "material", "物理AI训练数据工具", nvidiaData),
        node("simulation:platform", "equipment", "Isaac Sim / Omniverse 仿真平台", nvidiaSim),
        node("simulation:evaluation", "process", "仿真评估与 Sim-to-Real", softbank),
        node("simulation:robotstudio", "product", "RobotStudio 仿真集成", abb),
        node("simulation:softbank", "product", "机器人开发与部署工具", softbank),
        node("simulation:task", "application", "线束处理任务演示", softbank, "线束处理演示有来源；工业规模部署、客户采购待核验。"),
      ], links: [
        ...(abb && nvidiaSim && abb.reviewState !== "carried_forward" && nvidiaSim.reviewState !== "carried_forward" ? [{ source: "simulation:platform", target: "simulation:robotstudio", sourceUrls: urls(abb.sourceUrls) }] : []),
        ...(softbank && softbank.reviewState !== "carried_forward" ? [{ source: "simulation:softbank", target: "simulation:task", sourceUrls: urls(softbank.sourceUrls) }] : []),
      ] },
  ];
  return scenes;
}
