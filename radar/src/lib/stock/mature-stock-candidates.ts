import { companyIdentityKey } from "../v2/company-identity";
import { participantImportance, type ParticipantLayout } from "../v2/industry-map-edits";
import { selectParticipantStocks, type StockCandidate } from "./participant-selection";

// Names and codes supplied by the user for the bank industry. These are
// identity hints for the pending analysis pool, not AI evidence or scored results.
const bankStocks: readonly [string, string][] = [
  ["工商银行", "601398"], ["建设银行", "601939"], ["农业银行", "601288"],
  ["中国银行", "601988"], ["交通银行", "601328"], ["邮储银行", "601658"],
  ["招商银行", "600036"], ["兴业银行", "601166"], ["中信银行", "601998"],
  ["浦发银行", "600000"], ["平安银行", "000001"], ["民生银行", "600016"],
  ["光大银行", "601818"], ["华夏银行", "600015"], ["浙商银行", "601916"],
  ["宁波银行", "002142"], ["江苏银行", "600919"], ["南京银行", "601009"],
  ["杭州银行", "600926"], ["成都银行", "601838"], ["北京银行", "601169"],
  ["上海银行", "601229"], ["沪农商行", "601825"], ["渝农商行", "601077"],
  ["常熟银行", "601128"], ["无锡银行", "600908"], ["宇信科技", "300674"],
  ["长亮科技", "300348"], ["神州信息", "000555"], ["南天信息", "000948"],
  ["先进数通", "300541"], ["拉卡拉", "300773"], ["新大陆", "000997"],
  ["广电运通", "002152"], ["恒银科技", "603106"],
];

export function matureIdentityHints(industryName: string): StockCandidate[] {
  return industryName === "银行" ? bankStocks.map(([name, ticker]) => ({ name, ticker })) : [];
}

/** Importance is independent of the participant's display layer. */
export function selectMatureStocks(names: string[], discovered: StockCandidate[], existing: StockCandidate[],
  layout: ParticipantLayout | null, actors: Record<string, unknown>[], limit = 20): StockCandidate[] {
  const all = selectParticipantStocks(names, discovered, existing, names.length);
  const order = new Map((layout?.tiers || []).flatMap(tier => tier.companies)
    .map((company, index) => [companyIdentityKey(company.name), index] as const));
  const level = (name: string) => ({ L1: 0, L2: 1, L3: 2, L4: 3 })[
    participantImportance(layout || { tiers: [] }, actors, name) || "L4"];
  return all.sort((a, b) => level(a.name) - level(b.name) ||
    (order.get(companyIdentityKey(a.name)) ?? Number.MAX_SAFE_INTEGER) -
    (order.get(companyIdentityKey(b.name)) ?? Number.MAX_SAFE_INTEGER) ||
    a.name.localeCompare(b.name, "zh-CN")).slice(0, limit);
}
