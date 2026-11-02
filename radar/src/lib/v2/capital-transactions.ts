import type { CapitalStatus } from "./capital-flow";

export type ExtractedCapitalTransaction = {
  id: string; region: string; industry: string; target: string; status: CapitalStatus;
  amount: number | null; currency: string; disclosedDate: string; reportDate: string | null;
  sourceTitle: string; excerpt: string; regionBasis: string; industryBasis: string;
};

type Rule = Omit<ExtractedCapitalTransaction, "excerpt"> & { evidence: RegExp };
const pif: Rule[] = [
  { id:"official:pif:2025-02-12:masdar", region:"沙特阿拉伯", industry:"建筑材料", target:"Masdar Building Materials", status:"已出资", amount:null, currency:"", disclosedDate:"2025-02-12", reportDate:null, sourceTitle:"PIF announces investment in Masdar Building Materials company", regionBasis:"公告确认目标为沙特本地企业", industryBasis:"目标企业主营建筑材料交易与分销", evidence:/PIF today announced the acquisition of a 30% stake in Masdar.{0,240}?leading local company specializing in the trading and distribution of building materials/i },
];
const cpp: Rule[] = [
  { id:"official:cpp:q3f26:indospace", region:"印度", industry:"工业物流地产", target:"IndoSpace Core · 六座物流园区", status:"已出资", amount:null, currency:"", disclosedDate:"2026-02-13", reportDate:"2025-12-31", sourceTitle:"CPP Investments · Q3 Fiscal 2026 transaction highlights", regionBasis:"公告明确资产位于印度", industryBasis:"公告称工业及物流园区", evidence:/Acquired six industrial and logistics parks in India.{0,260}?through the IndoSpace Core joint venture/i },
  { id:"official:cpp:q3f26:cohere", region:"加拿大", industry:"人工智能", target:"Cohere", status:"已出资", amount:50_000_000, currency:"USD", disclosedDate:"2026-02-13", reportDate:"2025-12-31", sourceTitle:"CPP Investments · Q3 Fiscal 2026 transaction highlights", regionBasis:"公告称目标为加拿大企业", industryBasis:"公告明确人工智能及大语言模型业务", evidence:/Invested US\$50 million in Cohere.{0,220}?Cohere is a Canadian technology company focused on artificial intelligence/i },
  { id:"official:cpp:q3f26:anthropic", region:"美国", industry:"人工智能", target:"Anthropic", status:"已出资", amount:50_000_000, currency:"USD", disclosedDate:"2026-02-13", reportDate:"2025-12-31", sourceTitle:"CPP Investments · Q3 Fiscal 2026 transaction highlights", regionBasis:"公告称目标位于美国", industryBasis:"公告称目标为 AI 模型开发商", evidence:/Invested US\$50 million in Anthropic.{0,190}?Based in the U\.S\., Anthropic is a leading AI-model developer/i },
  { id:"official:cpp:q3f26:appzen", region:"美国", industry:"人工智能", target:"AppZen", status:"已出资", amount:70_000_000, currency:"USD", disclosedDate:"2026-02-13", reportDate:"2025-12-31", sourceTitle:"CPP Investments · Q3 Fiscal 2026 transaction highlights", regionBasis:"公告称目标位于美国", industryBasis:"公告称目标为财务 AI 平台", evidence:/Invested US\$70 million in AppZen.{0,190}?Based in the U\.S\., AppZen is a leading AI-platform/i },
  { id:"official:cpp:q3f26:arclight-viii", region:"北美", industry:"能源基础设施基金（未穿透）", target:"ArcLight Infrastructure Partners VIII", status:"承诺出资", amount:300_000_000, currency:"USD", disclosedDate:"2026-02-13", reportDate:"2025-12-31", sourceTitle:"CPP Investments · Q3 Fiscal 2026 transaction highlights", regionBasis:"公告称基金主要投向北美", industryBasis:"基金投资方向；不代表已投最终产业项目", evidence:/Committed US\$300 million to ArcLight Infrastructure Partners VIII.{0,200}?primarily in North America/i },
];

export function extractCapitalTransactions(sourceId: string, plainText: string): ExtractedCapitalTransaction[] {
  const text = plainText.replace(/\s+/g, " ");
  const rules = sourceId === "pif-masdar" ? pif : sourceId === "cpp-q3-f26" ? cpp : [];
  return rules.flatMap(({ evidence, ...rule }) => {
    const match = evidence.exec(text);
    return match ? [{ ...rule, excerpt: match[0].slice(0, 500) }] : [];
  });
}
