"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowRight,
  CalendarDays,
  ChartCandlestick,
  ChevronDown,
  Plus,
  RefreshCw,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import type {
  CycleScan,
  CycleDrill,
  CycleRecord,
  CycleAnalysis,
  CycleBar,
  CycleBinding,
  CycleQuadrant,
  CycleChain,
  CycleSector,
  CycleLead,
  CycleQuote,
} from "@/lib/v2/cycle-types";
import { qualifiesVolume } from "@/lib/v2/cycle-types";
import {
  defaultCycleFilter,
  matchesCycleFilter,
  normalizeCycleFilter,
  type CycleFilter,
} from "@/lib/v2/cycle-filter";
import { AppPagination } from "./app-pagination";
import { OverviewIndexChart } from "./overview-index-chart";
import {
  demoDrill,
  demoLeads,
  demoSectors,
  demoThemes,
} from "./cycle-demo";
import "./cycle-page.css";

type Job = {
  id: string;
  kind: string;
  subjectId: string;
  status: string;
  progress: string;
  error: string | null;
};
type Current = {
  date: string;
  warning: string;
  stocks: (CycleQuote & { netFlow: number | null; limitUp: boolean })[];
  sector: CycleSector | null;
};
type State = {
  indexLinks: { technologyId: string; indexId: string }[];
  today: string;
  scan: Omit<CycleScan, "quotes"> | null;
  records: CycleRecord[];
  bindings: CycleBinding[];
  jobs: Job[];
  quadrants: CycleQuadrant[];
  chains: Record<string, CycleChain>;
  drill: CycleDrill | null;
  analysis: CycleAnalysis | null;
};
const endpoint = "/api/v2/cycles";
const pct = (n: number | null | undefined) =>
  n == null ? "—" : `${n > 0 ? "+" : ""}${n.toFixed(2)}%`;
const money = (n: number | null | undefined) =>
  n == null ? "—" : `${(n / 1e8).toFixed(1)} 亿`;
const trend = (value: number | null | undefined) =>
  value == null ? "" : value > 0 ? "rise" : value < 0 ? "fall" : "";
const active = (j: Job | undefined) =>
  !!j && ["queued", "running"].includes(j.status);
