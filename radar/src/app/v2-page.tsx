"use client";
import { useUrlTab } from "./use-url-tab";
import { AccessibleTabBar } from "./accessible-tab-bar";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  CircleAlert,
  CircleDot,
  Database,
  LayoutDashboard,
  NotebookPen,
  BookOpen,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Rss,
  Search,
  Settings,
  Sparkles,
} from "lucide-react";
import { TopicPlazaPage } from "./topic-plaza-page";
import { IndustryIndexPage } from "./industry-index-page";
import { MarketJournalPage } from "./market-journal-page";
import { PlaybookPage } from "./playbook-page";
import { MarketEmotionPage } from "./market-emotion-page";
import { CyclePage } from "./cycle-page";
import { CapitalFlowPage } from "./capital-flow-page";
import { InvestmentCalendarPage } from "./investment-calendar-page";
import { ClsTelegraphPage } from "./cls-telegraph-page";
import { AppPagination } from "./app-pagination";
import { IndustryWorkspace } from "./industry-workspace";
import { StockResearchPage, type StockData } from "./stock-research-page";
import { InformationLibrary, InformationSources } from "./information-center";
import { ArticleDateRulesPage } from "./article-date-rules-page";
import { DataSyncPage } from "./data-sync-page";
import { V2Overview } from "./v2-overview";
import { forecastEstimateUsable } from "@/lib/v2/forecast";
import { displayCoreLeaders } from "@/lib/v2/candidate-summary";
import { chipTone } from "@/lib/v2/tag-tone";
import { completedJobs, type JobCompletion } from "@/lib/v2/job-completion";
import type { MapEditRow } from "@/lib/v2/industry-map-edits";
import "./app-saas.css";
import "./v2.css";

type Row = Record<string, any>;
type Data = {
  domains: Row[];
  tags: Row[];
  forecastInstitutionRules: Row[];
  technologies: Row[];
  discoveries: Row[];
  discoveryProfiles: Row[];
  industryPortraits: Row[];
  industryIndexLinks: {technologyId:string;indexId:string}[];
  industryMapEdits: MapEditRow[];
  evidence: Row[];
  legacyInformation: Row[];
  legacyDecisionAlerts: Row[];
  informationReadStates: Row[];
  informationStockLinks: Row[];
  gates: Row[];
  events: Row[];
  routes: Row[];
  rsshubArticles: Row[];
  rsshubArticleCounts: Row[];
  profiles: Row[];
  activeProfileId: string | null;
  jobs: Row[];
  portraitRuns: Row[];
  activeJobs: Row[];
  leaders: Row[];
  aiRuns: Row[];
  configurationErrors: Row[];
};
const empty: Data = {
  domains: [],
  tags: [],
  forecastInstitutionRules: [],
  technologies: [],
  discoveries: [],
  discoveryProfiles: [],
  industryPortraits: [],
  industryIndexLinks: [],
  industryMapEdits: [],
  evidence: [],
  legacyInformation: [],
  legacyDecisionAlerts: [],
  informationReadStates: [],
  informationStockLinks: [],
  gates: [],
  events: [],
  routes: [],
  rsshubArticles: [],
  rsshubArticleCounts: [],
  profiles: [],
  activeProfileId: null,
  jobs: [],
  portraitRuns: [],
  activeJobs: [],
  leaders: [],
  aiRuns: [],
  configurationErrors: [],
};
const sections = [
  { label: "总览", icon: LayoutDashboard, children: ["总览"] },
  { label: "周期分析", icon: CircleDot, children: ["历史周期"] },
  { label: "宏观视角", icon: NotebookPen, children: ["行情手记", "资本流向", "市场情绪", "电报", "投资日历"] },
  { label: "战术执行", icon: BookOpen, children: ["战术手册"] },
  {
    label: "产业发现",
    icon: Search,
    children: ["产业候选池", "话题广场", "产业指数", "标签管理"],
  },
  {
    label: "产业研究",
    icon: Sparkles,
    children: ["产业链研究", "股票研究"],
  },
  {
    label: "信息中心",
    icon: Database,
    children: ["信息库"],
  },
  { label: "系统配置", icon: Settings, children: ["AI配置", "RSSHub路由", "文章规则", "数据同步"] },
] as const;
const displayDate = (value: unknown) =>
  value ? new Date(String(value)).toLocaleString("zh-CN") : "—";
const aiRunNames: Record<string, string> = {
  "industry-portrait": "产业链画像",
  "company-stage": "企业产业阶段逐篇研判",
  "company-stage-article": "企业产业阶段文章研判",
  "stock-portrait": "赢家画像",
  "technology": "产业方向分析",
  "leader-discovery": "产业方向发现分析",
  "responses-web-search": "联网资料检索",
  "deepseek-search": "联网资料检索",
  "deepseek-fetch": "网页原文获取",
  "technology-thesis": "技术论点分析",
  "technology-profile": "产业方向资料研判",
  "technology-l1-screen": "核心企业 L1 筛选",
  "technology-forecast-selection": "预测机构选择",
  "technology-forecast-institution": "预测机构分析",
  "discovery-profile": "发现资料补全",
  "industry-demand": "产业需求与瓶颈分析",
  "industry-routes": "竞争技术路径分析",
  "industry-company": "公司产业链位置核查",
  "stock-winner-discovery": "A 股相关公司发现",
  "stock-winner-company": "A 股赢家画像分析",
  "stock-opportunity": "A 股投资机会分析",
  "stock-opportunity-batch": "A 股投资机会批量分析",
  "stock-opportunity-factors": "产业机会因子核查",
};
const aiRunStatus: Record<string, string> = {
  running: "执行中",
  success: "成功",
  partial: "部分完成",
  interrupted: "已中断",
  cancelled: "已取消",
  insufficient: "证据不足",
  error: "失败",
};
const text = (value: unknown) => String(value ?? "");
const parse = (value: unknown, fallback: any) => {
  try {
    return JSON.parse(String(value));
  } catch {
    return fallback;
  }
};
const errorText = (value: unknown) =>
  value instanceof Error ? value.message : String(value);
