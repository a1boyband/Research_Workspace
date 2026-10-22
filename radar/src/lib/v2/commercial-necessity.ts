type Row = Record<string, any>;
export type NecessityState = "supported" | "partial" | "missing" | "negative";
export type NecessityDimension = {
  id: string;
  title: string;
  question: string;
  state: NecessityState;
  explanation: string;
  sourceUrls: string[];
};
export type NecessityView = {
  verdict: "商业逻辑成立" | "商业逻辑验证中" | "商业逻辑被削弱/证伪";
  badge: string;
  explanation: string;
  missingGates: string[];
  dimensions: NecessityDimension[];
};

const urls = (row: Row | null | undefined) => Array.isArray(row?.sourceUrls)
  ? row.sourceUrls.filter((url: unknown): url is string => typeof url === "string" && /^https:\/\//i.test(url)) : [];
const mergeUrls = (rows: Row[]) => [...new Set(rows.flatMap(urls))];

/** Evidence-state diagnosis. It deliberately does not calculate an uncalibrated 0–100 score. */
export function buildCommercialNecessity(portrait: Row, leaders: Row[], name = ""): NecessityView {
  const physicalAi = /^物理\s*AI$/i.test(name);
  const humanoid = /^人形机器人$/.test(name);
  const taskDeployment = physicalAi || humanoid;
  const bottlenecks: Row[] = Array.isArray(portrait.bottlenecks) ? portrait.bottlenecks : [];
  const routes: Row[] = Array.isArray(portrait.routes) ? portrait.routes : [];
  const actors: Row[] = Array.isArray(portrait.actors) ? portrait.actors : [];
  const driver = portrait.driver as Row | null | undefined;
  const sourcedBottlenecks = bottlenecks.filter((row) => urls(row).length);
  const sourcedRoutes = routes.filter((row) => urls(row).length);
  const sourcedLeaders = leaders.filter((row) => urls(row).length);
  const sourcedActors = actors.filter((row) => row.reviewState !== "carried_forward" && urls(row).length);
  const distinctActorNames = new Set(sourcedActors.map((row) => String(row.company || "").trim()).filter(Boolean));
  // Future research may provide explicitly measured economics. Generic path text or an
  // announced pilot is not evidence that mass production is profitable.
  const economics = portrait.commercialNecessity?.economics as Row | undefined;
  const economicsSupported = Boolean((taskDeployment ? economics?.taskSuccessEvidence && economics?.deploymentCostEvidence : economics?.yieldEvidence && economics?.costEvidence) && economics?.buyerEvidence && urls(economics).length);
  const comparison = portrait.commercialNecessity?.comparison as Row | undefined;
  const comparedRoutes = sourcedRoutes.filter((row) => row.comparison?.sourceUrls?.length && row.comparison?.conclusion);
  const comparisonSupported = Boolean(comparison?.conclusion && comparison?.metric && urls(comparison).length) || comparedRoutes.length > 0;
  const verifiedDisconfirmation = portrait.commercialNecessity?.verifiedDisconfirmation as Row | undefined;
  const negative = Boolean(verifiedDisconfirmation?.confirmed === true && urls(verifiedDisconfirmation).length);

  const dimensions: NecessityDimension[] = [
    { id: "demand", title: "下游瓶颈真实性", question: "谁真的遇到了瓶颈？",
      state: urls(driver).length && sourcedBottlenecks.length ? "supported" : urls(driver).length || sourcedBottlenecks.length ? "partial" : "missing",
      explanation: sourcedBottlenecks.length ? `已有 ${sourcedBottlenecks.length} 项带来源的工程约束；仍需区分目标应用。` : "缺少下游需求与工程瓶颈的对应来源。",
      sourceUrls: [...new Set([...urls(driver), ...mergeUrls(sourcedBottlenecks)])] },
    { id: "urgency", title: "问题紧迫性", question: "不解决会损失什么？",
      state: sourcedBottlenecks.length ? "partial" : "missing",
      explanation: sourcedBottlenecks.length ? taskDeployment ? "已识别真实部署约束；任务失败损失、连续运行能力和部署成本仍需量化。" : "已识别工程约束；性能、成本、良率或能耗损失尚需量化。" : "尚未找到可追溯的约束与损失数据。",
      sourceUrls: mergeUrls(sourcedBottlenecks) },
    { id: "advantage", title: "新技术的不可替代性", question: "为什么必须考虑新方案？",
      state: comparisonSupported ? "supported" : sourcedRoutes.length ? "partial" : "missing",
      explanation: comparisonSupported ? "已有带来源的替代方案指标对比，仍需跟踪真实采用。" : sourcedRoutes.length ? humanoid ? "物流等场景有自动化需求，但尚无同任务下与人工、固定机械臂及传统分拣设备的成功率、可靠性和成本对比。" : physicalAi ? "已有模型与仿真方向，但缺少同一真实任务下与人工、传统自动化的成功率和成本对比。" : "已有候选方案，缺少与现有方案同口径的成本、性能和可靠性对比。" : "缺少可核验的方案与替代方案比较。",
      sourceUrls: (comparisonSupported ? urls(comparison) : mergeUrls(sourcedRoutes)).slice(0, 3) },
    { id: "leaders", title: "龙头参与程度", question: "谁在投入产业化资源？",
      state: sourcedLeaders.length && sourcedActors.length ? "supported" : sourcedLeaders.length || sourcedActors.length ? "partial" : "missing",
      explanation: sourcedLeaders.length ? `有 ${sourcedLeaders.length} 家企业具备带来源的需求或路线影响力；采用和采购须另证。` : "尚无带来源的需求或架构牵头企业。",
      sourceUrls: [...new Set([...mergeUrls(sourcedLeaders), ...mergeUrls(sourcedActors)])].slice(0, 3) },
    { id: "ecosystem", title: "产业生态成熟度", question: "上下游是否共同参与？",
      state: distinctActorNames.size >= 2 ? "partial" : "missing",
      explanation: distinctActorNames.size >= 2 ? taskDeployment ? `已定位 ${distinctActorNames.size} 家有来源的参与企业；不能据此推定企业之间存在集成、供货或采购。` : `已定位 ${distinctActorNames.size} 家有来源的参与企业；合作和量产闭环仍需核验。` : "缺少多个独立环节的明确参与证据。",
      sourceUrls: mergeUrls(sourcedActors).slice(0, 3) },
    { id: "economics", title: taskDeployment ? "部署经济性" : "量产经济性", question: taskDeployment ? "真实任务部署后能否产生持续收益？" : "规模化后能否持续盈利？",
      state: economicsSupported ? "supported" : "missing",
      explanation: economicsSupported ? taskDeployment ? "已有同一任务的成功率、部署成本与付费证据，可继续复核口径。" : "已有良率、成本与付费证据，可继续复核口径。" : taskDeployment ? "缺少同一任务的成功率、连续运行时长、集成与运维成本、客户付费或订单证据。" : "缺少同一目标路线的量产良率、完整成本与客户支付证据。",
      sourceUrls: economicsSupported ? urls(economics) : [] },
  ];
  const required = ["demand", "advantage", "economics"];
  const missingGates = dimensions.filter((item) => required.includes(item.id) && item.state !== "supported")
    .map((item) => item.title);
  const verdict = negative ? "商业逻辑被削弱/证伪" : missingGates.length ? "商业逻辑验证中" : "商业逻辑成立";
  return {
    verdict, badge: negative ? "反向证据" : missingGates.length ? "部分验证" : "门禁通过",
    explanation: negative ? "已记录直接削弱核心假设的核实证据，需要重新评估。"
      : missingGates.length ? `需求与方案仍需通过关键门禁：${missingGates.join("、")}。` : taskDeployment ? "需求、同任务方案优势和部署经济性均有对应证据；仍需持续跟踪变化。" : "需求、方案优势和量产经济性均有对应证据；仍需持续跟踪变化。",
    missingGates, dimensions,
  };
}
