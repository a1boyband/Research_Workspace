"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bot,
  CircleAlert,
  CircleDot,
  Database,
  LayoutDashboard,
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
import { IndustryWorkspace } from "./industry-workspace";
import "./app-saas.css";
import "./v2.css";

type Row = Record<string, any>;
type Data = {
  domains: Row[];
  tags: Row[];
  technologies: Row[];
  discoveries: Row[];
  discoveryProfiles: Row[];
  theses: Row[];
  industryPortraits: Row[];
  projects: Row[];
  projectProposals: Row[];
  evidence: Row[];
  gates: Row[];
  milestones: Row[];
  events: Row[];
  routes: Row[];
  profiles: Row[];
  activeProfileId: string | null;
  jobs: Row[];
  activeJobs: Row[];
  leaders: Row[];
  aiRuns: Row[];
  configurationErrors: Row[];
};
const empty: Data = {
  domains: [],
  tags: [],
  technologies: [],
  discoveries: [],
  discoveryProfiles: [],
  theses: [],
  industryPortraits: [],
  projects: [],
  projectProposals: [],
  evidence: [],
  gates: [],
  milestones: [],
  events: [],
  routes: [],
  profiles: [],
  activeProfileId: null,
  jobs: [],
  activeJobs: [],
  leaders: [],
  aiRuns: [],
  configurationErrors: [],
};
const sections = [
  { label: "总览", icon: LayoutDashboard, children: ["总览"] },
  {
    label: "产业发现",
    icon: Search,
    children: ["产业候选池", "话题广场", "标签管理"],
  },
  {
    label: "产业研究",
    icon: Sparkles,
    children: ["产业研究工作台"],
  },
  {
    label: "信息中心",
    icon: Database,
    children: ["证据库", "事件监控", "信息源配置"],
  },
  { label: "系统配置", icon: Settings, children: ["AI 服务配置", "任务日志"] },
] as const;
const displayDate = (value: unknown) =>
  value ? new Date(String(value)).toLocaleString("zh-CN") : "—";
