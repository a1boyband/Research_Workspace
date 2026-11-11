import { forecastEstimateUsable } from "./forecast";

type Source = { sourceUrls?: string[] };
export type CandidateLeader = Source & {
  name: string;
  influence: string;
  scope: string;
  basis: string;
  origin?: "ai" | "manual";
  adoptionConfirmed?: boolean;
};
type Forecast = Source & {
  institution: string;
  status: string;
  estimate?: string;
  scope?: string;
  period?: string;
  caveat?: string;
};
type Market = Source & { estimate?: string; scope?: string; period?: string; caveat?: string };
type Outlook = {
  catalysts?: Array<Source & { title: string }>;
  nextGate?: Source & { criterion?: string };
};

const stageNames: Record<string, string> = {
  A: "科学发现", B: "实验室验证", C: "工程样机", D: "产业链跟进",
  E: "客户送样/认证", F: "首批订单/出货", G: "小批量生产",
  H: "多客户导入", I: "大规模量产", J: "产业爆发", K: "渗透率成熟",
};
export const stageName = (stage: string) => stageNames[stage] || "阶段待判断";

export const leaderRole = (influence: string) => ({
  demand: "需求牵引", architecture: "架构牵头", specification: "规格定义",
  procurement: "采购决策", route_choice: "路线选择", manual: "人工指定",
}[influence] || "角色待核验");

function parse<T>(value: unknown, fallback: T): T {
  try {
    const parsed = JSON.parse(String(value || ""));
    return parsed && typeof parsed === "object" ? parsed as T : fallback;
  } catch { return fallback; }
}

export function displayCoreLeaders(technology: Record<string, unknown>): CandidateLeader[] {
  const aiLeaders = parse<CandidateLeader[]>(technology.core_leaders_json, []);
  const sourced = (Array.isArray(aiLeaders) ? aiLeaders : []).filter((item) =>
    item?.name && item.scope && item.basis && item.sourceUrls?.length);
  const manualNames = parse<string[] | null>(technology.manual_core_leaders_json, null);
  if (!Array.isArray(manualNames)) return sourced.map((item) => ({ ...item, origin: "ai" }));
  const normalize = (value: string) => value.normalize("NFKC").toLocaleLowerCase().trim();
  const byName = new Map(sourced.map((item) => [normalize(item.name), item]));
  return [...new Set(manualNames.map((name) => String(name).trim()).filter(Boolean))].map((name) => {
    const ai = byName.get(normalize(name));
    return ai ? { ...ai, name, origin: "ai" } : {
      name, influence: "manual", scope: "人工维护的核心企业名单",
      basis: "由用户手动指定，尚无 AI L1 研判依据", sourceUrls: [], origin: "manual",
    };
  });
}

export function candidateDecisionSummary(technology: Record<string, unknown>) {
  const mature = technology.research_mode === "mature";
  const forecasts = parse<Forecast[]>(technology.forecast_institution_results_json, []);
  const market = parse<Market>(technology.market_estimate_json, {});
  const outlook = parse<Outlook>(technology.candidate_outlook_json, {});
  const sourcedForecasts = (Array.isArray(forecasts) ? forecasts : []).filter((item) =>
    item?.status === "found" && item.institution && item.sourceUrls?.length);
  const usable = sourcedForecasts.find(forecastEstimateUsable);
  const fallbackMarket = !sourcedForecasts.length && market.sourceUrls?.length && forecastEstimateUsable(market) ? market : null;
  const marketSources = [...new Set(sourcedForecasts.length
    ? sourcedForecasts.flatMap((item) => item.sourceUrls || [])
    : fallbackMarket?.sourceUrls || [])];
  const headline = usable?.estimate || fallbackMarket?.estimate ||
    (sourcedForecasts.length ? "机构预测口径待核验" : "市场预估待核验");
  const stage = !mature && /^[A-K]$/.test(String(technology.stage || "")) ? String(technology.stage) : "";
  const validLeaders = displayCoreLeaders(technology);
  const catalysts = (Array.isArray(outlook.catalysts) ? outlook.catalysts : []).filter((item) =>
    item?.title && item.sourceUrls?.length).slice(0, 2);
  const nextGate = outlook.nextGate?.criterion && outlook.nextGate.sourceUrls?.length ? outlook.nextGate : null;
  return {
    market: { headline: mature ? "不适用" : headline, scope: mature ? "" : usable?.scope || fallbackMarket?.scope || "", period: mature ? "" : usable?.period || fallbackMarket?.period || "",
      institutions: sourcedForecasts.map((item) => item.institution), sourceCount: marketSources.length,
      sources: usable?.sourceUrls || fallbackMarket?.sourceUrls || marketSources.slice(0, 2),
      note: sourcedForecasts.length && !usable ? "机构结果只涉及相邻市场或数字口径存在分歧" : "" },
    stage,
    leaders: validLeaders,
    catalysts,
    nextGate,
  };
}
