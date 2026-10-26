import type { CandidateLeader } from "./candidate-summary";

type Row = Record<string, any>;
export type Participant = {
  name: string;
  role: string;
  scope: string;
  sourceUrls: string[];
  status: "sourced" | "manual" | "candidate" | "carried_forward";
  importance?: "L1" | "L2" | "L3";
};
export type ParticipantTier = { level: "L1" | "L2" | "L3" | "L4" | "L5" | "L6" | "L7" | "L8" | "L9" | "L10"; title: string; focus: string; companies: Participant[] };

const normalize = (name: string) => name.normalize("NFKC").toLocaleLowerCase().trim()
  .replace(/samsung e-m|samsung electro-mechanics/g, "samsung electro-mechanics")
  .replace(/^(nvidia|英伟达)$/, "nvidia")
  .replace(/^(figure|figure ai)$/, "figure")
  .replace(/^(boston dynamics|波士顿动力)$/, "boston dynamics")
  .replace(/^(智元|智元机器人)$/, "智元")
  .replace(/^(nsg|日本电气硝子)$/, "nsg")
  .replace(/^(kuka|库卡)$/, "kuka")
  .replace(/^(abb robotics|abb)$/, "abb")
  .replace(/^(neura robotics|neura)$/, "neura");
const urls = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && /^https:\/\//i.test(item)) : [];
export const actorLevels = (row: Row): Array<ParticipantTier["level"]> => {
  const explicit = Array.isArray(row.participantLevels) ? row.participantLevels : [row.participantLevel];
  const valid = explicit.filter((value: unknown): value is ParticipantTier["level"] => ["L1", "L2", "L3"].includes(String(value)));
  if (valid.length) return [...new Set(valid)];
  const role = `${row.segment || ""} ${row.role || ""}`;
  const levels: Array<ParticipantTier["level"]> = [];
  if (/需求牵头|架构牵头|路线选择|系统架构/.test(role)) levels.push("L1");
  if (/芯基板|封装架构|中介层|材料|制造|量产|产品|基板开发/.test(role)) levels.push("L2");
  if (/设备|检测|成孔|镀膜|金属化|加工|工艺|供应/.test(role)) levels.push("L3");
  return levels.length ? levels : ["L3"];
};
const unique = (companies: Participant[]) => {
  const byName = new Map<string, Participant>();
  for (const company of companies) {
    const key = normalize(company.name);
    const current = byName.get(key);
    if (!current) byName.set(key, company);
    else if (company.status === "sourced") byName.set(key, { ...company, sourceUrls: [...new Set([...current.sourceUrls, ...company.sourceUrls])] });
  }
  return [...byName.values()];
};

