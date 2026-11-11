/** One-time, repeatable import of the user's bank industry research list. */
import { getStore, saveIndustryMapEdit } from "../src/lib/v2/store";
import { companyIdentityKey } from "../src/lib/v2/company-identity";
import type { ParticipantLayout } from "../src/lib/v2/industry-map-edits";
import type { Participant } from "../src/lib/v2/industry-participants";

type Group = { names: string[]; role: string; importance: NonNullable<Participant["importance"]>; reason: string };
const groups: Record<"L1" | "L2", Group[]> = {
  L1: [
    { names: ["工商银行", "建设银行", "农业银行", "中国银行", "交通银行", "邮储银行"], role: "国有大型银行", importance: "L1", reason: "全国性经营与政策传导的核心观察样本" },
    { names: ["招商银行", "兴业银行", "中信银行", "浦发银行", "平安银行", "民生银行", "光大银行", "华夏银行", "浙商银行"], role: "股份制银行", importance: "L1", reason: "全国性银行经营与差异化模式的核心观察样本" },
    { names: ["宁波银行", "江苏银行", "南京银行", "杭州银行", "成都银行", "北京银行", "上海银行"], role: "城市商业银行", importance: "L2", reason: "区域银行经营、信贷需求与资产质量的重要观察样本" },
    { names: ["沪农商行", "渝农商行", "常熟银行", "无锡银行"], role: "农村商业银行", importance: "L2", reason: "县域与小微金融的重要区域观察样本" },
    { names: ["微众银行", "网商银行"], role: "民营银行", importance: "L2", reason: "数字化获客和线上风控的重要观察样本" },
    { names: ["国家开发银行", "中国进出口银行", "中国农业发展银行"], role: "政策性及开发性机构", importance: "L1", reason: "政策性融资方向的核心观察样本；不属于上市银行" },
  ],
  L2: [
    { names: ["中国银联", "网联清算", "银行间市场清算所"], role: "金融支付清算", importance: "L1", reason: "支付与清算基础设施的核心观察样本" },
    { names: ["宇信科技", "长亮科技", "神州信息"], role: "银行核心 IT", importance: "L2", reason: "银行核心系统与信贷系统的重要技术服务样本" },
    { names: ["中电金信", "南天信息", "先进数通"], role: "金融 IT 综合服务", importance: "L2", reason: "银行 IT 建设、运维和信创的重要服务样本" },
    { names: ["百融云创", "同盾科技"], role: "金融数据与风控", importance: "L2", reason: "风控与智能决策的重要技术样本" },
    { names: ["拉卡拉", "新大陆"], role: "支付技术与服务", importance: "L3", reason: "支付受理和商户数字化的生态样本" },
    { names: ["广电运通", "恒银科技"], role: "金融 IT 硬件", importance: "L3", reason: "智能金融设备与网点数字化的生态样本" },
  ],
};

const db = getStore();
const bank = db.prepare("SELECT id FROM technologies WHERE name='银行' AND watch_state='watched'").get() as { id: string } | undefined;
if (!bank) throw new Error("未找到已观察的银行产业方向");
const row = db.prepare("SELECT data_json,confirmed FROM industry_map_edits WHERE technology_id=? AND panel='participants'").get(bank.id) as { data_json: string; confirmed: number } | undefined;
if (!row) throw new Error("银行产业参与者尚无人工布局，停止导入");
const layout = JSON.parse(row.data_json) as ParticipantLayout;
const names = new Set(layout.tiers.flatMap(tier => tier.companies.map(company => companyIdentityKey(company.name))));
let added = 0;
for (const tier of layout.tiers) {
  if (tier.level !== "L1" && tier.level !== "L2") continue;
  for (const group of groups[tier.level]) for (const name of group.names) {
    const key = companyIdentityKey(name);
    if (names.has(key)) continue;
    tier.companies.push({ name, role: group.role,
      scope: `${group.reason}。基于用户提供的初始化研究名单作结构性重要性初判，非实时财务排名；后续可人工修正。`,
      importance: group.importance, status: "manual", sourceUrls: [] });
    names.add(key);
    added++;
  }
}
if (added) {
  db.exec("SAVEPOINT seed_bank_participants");
  try {
    if (row.confirmed) saveIndustryMapEdit(db, bank.id, "participants", JSON.parse(row.data_json), false);
    saveIndustryMapEdit(db, bank.id, "participants", layout, Boolean(row.confirmed));
    db.exec("RELEASE SAVEPOINT seed_bank_participants");
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT seed_bank_participants");
    db.exec("RELEASE SAVEPOINT seed_bank_participants");
    throw error;
  }
}
console.log(JSON.stringify({ added, tiers: layout.tiers.map(tier => ({ title: tier.title, count: tier.companies.length })) }));
db.close();
