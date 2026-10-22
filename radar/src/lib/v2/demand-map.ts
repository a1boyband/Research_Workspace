type Row = Record<string, any>;

export type DemandMapNode = {
  id: string;
  title: string;
  detail: string;
  sourceUrls: string[];
  note?: string;
  status?: "sourced" | "to_verify";
  routeIds?: string[];
};

export type DemandMapView = {
  demand: DemandMapNode;
  bottlenecks: DemandMapNode[];
  paths: DemandMapNode[];
  details: { title: string; routes: Row[] }[];
  rawRouteCount: number;
};

const urlsOf = (rows: Row[]) => [...new Set(rows.flatMap((row) =>
  Array.isArray(row?.sourceUrls) ? row.sourceUrls.filter((url: unknown) => typeof url === "string") : []))];
const words = (row: Row) => `${row.name || ""} ${row.description || ""} ${row.application || ""}`;
const routeCategory = (row: Row) => {
  const categories = ["方案级路径", "替代或竞争方案", "材料与组件", "制造加工工艺", "设备与检测", "下游应用"];
  if (categories.includes(String(row.category || ""))) return String(row.category);
  const value = words(row);
  if (/设备|检测|AOI/i.test(value) && !/架构/.test(String(row.name || ""))) return "设备与检测";
  if (/工艺|加工|成孔|蚀刻|刻蚀|金属化|电镀/i.test(String(row.name || ""))) return "制造加工工艺";
  if (/临时支撑|应用/.test(String(row.name || ""))) return "下游应用";
  if (/材料|玻璃陶瓷|薄膜/i.test(String(row.name || "")) && !/架构/.test(String(row.name || ""))) return "材料与组件";
  if (/芯板|中介层|基板|封装架构|CPO|光互连/i.test(String(row.name || ""))) return "方案级路径";
  return "待分类资料";
};