function Field({
  label,
  name,
  defaultValue = "",
  placeholder = "",
  required = false,
  type = "text",
}: {
  label: string;
  name: string;
  defaultValue?: string;
  placeholder?: string;
  required?: boolean;
  type?: string;
}) {
  return (
    <label className="v2-field">
      <span>{label}</span>
      <input
        name={name}
        type={type}
        defaultValue={defaultValue}
        placeholder={placeholder}
        required={required}
      />
    </label>
  );
}
function Textarea({
  label,
  name,
  defaultValue = "",
  placeholder = "",
}: {
  label: string;
  name: string;
  defaultValue?: string;
  placeholder?: string;
}) {
  return (
    <label className="v2-field v2-wide">
      <span>{label}</span>
      <textarea
        name={name}
        defaultValue={defaultValue}
        placeholder={placeholder}
        rows={3}
      />
    </label>
  );
}
function Select({
  label,
  name,
  items,
  defaultValue = "",
  required = false,
}: {
  label: string;
  name: string;
  items: Array<{ value: string; label: string }>;
  defaultValue?: string;
  required?: boolean;
}) {
  return (
    <label className="v2-field">
      <span>{label}</span>
      <select name={name} defaultValue={defaultValue} required={required}>
        <option value="">请选择</option>
        {items.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </select>
    </label>
  );
}
function Panel({
  title,
  description,
  children,
  actions,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <section className="panel v2-panel">
      <div className="panel-title">
        <div>
          <h2>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}
export default function V2Page() {
  const jobStatuses = useRef<Map<string, string> | null>(null);
  const monitoringStartedAt = useRef(Date.now());
  const soundContext = useRef<AudioContext | null>(null);
  const snapshotGeneration = useRef(0);
  const snapshotRequest = useRef<AbortController | null>(null);
  const [data, setData] = useState<Data>(empty);
  const [stockCache, setStockCache] = useState<{data:StockData;revision:string}|null>(null);
  const onStockData = useCallback((next: StockData, revision: string) => setStockCache({data:next,revision}), []);
  const [view, updateView] = useState("总览");
  const setView = (next:string) => { const url=new URL(window.location.href);url.searchParams.set("view",next);window.history.pushState(null,"",url);updateView(next); };
  const [viewRestored, setViewRestored] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [closedNavGroups, setClosedNavGroups] = useState<string[]>(() =>
    sections.filter((group) => group.children.length > 1 && group.label !== "周期分析").map((group) => group.label),
  );
  const toggleNavGroup = (label: string) =>
    setClosedNavGroups((current) =>
      current.includes(label) ? current.filter((item) => item !== label) : [...current, label],
    );
  const [selectedId, updateSelectedId] = useState("");
  const setSelectedId=useCallback((id:string)=>{const url=new URL(window.location.href);if(id)url.searchParams.set("industry",id);else url.searchParams.delete("industry");window.history.replaceState(null,"",url);updateSelectedId(id);},[]);
  const [editingTechnologyId, setEditingTechnologyId] = useState("");
  const [editingDomainId, setEditingDomainId] = useState("");
  const [editingDomainName, setEditingDomainName] = useState("");
  const [tagTab, setTagTab] = useUrlTab("tagTab","media",["media","company","forecast"] as const);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (notice !== "RSSHub 拉取完成") return;
    const timer = window.setTimeout(() => setNotice((current) => current === "RSSHub 拉取完成" ? "" : current), 2000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const [profileId, setProfileId] = useState("");
  const [aiConfigTab, setAiConfigTab] = useUrlTab("aiConfigTab","server",["server","logs"] as const);
  const [logPage, setLogPage] = useState(1);
  const [logs, setLogs] = useState<{
    items: Row[];
    total: number;
    page: number;
    pageSize: number;
  }>({ items: [], total: 0, page: 1, pageSize: 10 });
  const [profileDraft, setProfileDraft] = useState<Row>({});
  const selected =
    data.technologies.find((item) => item.id === selectedId) ||
    data.technologies[0];
  const selectedProfile =
    profileId === "__new__"
      ? undefined
      : data.profiles.find((item) => item.id === profileId) || data.profiles[0];
  const watched = data.technologies.filter(
    (item) => item.watch_state === "watched",
  );
  const pendingJobs = data.activeJobs;
  const activeJob = (kind: string, subjectId: string) =>
    pendingJobs.find((job) => job.kind === kind && job.subject_id === subjectId);
  const jobButtonLabel = (job: Row | undefined, idle: string) =>
    job?.status === "running" ? "分析中" : job ? "排队中" : idle;
  const domainOptions = data.domains.map((item) => ({
    value: item.id,
    label: item.name,
  }));
  useEffect(() => {
    const url=new URL(window.location.href);
    const saved = url.searchParams.get("view") || window.sessionStorage.getItem("radar-v2-current-view");
    if(url.searchParams.get("industry"))setSelectedId(url.searchParams.get("industry")!);
    if (["周期","今日行情","待办管理"].includes(saved||"")) updateView("总览");
    else if (saved === "产业研究工作台") updateView("产业链研究");
    else if (["证据库", "事件监控", "催化剂监控", "退出与再评估"].includes(saved || "")) updateView("信息库");
    else if (saved && sections.some((section) => (section.children as readonly string[]).includes(saved))) updateView(saved);
    setViewRestored(true);
    const restore=()=>{const u=new URL(window.location.href);const v=u.searchParams.get("view")||"总览";if(["周期","今日行情","待办管理"].includes(v))updateView("总览");else if(["催化剂监控","退出与再评估"].includes(v))updateView("信息库");else if(sections.some(g=>(g.children as readonly string[]).includes(v)))updateView(v);setSelectedId(u.searchParams.get("industry")||"");};
    window.addEventListener("popstate",restore);
    return ()=>window.removeEventListener("popstate",restore);
  }, []);
  useEffect(() => {
    if (viewRestored) window.sessionStorage.setItem("radar-v2-current-view", view);
  }, [view, viewRestored]);
  const load = useCallback(async () => {
    snapshotRequest.current?.abort();
    const controller = new AbortController();
    snapshotRequest.current = controller;
    const generation = ++snapshotGeneration.current;
    try {
      const response = await fetch("/api/v2", { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      if (generation === snapshotGeneration.current) setData(body);
    } catch (cause) {
      if (!controller.signal.aborted && generation === snapshotGeneration.current) setError(errorText(cause));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const unlockSound = () => {
      const context = soundContext.current || new AudioContext();
      soundContext.current = context;
      if (context.state === "suspended") void context.resume();
    };
    window.addEventListener("pointerdown", unlockSound);
    window.addEventListener("keydown", unlockSound);
    return () => {
      window.removeEventListener("pointerdown", unlockSound);
      window.removeEventListener("keydown", unlockSound);
      void soundContext.current?.close();
      soundContext.current = null;
    };
  }, []);
  useEffect(() => {
    let stopped = false;
    let checking = false;
    const checkJobs = async () => {
      if (checking || stopped) return;
      checking = true;
      try {
        const response = await fetch("/api/v2?view=jobs", { cache: "no-store", signal: AbortSignal.timeout(15000) });
        if (!response.ok) return;
        const { jobs, activeJobs } = (await response.json()) as { jobs: (JobCompletion & Row)[]; activeJobs: Row[] };
        if (stopped) return;
        const previous = jobStatuses.current;
        const finished = previous
          ? completedJobs(previous, jobs, monitoringStartedAt.current)
          : [];
        jobStatuses.current = new Map(jobs.map((job) => [job.id, job.status]));
        setData((current) => ({ ...current, jobs, activeJobs }));
        if (finished.length) {
          const context = soundContext.current;
          if (context?.state === "running") {
            const start = context.currentTime + 0.02;
            // Four notes span about 2.7 seconds for every completed AI job.
            for (const [index, frequency] of [523.25, 659.25, 783.99, 1046.5].entries()) {
              const oscillator = context.createOscillator();
              const gain = context.createGain();
              const at = start + index * 0.52;
              const duration = index === 3 ? 1.1 : 0.8;
              oscillator.type = "sine";
              oscillator.frequency.value = frequency;
              gain.gain.setValueAtTime(0, at);
              gain.gain.linearRampToValueAtTime(0.2, at + 0.035);
              gain.gain.setValueAtTime(0.2, at + 0.16);
              gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
              oscillator.connect(gain).connect(context.destination);
              oscillator.start(at);
              oscillator.stop(at + duration);
            }
          }
          await load();
        }
      } catch {
        // A transient polling failure must not interrupt the page.
      } finally {
        checking = false;
      }
    };
    void checkJobs();
    const timer = window.setInterval(() => void checkJobs(), 4000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [load]);
  useEffect(() => {
    if (view !== "AI配置" || aiConfigTab !== "logs") return;
    fetch(`/api/v2?view=logs&kind=ai&page=${logPage}`, {
      cache: "no-store",
    })
      .then((r) => r.json())
      .then(setLogs)
      .catch((cause) => setError(errorText(cause)));
  }, [
    view,
    aiConfigTab,
    logPage,
    data.aiRuns.length,
  ]);
  async function run(action: string, payload: Row = {}, success = "已保存") {
    setBusy(action);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/v2", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, payload }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "操作失败");
      snapshotGeneration.current++;
      setData(body.snapshot);
      setNotice(success);
      return body.result ?? true;
    } catch (cause) {
      setError(errorText(cause));
      return null;
    } finally {
      setBusy("");
    }
  }
  function submit(action: string, convert?: (values: Row) => Row) {
    return async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const form = event.currentTarget;
      const values = Object.fromEntries(new FormData(form).entries());
      const result = await run(action, convert ? convert(values) : values);
      if (result !== null && (action.endsWith(".create") || action.endsWith(".add"))) form.reset();
    };
  }
  function reviewItem(
    entity: "evidence" | "thesis" | "gate" | "event",
    id: string,
    decision: string,
  ) {
    const note = window.prompt("请填写复核理由和原文核对结果：");
    if (!note) return;
    void run("review", { entity, id, decision, note }, "复核决定已记录");
  }
  return (
    <div className="shell saas-shell v2-shell" data-collapsed={collapsed} data-industry={view === "产业链研究"}>
      <aside className="sidebar">
        <button className="brand" onClick={() => setView("总览")}>
          <span className="brand-mark">
            <CircleDot size={21} />
          </span>
          <span className="brand-copy">
            投资技术雷达<small>RESEARCH WORKSPACE 2.0</small>
          </span>
        </button>
        <div className="workspace">
          <span className="workspace-symbol">
            <Bot size={16} />
          </span>
          <span className="workspace-copy">
            技术投资研究空间<small>证据 · 论点 · 里程碑</small>
          </span>
        </div>
        <div className="nav-heading">研究工作台</div>
        <nav aria-label="主导航">
          {sections.map((group) => {
            const Icon = group.icon;
            const hasSubnav = group.children.length > 1;
            const subnavOpen = !closedNavGroups.includes(group.label);
            const subnavId = `app-subnav-${group.label}`;
            return (
              <div
                className="app-nav-group app-nav-info-group"
                key={group.label}
              >
                <div className="app-nav-parent">
                  <button
                    type="button"
                    className="app-nav-icon-button"
                    aria-label={hasSubnav ? `${subnavOpen ? "收起" : "展开"}${group.label}二级菜单` : `打开${group.label}`}
                    aria-expanded={hasSubnav ? subnavOpen : undefined}
                    aria-controls={hasSubnav ? subnavId : undefined}
                    onClick={() => {
                      if (!hasSubnav) { setView(group.children[0]); return; }
                      if (collapsed) {
                        setCollapsed(false);
                        setClosedNavGroups((current) => current.filter((item) => item !== group.label));
                      } else toggleNavGroup(group.label);
                    }}
                  >
                    <Icon size={18} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="app-nav-label-button"
                    aria-expanded={hasSubnav ? subnavOpen : undefined}
                    aria-controls={hasSubnav ? subnavId : undefined}
                    onClick={() => {
                      if (hasSubnav) toggleNavGroup(group.label);
                      else setView(group.children[0]);
                    }}
                  >
                    <span className="nav-text">{group.label}</span>
                  </button>
                </div>
                {hasSubnav && (
                  <div className="app-subnav" id={subnavId} hidden={!subnavOpen}>
                    {group.children.map((child) => (
                      <button
                        key={child}
                        className={view === child ? "active" : ""}
                        onClick={() => setView(child)}
                      >
                        {child}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
        <div className="sidebar-note">
          <div className="live-dot" />
          研究闭环<p>技术瓶颈 → 商业论点 → 项目门槛 → 原文复核</p>
          <small>
            {data.activeProfileId ? "AI CONNECTED" : "AI NOT CONFIGURED"}
          </small>
        </div>
        <button
          className="sidebar-collapse"
          onClick={() => setCollapsed(!collapsed)}
          aria-label={collapsed ? "展开导航" : "折叠导航"}
        >
          {collapsed ? (
            <PanelLeftOpen size={17} />
          ) : (
            <PanelLeftClose size={17} />
          )}
        </button>
      </aside>
      <main className="app-main">
        <div className="content">
          {view !== "产业链研究" && view !== "总览" && <div className="title-row">
            <div className="app-title-line">
              <h1>{view === "总览" ? "从技术信号，看见产业拐点。" : view}</h1>
              {view === "RSSHub路由" && (
                <span className="app-direct-network-warning">
                  <CircleAlert size={17} />
                  请在网络直连情况下更新
                </span>
              )}
            </div>
          </div>}
          {error && (
            <p className="notice error-banner" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="notice" role="status">
              {notice}
            </p>
          )}
          {view !== "产业链研究" && pendingJobs.filter((job) => job.kind === "industry-portrait").map((job) => {
            const total = Math.max(0, Number(job.steps_total) || 0);
            const completed = Math.min(total, Math.max(0, Number(job.steps_completed) || 0));
            const name = data.technologies.find((item) => item.id === job.subject_id)?.name || "产业画像";
            return <div key={job.id} className="notice research-job-progress" role="status" aria-live="polite">
              <div className="research-job-progress-head"><strong>{name} · {job.status === "queued" ? "画像排队中" : "画像分析进度"}</strong><span>{total > 0 ? `已完成 ${completed}/${total} · 剩余 ${total - completed} 项` : job.status === "queued" ? "等待开始" : "正在准备研究步骤"}</span></div>
              <progress value={total > 0 ? completed : undefined} max={total || undefined} aria-label={`${name}产业画像研究进度`} />
            </div>;
          })}
          {view === "总览" && <V2Overview data={data} onNavigate={setView} onTechnology={setSelectedId} journalIndustries={watched.map(item => ({ id: String(item.id), name: String(item.name) }))} onAddTopics={async (payload) => (await run("telegraph.topicAdd", payload, "话题已加入产业方向候选池并关注")) !== null} />}
          {view === "资本流向" && <CapitalFlowPage />}
          {view === "电报" && <ClsTelegraphPage journalIndustries={watched.map(item => ({ id: String(item.id), name: String(item.name) }))} domains={data.domains.map((item) => ({ id: String(item.id), name: String(item.name) }))} technologies={data.technologies.map((item) => ({ id: String(item.id), domain_id: String(item.domain_id), name: String(item.name) }))} routes={data.routes.map((item) => ({ path: String(item.path), domain_id: String(item.domain_id), technology_id: String(item.technology_id || ""), enabled: Number(item.enabled) === 1 }))} onAddTopics={async (payload) => (await run("telegraph.topicAdd", payload, "话题已加入产业方向候选池并关注")) !== null} />}
          {view === "行情手记" && <MarketJournalPage watchedIndustries={watched.map(item=>({id:String(item.id),name:String(item.name)}))} />}
          {view === "战术手册" && <PlaybookPage />}
          {view === "市场情绪" && <MarketEmotionPage />}
          {view === "历史周期" && <CyclePage view={view} onNavigate={setView} />}
          {view === "投资日历" && <InvestmentCalendarPage />}
          {view === "产业候选池" && (
            <>
              <Panel
                title="一级领域"
                description="核心企业与媒体标签在标签管理页维护。先配置核心企业，再用已启用的模型发现产业方向；企业名称只作检索关键词，不代表企业参与某项产业方向。"
              >
                <form className="v2-form" onSubmit={submit("domain.create")}>
                  <Field label="新增一级领域" name="name" required placeholder="例如 AI" />
                  <button className="primary" disabled={Boolean(busy)}>添加领域</button>
                </form>
                <div className="v2-list v2-data-list">
                  <div className="v2-table-header v2-domain-grid" aria-hidden="true">
                    <span>一级领域名称</span>
                    <span>核心企业名单</span>
                    <span>媒体标签</span>
                    <span>操作</span>
                  </div>
                  {data.domains.map((domain) => {
                    const companies = data.leaders.filter((leader) => leader.domain_id === domain.id);
                    const tags = data.tags.filter((tag) => tag.domain_id === domain.id);
                    const companyIds = new Set(companies.map((company) => company.id));
                    const scanJobs = pendingJobs.filter((job) =>
                      job.kind === "leader-discovery" && companyIds.has(job.subject_id),
                    );
                    const scanning = scanJobs.length > 0;
                    const scanRunning = scanJobs.some((job) => job.status === "running");
                    return (
                      <div key={domain.id} className="v2-data-entry">
                        <div className="v2-data-row v2-domain-grid">
                          {editingDomainId === domain.id ? <label className="v2-domain-name-edit"><span>一级领域名称</span><input autoFocus maxLength={80} value={editingDomainName} onChange={(event) => setEditingDomainName(event.target.value)} onKeyDown={(event) => {
                            if (event.key === "Enter") { event.preventDefault(); if (!busy && editingDomainName.trim()) void run("domain.rename", { id: domain.id, name: editingDomainName.trim() }, "领域名称已更新").then((result) => { if (result !== null) setEditingDomainId(""); }); }
                            if (event.key === "Escape") setEditingDomainId("");
                          }} /></label> : <strong>{domain.name}</strong>}
                          <div className="v2-chip-list">
                            {companies.length ? companies.map((leader) => (
                              <span className={`v2-color-chip tone-${chipTone(leader.name)}`} key={leader.id}>{leader.name}</span>
                            )) : <span className="v2-muted">未设置核心企业</span>}
                          </div>
                          <div className="v2-chip-list">
                            {tags.length ? tags.map((tag) => (
                              <span className={`v2-color-chip tone-${chipTone(tag.label)}`} key={tag.id}>{tag.label}</span>
                            )) : <span className="v2-muted">暂无媒体标签</span>}
                          </div>
                          <div className="v2-row-actions v2-domain-actions">
                          {editingDomainId === domain.id ? <>
                            <button type="button" disabled={Boolean(busy) || !editingDomainName.trim()} onClick={() => { void run("domain.rename", { id: domain.id, name: editingDomainName.trim() }, "领域名称已更新").then((result) => { if (result !== null) setEditingDomainId(""); }); }}>保存</button>
                            <button type="button" disabled={Boolean(busy)} onClick={() => setEditingDomainId("")}>取消</button>
                          </> : <button type="button" disabled={Boolean(busy)} onClick={() => { setEditingDomainId(domain.id); setEditingDomainName(domain.name); }}>编辑</button>}
                          <button
                            type="button"
                            disabled={Boolean(busy) || !companies.length || scanning}
                            aria-busy={scanning}
                            onClick={() => {
                              if (window.confirm(`按「${domain.name}」领域的 ${companies.length} 家核心企业依次检索新产业方向？`))
                                void run("domain.scan", {id:domain.id}, "产业发现任务已串行排队；符合产业级标准的新方向将直接进入候选池");
                            }}
                          >{scanning ? scanRunning ? "分析中" : "排队中" : "发现产业方向"}</button>
                          <button
                            type="button"
                            className="danger"
                            disabled={Boolean(busy)}
                            onClick={() => {
                              if (window.confirm(`删除一级领域「${domain.name}」？请先移走其中的产业方向。`))
                                void run("domain.delete", {id:domain.id}, "领域已删除");
                            }}
                          >删除领域</button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  {!data.domains.length && <p className="empty">尚无一级领域</p>}
                </div>
              </Panel>
              <Panel
                title="二级产业方向候选池"
                description="发现的产业级方向自动进入候选池；你决定是否加入观察。AI 有对应来源时直接更新发展阶段与介绍，商业论点仍单独复核。"
              >
                <form
                  className="v2-form"
                  onSubmit={submit("technology.create")}
                >
                  <Select
                    label="一级领域"
                    name="domainId"
                    items={domainOptions}
                    required
                  />
                  <Field
                    label="产业方向名称"
                    name="name"
                    required
                    placeholder="例如 玻璃基板/TGV"
                  />
                  <Select label="研究口径" name="researchMode" defaultValue="technology" items={[{value:"technology",label:"新技术方向（研判阶段与市场空间）"},{value:"mature",label:"成熟行业（只补充介绍与核心企业）"}]} required />
                  <button className="primary" disabled={Boolean(busy)}>
                    添加候选
                  </button>
                </form>
                <div className="v2-list v2-data-list">
                  <div className="v2-table-header v2-technology-grid" aria-hidden="true">
                    <span>产业方向名称</span>
                    <span>研究口径</span>
                    <span>发展阶段</span>
                    <span>市场预估</span>
                    <span>观察状态</span>
                    <span>方向介绍</span>
                    <span>操作</span>
                  </div>
                  {data.technologies.map((item) => {
                    const preview = data.discoveryProfiles.find((profile) => profile.technology_id === item.id);
                    const confirmedLeaders = parse(item.leaders_json, []) as string[];
                    const previewLeaders = parse(preview?.leaders_json, []) as string[];
                    const manualCoreNames = parse(item.manual_core_leaders_json, null) as string[] | null;
                    const coreLeaders = displayCoreLeaders(item);
                    const market = parse(item.market_estimate_json, {}) as {scope?:string;period?:string;estimate?:string;caveat?:string;sourceUrls?:string[]};
                    const outlook = parse(item.candidate_outlook_json, {}) as {catalysts?:{title:string;sourceUrls:string[]}[];nextGate?:{criterion:string;sourceUrls:string[]}};
                    const forecasts = parse(item.forecast_institution_results_json, []) as {institution:string;status:string;summary:string;estimate:string;scope:string;period:string;caveat:string;sourceUrls:string[]}[];
                    const leadingForecast = forecasts.find((forecast) => forecast.status === "found" && forecastEstimateUsable(forecast));
                    const forecastConflict = forecasts.some((forecast) => forecast.estimate && !forecastEstimateUsable(forecast));
                    const introduction = item.definition || preview?.definition || "";
                    return (
                    <div key={item.id} className="v2-data-entry">
                    <div className="v2-data-row v2-technology-grid">
                      <div>
                        <div className="v2-technology-name">
                          <strong>{item.name}</strong>
                          <span>{coreLeaders.length ? `核心企业：${coreLeaders.map((leader) => leader.name).join("、")}` : "核心企业待补充"}</span>
                        </div>
                        <small>
                          {
                            data.domains.find(
                              (domain) => domain.id === item.domain_id,
                            )?.name
                          }
                        </small>
                      </div>
                      <span>{item.research_mode === "mature" ? "成熟行业" : "新技术方向"}</span>
                      <span>{item.research_mode === "mature" ? "不适用" : item.stage || "待判断"}</span>
                      <span className="v2-market-estimate">{item.research_mode === "mature" ? "不适用" : leadingForecast ? <>{leadingForecast.estimate}<small>{leadingForecast.institution} · {leadingForecast.scope} · {leadingForecast.period}</small></> : forecasts.length ? forecastConflict ? "机构预测口径有分歧" : "暂无机构预测数字" : market.estimate ? <>{market.estimate}<small>{market.scope} · {market.period}</small></> : "待核验"}</span>
                      <span>{item.watch_state === "watched" ? "观察中" : "候选"}</span>
                      <span className="v2-technology-intro">{introduction}</span>
                      <div className="v2-row-actions v2-technology-actions">
                        <button
                          disabled={Boolean(busy)}
                          onClick={() =>
                            void run(
                              "technology.save",
                              {
                                ...item,
                                id: item.id,
                                watchState:
                                  item.watch_state === "watched" ? "candidate" : "watched",
                              },
                              "观察状态已更新",
                            )
                          }
                        >{item.watch_state === "watched" ? "取消观察" : "加入观察"}</button>
                        <button
                          disabled={Boolean(busy)}
                          aria-expanded={editingTechnologyId === item.id}
                          onClick={() => setEditingTechnologyId(item.id)}
                        >编辑</button>
                        <button
                          disabled={Boolean(busy) || Boolean(activeJob("technology", item.id))}
                          aria-busy={Boolean(activeJob("technology", item.id))}
                          onClick={() =>
                            void run(
                              "technology.research",
                              { id: item.id },
                              "产业方向分析已排队",
                            )
                          }
                        >
                          {jobButtonLabel(activeJob("technology", item.id), "AI 分析")}
                        </button>
                        <button
                          className="danger"
                          onClick={() => {
                            if (
                              window.confirm(
                                `删除 ${item.name} 及其 v2 研究数据？`,
                              )
                            )
                              void run(
                                "technology.delete",
                                { id: item.id },
                                "产业方向已删除",
                              );
                          }}
                        >
                          删除
                        </button>
                      </div>
                    </div>
                    {activeJob("technology", item.id) && (() => {
                      const job = activeJob("technology", item.id)!;
                      const total = Number(job.steps_total || 0);
                      const completed = Math.min(total, Math.max(0, Number(job.steps_completed || 0)));
                      return <div className="v2-candidate-progress research-job-progress" role="status" aria-live="polite">
                        <div className="research-job-progress-head"><strong>{job.status === "running" ? `${item.name} · AI 分析进度` : `${item.name} · 分析排队中`}</strong><span>{total > 0 ? `已完成 ${completed}/${total} · 剩余 ${total - completed} 项` : "开始后显示任务数"}</span></div>
                        <progress value={total > 0 ? completed : undefined} max={total || undefined} aria-label={`${item.name}产业方向分析进度`} />
                        <small>按研究步骤统计；每步可能包含多次联网请求。</small>
                      </div>;
                    })()}
                    {(coreLeaders.length > 0 || (item.research_mode !== "mature" && (forecasts.length > 0 || market.estimate || outlook.nextGate?.criterion || outlook.catalysts?.length))) && (
                      <details className="v2-candidate-detail">
                        <summary>{item.research_mode === "mature" ? "查看核心企业依据" : "查看核心企业依据、预测机构结果与下一验证节点"}</summary>
                        {coreLeaders.map((leader) => <p key={leader.name}><strong>{leader.name}</strong> · {leader.scope}：{leader.basis}{leader.origin === "manual" ? "（人工指定，待资料核验）" : leader.adoptionConfirmed ? "（已确认采用）" : "（直接采用待核验）"} {leader.sourceUrls?.map((url) => <a key={url} href={url} target="_blank" rel="noreferrer">来源 ↗</a>)}</p>)}
                        {item.research_mode !== "mature" && <>
                        {forecasts.map((forecast) => <p key={forecast.institution}><strong>{forecast.institution}：</strong>{forecast.status === "found" ? forecast.summary || "本轮有相关资料，暂无明确市场预测" : forecast.status === "error" ? "本轮检索或分析失败，可再次运行 AI 分析" : "本轮未找到该机构对这一方向的可引用分析"}{forecast.estimate ? `；${forecast.scope} · ${forecast.period} · ${forecast.estimate}` : ""}{forecast.caveat ? `；${forecast.caveat}` : ""} {forecast.sourceUrls?.map((url) => <a key={url} href={url} target="_blank" rel="noreferrer">来源 ↗</a>)}</p>)}
                        {!forecasts.length && market.estimate && <p><strong>历史市场口径：</strong>{market.scope} · {market.period} · {market.estimate}{market.caveat ? `；${market.caveat}` : ""} {market.sourceUrls?.map((url) => <a key={url} href={url} target="_blank" rel="noreferrer">来源 ↗</a>)}</p>}
                        {outlook.catalysts?.map((catalyst) => <p key={catalyst.title}><strong>关键催化：</strong>{catalyst.title} {catalyst.sourceUrls?.map((url) => <a key={url} href={url} target="_blank" rel="noreferrer">来源 ↗</a>)}</p>)}
                        {outlook.nextGate?.criterion && <p><strong>下一验证门禁：</strong>{outlook.nextGate.criterion} {outlook.nextGate.sourceUrls?.map((url) => <a key={url} href={url} target="_blank" rel="noreferrer">来源 ↗</a>)}</p>}
                        </>}
                      </details>
                    )}
                    {editingTechnologyId === item.id && (
                      <form
                        className="v2-form"
                        onSubmit={async (event) => {
                          event.preventDefault();
                          const values = Object.fromEntries(new FormData(event.currentTarget).entries());
                          const result = await run("technology.save", {
                            ...values, id: item.id,
                            leaders: String(values.leaders || "").split(/\r?\n/).map((name) => name.trim()).filter(Boolean),
                            aliases: String(values.aliases || "").split(/\r?\n/).map((name) => name.trim()).filter(Boolean),
                          });
                          if (result !== null) setEditingTechnologyId("");
                        }}
                      >
                        <Select label="一级领域" name="domainId" items={domainOptions} defaultValue={item.domain_id} required />
                        <Field label="产业方向名称" name="name" defaultValue={item.name} required />
                        <Select label="研究口径" name="researchMode" defaultValue={item.research_mode || "technology"} items={[{value:"technology",label:"新技术方向（研判阶段与市场空间）"},{value:"mature",label:"成熟行业（只补充介绍与核心企业）"}]} required />
                        <Textarea label="常用别名（每行一个，用于去重和删除后屏蔽）" name="aliases" defaultValue={parse(item.aliases_json, []).join("\n")} />
                        <Textarea label="方向介绍" name="definition" defaultValue={introduction} />
                        <Textarea label="核心企业名单（每行一家；人工修改立即生效，AI 补充角色依据）" name="leaders" defaultValue={(manualCoreNames ?? (confirmedLeaders.length ? confirmedLeaders : previewLeaders)).join("\n")} />
                        <div className="v2-form-actions">
                          <button className="primary" disabled={Boolean(busy)} type="submit">保存</button>
                          <button className="primary" type="button" onClick={() => setEditingTechnologyId("")}>取消</button>
                        </div>
                      </form>
                    )}
                    </div>
                    );
                  })}
                  {!data.technologies.length && (
                    <p className="empty">尚无产业方向候选</p>
                  )}
                </div>
              </Panel>
            </>
          )}
          {view === "话题广场" && (
            <TopicPlazaPage
              domains={data.domains.map((item) => ({
                id: item.id,
                name: item.name,
              }))}
              technologies={data.technologies.map((item) => ({ id: item.id, domain_id: item.domain_id, name: item.name }))}
              subscriptions={data.routes.map((item) => ({
                id: item.id,
                domain_id: item.domain_id,
                path: item.path,
                enabled: item.enabled,
              }))}
              onFollow={async (topicId, domainId, technologyId) => {
                const result = await run(
                  "topic.follow",
                  { topicId, domainId, technologyId },
                  "已关注话题并添加本机 RSSHub 路由",
                );
                return result !== null;
              }}
            />
          )}
          {view === "产业指数" && <IndustryIndexPage technologies={data.technologies.map(item=>({id:String(item.id),name:String(item.name),domain_id:String(item.domain_id)}))} domains={data.domains.map(item=>({id:String(item.id),name:String(item.name)}))} />}
          {view === "标签管理" && (
            <Panel
              title="标签管理"
              description="管理媒体检索线索、核心企业名单，以及产业方向对应的预测机构。标签是研究线索，不代表已核实的事实。"
            >
              <AccessibleTabBar className="v2-tabs" label="标签类型" panelId="tag-panel">
                <button type="button" role="tab" aria-selected={tagTab === "media"} className={tagTab === "media" ? "active" : ""} onClick={() => setTagTab("media")}>媒体标签</button>
                <button type="button" role="tab" aria-selected={tagTab === "company"} className={tagTab === "company" ? "active" : ""} onClick={() => setTagTab("company")}>核心企业标签</button>
                <button type="button" role="tab" aria-selected={tagTab === "forecast"} className={tagTab === "forecast" ? "active" : ""} onClick={() => setTagTab("forecast")}>预测机构标签</button>
              </AccessibleTabBar><div id="tag-panel" role="tabpanel" aria-label="标签类型" tabIndex={0}>
              <p className="v2-muted">{tagTab === "forecast" ? "按产业方向关键词选择机构；候选池 AI 分析会从对应配置中选 3 家，分别生成结果。可用顿号或逗号输入多个关键词与机构。" : "可用顿号、逗号或换行一次添加多个标签，例如：OFC、WAIC。"}</p>
              {tagTab === "forecast" ? <div className="v2-forecast-rules">
                {data.forecastInstitutionRules.map((rule) => (
                  <form className="v2-forecast-rule-row" key={`${rule.id}-${rule.updated_at}`} onSubmit={submit("forecast-rule.save", (values) => ({ ...values, id: rule.id }))}>
                    <label>适用产业方向<input name="topics" defaultValue={parse(rule.topics_json, []).join("、")} required /><span className="v2-chip-list">{(parse(rule.topics_json, []) as string[]).map((topic) => <span className={`v2-color-chip tone-${chipTone(topic)}`} key={topic}>{topic}</span>)}</span></label>
                    <label>预测机构<input name="institutions" defaultValue={parse(rule.institutions_json, []).join("、")} required /><span className="v2-chip-list">{(parse(rule.institutions_json, []) as string[]).map((institution) => <span className={`v2-color-chip tone-${chipTone(institution)}`} key={institution}>{institution}</span>)}</span></label>
                    <div className="v2-forecast-rule-actions">
                      <button type="submit" disabled={Boolean(busy)}>保存</button>
                      <button type="button" disabled={Boolean(busy)} onClick={() => {
                        if (window.confirm("删除这组预测机构标签？")) void run("forecast-rule.delete", { id: rule.id }, "预测机构标签已删除");
                      }}>删除</button>
                    </div>
                  </form>
                ))}
                <form className="v2-forecast-rule-row" onSubmit={submit("forecast-rule.save")}>
                  <label>新增适用方向<input name="topics" placeholder="例如：机器人、灵巧手" required /></label>
                  <label>预测机构<input name="institutions" placeholder="例如：Yole Group、TrendForce" required /></label>
                  <div className="v2-forecast-rule-actions"><button type="submit" disabled={Boolean(busy)}>添加配置</button></div>
                </form>
              </div> :
              <div className="v2-list">
                {data.domains.map((domain) => (
                  <div className="v2-tag-row" key={domain.id}>
                    <strong>{domain.name}</strong>
                    <div className="v2-chip-list">
                      {tagTab === "media" ? data.tags
                        .filter((tag) => tag.domain_id === domain.id)
                        .map((tag) => (
                          <span className={`v2-color-chip tone-${chipTone(tag.label)}`} key={tag.id}>
                            {tag.label}
                            <button
                              type="button"
                              disabled={Boolean(busy)}
                              aria-label={`从${domain.name}删除媒体标签${tag.label}`}
                              onClick={() => void run("tag.delete", { id: tag.id }, "标签已删除")}
                            >×</button>
                          </span>
                        )) : data.leaders
                        .filter((leader) => leader.domain_id === domain.id)
                        .map((leader) => (
                          <span className={`v2-color-chip tone-${chipTone(leader.name)}`} key={leader.id}>
                            {leader.name}
                            <button
                              type="button"
                              disabled={Boolean(busy)}
                              aria-label={`从${domain.name}删除核心企业标签${leader.name}`}
                              onClick={() => {
                                if (window.confirm(`从「${domain.name}」移除核心企业「${leader.name}」？后续产业发现将不再以它作为该领域的检索词。`))
                                  void run("core-tag.delete", { domainId: domain.id, id: leader.id }, "核心企业标签已删除");
                              }}
                            >×</button>
                          </span>
                        ))}
                    </div>
                    <form key={`${domain.id}-${tagTab}`} onSubmit={submit(tagTab === "media" ? "tag.add" : "core-tag.add", (values) => ({ ...values, domainId: domain.id }))}>
                      <input name="label" aria-label={`为${domain.name}新增${tagTab === "media" ? "媒体" : "核心企业"}标签`} placeholder={tagTab === "media" ? "例如：OFC、WAIC" : "例如：NVIDIA、微软"} required />
                      <button type="submit" disabled={Boolean(busy)}>添加</button>
                    </form>
                  </div>
                ))}
                {!data.domains.length && <p className="empty">请先在产业候选池添加一级领域</p>}
              </div>}
            </div></Panel>
          )}
          {view === "产业链研究" && (
            <IndustryWorkspace
              technologies={data.technologies}
              domains={data.domains}
              portraits={data.industryPortraits}
              industryIndexLinks={data.industryIndexLinks}
              mapEdits={data.industryMapEdits}
              evidence={data.evidence}
              jobs={data.jobs}
              portraitRuns={data.portraitRuns}
              selectedId={selected?.id || ""}
              onSelect={setSelectedId}
              activeJob={selected ? activeJob("industry-portrait", selected.id) : undefined}
              activeStageJob={selected ? activeJob("company-stage", selected.id) : undefined}
              busy={Boolean(busy)}
              onAnalyze={(id) => void run("industry.portrait", { id }, "产业画像任务已排队")}
              onSaveMap={(id, panel, layout, confirmed) => run("industry.map.save", { id, panel, data: layout, confirmed }, confirmed ? "人工布局已确认" : "布局草稿已保存")}
            />
          )}
          {view === "股票研究" && <StockResearchPage technologies={data.technologies} domains={data.domains} jobs={data.jobs} portraitRuns={data.portraitRuns} portraits={data.industryPortraits} mapEdits={data.industryMapEdits} evidence={data.evidence} stockCache={stockCache} onStockData={onStockData}
            selectedIndustryId={selected?.id || ""} onIndustrySelect={setSelectedId} onJobsRefresh={load} />}
          {view === "信息库" &&
            <InformationLibrary key={view} section={view} data={data} busy={Boolean(busy)} onAction={run} />}
          {view === "文章规则" && <ArticleDateRulesPage />}
          {view === "数据同步" && <DataSyncPage />}
          {view === "RSSHub路由" && <InformationSources data={data} busy={Boolean(busy)} onAction={run} />}
          {view === "AI配置" && <AccessibleTabBar className="v2-tabs" label="AI配置模块" panelId="ai-config-panel"><button className={aiConfigTab === "server" ? "active" : ""} onClick={() => setAiConfigTab("server")}>AI服务配置</button><button className={aiConfigTab === "logs" ? "active" : ""} onClick={() => setAiConfigTab("logs")}>AI运行日志</button></AccessibleTabBar>}
          {view === "AI配置" && aiConfigTab === "server" && (
            <div id="ai-config-panel" role="tabpanel" aria-label="AI服务配置" tabIndex={0}>
            <Panel
              title="AI 服务配置"
              description="右侧选择配置进行编辑；保存不会切换后台模型，点击“使用此模型”后新任务才生效。"
            >
              <div className="v2-profile-layout">
                <form
                  key={profileId === "__new__" ? "new" : selectedProfile?.id || "first"}
                  className="v2-profile-editor"
                  onSubmit={submit("profile.save", (values) => ({
                    ...values,
                    id: profileId === "__new__" ? undefined : selectedProfile?.id || undefined,
                  }))}
                >
                  <Field
                    label="配置名称"
                    name="name"
                    defaultValue={
                      profileDraft.name || selectedProfile?.name || ""
                    }
                    required
                  />
                  <Field
                    label="AI API URL"
                    name="baseUrl"
                    defaultValue={
                      profileDraft.base_url ||
                      selectedProfile?.base_url ||
                      "https://api.deepseek.com/v1"
                    }
                    required
                  />
                  <Field
                    label="推理模型"
                    name="model"
                    defaultValue={
                      profileDraft.model ||
                      selectedProfile?.model ||
                      "deepseek-flash"
                    }
                    required
                  />
                  <Field
                    label="任务模型"
                    name="taskModel"
                    defaultValue={
                      profileDraft.task_model ||
                      selectedProfile?.task_model ||
                      "deepseek-flash"
                    }
                  />
                  <Field
                    label="API Key（留空保持原值）"
                    name="apiKey"
                    type="password"
                    placeholder={
                      selectedProfile?.has_key ? "已加密保存" : "输入 API Key"
                    }
                  />
                  <p className="app-source-note">
                    DeepSeek 官方配置使用独立 Search/Fetch；Magpie 等
                    Responses 配置通过 web_search 检索，并核对实际搜索来源。
                    检索与分析按任务串行执行。API Key 仅保存在本机加密数据库中。
                  </p>
                  <div className="v2-profile-actions">
                    <button className="primary" disabled={Boolean(busy)}>
                      保存模型配置
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busy) || !selectedProfile}
                      onClick={async () => {
                        if (!selectedProfile) return;
                        const result = await run(
                          "profile.probe",
                          { id: selectedProfile.id },
                          "模型探测成功",
                        );
                        if (result)
                          setNotice(`模型响应：${result.response || "空"}`);
                      }}
                    >
                      探测模型
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busy) || !selectedProfile}
                      onClick={() => {
                        if (!selectedProfile) return;
                        void run(
                          "profile.activate",
                          { id: selectedProfile.id },
                          "新任务已切换到此模型",
                        );
                      }}
                    >
                      使用此模型
                    </button>
                  </div>
                </form>
                <aside className="v2-profile-list">
                  <div className="panel-title">
                    <h3>模型配置</h3>
                    <button
                      onClick={() => {
                        setProfileId("__new__");
                        setProfileDraft({
                          id: "",
                          name: "",
                          base_url: "https://api.deepseek.com/v1",
                          model: "deepseek-flash",
                          task_model: "deepseek-flash",
                        });
                      }}
                    >
                      新增配置
                    </button>
                  </div>
                  {data.profiles.map((profile) => (
                    <button
                      key={profile.id}
                      className={
                        profile.id === selectedProfile?.id ? "active" : ""
                      }
                      onClick={() => {
                        setProfileId(profile.id);
                        setProfileDraft({});
                      }}
                    >
                      <strong>{profile.name}</strong>
                      <span>
                        {profile.model} · {profile.task_model}
                      </span>
                      <small>{profile.base_url}</small>
                      {profile.id === data.activeProfileId && <em>使用中</em>}
                    </button>
                  ))}
                  {selectedProfile &&
                    selectedProfile.id !== data.activeProfileId && (
                      <button
                        className="danger"
                        onClick={() => {
                          if (window.confirm("删除所选模型配置？"))
                            void run(
                              "profile.delete",
                              { id: selectedProfile.id },
                              "配置已删除",
                            );
                        }}
                      >
                        删除选中配置
                      </button>
                    )}
                </aside>
              </div>
            </Panel>
            </div>
          )}
          {view === "AI配置" && aiConfigTab === "logs" && (
            <Panel
              title="AI运行日志"
              description="AI 请求和响应全文仅保存在后台；页面按时间显示摘要，每页 10 条。"
            >
              <div id="ai-config-panel" role="tabpanel" aria-label="AI运行日志" tabIndex={0}>
                <div className="v2-log-scroll">
                  <table className="v2-log-table">
                    <colgroup><col className="v2-log-time" /><col className="v2-log-task" /><col className="v2-log-result" /><col /></colgroup>
                    <thead><tr><th scope="col">时间</th><th scope="col">任务名</th><th scope="col">任务结果</th><th scope="col">出错日志</th></tr></thead>
                    <tbody>
                      {logs.items.map((item) => (
                        <tr key={item.id}>
                          <td><time dateTime={item.created_at}>{displayDate(item.created_at)}</time></td>
                          <td><strong>{aiRunNames[item.kind] || "AI 任务"}</strong>{item.subject_name && <small>{item.subject_name}</small>}</td>
                          <td><span className={`v2-log-status ${item.status === "error" ? "is-error" : ""}`}>{aiRunStatus[item.status] || "未知"}</span></td>
                          <td className={item.error ? "v2-log-error" : "v2-log-empty"}>{item.error || "—"}</td>
                        </tr>
                      ))}
                      {!logs.items.length && <tr><td colSpan={4} className="v2-log-empty-state">暂无 AI 运行日志</td></tr>}
                    </tbody>
                  </table>
                </div>
              <AppPagination page={logPage} count={logs.total} pageSize={10} onPage={setLogPage} label="AI 运行日志分页" />
            </div></Panel>
          )}
        </div>
      </main>
    </div>
  );
}