const aiRunNames: Record<string, string> = {
  "leader-discovery": "产业方向发现分析",
  "responses-web-search": "联网资料检索",
  "deepseek-search": "联网资料检索",
  "deepseek-fetch": "网页原文获取",
  "technology-thesis": "技术论点分析",
  "technology-profile": "产业方向资料研判",
  "commercial-score": "商业逻辑闭环评分",
  "company-project": "公司项目核查",
  "discovery-profile": "发现资料补全",
  "industry-demand": "产业需求与瓶颈分析",
  "industry-routes": "竞争技术路径分析",
  "industry-path": "商业落地途径分析",
  "industry-company": "公司产业链位置核查",
};
const aiRunStatus: Record<string, string> = {
  running: "执行中",
  success: "成功",
  error: "失败",
};
const text = (value: unknown) => String(value ?? "");
const chipTone = (value: string) => {
  let hash = 0;
  for (const character of value) hash = (hash * 31 + character.codePointAt(0)!) >>> 0;
  return hash % 5;
};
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
  const [data, setData] = useState<Data>(empty);
  const [view, setView] = useState("总览");
  const [viewRestored, setViewRestored] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [editingTechnologyId, setEditingTechnologyId] = useState("");
  const [tagTab, setTagTab] = useState<"media" | "company">("media");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [profileId, setProfileId] = useState("");
  const [logTab, setLogTab] = useState<"ai" | "configuration">("ai");
  const [logPage, setLogPage] = useState(1);
  const [logs, setLogs] = useState<{
    items: Row[];
    total: number;
    page: number;
    pageSize: number;
  }>({ items: [], total: 0, page: 1, pageSize: 10 });
  const [evidencePage, setEvidencePage] = useState(1);
  const [evidenceRevision, setEvidenceRevision] = useState(0);
  const [evidenceList, setEvidenceList] = useState<{
    items: Row[];
    total: number;
    pendingTotal: number;
    page: number;
    pageSize: number;
  }>({ items: [], total: 0, pendingTotal: 0, page: 1, pageSize: 20 });
  const [routePreview, setRoutePreview] = useState("");
  const [routeItems, setRouteItems] = useState<Row[]>([]);
  const [routeDraft, setRouteDraft] = useState<Row>({});
  const [profileDraft, setProfileDraft] = useState<Row>({});
  const selected =
    data.technologies.find((item) => item.id === selectedId) ||
    data.technologies[0];
  const selectedProfile =
    profileId === "__new__"
      ? undefined
      : data.profiles.find((item) => item.id === profileId) || data.profiles[0];
  const unread = data.events.filter((item) => !item.read_at).length;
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
    const saved = window.sessionStorage.getItem("radar-v2-current-view");
    if (saved && sections.some((section) => (section.children as readonly string[]).includes(saved))) setView(saved);
    setViewRestored(true);
  }, []);
  useEffect(() => {
    if (viewRestored) window.sessionStorage.setItem("radar-v2-current-view", view);
  }, [view, viewRestored]);
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/v2", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      setData(body);
    } catch (cause) {
      setError(errorText(cause));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!pendingJobs.length) return;
    const timer = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(timer);
  }, [pendingJobs.length, load]);
  useEffect(() => {
    if (view !== "证据库") return;
    const params = new URLSearchParams({
      view: "evidence",
      page: String(evidencePage),
    });
    if (selected?.id) params.set("technologyId", selected.id);
    fetch(`/api/v2?${params}`, { cache: "no-store" })
      .then((r) => r.json())
      .then(setEvidenceList)
      .catch((cause) => setError(errorText(cause)));
  }, [view, evidencePage, selected?.id, data.evidence.length, evidenceRevision]);
  useEffect(() => {
    if (view !== "任务日志") return;
    fetch(`/api/v2?view=logs&kind=${logTab}&page=${logPage}`, {
      cache: "no-store",
    })
      .then((r) => r.json())
      .then(setLogs)
      .catch((cause) => setError(errorText(cause)));
  }, [
    view,
    logTab,
    logPage,
    data.aiRuns.length,
    data.configurationErrors.length,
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
      setData(body.snapshot);
      if (action === "review" || action.startsWith("evidence."))
        setEvidenceRevision((value) => value + 1);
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
    <div className="shell saas-shell v2-shell" data-collapsed={collapsed} data-industry={view === "产业研究工作台"}>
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
            return (
              <div
                className="app-nav-group app-nav-info-group"
                key={group.label}
              >
                <button
                  className="app-nav-parent"
                  onClick={() => setView(group.children[0])}
                >
                  <span className="nav-icon">
                    <Icon size={18} />
                  </span>
                  <span className="nav-text">{group.label}</span>
                  {group.label === "信息中心" && <em>{unread}</em>}
                </button>
                {group.children.length > 1 && (
                  <div className="app-subnav">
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
          {view !== "产业研究工作台" && <div className="title-row">
            <div className="app-title-line">
              <h1>{view === "总览" ? "从技术信号，看见产业拐点。" : view}</h1>
              {["话题广场", "信息源配置"].includes(view) && (
                <span className="app-direct-network-warning">
                  <CircleAlert size={17} />
                  请在网络直连情况下更新
                </span>
              )}
            </div>
            <p>从可核验的原文出发，追踪商业逻辑闭环与行业龙头参与。</p>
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
          {view === "总览" && (
            <>
              <div className="v2-metrics">
                <button onClick={() => setView("产业候选池")}> 
                  <strong>{data.technologies.length}</strong>
                  <span>技术候选</span>
                </button>
                <button onClick={() => setView("产业研究工作台")}>
                  <strong>{watched.length}</strong>
                  <span>正在观察</span>
                </button>
                <button onClick={() => setView("证据库")}>
                  <strong>{data.evidence.length}</strong>
                  <span>证据候选</span>
                </button>
                <button onClick={() => setView("事件监控")}>
                  <strong>{unread}</strong>
                  <span>未读事件</span>
                </button>
              </div>
              <Panel
                title="技术成功落地"
                description="商业逻辑闭环与行业龙头企业的实际参与都需要原文证据支持。"
              >
                <div className="v2-thesis-pillars">
                  <article>
                    <strong>商业逻辑闭环</strong>
                    <p>需求是否真实、方案是否更优、经济性是否成立。</p>
                  </article>
                  <span>＋</span>
                  <article>
                    <strong>行业龙头参与</strong>
                    <p>
                      区分需求驱动、技术推动、生态合作、供应关系与潜在参与。
                    </p>
                  </article>
                  <span>→</span>
                  <article className="v2-result">
                    <strong>技术成功落地</strong>
                    <p>按项目阶段门槛跟踪，不用股价代替产业事实。</p>
                  </article>
                </div>
              </Panel>
              <Panel title="最近研究任务">
                <div className="v2-list">
                  {data.jobs.slice(0, 8).map((job) => (
                    <div className="v2-list-row" key={job.id}>
                      <strong>{job.kind}</strong>
                      <span>{job.progress || job.status}</span>
                      <small>{displayDate(job.updated_at)}</small>
                    </div>
                  ))}
                  {!data.jobs.length && <p className="empty">暂无研究任务</p>}
                </div>
              </Panel>
            </>
          )}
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
                          <strong>{domain.name}</strong>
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
                          <div className="v2-row-actions">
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
                  <button className="primary" disabled={Boolean(busy)}>
                    添加候选
                  </button>
                </form>
                <div className="v2-list v2-data-list">
                  <div className="v2-table-header v2-technology-grid" aria-hidden="true">
                    <span>产业方向名称</span>
                    <span>发展阶段</span>
                    <span>观察状态</span>
                    <span>方向介绍</span>
                    <span>操作</span>
                  </div>
                  {data.technologies.map((item) => {
                    const preview = data.discoveryProfiles.find((profile) => profile.technology_id === item.id);
                    const confirmedLeaders = parse(item.leaders_json, []) as string[];
                    const previewLeaders = parse(preview?.leaders_json, []) as string[];
                    const introduction = item.definition || preview?.definition || "";
                    return (
                    <div key={item.id} className="v2-data-entry">
                    <div className="v2-data-row v2-technology-grid">
                      <div>
                        <div className="v2-technology-name">
                          <strong>{item.name}</strong>
                          {confirmedLeaders.length > 0 ? (
                            <span>牵头企业：{confirmedLeaders.join("、")}</span>
                          ) : previewLeaders.length > 0 ? <span>牵头企业：{previewLeaders.join("、")}</span> : null}
                        </div>
                        <small>
                          {
                            data.domains.find(
                              (domain) => domain.id === item.domain_id,
                            )?.name
                          }
                        </small>
                      </div>
                      <span>{item.stage || "待判断"}</span>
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
                        <Textarea label="常用别名（每行一个，用于去重和删除后屏蔽）" name="aliases" defaultValue={parse(item.aliases_json, []).join("\n")} />
                        <Textarea label="方向介绍" name="definition" defaultValue={introduction} />
                        <Textarea label="牵头企业名单（每行一家；历史名单请核对）" name="leaders" defaultValue={(confirmedLeaders.length ? confirmedLeaders : previewLeaders).join("\n")} />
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
              technologies={data.technologies.map((item) => ({
                id: item.id,
                domain_id: item.domain_id,
                name: item.name,
                watch_state: item.watch_state,
              }))}
              subscriptions={data.routes.map((item) => ({
                id: item.id,
                domain_id: item.domain_id,
                path: item.path,
                enabled: item.enabled,
              }))}
              onFollow={async (topicId, domainId) => {
                const result = await run(
                  "topic.follow",
                  { topicId, domainId },
                  "已关注话题并添加本机 RSSHub 路由",
                );
                return result !== null;
              }}
            />
          )}
          {view === "标签管理" && (
            <Panel
              title="标签管理"
              description="按一级领域管理媒体检索线索与核心企业名单。标签只作为发现产业方向的关键词，不代表已核实的事实或企业参与。"
            >
              <div className="v2-tabs" role="tablist" aria-label="标签类型">
                <button type="button" role="tab" aria-selected={tagTab === "media"} className={tagTab === "media" ? "active" : ""} onClick={() => setTagTab("media")}>媒体标签</button>
                <button type="button" role="tab" aria-selected={tagTab === "company"} className={tagTab === "company" ? "active" : ""} onClick={() => setTagTab("company")}>核心企业标签</button>
              </div>
              <p className="v2-muted">可用顿号、逗号或换行一次添加多个标签，例如：OFC、WAIC。</p>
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
              </div>
            </Panel>
          )}
          {view === "产业研究工作台" && (
            <IndustryWorkspace
              technologies={data.technologies}
              domains={data.domains}
              portraits={data.industryPortraits}
              theses={data.theses}
              projects={data.projects}
              gates={data.gates}
              milestones={data.milestones}
              evidence={data.evidence}
              jobs={data.jobs}
              selectedId={selected?.id || ""}
              onSelect={setSelectedId}
              activeJob={selected ? activeJob("industry-portrait", selected.id) : undefined}
              busy={Boolean(busy)}
              onAnalyze={(id) => void run("industry.portrait", { id }, "产业画像任务已排队")}
            />
          )}
          {view === "证据库" && (
            <Panel
              title="证据库"
              description="正向及中性资料自动入库；反向线索提醒用户，并在核对原文后决定是否采纳。"
              actions={
                <div className="v2-evidence-actions">
                  <select
                    aria-label="筛选技术"
                    value={selected?.id || ""}
                    onChange={(event) => {
                      setSelectedId(event.target.value);
                      setEvidencePage(1);
                    }}
                  >
                    {data.technologies.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                  <button
                    className="primary"
                    disabled={Boolean(busy) || evidenceList.pendingTotal === 0}
                    onClick={async () => {
                      if (!window.confirm(`将全库 ${evidenceList.pendingTotal} 条待核验的反向证据标记为核验通过？请先核对原文。已拒绝的证据不会更改。`)) return;
                      const count = await run("evidence.verifyAll", {}, "批量核验已完成");
                      if (typeof count === "number") setNotice(`已核验通过 ${count} 条证据`);
                    }}
                  >
                    一键核验通过所有反向证据（{evidenceList.pendingTotal}）
                  </button>
                </div>
              }
            >
              <div className="v2-list">
                {evidenceList.items.map((item) => (
                  <div className="v2-list-row" key={item.id}>
                    <div>
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <strong>{item.title} ↗</strong>
                      </a>
                      <small>
                        {item.publisher || item.source_kind} · 披露{" "}
                        {item.disclosed_at || "未知"} · 收集{" "}
                        {displayDate(item.collected_at)}
                      </small>
                    </div>
                    <span>
                      {item.claim ||
                        item.content_excerpt?.slice(0, 170) ||
                        "无正文摘录"}
                      <small>
                        {item.stance === "contradicts" ? "反向证据" : item.stance === "supports" ? "正向证据" : "中性资料"} · {item.review_state === "auto_accepted" || item.review_state === "ai_accepted" ? "自动入库（未经人工核验）" : item.review_state === "unreviewed" ? "待人工核验" : item.review_state === "verified" ? "已人工核验" : "不采用"} · 范围：{[item.scope_route, item.scope_application, item.scope_bottleneck].filter(Boolean).join(" / ") || "未标注"}
                      </small>
                    </span>
                    <div>
                      <form onSubmit={submit("evidence.scope", (values) => ({ id: item.id, ...values }))} className="v2-evidence-scope">
                        <input aria-label={`设置${item.title}的技术路线`} name="route" defaultValue={item.scope_route || ""} placeholder="技术路线" />
                        <input aria-label={`设置${item.title}的下游应用`} name="application" defaultValue={item.scope_application || ""} placeholder="下游应用" />
                        <input aria-label={`设置${item.title}的对应瓶颈`} name="bottleneck" defaultValue={item.scope_bottleneck || ""} placeholder="具体瓶颈" />
                        <input aria-label={`设置${item.title}的原始事实组`} name="factGroup" defaultValue={item.fact_group || ""} placeholder="原始事实组" />
                        <button disabled={Boolean(busy)}>保存范围</button>
                      </form>
                      {item.stance === "contradicts" && item.review_state === "unreviewed" && (
                        <>
                          <button
                            onClick={() =>
                              reviewItem("evidence", item.id, "verified")
                            }
                          >
                            核验通过
                          </button>
                          <button
                            onClick={() =>
                              reviewItem("evidence", item.id, "rejected")
                            }
                          >
                            不采用
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
                {!evidenceList.items.length && (
                  <p className="empty">暂无证据</p>
                )}
              </div>
              <div className="topic-pages">
                <button
                  disabled={evidencePage <= 1}
                  onClick={() => setEvidencePage(1)}
                >
                  首页
                </button>
                <button
                  disabled={evidencePage <= 1}
                  onClick={() => setEvidencePage(evidencePage - 1)}
                >
                  上一页
                </button>
                <span>
                  {evidencePage} /{" "}
                  {Math.max(1, Math.ceil(evidenceList.total / 20))} ·{" "}
                  {evidenceList.total} 条
                </span>
                <button
                  disabled={evidencePage >= Math.ceil(evidenceList.total / 20)}
                  onClick={() => setEvidencePage(evidencePage + 1)}
                >
                  下一页
                </button>
              </div>
            </Panel>
          )}
          {view === "事件监控" && (
            <Panel
              title="催化剂与再评估事件"
              description="新事件先关联论点和里程碑，再由用户阅读、核验与决定是否调整阶段。"
              actions={<span>{unread} 条未读</span>}
            >
              <div className="v2-list">
                {data.events.map((item) => (
                  <div className="v2-list-row" key={item.id}>
                    <div>
                      <strong>{item.title}</strong>
                      <small>
                        {item.kind} · {displayDate(item.created_at)}
                      </small>
                    </div>
                    <span>
                      {item.impact}
                      <small>{item.suggested_action}</small>
                    </span>
                    <button
                      onClick={() =>
                        void run(
                          "event.read",
                          { id: item.id, read: !item.read_at },
                          item.read_at ? "已设为未读" : "已标记已读",
                        )
                      }
                    >
                      {item.read_at ? "设为未读" : "标记已读"}
                    </button>
                  </div>
                ))}
                {!data.events.length && (
                  <p className="empty">
                    暂无事件；新的证据需要与里程碑或风险论点关联后才形成监控提示。
                  </p>
                )}
              </div>
            </Panel>
          )}
          {view === "信息源配置" && (
                <Panel
                  title="本机 RSSHub 路由"
                  description="仅配置本机 RSSHub。手动一键拉取已启用路由，正向资料自动入库；反向线索提醒核验。"
                  actions={
                    <button
                      className="app-action-button"
                      disabled={Boolean(busy)}
                      onClick={async () => {
                        const result = await run(
                          "route.pull",
                          {},
                          "RSSHub 拉取完成",
                        );
                        if (result)
                          setNotice(
                            `拉取完成：新增 ${result.added} 条，失败 ${result.failed} 条。${result.errors?.join("；") || ""}`,
                          );
                      }}
                    >
                      <RefreshCw size={15} />
                      一键拉取本机 RSSHub
                    </button>
                  }
                >
                  <form
                    key={routeDraft.id || "new"}
                    className="v2-form v2-route-form"
                    onSubmit={async (event) => {
                      event.preventDefault();
                      const values = Object.fromEntries(
                        new FormData(event.currentTarget).entries(),
                      );
                      const result = await run(
                        "route.save",
                        { ...values, id: routeDraft.id || undefined },
                        "路由已保存",
                      );
                      if (result !== null) setRouteDraft({});
                    }}
                  >
                    <Select
                      label="一级领域"
                      name="domainId"
                      items={domainOptions}
                      defaultValue={routeDraft.domain_id || ""}
                    />
                    <Field
                      label="来源名称"
                      name="name"
                      defaultValue={routeDraft.name || ""}
                    />
                    <Field
                      label="RSSHub 路径"
                      name="path"
                      defaultValue={routeDraft.path || ""}
                      placeholder="/cls/subject/11626"
                    />
                    <div className="v2-row-actions">
                      <button
                        type="button"
                        onClick={async () => {
                          const form = document.querySelector(
                            ".v2-route-form",
                          ) as HTMLFormElement | null;
                          const path =
                            (
                              form?.elements.namedItem(
                                "path",
                              ) as HTMLInputElement
                            )?.value || routeDraft.path;
                          const result = await run(
                            "route.preview",
                            { path },
                            "预览已更新",
                          );
                          setRoutePreview(result?.url || "");
                          setRouteItems(result?.items || []);
                        }}
                      >
                        预览路径
                      </button>
                      <button className="primary">
                        {routeDraft.id ? "保存修改" : "添加路由"}
                      </button>
                    </div>
                  </form>
                  {routePreview && (
                    <p>
                      预览：{routePreview} · {routeItems.length} 条上游条目
                    </p>
                  )}
                  <div className="v2-list">
                    {data.routes.map((route) => (
                      <div className="v2-list-row" key={route.id}>
                        <strong>
                          {route.name}
                          <small>{route.path}</small>
                        </strong>
                        <span>
                          {
                            data.domains.find(
                              (item) => item.id === route.domain_id,
                            )?.name
                          }{" "}
                          · {route.enabled ? "已启用" : "已停用"}
                          {route.last_error && (
                            <small className="app-source-error">
                              {route.last_error}
                            </small>
                          )}
                        </span>
                        <div>
                          <button onClick={() => setRouteDraft(route)}>
                            编辑
                          </button>
                          <button
                            onClick={() => {
                              if (window.confirm(`删除 ${route.name} 路由？`))
                                void run(
                                  "route.delete",
                                  { id: route.id },
                                  "路由已删除",
                                );
                            }}
                          >
                            删除
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </Panel>
          )}
          {view === "AI 服务配置" && (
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
          )}
          {view === "任务日志" && (
            <Panel
              title="任务日志"
              description="AI 请求和响应全文仅保存在后台；页面按时间显示摘要，每页 10 条。"
            >
              <div className="v2-tabs">
                <button
                  className={logTab === "ai" ? "active" : ""}
                  onClick={() => {
                    setLogTab("ai");
                    setLogPage(1);
                  }}
                >
                  AI 运行日志
                </button>
                <button
                  className={logTab === "configuration" ? "active" : ""}
                  onClick={() => {
                    setLogTab("configuration");
                    setLogPage(1);
                  }}
                >
                  配置错误日志
                </button>
              </div>
              {logTab === "ai" ? (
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
              ) : (
                <div className="v2-list">
                  {logs.items.map((item) => (
                    <div className="v2-list-row" key={item.id}>
                      <strong>{item.area}</strong>
                      <span>{item.subject} · {item.detail || "未记录错误详情"}</span>
                      <small>{displayDate(item.created_at)}</small>
                    </div>
                  ))}
                  {!logs.items.length && <p className="empty">暂无配置错误日志</p>}
                </div>
              )}
              <div className="topic-pages">
                <button
                  disabled={logPage <= 1}
                  onClick={() => setLogPage(logPage - 1)}
                >
                  上一页
                </button>
                <span>
                  {logPage} / {Math.max(1, Math.ceil(logs.total / 10))}
                </span>
                <button
                  disabled={logPage >= Math.ceil(logs.total / 10)}
                  onClick={() => setLogPage(logPage + 1)}
                >
                  下一页
                </button>
              </div>
            </Panel>
          )}
        </div>
      </main>
    </div>
  );
}