async function request<T>(
  payload?: Record<string, unknown>,
  query = "",
): Promise<T> {
  const response = await fetch(
    endpoint + query,
    payload
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      : { cache: "no-store" },
  );
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "请求失败");
  return data as T;
}
function Empty({ children }: { children: React.ReactNode }) {
  return <div className="cycle-empty">{children}</div>;
}
function Candles({ bars }: { bars: CycleBar[] }) {
  const data = bars.slice(-100);
  if (!data.length) return <Empty>暂无有效板块日线</Empty>;
  const W = 740,
    H = 240,
    l = 12,
    r = 58,
    t = 18,
    b = 28,
    inner = W - l - r,
    rangeHigh = Math.max(...data.map((x) => x.high)),
    rangeLow = Math.min(...data.map((x) => x.low)),
    span = rangeHigh - rangeLow || 1;
  const y = (v: number) => t + ((rangeHigh - v) / span) * (H - t - b);
  const step = inner / data.length;
  return (
    <div className="cycle-chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`板块日K线 ${data[0].date} 至 ${data.at(-1)?.date}`}
      >
        {[0, 1, 2, 3, 4].map((i) => {
          const v = rangeHigh - (span * i) / 4;
          return (
            <g key={i}>
              <line x1={l} x2={W - r} y1={y(v)} y2={y(v)} stroke="#e7ecea" />
              <text x={W - r + 7} y={y(v) + 4} fontSize="10" fill="#65766e">
                {v.toFixed(1)}
              </text>
            </g>
          );
        })}
        {data.map((d, i) => {
          const x = l + step * (i + 0.5),
            color = d.close >= d.open ? "#c43b46" : "#18815e";
          return (
            <g key={d.date}>
              <title>
                {d.date} 开 {d.open} 高 {d.high} 低 {d.low} 收 {d.close}
              </title>
              <line x1={x} x2={x} y1={y(d.high)} y2={y(d.low)} stroke={color} />
              <rect
                x={x - Math.min(7, step * 0.35)}
                width={Math.min(14, step * 0.7)}
                y={Math.min(y(d.open), y(d.close))}
                height={Math.max(1, Math.abs(y(d.open) - y(d.close)))}
                fill={color}
              />
            </g>
          );
        })}
        {[0, Math.floor((data.length - 1) / 2), data.length - 1]
          .filter((x, i, a) => a.indexOf(x) === i)
          .map((i) => (
            <text
              key={i}
              x={l + step * (i + 0.5)}
              textAnchor={
                i === 0 ? "start" : i === data.length - 1 ? "end" : "middle"
              }
              y={H - 7}
              fontSize="11"
              fill="#65766e"
            >
              {data[i].date}
            </text>
          ))}
      </svg>
    </div>
  );
}
function Heatmap({
  sectors,
  onSelect,
  initialKind = "industry",
}: {
  sectors: CycleSector[];
  onSelect?: (s: CycleSector) => void;
  initialKind?: "industry" | "concept";
}) {
  const [kind, setKind] = useState<"industry" | "concept">(initialKind);
  const sorted = sectors
    .filter((s) => s.kind === kind && s.change != null)
    .sort((a, b) => (b.turnover ?? 0) - (a.turnover ?? 0))
    .slice(0, 36);
  return (
    <>
      <div className="cycle-card-head">
        <h3>板块热力图</h3>
        <select
          aria-label="热力图类型"
          value={kind}
          onChange={(e) => setKind(e.target.value as typeof kind)}
        >
          <option value="industry">行业</option>
          <option value="concept">题材</option>
        </select>
      </div>
      {sorted.length ? (
        <>
          <div className="cycle-heat-grid">
            {sorted.map((s) => {
              const v = s.change!,
                alpha = Math.min(0.95, 0.16 + Math.abs(v) / 7);
              return (
                <button
                  type="button"
                  key={s.code}
                  style={{
                    background:
                      v > 0
                        ? `rgba(178,38,50,${alpha})`
                        : v < 0
                          ? `rgba(19,122,84,${alpha})`
                          : "#eef1ef",
                    color: alpha > 0.55 ? "white" : "#25342d",
                  }}
                  onClick={() => onSelect?.(s)}
                  disabled={!onSelect}
                  title={`${s.name} 涨幅 ${pct(v)} 成交额 ${money(s.turnover)} 主力净流入 ${money(s.netFlow)}`}
                >
                  <strong>{s.name}</strong>
                  <span>{pct(v)}</span>
                </button>
              );
            })}
          </div>
          <small>按成交额取前36个板块；红涨绿跌，颜色深浅表示涨跌幅。</small>
        </>
      ) : (
        <Empty>未取得板块排行，请采集行情。</Empty>
      )}
    </>
  );
}
function Analysis({ analysis }: { analysis: CycleAnalysis | null }) {
  if (!analysis)
    return <Empty>完成板块下钻后，可发起近90天新闻和电报分析。</Empty>;
  return (
    <div className="cycle-analysis">
      <small>
        {analysis.start} — {analysis.end} · {analysis.sources.length} 条资料
      </small>
      <p>{analysis.summary}</p>
      <h4>可能的催化剂</h4>
      <ul>
        {analysis.catalysts.map((c, i) => (
          <li key={i}>
            {c.text}{" "}
            {c.sourceIds.map((id) => (
              <a
                key={id}
                href={analysis.sources[id - 1]?.url}
                target="_blank"
                rel="noreferrer"
              >
                [{id}]
              </a>
            ))}
          </li>
        ))}
      </ul>
      <div className="cycle-warning">不确定性：{analysis.uncertainty}</div>
      <details>
        <summary>原始资料与链接</summary>
        <ol>
          {analysis.sources.map((s, i) => (
            <li key={i}>
              <a href={s.url} target="_blank" rel="noreferrer">
                {s.title || s.url}
              </a>{" "}
              <small>
                {s.date} · {s.publisher}
              </small>
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}
function Quadrants({
  rows,
  ticker,
  binding,
}: {
  rows: CycleQuadrant[];
  ticker: string;
  binding?: CycleBinding;
}) {
  const matching = rows.filter(
    (r) =>
      r.ticker.slice(-6) === ticker.slice(-6) &&
      (!binding || !binding.parentId || r.technologyId === binding.id),
  );
  if (!matching.length) return <span className="cycle-muted">待分析</span>;
  return (
    <div className="cycle-q-list">
      {matching.map((r) => (
        <div key={r.technologyId}>
          <small>{r.industry}</small>
          <span className="cycle-tag">{r.technical}</span>
          <span className="cycle-tag opportunity">{r.opportunity}</span>
          <small>{r.updatedAt?.slice(0, 10)}</small>
        </div>
      ))}
    </div>
  );
}
const stageNames: Record<string, string> = {
  material: "上游材料",
  equipment: "上游设备",
  process: "核心工艺",
  product: "中游产品",
  application: "下游应用",
};
export function CyclePage({
  onNavigate,
  view,
}: {
  onNavigate: (page: string) => void;
  view: "今日行情" | "历史周期";
}) {
  const [state, setState] = useState<State | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState("");
  const [demo, setDemo] = useState(false);
  const [filter, setFilter] = useState<CycleFilter>({
    ...defaultCycleFilter,
    representative: false,
  });
  const [filterDraft, setFilterDraft] = useState({
    minCapYi: "500",
    minChange: "5",
    minVolume: "2",
  });
  const [editingFilter, setEditingFilter] = useState(false);
  const [lead, setLead] = useState(""),
    [sector, setSector] = useState(""),
    [drill, setDrill] = useState<CycleDrill | null>(null),
    [analysis, setAnalysis] = useState<CycleAnalysis | null>(null);
  const [bindingId, setBindingId] = useState(""),
    [confirmed, setConfirmed] = useState(false),
    [title, setTitle] = useState(""),
    [reason, setReason] = useState(""),
    [followers, setFollowers] = useState<string[]>([]),
    [form, setForm] = useState(false);
  const [leadPage, setLeadPage] = useState(1),
    [followPage, setFollowPage] = useState(1);
  const [current, setCurrent] = useState<Current | null>(null),
    [currentLoading, setCurrentLoading] = useState(false),
    [currentError, setCurrentError] = useState("");
  const [selectedCycle, setSelectedCycle] = useState(""),
    [history, setHistory] = useState<CycleBar[]>([]),
    [historyWarning, setHistoryWarning] = useState("");
  const date = state?.scan?.date || "";
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem("radar.cycle.filter.v1");
      if (stored) {
        const saved = normalizeCycleFilter({
          ...JSON.parse(stored),
          representative: false,
        });
        setFilter(saved);
        setFilterDraft({
          minCapYi: String(saved.minCapYi),
          minChange: String(saved.minChange),
          minVolume: String(saved.minVolume),
        });
      }
    } catch {
      /* use defaults */
    }
  }, []);
  const updateFilter = (next: CycleFilter) => {
    const normalized = normalizeCycleFilter(next);
    setFilter(normalized);
    setFilterDraft({
      minCapYi: String(normalized.minCapYi),
      minChange: String(normalized.minChange),
      minVolume: String(normalized.minVolume),
    });
    setLeadPage(1);
    try {
      window.localStorage.setItem(
        "radar.cycle.filter.v1",
        JSON.stringify(normalized),
      );
    } catch {
      /* optional persistence */
    }
  };
  const refresh = useCallback(async () => {
    try {
      const q =
        date && sector && lead
          ? "?" + new URLSearchParams({ date, sector, lead })
          : "";
      const next = await request<State>(undefined, q);
      setState(next);
      if (
        next.drill &&
        next.drill.date === date &&
        next.drill.lead === lead &&
        next.drill.sector.code === sector
      )
        setDrill(next.drill);
      else setDrill(null);
      setAnalysis(next.analysis);
    } catch (e) {
      setError(String(e));
    }
  }, [date, sector, lead]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const scanJob = state?.jobs.find((j) => j.kind === "cycle-scan"),
    newsJob = state?.jobs.find(
      (j) =>
        j.kind === "cycle-news" &&
        j.subjectId === [date, sector, lead].join(":"),
    );
  useEffect(() => {
    if (!active(scanJob) && !active(newsJob)) return;
    const timer = setInterval(() => void refresh(), 2500);
    return () => clearInterval(timer);
  }, [scanJob?.status, newsJob?.status, refresh]);
  const run = async <T,>(
    action: string,
    params: Record<string, unknown> = {},
  ): Promise<T | null> => {
    setBusy(action);
    setError("");
    try {
      return await request<T>({ action, ...params });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setBusy("");
    }
  };
  const candidate = (demo ? demoLeads : state?.scan?.leads || []).find(
    (s) => s.symbol === lead,
  );
  const resetDrill = () => {
    setDrill(null);
    setAnalysis(null);
    setFollowPage(1);
    setForm(false);
    setReason("");
    setFollowers([]);
    setBindingId("");
  };
  const selectLead = (stock: CycleLead) => {
    setLead(stock.symbol);
    setSector(demo ? demoThemes[stock.symbol]?.[0] || "" : "");
    setConfirmed(stock.representative);
    resetDrill();
  };
  const selectSector = (s: CycleSector) => {
    setSector(s.code);
    setFollowPage(1);
    resetDrill();
  };
  const chosenSector = (demo ? demoSectors : state?.scan?.sectors || []).find(
    (s) => s.code === sector,
  );
  const visibleLeads = (demo ? demoLeads : state?.scan?.leads || []).filter(
    (item) => matchesCycleFilter(item, filter),
  );
  useEffect(() => {
    if (lead && !visibleLeads.some((item) => item.symbol === lead)) {
      setLead("");
      setSector("");
      setDrill(null);
      setAnalysis(null);
    }
  }, [lead, visibleLeads]);
  const shownDrill = demo ? demoDrill(lead, sector) : drill;
  const sectors = useMemo(() => {
    const rows = demo
      ? demoSectors.filter((item) => demoThemes[lead]?.includes(item.code))
      : state?.scan?.sectors || [];
    const related =
      state?.quadrants.filter((q) => q.ticker.slice(-6) === lead.slice(-6)) ||
      [];
    const names = new Set(related.map((q) => q.industry));
    const linked = new Set(
      state?.indexLinks
        .filter((l) => related.some((q) => q.technologyId === l.technologyId))
        .map((l) => l.indexId.replace(/^90\./, "")),
    );
    return [...rows].sort(
      (a, b) =>
        Number(linked.has(b.code)) - Number(linked.has(a.code)) ||
        Number(names.has(b.name)) - Number(names.has(a.name)) ||
        (b.change ?? -999) - (a.change ?? -999),
    );
  }, [state?.scan?.sectors, state?.quadrants, state?.indexLinks, lead, demo]);
  const loadDrill = async () => {
    if (demo) return;
    const d = await run<CycleDrill>("drill", {
      date,
      sectorCode: sector,
      lead,
    });
    if (d) {
      setDrill(d);
      setFollowers(d.followers.map((f) => f.symbol));
      setConfirmed(candidate?.representative ?? false);
      setTitle(d.sector.name + "周期");
      const match = matchedBindings(d);
      setBindingId(match.length === 1 ? match[0].id : "");
      void refresh();
    }
  };
  const matchedBindings = (d: CycleDrill) => {
    const linked = new Set(
      state?.indexLinks
        .filter((l) => l.indexId === "90." + d.sector.code)
        .map((l) => l.technologyId),
    );
    const list = state?.bindings || [];
    return linked.size
      ? list.filter((b) => linked.has(b.id))
      : list.filter((b) => b.name === d.sector.name);
  };
  const newCycle = () => {
    if (!drill) return;
    setTitle(drill.sector.name + "周期");
    setReason(analysis?.summary || "");
    setFollowers(drill.followers.map((f) => f.symbol));
    const matches = matchedBindings(drill);
    setBindingId(matches.length === 1 ? matches[0].id : "");
    setForm(true);
  };
  const create = async () => {
    const result = await run<CycleRecord>("create", {
      date,
      sectorCode: sector,
      lead,
      bindingId,
      confirmed,
      name: title,
      reason,
      followers,
    });
    if (result) {
      setForm(false);
      onNavigate("历史周期");
      setSelectedCycle(result.id);
      await refresh();
    }
  };
  const record =
    state?.records.find((r) => r.id === selectedCycle) || state?.records[0];
  useEffect(() => {
    setHistory([]);
    setHistoryWarning("");
    if (!record) return;
    let cancelled = false;
    request<CycleBar[]>({ action: "history", id: record.id })
      .then((rows) => {
        if (!cancelled) setHistory(rows);
      })
      .catch((e) => {
        if (!cancelled) setHistoryWarning(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [record?.id]);
  useEffect(() => {
    setCurrent(null);
    setCurrentError("");
    if (!record || view !== "历史周期") return;
    let cancelled = false;
    setCurrentLoading(true);
    request<Current>({ action: "current", id: record.id })
      .then((r) => {
        if (!cancelled) setCurrent(r);
      })
      .catch((e) => {
        if (!cancelled) setCurrentError(String(e));
      })
      .finally(() => {
        if (!cancelled) setCurrentLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [record?.id, view, date, state?.scan?.fetchedAt]);
  const chain = record
    ? record.binding.parentId
      ? state?.chains[record.binding.id] || []
      : state?.bindings
          .filter((b) => b.parentId === record.binding.id)
          .flatMap((b) => state.chains[b.id] || []) || []
    : [];
  const startup = record ? [record.lead, ...record.followers] : [];
  const participants = current?.stocks.length ? current.stocks : startup;
  const flow = new Map(current?.stocks.map((s) => [s.symbol, s.netFlow]) || []);
  const stageFlows = Object.keys(stageNames).map((stage) => {
    const ids = new Set(
      chain
        .filter((c) => c.stage === stage)
        .flatMap((c) =>
          participants
            .filter((p) =>
              c.companies.some(
                (n) =>
                  n.normalize("NFKC").trim() ===
                  p.name.normalize("NFKC").trim(),
              ),
            )
            .map((p) => p.symbol),
        ),
    );
    const values = [...ids].flatMap((id) =>
      flow.get(id) == null ? [] : [flow.get(id)!],
    );
    return {
      stage,
      net: values.length ? values.reduce((a, b) => a + b, 0) : null,
      covered: values.length,
      total: ids.size,
    };
  });
  const mapped = chain
    .map((c) => ({
      ...c,
      matched: participants.filter((p) =>
        c.companies.some(
          (n) => n.normalize("NFKC").trim() === p.name.normalize("NFKC").trim(),
        ),
      ),
    }))
    .filter((c) => c.matched.length);
  const matchSet = new Set(
    mapped.flatMap((c) => c.matched.map((p) => p.symbol)),
  );
  const [sort, setSort] = useState<{
    key: "change" | "marketCap" | "ratio";
    dir: number;
  }>({ key: "change", dir: -1 });
  const leads = [...visibleLeads].sort(
    (a, b) => sort.dir * ((a[sort.key] ?? 0) - (b[sort.key] ?? 0)),
  );
  const page = Math.min(leadPage, Math.max(1, Math.ceil(leads.length / 5)));
  return (
    <div className="cycle-page">
      {view==="历史周期" && <header className="cycle-header">
        <div>
          <div className="cycle-eyebrow">
            <Activity size={16} /> 市场周期工作台
          </div>
          <h1>周期分析 · {view}</h1>
          <p>从龙头量价异动发现共振题材，建立周期并跟踪产业兑现。</p>
        </div>
        <div className="cycle-header-actions">
          <span>
            <CalendarDays size={15} />{" "}
            {date || state?.today || "—"}
          </span>
        </div>
      </header>}
      {error && (
        <div role="alert" className="cycle-error">
          {error}
        </div>
      )}
      {scanJob && (
        <div className="cycle-job" role="status">
          <Activity size={15} />
          <span>
            行情任务：{scanJob.status} · {scanJob.progress || "等待处理"}
          </span>
          {scanJob.error && <span className="rise">{scanJob.error}</span>}
        </div>
      )}
      {!demo &&
        state?.scan?.warnings.map((w) => (
          <div key={w} className="cycle-warning">
            {w}
          </div>
        ))}
      {view === "今日行情" ? (
        <>
          
            <div className="cycle-main">
              <section className="cycle-card">
                <div className="cycle-card-head">
                  <h3>
                    <TrendingUp size={18} /> 漂亮股异动
                  </h3>
                  <div className="cycle-actions"><small>{demo?"演示数据":date||state?.today}</small>
                    <button
                      className="cycle-secondary"
                      type="button"
                      aria-pressed={demo}
                      onClick={() => {
                        setDemo(!demo);
                        const first = !demo
                          ? demoLeads.find((item) =>
                              matchesCycleFilter(item, filter),
                            )
                          : null;
                        setLead(first?.symbol || "");
                        setSector(
                          first ? demoThemes[first.symbol]?.[0] || "" : "",
                        );
                        resetDrill();
                      }}
                    >
                      {demo ? "退出演示" : "查看演示数据"}
                    </button>
                    <button
                      className="cycle-primary"
                      disabled={!!busy || active(scanJob)}
                      onClick={async () => {
                        setDemo(false);
                        await run("scan");
                        await refresh();
                      }}
                    >
                      <RefreshCw
                        size={16}
                        className={active(scanJob) ? "cycle-spin" : ""}
                      />
                      {busy === "scan"
                        ? "提交中"
                        : active(scanJob)
                          ? scanJob?.status === "queued"
                            ? "排队中"
                            : "采集中"
                          : "采集行情"}
                    </button>
                  </div>
                </div>
                <div className="cycle-filter-summary">
                  <span>
                    {demo ? "演示行情" : date || "真实行情未采集"} · 市值 &gt;{" "}
                    {filter.minCapYi} 亿 · 涨幅 &gt; {filter.minChange}% · 量能
                    ≥ {filter.minVolume} 倍
                  </span>
                  <button
                    type="button"
                    className="cycle-link"
                    aria-expanded={editingFilter}
                    onClick={() => {
                      setFilterDraft({
                        minCapYi: String(filter.minCapYi),
                        minChange: String(filter.minChange),
                        minVolume: String(filter.minVolume),
                      });
                      setEditingFilter(!editingFilter);
                    }}
                  >
                    {editingFilter ? "收起配置" : "配置规则"}
                  </button>
                </div>
                {!demo && (
                  <small className="cycle-filter-note">
                    真实采集基础门槛：市值 &gt; 500 亿、涨幅 &gt; 5%、量能 ≥ 2
                    倍；此处可进一步收紧筛选。
                  </small>
                )}
                {editingFilter && (
                  <form
                    className="cycle-filter-editor"
                    onSubmit={(e) => {
                      e.preventDefault();
                      updateFilter({
                        minCapYi: Number(filterDraft.minCapYi),
                        minChange: Number(filterDraft.minChange),
                        minVolume: Number(filterDraft.minVolume),
                        representative: false,
                      });
                      setEditingFilter(false);
                    }}
                  >
                    {(["minCapYi", "minChange", "minVolume"] as const).map(
                      (key, i) => (
                        <label key={key}>
                          {["市值下限（亿）", "涨幅下限（%）", "量能倍数"][i]}
                          <input
                            required
                            type="number"
                            step="any"
                            min={[500, 5, 2][i]}
                            max={[100000, 20, 100][i]}
                            value={filterDraft[key]}
                            onChange={(e) =>
                              setFilterDraft({
                                ...filterDraft,
                                [key]: e.target.value,
                              })
                            }
                          />
                        </label>
                      ),
                    )}
                    <button className="cycle-primary">保存</button>
                  </form>
                )}
                {leads.length ? (
                  <div className="cycle-table-wrap cycle-five">
                    <table>
                      <thead>
                        <tr>
                          <th>股票</th>
                          {(["change", "marketCap", "ratio"] as const).map(
                            (key, i) => (
                              <th
                                key={key}
                                aria-sort={
                                  sort.key === key
                                    ? sort.dir === 1
                                      ? "ascending"
                                      : "descending"
                                    : "none"
                                }
                              >
                                <button
                                  className="cycle-link"
                                  onClick={() => {
                                    setSort({
                                      key,
                                      dir: sort.key === key ? -sort.dir : -1,
                                    });
                                    setLeadPage(1);
                                  }}
                                >
                                  {["涨幅", "市值", "量能倍数"][i]}
                                  {sort.key === key
                                    ? sort.dir === 1
                                      ? " ↑"
                                      : " ↓"
                                    : " ↕"}
                                </button>
                              </th>
                            ),
                          )}
                          <th>投资机会 / 技术象限</th>
                        </tr>
                      </thead>
                      <tbody>
                        {leads.slice((page - 1) * 5, page * 5).map((s) => (
                          <tr
                            key={s.symbol}
                            className={lead === s.symbol ? "selected" : ""}
                            onClick={() => selectLead(s)}
                          >
                            <td>
                              <a
                                target="_blank"
                                rel="noopener noreferrer"
                                href={
                                  "https://xueqiu.com/S/" +
                                  s.symbol.toUpperCase()
                                }
                                className="cycle-stock-button"
                                title="新窗口打开雪球"
                              >
                                <span
                                  className={
                                    s.representative && qualifiesVolume(s.ratio)
                                      ? "cycle-tag leader"
                                      : "cycle-tag"
                                  }
                                >
                                  {s.name}
                                </span>
                                <ArrowRight size={13} />
                              </a>
                              <small>
                                {s.symbol.slice(2)} ·{" "}
                                {s.ratio === null
                                  ? "量能缺失"
                                  : s.representative
                                    ? "核心名单匹配"
                                    : "代表性待核验"}
                              </small>
                            </td>
                            <td className={trend(s.change)}>{pct(s.change)}</td>
                            <td>{money(s.marketCap)}</td>
                            <td>
                              {s.ratio == null
                                ? "待核验"
                                : s.ratio.toFixed(2) + "×"}
                            </td>
                            <td>
                              {demo ? (
                                <span className="cycle-muted">
                                  演示数据 · 未评估
                                </span>
                              ) : (
                                <Quadrants
                                  rows={state?.quadrants || []}
                                  ticker={s.symbol}
                                />
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <AppPagination
                      page={page}
                      pageSize={5}
                      count={leads.length}
                      onPage={setLeadPage}
                    />
                  </div>
                ) : (
                  <Empty>
                    {demo
                      ? "演示数据不满足当前筛选规则。"
                      : state?.scan
                        ? "本次未发现满足当前筛选规则的候选股。"
                        : "点击采集行情，或查看演示数据。"}
                  </Empty>
                )}
              </section>
              <section className="cycle-card">
                <div className="cycle-card-head">
                  <h3>
                    <ChartCandlestick size={18} /> 题材共振下钻
                  </h3>
                  {candidate && (
                    <span
                      className={
                        candidate.representative
                          ? "cycle-tag leader"
                          : "cycle-tag"
                      }
                    >
                      {candidate.name}
                    </span>
                  )}
                </div>
                {candidate ? (
                  <>
                    <div className="cycle-select-row">
                      <select
                        aria-label="选择板块"
                        value={sector}
                        onChange={(e) => {
                          const s = sectors.find(
                            (s) => s.code === e.target.value,
                          );
                          if (s) selectSector(s);
                        }}
                      >
                        <option value="">选择所属板块</option>
                        {chosenSector &&
                          !sectors.some((s) => s.code === sector) && (
                            <option value={sector}>{chosenSector.name}</option>
                          )}
                        {sectors.map((s) => (
                          <option key={s.code} value={s.code}>
                            {s.name} · {pct(s.change)}
                          </option>
                        ))}
                      </select>
                      <button
                        className="cycle-secondary"
                        disabled={!sector || !!busy || demo}
                        onClick={loadDrill}
                      >
                        {demo
                          ? "演示下钻"
                          : busy === "drill"
                            ? "查询中"
                            : "核验并下钻"}
                      </button>
                    </div>
                    {shownDrill ? (
                      <>
                        <div className="cycle-kline-title">
                          <strong>{shownDrill.sector.name}</strong>
                          <span className={trend(shownDrill.sector.change)}>
                            {pct(shownDrill.sector.change)}
                          </span>
                          <small>
                            {demo
                              ? "演示曲线与共振关系"
                              : `主力净流入 ${money(shownDrill.sector.netFlow)}`}
                          </small>
                        </div>
                        {shownDrill.bars.length ? (
                          <OverviewIndexChart
                            bars={shownDrill.bars.map((b) => ({
                              ...b,
                              volume: b.volume ?? null,
                            }))}
                          />
                        ) : (
                          <Empty>暂无日线</Empty>
                        )}
                        <small>成交量 · MA5 / MA10 / MA20 / MA60</small>
                        <h4>板块个股热力图 · 成交额 Top 10 · {shownDrill.sector.name}</h4>
                        <div className="cycle-heat-grid">
                          {(
                            shownDrill.members ?? [
                              candidate,
                              ...shownDrill.followers,
                            ]
                          ).slice().sort((a,b)=>(b.turnover??0)-(a.turnover??0)).slice(0,10).map((q) => (
                            <a
                              key={q.symbol}
                              target="_blank"
                              rel="noopener noreferrer"
                              href={
                                "https://xueqiu.com/S/" + q.symbol.toUpperCase()
                              }
                              style={{
                                background:
                                  q.change == null || !q.change
                                    ? "#687481"
                                    : q.change > 0
                                      ? "#ad3041"
                                      : "#127451",
                                opacity: Math.min(
                                  1,
                                  0.78 + Math.abs(q.change ?? 0) / 40,
                                ),
                              }}
                            >
                              {q.name}
                              <br />
                              {pct(q.change)}
                            </a>
                          ))}
                        </div>
                        {shownDrill.warnings.map((w) => (
                          <div key={w} className="cycle-warning">
                            {w}
                          </div>
                        ))}
                        <h4>跟随启动个股 · {shownDrill.followers.length} 只</h4>
                        <div className="cycle-table-wrap cycle-five">
                          <table>
                            <thead>
                              <tr>
                                <th>股票</th>
                                <th>涨幅</th>
                                <th>市值</th>
                                <th>量能倍数</th>
                                <th>投资机会 / 技术象限</th>
                              </tr>
                            </thead>
                            <tbody>
                              {shownDrill.followers
                                .slice((followPage - 1) * 5, followPage * 5)
                                .map((f) => (
                                  <tr key={f.symbol}>
                                    <td>
                                      <a
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        href={
                                          "https://xueqiu.com/S/" +
                                          f.symbol.toUpperCase()
                                        }
                                      >
                                        {f.name}
                                      </a>
                                      <small>{f.symbol.slice(2)}</small>
                                    </td>
                                    <td className={trend(f.change)}>
                                      {pct(f.change)}
                                    </td>
                                    <td>{money(f.marketCap)}</td>
                                    <td>
                                      {f.ratio == null
                                        ? "待核验"
                                        : f.ratio.toFixed(2) + "×"}
                                    </td>
                                    <td>
                                      {demo ? (
                                        <span className="cycle-muted">
                                          成长机会 / 技术突破（演示）
                                        </span>
                                      ) : (
                                        <Quadrants
                                          rows={state?.quadrants || []}
                                          ticker={f.symbol}
                                        />
                                      )}
                                    </td>
                                  </tr>
                                ))}
                            </tbody>
                          </table>
                          <AppPagination
                            page={Math.min(
                              followPage,
                              Math.max(
                                1,
                                Math.ceil(shownDrill.followers.length / 5),
                              ),
                            )}
                            pageSize={5}
                            count={shownDrill.followers.length}
                            onPage={setFollowPage}
                          />
                        </div>
                        {!shownDrill.followers.length && (
                          <Empty>暂无符合条件的跟随股票</Empty>
                        )}
                      </>
                    ) : (
                      <Empty>
                        选择一个实际包含该股票的行业或题材，核验其同板块共振。
                      </Empty>
                    )}
                  </>
                ) : (
                  <Empty>点击上方异动股票开始下钻。</Empty>
                )}
              </section>
              <section className="cycle-card">
                <div className="cycle-card-head">
                  <h3>
                    <Sparkles size={18} /> AI 启动原因分析
                  </h3>
                  <div className="cycle-actions">
                    <button
                      className="cycle-secondary"
                      disabled={!drill || !!busy || active(newsJob) || demo}
                      onClick={async () => {
                        await run("news", { date, sectorCode: sector, lead });
                        await refresh();
                      }}
                    >
                      <Sparkles size={14} />
                      {busy === "news"
                        ? "提交中"
                        : active(newsJob)
                          ? newsJob?.status === "queued"
                            ? "排队中"
                            : "分析中"
                          : "分析近90天"}
                    </button>
                    <button
                      className="cycle-primary"
                      disabled={!drill || !!busy || demo}
                      onClick={newCycle}
                    >
                      <Plus size={15} /> 新建周期
                    </button>
                  </div>
                </div>
                {newsJob && (
                  <div className="cycle-job">
                    {newsJob.status} · {newsJob.progress} {newsJob.error}
                  </div>
                )}
                {demo ? (
                  <Empty>
                    演示数据仅用于查看布局与联动。切换真实行情后可分析启动原因。
                  </Empty>
                ) : (
                  <Analysis analysis={analysis} />
                )}
              </section>
              {form && drill && candidate && !demo && (
                <section className="cycle-card cycle-form">
                  <div className="cycle-card-head">
                    <h3>新建周期</h3>
                    <button
                      className="cycle-secondary"
                      onClick={() => setForm(false)}
                    >
                      取消
                    </button>
                  </div>
                  <div className="cycle-form-grid">
                    <label>
                      周期名称
                      <input
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        maxLength={80}
                      />
                    </label>
                    <label>
                      起始交易日
                      <input value={date} readOnly />
                    </label>
                    <label>
                      绑定产业候选池
                      <select
                        value={bindingId}
                        onChange={(e) => setBindingId(e.target.value)}
                      >
                        <option value="">选择一级或二级产业</option>
                        {state?.bindings.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.parent
                              ? b.parent + " / " + b.name
                              : "一级 · " + b.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {!bindingId && (
                    <div className="cycle-warning">
                      未匹配到唯一现有产业，请手动选择；若不存在，
                      <button
                        className="cycle-link"
                        onClick={() => onNavigate("产业候选池")}
                      >
                        前往产业候选池新增
                      </button>{" "}
                      后返回。
                    </div>
                  )}
                  <label className="cycle-check">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(e) => setConfirmed(e.target.checked)}
                    />{" "}
                    确认 {candidate.name} 是该行业龙头或代表性企业
                  </label>
                  <div className="cycle-tag-row">
                    <span className="cycle-tag leader">{candidate.name}</span>
                    {drill.followers.map((f) => (
                      <button
                        key={f.symbol}
                        type="button"
                        className={`cycle-tag ${followers.includes(f.symbol) ? "chosen" : ""}`}
                        aria-pressed={followers.includes(f.symbol)}
                        onClick={() =>
                          setFollowers((old) =>
                            old.includes(f.symbol)
                              ? old.filter((x) => x !== f.symbol)
                              : [...old, f.symbol],
                          )
                        }
                      >
                        {f.name}
                      </button>
                    ))}
                  </div>
                  <label>
                    启动原因
                    <textarea
                      rows={5}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="AI分析结果将预填，也可人工补充。"
                    />
                  </label>
                  {analysis && (
                    <button
                      className="cycle-link"
                      onClick={() => setReason(analysis.summary)}
                    >
                      填入当前 AI 分析
                    </button>
                  )}
                  <div className="cycle-actions">
                    <button
                      className="cycle-primary"
                      disabled={
                        !!busy ||
                        !bindingId ||
                        !confirmed ||
                        !reason.trim() ||
                        !title.trim()
                      }
                      onClick={create}
                    >
                      保存周期并记录行情手记
                    </button>
                  </div>
                </section>
              )}
            </div>
        </>
      ) : (
        <div className="cycle-track">
          <aside className="cycle-card cycle-list">
            <h3>已记录周期</h3>
            {state?.records.length ? (
              state.records.map((r) => (
                <button
                  key={r.id}
                  className={record?.id === r.id ? "active" : ""}
                  onClick={() => setSelectedCycle(r.id)}
                >
                  <strong>{r.name}</strong>
                  <small>
                    {r.date} · {r.binding.name}
                  </small>
                  <span className="cycle-tag leader">{r.lead.name}</span>
                </button>
              ))
            ) : (
              <Empty>暂无周期。可从今日异动建立。</Empty>
            )}
          </aside>
          <main className="cycle-track-detail">
            {record ? (
              <>
                <section className="cycle-card">
                  <div className="cycle-card-head">
                    <div>
                      <h2>{record.name}</h2>
                      <small>
                        {record.date} 启动 ·{" "}
                        {record.binding.parent
                          ? record.binding.parent + " / "
                          : ""}
                        {record.binding.name}
                      </small>
                    </div>
                    <button
                      className="cycle-secondary"
                      onClick={() => onNavigate("行情手记")}
                    >
                      查看行情手记
                    </button>
                  </div>
                  <div className="cycle-tag-row">
                    <span className="cycle-tag leader">{record.lead.name}</span>
                    {record.followers.map((f) => (
                      <span className="cycle-tag chosen" key={f.symbol}>
                        {f.name}
                      </span>
                    ))}
                  </div>
                  <div className="cycle-kline-title">
                    <strong>{record.sector.name} · 日K线</strong>
                    <small>{history.at(-1)?.date || "读取中"}</small>
                  </div>
                  {historyWarning && (
                    <div className="cycle-warning">{historyWarning}</div>
                  )}
                  <Candles bars={history} />
                </section>
                <section className="cycle-card">
                  <h3>产业逻辑与催化剂</h3>
                  <p>
                    {record.binding.definition ||
                      "一级领域或产业尚无已保存定义。"}
                  </p>
                  <h4>启动原因</h4>
                  <p>{record.reason}</p>
                  <Analysis analysis={record.analysis} />
                </section>
                <section className="cycle-card">
                  <div className="cycle-card-head">
                    <h3>产业链共振与四象限</h3>
                    <small>
                      {currentLoading
                        ? "正在读取个股资金"
                        : current
                          ? "资金日期 " + current.date
                          : "仅启动快照"}
                    </small>
                  </div>
                  {currentError && (
                    <div className="cycle-warning">{currentError}</div>
                  )}
                  {current?.warning && (
                    <div className="cycle-warning">{current.warning}</div>
                  )}
                  <div className="cycle-kline-title">
                    <strong>板块主力净流入</strong>
                    <span className={trend(current?.sector?.netFlow)}>
                      {money(current?.sector?.netFlow)}
                    </span>
                    <small>
                      当前共振股票与原启动股票 ·
                      分环节净额仅合计有数据个股，跨环节不可重复相加
                    </small>
                  </div>
                  <div className="cycle-chain">
                    {Object.entries(stageNames).map(([key, label]) => (
                      <div key={key}>
                        <h4>{label}</h4>
                        <strong
                          className={trend(
                            stageFlows.find((s) => s.stage === key)?.net,
                          )}
                        >
                          {money(stageFlows.find((s) => s.stage === key)?.net)}
                        </strong>
                        <small>
                          覆盖{" "}
                          {stageFlows.find((s) => s.stage === key)?.covered ||
                            0}
                          /{stageFlows.find((s) => s.stage === key)?.total || 0}
                        </small>
                        {mapped
                          .filter((c) => c.stage === key)
                          .map((c, i) => (
                            <div className="cycle-chain-node" key={i}>
                              <strong>{c.title}</strong>
                              <small>
                                {c.industry} · {c.logic}
                              </small>
                              {c.matched.map((p) => (
                                <span
                                  className={
                                    p.symbol === record.lead.symbol
                                      ? "cycle-tag leader"
                                      : "cycle-tag chosen"
                                  }
                                  key={p.symbol}
                                >
                                  {p.name}
                                </span>
                              ))}
                            </div>
                          ))}
                        {!mapped.some((c) => c.stage === key) && (
                          <small>未匹配</small>
                        )}
                      </div>
                    ))}
                  </div>
                  {participants.some((p) => !matchSet.has(p.symbol)) && (
                    <p className="cycle-muted">
                      未映射：
                      {participants
                        .filter((p) => !matchSet.has(p.symbol))
                        .map((p) => p.name)
                        .join("、")}
                    </p>
                  )}
                  <div className="cycle-table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>股票</th>
                          <th>{current ? "当前涨幅" : "启动日涨幅"}</th>
                          <th>主力净流入</th>
                          <th>当前技术与投资机会四象限</th>
                        </tr>
                      </thead>
                      <tbody>
                        {participants.map((p) => (
                          <tr key={p.symbol}>
                            <td>
                              <span
                                className={
                                  p.symbol === record.lead.symbol
                                    ? "cycle-tag leader"
                                    : "cycle-tag"
                                }
                              >
                                {p.name}
                              </span>
                            </td>
                            <td className={trend(p.change)}>{pct(p.change)}</td>
                            <td className={trend(flow.get(p.symbol))}>
                              {money(flow.get(p.symbol))}
                            </td>
                            <td>
                              <Quadrants
                                rows={state?.quadrants || []}
                                ticker={p.symbol}
                                binding={record.binding}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
                <section className="cycle-card">
                  <Heatmap sectors={state?.scan?.sectors || []} />
                  <small>全市场快照：{date || "—"}</small>
                </section>
              </>
            ) : (
              <Empty>选择一个周期查看完整跟踪详情。</Empty>
            )}
          </main>
        </div>
      )}
    </div>
  );
}