/** A presentation-only summary. It never changes the researched portrait or its citations. */
export function buildDemandMapView(name: string, portrait: Row, evidence: Row[] = []): DemandMapView {
  const rawRoutes: Row[] = Array.isArray(portrait.routes) ? portrait.routes : [];
  const rawBottlenecks: Row[] = Array.isArray(portrait.bottlenecks) ? portrait.bottlenecks : [];
  const details = ["方案级路径", "替代或竞争方案", "材料与组件", "制造加工工艺", "设备与检测", "下游应用", "待分类资料"]
    .map((title) => ({ title, routes: rawRoutes.filter((route) => routeCategory(route) === title) }))
    .filter((group) => group.routes.length);
  const driver = portrait.driver || {};
  const driverText = String(driver.text || "");
  const demand: DemandMapNode = {
    id: "driver", title: driverText.split(/[。；]/)[0] || "下游系统需求待核验",
    detail: driverText || "需求证据待补充", sourceUrls: driver.sourceUrls || [],
  };

  if (/^物理\s*AI$/i.test(name)) {
    const actors: Row[] = Array.isArray(portrait.actors) ? portrait.actors : [];
    const findActor = (pattern: RegExp) => actors.find((actor) => pattern.test(`${actor.company || ""} ${actor.claim || ""} ${actor.application || ""}`) && urlsOf([actor]).length);
    const softbank = findActor(/软银.*线束|线束.*软银|线束/);
    const abb = findActor(/ABB.*服装|服装.*ABB|Fashion Inductor|服装物流/);
    const kuka = findActor(/库卡.*汽车|KUKA.*汽车|汽车工厂/);
    const scene = (id: string, title: string, actor: Row | undefined, note: string): DemandMapNode => ({
      id, title, detail: actor ? String(actor.claim || actor.application || note) : note,
      sourceUrls: actor ? urlsOf([actor]) : [], note: actor ? "有项目资料，规模化采用待核验" : "场景待补证",
      status: actor && actor.reviewState !== "carried_forward" ? "sourced" : "to_verify", routeIds: [],
    });
    return {
      demand: { ...demand, title: "机器人从仿真训练走向真实工业任务", note: "任务需求与规模化采用需分别验证" },
      bottlenecks: [
        { id: "b-sim", title: "仿真到现实的性能差距", detail: String(rawBottlenecks.find((row) => /仿真|现实|Sim.to.Real/i.test(String(row.name)))?.impact || "真实环境中的可靠性和迁移效果待验证"), sourceUrls: urlsOf(rawBottlenecks.filter((row) => /仿真|现实|Sim.to.Real/i.test(String(row.name)))), note: "迁移精度与真实任务成功率" },
        { id: "b-manipulation", title: "柔性操作与接触控制", detail: "线束等非刚性物体的抓取、定位和装配，需要在真实任务中验证成功率与稳定性。", sourceUrls: softbank ? urlsOf([softbank]) : [], note: "线束、抓取与精细装配", status: softbank ? "sourced" : "to_verify" },
        { id: "b-hardware", title: "机器人硬件可靠性", detail: "当前资料提到灵巧手良率，但缺少同口径的量化测试；不可据此推断整个产业的良率水平。", sourceUrls: urlsOf(rawBottlenecks.filter((row) => /灵巧手|良率/.test(String(row.name)))), note: "灵巧手良率尚待量化", status: "to_verify" },
      ],
      paths: [
        scene("p-assembly", "线束处理与工业装配", softbank, "真实装配任务的采用和规模待核验"),
        scene("p-logistics", "物流拣选与分拣", abb, "物流拣选任务的实际效果待核验"),
        scene("p-factory", "汽车工厂机器人调度", kuka, "工厂部署与物理AI模型采用关系待核验"),
      ],
      details, rawRouteCount: rawRoutes.length,
    };
  }

  if (/^人形机器人$/.test(name)) {
    const humanoidCategory = (route: Row) => {
      const title = String(route.name || "");
      if (/传统工业机器人|固定机械臂|AMR|传统自动化/.test(title)) return "替代或竞争方案";
      if (/VLA|模型|控制|平台化/.test(title)) return "模型与控制能力";
      if (/电机|减速器|丝杠|执行机构|传感器|灵巧手|组件/.test(title)) return "关键组件";
      if (/人形机器人|整机/.test(title)) return "产品形态";
      return routeCategory(route);
    };
    const humanoidDetails = ["产品形态", "替代或竞争方案", "模型与控制能力", "关键组件", "材料与组件", "制造加工工艺", "设备与检测", "下游应用", "待分类资料"]
      .map((title) => ({ title, routes: rawRoutes.filter((route) => humanoidCategory(route) === title) }))
      .filter((group) => group.routes.length);
    const actors: Row[] = Array.isArray(portrait.actors) ? portrait.actors : [];
    const matching = (pattern: RegExp) => actors.filter((actor) =>
      pattern.test(`${actor.company || ""} ${actor.product || ""} ${actor.application || ""} ${actor.claim || ""}`) && urlsOf([actor]).length);
    const logistics = matching(/X1-PRO|拣选|分拣|搬运/);
    const factory = matching(/精灵G2|质检工段/);
    const bottleneck = (id: string, title: string, pattern: RegExp, note: string): DemandMapNode => {
      const rows = rawBottlenecks.filter((row) => pattern.test(`${row.name || ""} ${row.impact || ""}`));
      return { id, title, detail: rows.map((row) => String(row.impact || "")).filter(Boolean).join("；") || note,
        sourceUrls: urlsOf(rows), note, status: rows.length ? "sourced" : "to_verify" };
    };
    return {
      demand: { ...demand, title: "物流与制造中的柔性作业自动化", note: "有潜在需求；实际采购规模待核验" },
      bottlenecks: [
        bottleneck("h-accuracy", "任务速度与操作精度", /速度|精度/, "需核查成功率和每小时有效处理量"),
        bottleneck("h-adaptation", "变化环境中的适应与校准", /适应|校准|多用途|通用性/, "需核查异常处理和人工接管率"),
        bottleneck("h-economics", "连续运行与部署经济性", /成本|效益|可靠|稳定/, "需核查故障率、单件成本和付费部署"),
      ],
      paths: [
        { id: "h-logistics", title: "物流拣选与搬运", detail: "已有机器人产品与适用场景资料；真实客户验收、连续运行和部署数量尚未证实。", sourceUrls: urlsOf(logistics), note: "产品适用 ≠ 付费部署", status: logistics.length ? "sourced" : "to_verify", routeIds: [] },
        { id: "h-factory", title: "工厂质检与柔性操作", detail: "已有机器人在质检工段作业资料；该产品是否为人形机器人、任务经济性仍待核验。", sourceUrls: urlsOf(factory), note: "机器人形态待核验", status: "to_verify", routeIds: [] },
      ],
      details: humanoidDetails, rawRouteCount: rawRoutes.length,
    };
  }

  // Glass substrate research currently contains both solution architectures and their
  // manufacturing steps. Keep every source in details, but show the two industry
  // scenarios as a small decision map. The optical scenario remains explicitly unverified.
  if (/玻璃基板|TGV/i.test(name) && rawRoutes.length) {
    const glassRoutes = rawRoutes.filter((route) => /玻璃芯|玻璃中介层/.test(String(route.name || "")));
    const opticalClues = evidence.filter((item) => /CPO|光互连/i.test(`${item.title || ""} ${item.claim || ""}`));
    return {
      demand: { ...demand, title: "AI算力系统复杂度持续增长", note: "研究摘要；点击查看原始需求与来源" },
      bottlenecks: [
        { id: "b-packaging", title: "先进封装工程瓶颈", detail: rawBottlenecks.map((item) => `${item.name}：${item.impact}`).join("；") || "封装工程约束待核验", sourceUrls: urlsOf(rawBottlenecks), note: "芯片集成、互连与封装可靠性" },
        { id: "b-optical", title: "集群高速互连瓶颈", detail: "带宽密度、功耗与信号完整性的具体约束仍需在本产业画像中补充直接证据。", sourceUrls: [], note: "带宽、功耗、信号完整性待补证", status: "to_verify" },
      ],
      paths: [
        ...(glassRoutes.length ? [{ id: "p-glass", title: "Glass Core / TGV / 玻璃中介层", detail: "先进封装候选场景。具体材料、成孔、金属化与检测工艺见下方完整资料。", sourceUrls: urlsOf(glassRoutes), note: glassRoutes.every((route) => route.reviewState === "carried_forward") ? "历史来源·本轮未复核" : "先进封装场景", status: glassRoutes.every((route) => route.reviewState === "carried_forward") ? "to_verify" as const : "sourced" as const, routeIds: glassRoutes.map((route) => String(route.id)) }] : []),
        { id: "p-optical", title: "CPO / 高速光互连", detail: "高速互连重点研究场景；现有画像尚未建立其与玻璃基板/TGV的直接采用关系，也不将两者视为互斥方案。", sourceUrls: [], note: opticalClues.length ? "有关联资料，采用关系待核验" : "研究场景，证据待补", status: "to_verify", routeIds: [] },
      ],
      details, rawRouteCount: rawRoutes.length,
    };
  }

  const bottlenecks = rawBottlenecks.slice(0, 3).map((item, index) => ({
    id: `b-${index}`, title: String(item.name || "工程瓶颈"), detail: String(item.impact || "待核验"), sourceUrls: item.sourceUrls || [],
  }));
  const paths = [...(details.find((group) => group.title === "方案级路径")?.routes || []),
    ...(details.find((group) => group.title === "替代或竞争方案")?.routes || [])]
    .slice(0, 3).map((route) => ({
      id: `p-${route.id}`, title: String(route.name), detail: String(route.description || "待核验"),
      sourceUrls: route.sourceUrls || [], note: route.reviewState === "carried_forward" ? "历史来源·本轮未复核" : String(route.application || "应用待核验"),
      status: route.reviewState === "carried_forward" ? "to_verify" as const : "sourced" as const, routeIds: [String(route.id)],
    }));
  return { demand, bottlenecks, paths, details, rawRouteCount: rawRoutes.length };
}