export function buildParticipantTiers(name: string, leaders: CandidateLeader[], aiLeaders: CandidateLeader[], actors: Row[]): ParticipantTier[] {
  const glass = /玻璃基板|TGV/i.test(name);
  const physicalAi = /^物理\s*AI$/i.test(name);
  const humanoid = /^人形机器人$/.test(name);
  const levelsFor = (row: Row): Array<ParticipantTier["level"]> => {
    const displayTier = Number(row.displayTier);
    if (Number.isInteger(displayTier) && displayTier >= 1 && displayTier <= 3) return [`L${displayTier}` as ParticipantTier["level"]];
    if (!humanoid) return actorLevels(row);
    const role = `${row.segment || ""} ${row.role || ""} ${row.product || ""}`;
    // A sourced motor, sensor or hand is an ecosystem position, even when an
    // older portrait labelled the company L2. Do not alter the stored research.
    if (/电机|减速器|传感器|灵巧手|关节模组|控制器/.test(role) && !/整机/.test(role)) return ["L3"];
    return actorLevels(row);
  };
  const allLeaders = unique([...leaders, ...aiLeaders].filter((item) => item?.name).map((item) => ({
    name: item.name, role: item.influence === "manual" ? "路线观察" : item.influence === "route_choice" ? "路线选择" : "需求 / 架构",
    scope: item.scope || "目标路线待核验", sourceUrls: urls(item.sourceUrls),
    status: urls(item.sourceUrls).length ? "sourced" as const : "manual" as const,
  })));
  const byCompany = new Map<string, Row[]>();
  for (const actor of actors) {
    if (!actor?.company) continue;
    const key = normalize(String(actor.company));
    byCompany.set(key, [...(byCompany.get(key) || []), actor]);
  }
  const unplacedLeaders = allLeaders.filter((item) => !(byCompany.get(normalize(item.name)) || []).some((row) => {
    const tier = Number(row.displayTier);
    return Number.isInteger(tier) && tier >= 1 && tier <= 3 && urls(row.sourceUrls).length;
  }));
  const actor = (company: string, level: ParticipantTier["level"]): Participant => {
    const rows = (byCompany.get(normalize(company)) || []).filter((row) => levelsFor(row).includes(level));
    const sourced = rows.filter((row) => urls(row.sourceUrls).length);
    const primary = sourced.find((row) => row.reviewState !== "carried_forward") || sourced[0];
    return {
      name: company, role: primary ? String(primary.role || primary.segment || "参与角色待核验") : level === "L2" ? "技术 / 产业化" : "材料 / 设备 / 工艺",
      scope: primary ? String(primary.segment || primary.role || "目标路线待核验") : "附件建议观察；当前画像缺少角色证据",
      sourceUrls: [...new Set(sourced.flatMap((row) => urls(row.sourceUrls)))],
      status: primary ? primary.reviewState === "carried_forward" ? "carried_forward" : "sourced" : "candidate",
      importance: ["L1", "L2", "L3"].includes(String(primary?.participantLevel)) ? primary?.participantLevel : level === "L1" ? "L1" : level === "L2" ? "L2" : "L3",
    };
  };
  const inLevel = (level: ParticipantTier["level"]) => [...byCompany.entries()]
    .filter(([, rows]) => rows.some((row) => levelsFor(row).includes(level)))
    .map(([, rows]) => actor(String(rows[0].company), level));
  const hasRole = (company: string) => byCompany.has(normalize(company)) || allLeaders.some((item) => normalize(item.name) === normalize(company));
  const tiers: ParticipantTier[] = [
    { level: "L1", title: "需求与架构牵头企业", focus: physicalAi ? "需求、模型架构与平台方向；不代表采购关系" : "需求、架构选择与采用意愿", companies: unique([
      ...unplacedLeaders, ...inLevel("L1"),
      ...(glass && !allLeaders.some((item) => normalize(item.name) === "tsmc") ? [{ name: "TSMC", role: "替代路线观察", scope: "CoWoS / CoPoS 与玻璃路线的选择待核验", sourceUrls: [], status: "candidate" as const }] : []),
    ]) },
    { level: "L2", title: "技术与产业化牵头企业", focus: humanoid ? "整机产品与任务适配；适用场景不等于付费部署" : physicalAi ? "模型、机器人产品及部署验证" : "中试、良率、客户验证与量产", companies: unique([
      ...inLevel("L2"),
      ...(glass ? ["Absolics / SKC", "Samsung Electro-Mechanics", "京东方", "蓝思科技", "康宁"].filter((item) => !hasRole(item)).map((item) => actor(item, "L2")) : []),
    ]) },
    { level: "L3", title: "关键生态参与企业", focus: humanoid ? "电机、减速器、灵巧手、传感器与控制器" : physicalAi ? "算力、数据、仿真、零部件与集成服务" : "材料、设备、加工和项目交付", companies: unique([
      ...inLevel("L3"),
      ...(glass ? ["沃格光电"].filter((item) => !hasRole(item)).map((item) => actor(item, "L3")) : []),
    ]) },
  ];
  return tiers.map((tier) => ({ ...tier, companies: tier.companies.map((company) => ({ ...company, importance: company.importance || tier.level as Participant["importance"] })) }));
}
