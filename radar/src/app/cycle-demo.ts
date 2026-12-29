import type {
  CycleBar,
  CycleDrill,
  CycleLead,
  CycleSector,
} from "@/lib/v2/cycle-types";

// Only used in the explicitly labelled page preview. Never sent to cycle APIs.
const date = "2026-12-29";
const lead = (
  symbol: string,
  name: string,
  change: number,
  cap: number,
  ratio: number,
): CycleLead => ({
  symbol,
  name,
  change,
  marketCap: cap * 1e8,
  ratio,
  representative: true,
  turnover: 12e9,
  date,
  price: 28,
});
export const demoLeads = [
  lead("sh600584", "长电科技", 7.82, 720, 2.68),
  lead("sz300308", "中际旭创", 7.34, 3800, 2.31),
  lead("sh603986", "兆易创新", 6.68, 960, 2.44),
  lead("sh601138", "工业富联", 5.92, 8200, 2.16),
  lead("sh600460", "士兰微", 5.23, 735, 2.12),
  lead("sz002463", "沪电股份", 5.46, 1080, 2.08),
];
const sector = (
  code: string,
  name: string,
  change: number,
  kind: CycleSector["kind"] = "concept",
): CycleSector => ({
  code,
  name,
  change,
  kind,
  netFlow: change * 1.7e8,
  turnover: 24e9,
});
export const demoSectors = [
  sector("demo-tgv", "玻璃基板 / TGV", 6.42),
  sector("demo-pack", "先进封装", 4.87),
  sector("demo-cpo", "CPO", 5.69),
  sector("demo-storage", "存储芯片", 4.25),
  sector("demo-pcb", "PCB", 3.92),
  sector("demo-bank", "银行", -0.75, "industry"),
  sector("demo-baijiu", "白酒", -1.23, "industry"),
  sector("demo-semi", "半导体", 3.44, "industry"),
];
export const demoThemes: Record<string, string[]> = {
  sh600460: ["demo-semi", "demo-pack"],
  sh600584: ["demo-tgv", "demo-pack"],
  sz300308: ["demo-cpo", "demo-pcb"],
  sh603986: ["demo-storage", "demo-semi"],
  sh601138: ["demo-cpo", "demo-pack"],
  sz002463: ["demo-pcb", "demo-cpo"],
};
function bars(seed: number, count = 45): CycleBar[] {
  return Array.from({ length: count }, (_, i) => {
    const day = new Date(Date.UTC(2026, 9, 20 + i)).toISOString().slice(0, 10);
    const base = seed + i * 0.42 + Math.sin(i * 0.72) * 2.8;
    const open = +(base - Math.sin(i * 1.2) * 1.1).toFixed(2);
    const close = +(base + Math.cos(i * 0.9) * 1.2).toFixed(2);
    return {
      date: day,
      open,
      close,
      volume: 1000000 + i * 20000 + (i % 4) * 80000,
      high: +(Math.max(open, close) + 1.1).toFixed(2),
      low: +(Math.min(open, close) - 1.1).toFixed(2),
    };
  });
}
const followers: Record<string, [string, string, number, boolean][]> = {
  "demo-tgv": [
    ["sh603773", "沃格光电", 9.98, true],
    ["sz300776", "帝尔激光", 8.13, false],
    ["sz300554", "三超新材", 6.05, false],
  ],
  "demo-pack": [
    ["sh688072", "拓荆科技", 8.46, false],
    ["sz300260", "新莱应材", 6.28, false],
  ],
  "demo-cpo": [
    ["sz300502", "新易盛", 9.97, true],
    ["sz300394", "天孚通信", 7.16, false],
  ],
  "demo-storage": [
    ["sh688008", "澜起科技", 7.33, false],
    ["sz300223", "北京君正", 5.81, false],
  ],
  "demo-pcb": [
    ["sh603228", "景旺电子", 8.05, false],
    ["sz300476", "胜宏科技", 7.22, false],
  ],
  "demo-semi": [["sh688012", "中微公司", 6.73, false]],
};
export function demoDrill(
  leadSymbol: string,
  sectorCode: string,
): CycleDrill | null {
  const chosen = demoSectors.find((item) => item.code === sectorCode);
  if (!chosen || !demoThemes[leadSymbol]?.includes(sectorCode)) return null;
  return {
    date,
    scanAt: date,
    sector: chosen,
    lead: leadSymbol,
    bars: bars(95 + demoSectors.indexOf(chosen) * 12),
    warnings: [],
    followers: (followers[sectorCode] || []).map(
      ([symbol, name, change, limitUp]) => ({
        symbol,
        name,
        change,
        limitUp,
        date,
        price: 28,
        ratio: +(change / 3).toFixed(2),
        marketCap: Math.round(change * 31) * 1e8,
        turnover: null,
      }),
    ),
  };
}
