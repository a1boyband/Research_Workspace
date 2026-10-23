import type { ProductDirection } from "./product-timeline";

export type ProductEvidenceState = "supported" | "partial" | "missing";
export type ProductCommercialDimension = {
  key: string;
  label: string;
  state: ProductEvidenceState;
  reason: string;
  sourceUrl: string | null;
};

type Rule = { key: string; label: string; strong: RegExp; partial: RegExp };
const rules: Rule[] = [
  { key: "demand", label: "客户需求", strong: /(?:已获|获得|签订|实现).{0,12}(?:订单|采购)|(?:订单|采购).{0,12}(?:已签|落地)|批量交付/, partial: /客户.{0,12}(?:需求|验证|认证|导入|合作)|送样|客户测试/ },
  { key: "advantage", label: "方案优势", strong: /(?:相比|较传统|优于).{0,28}(?:降低|下降|提升|改善).{0,18}\d+(?:\.\d+)?%?/, partial: /相比|较传统|优于|降低功耗|降低成本|提升良率|改善性能/ },
  { key: "validation", label: "客户验证", strong: /客户认证通过|客户验收通过|已通过.{0,12}客户验证/, partial: /客户.{0,12}(?:验证|认证|测试|导入|联合开发)|送样/ },
  { key: "investment", label: "产业投入", strong: /(?:已建成|建成|投产).{0,15}(?:产线|中试线)|(?:产线|中试线).{0,12}(?:已建成|投产)/, partial: /产线建设|中试线|项目投资|扩产|产能建设/ },
  { key: "delivery", label: "稳定交付", strong: /小批量(?:交付|供货|生产)|批量(?:交付|供货|生产(?:和)?商用)/, partial: /试生产|首批(?:交付|出货)|小规模交付/ },
  { key: "economics", label: "量产经济性", strong: /(?:单位成本|毛利率|净利率|稳定良率).{0,18}\d+(?:\.\d+)?%?|(?:盈利|利润).{0,12}\d+(?:\.\d+)?(?:万元|亿元)/, partial: /单位成本下降|成本曲线改善|毛利率改善|实现盈利/ },
];

function anchor(name: string): RegExp {
  if (/CPO|光模块/i.test(name)) return /CPO|光模块/i;
  if (/先进封装|Chiplet|高性能计算/i.test(name)) return /先进封装|芯片封装|三维集成封装|大算力芯片/i;
  if (/显示|灯板|Micro\s*LED|Mini\s*LED/i.test(name)) return /显示|灯板|Micro\s*LED|Mini\s*LED|MNT/i;
  if (/TGV|玻璃基线路板|GCP/i.test(name)) return /TGV|玻璃基线路板|GCP/i;
  const words = name.match(/[\p{Script=Han}]{2,}|[A-Za-z0-9]{3,}/gu) || [];
  return new RegExp(words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|" ) || "(?!)", "i");
}

function negated(sentence: string, match: RegExpMatchArray): boolean {
  const before = sentence.slice(Math.max(0, (match.index || 0) - 10), match.index);
  return /(?:尚未|未实现|未披露|暂无|没有|缺少|计划|预计|有望|拟|待)(?:.{0,6})$/.test(before);
}

function dimensionEvidence(direction: ProductDirection, rule: Rule): ProductCommercialDimension {
  const productAnchor = anchor(direction.name);
  let best: ProductCommercialDimension = { key: rule.key, label: rule.label, state: "missing", reason: "暂无明确归属该产品的证据", sourceUrl: null };
  for (const actor of direction.actors) {
    const sourceUrl = actor.sourceUrls?.find((url) => /^https:\/\//i.test(url));
    if (!sourceUrl) continue;
    for (const sentence of String(actor.claim || "").split(/[。；;]/).map((part) => part.trim()).filter(Boolean)) {
      if (!productAnchor.test(sentence)) continue;
      const strongMatch = sentence.match(rule.strong);
      const partialMatch = sentence.match(rule.partial);
      const state: ProductEvidenceState = strongMatch && !negated(sentence, strongMatch) ? "supported" :
        partialMatch && !negated(sentence, partialMatch) ? "partial" : "missing";
      if (state === "missing" || (best.state === "supported") || (best.state === "partial" && state === "partial")) continue;
      best = { key: rule.key, label: rule.label, state, reason: sentence.slice(0, 90), sourceUrl };
    }
  }
  return best;
}

/** Product-scoped evidence assessment. Company-wide winner factors and valuation are intentionally excluded. */
export function productCommercialAssessment(direction: ProductDirection) {
  const dimensions = rules.map((rule) => dimensionEvidence(direction, rule));
  const byKey = Object.fromEntries(dimensions.map((item) => [item.key, item]));
  const missingGates = ["demand", "advantage", "economics"]
    .filter((key) => byKey[key].state !== "supported")
    .map((key) => byKey[key].label);
  const covered = dimensions.filter((item) => item.state !== "missing").length;
  const score = missingGates.length || covered < 4 ? null : Math.round(
    dimensions.reduce((sum, item) => sum + (item.state === "supported" ? 1 : item.state === "partial" ? 0.5 : 0), 0) / dimensions.length * 100,
  );
  const status = score != null ? "关键条件具备证据" : covered >= 2 ? "商业逻辑验证中" : "产品证据不足";
  return { score, status, covered, missingGates, dimensions };
}
