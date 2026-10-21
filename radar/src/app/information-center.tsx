"use client";

import { useMemo, useState } from "react";
import { Bell, Database, Link as LinkIcon, RefreshCw, Rss } from "lucide-react";
import { TableMultiSelectFilter } from "./table-multi-select-filter";
import { eventDisplayTitle, informationSourceType, INFORMATION_SOURCE_TYPES } from "@/lib/v2/information-display";

type Row = Record<string, any>;
type Data = {
  technologies: Row[];
  domains: Row[];
  evidence: Row[];
  legacyInformation: Row[];
  events: Row[];
  legacyDecisionAlerts: Row[];
  eventStockNames: Row[];
  legacySourceConfigs: Row[];
  routes: Row[];
  rsshubArticles: Row[];
  rsshubArticleCounts: Row[];
  manualInformationUrls: Row[];
  activeJobs: Row[];
  jobs: Row[];
};
type Action = (action: string, payload?: Row, success?: string) => Promise<any>;
type InformationRow = {
  id: string;
  title: string;
  url: string;
  technologyName: string;
  sourceType: string;
  publisher: string;
  summary: string;
  stageImpact: string;
  relevance: number | null;
  date: string;
  evidence?: Row;
};
const shortDate = (value: unknown) =>
  value ? String(value).slice(0, 10) : "未知";
const key = (technology: string, url: string) =>
  `${technology.normalize("NFKC").trim().toLocaleLowerCase()}|${url.trim()}`;

export function mergedInformation(
  data: Pick<Data, "technologies" | "evidence" | "legacyInformation">,
): InformationRow[] {
  const technologyName = new Map(
    data.technologies.map((item) => [String(item.id), String(item.name)]),
  );
  const activeNames = new Map(
    data.technologies.map((item) => [
      String(item.name).normalize("NFKC").trim().toLocaleLowerCase(),
      String(item.name),
    ]),
  );
  const currentName = (item: Row) =>
    technologyName.get(String(item.technology_id)) ||
    activeNames.get(String(item.technology_name).normalize("NFKC").trim().toLocaleLowerCase());
  // The v1 import keeps historical rows after a direction is deleted. Show them
  // only while that direction still exists; do not erase the archived records.
  const activeLegacy = data.legacyInformation.filter((item) => currentName(item));
  const legacy = new Map(
    activeLegacy.map((item) => [
      key(currentName(item)!, String(item.url)),
      item,
    ]),
  );
  const matched = new Set<string>();
  const rows = data.evidence.map((item): InformationRow => {
    const name = technologyName.get(String(item.technology_id)) || "未知产业";
    const lookup = key(name, String(item.url));
    const old = legacy.get(lookup);
    if (old) matched.add(lookup);
    return {
      id: `evidence:${item.id}`,
      title: String(item.title || old?.title || "未命名资料"),
      url: String(item.url || ""),
      technologyName: name,
      sourceType: informationSourceType(old?.source_type || item.source_kind),
      publisher: String(item.publisher || old?.publisher || ""),
      summary: String(item.claim || item.content_excerpt || old?.summary || ""),
      stageImpact: String(old?.stage_impact || ""),
      relevance: old?.relevance == null ? null : Number(old.relevance),
      date: String(
        item.disclosed_at || old?.published_at || item.collected_at || "",
      ),
      evidence: item,
    };
  });
  for (const item of activeLegacy) {
    const name = currentName(item)!;
    if (matched.has(key(name, String(item.url))))
      continue;
    rows.push({
      id: `legacy:${item.id}`,
      title: String(item.title),
      url: String(item.url),
      technologyName: name,
      sourceType: informationSourceType(item.source_type),
      publisher: String(item.publisher || ""),
      summary: String(item.summary || ""),
      stageImpact: String(item.stage_impact || ""),
      relevance: item.relevance == null ? null : Number(item.relevance),
      date: String(item.published_at || item.created_at || ""),
    });
  }
  return rows;
}

function Subnav({
  names,
  selected,
  onSelect,
  counts,
}: {
  names: string[];
  selected: string;
  onSelect: (name: string) => void;
  counts?: Record<string, number>;
}) {
  return (
    <nav className="app-info-subnav" aria-label="信息中心页签">
      {names.map((name) => (
        <button
          type="button"
          key={name}
          className={selected === name ? "active" : ""}
          aria-current={selected === name ? "page" : undefined}
          onClick={() => onSelect(name)}
        >
          {name === "重要论证信息" ? (
            <Database size={15} />
          ) : name === "RSSHub路由" ? (
            <Rss size={15} />
          ) : name === "URL信息录入" ? (
            <LinkIcon size={15} />
          ) : (
            <Bell size={15} />
          )}
          {name}
          {counts?.[name] != null && (
            <span className="app-info-count">{counts[name]}</span>
          )}
        </button>
      ))}
    </nav>
  );
}

function Paging({
  page,
  count,
  onPage,
}: {
  page: number;
  count: number;
  onPage: (page: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(count / 20));
  return (
    <div className="app-info-pagination">
      <span>
        第 {page} / {totalPages} 页 · 共 {count} 条 · 每页 20 条
      </span>
      <button type="button" disabled={page <= 1} onClick={() => onPage(1)}>
        首页
      </button>
      <button
        type="button"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
      >
        上一页
      </button>
      <button
        type="button"
        disabled={page >= totalPages}
        onClick={() => onPage(page + 1)}
      >
        下一页
      </button>
      <button
        type="button"
        disabled={page >= totalPages}
        onClick={() => onPage(totalPages)}
      >
        尾页
      </button>
    </div>
  );
}

export function InformationLibrary({
  data,
  busy,
  onAction,
}: {
  data: Data;
  busy: boolean;
  onAction: Action;
}) {
  const [tab, setTab] = useState("重要论证信息");
  const [filter, setFilter] = useState("");
  const [technology, setTechnology] = useState<string[]>([]);
  const [sourceType, setSourceType] = useState<string[]>([]);
  const [stageFilter, setStageFilter] = useState("");
  const [sort, setSort] = useState<"date" | "relevance">("date");
  const [descending, setDescending] = useState(true);
  const [page, setPage] = useState(1);
  const rows = useMemo(() => mergedInformation(data), [data]);
  const technologies = [
    ...new Set(rows.map((item) => item.technologyName)),
  ].sort();
  const filtered = rows
    .filter(
      (item) =>
        `${item.title} ${item.publisher} ${item.summary}`
          .toLocaleLowerCase()
          .includes(filter.toLocaleLowerCase()) &&
        (!technology.length || technology.includes(item.technologyName)) &&
        (!sourceType.length || sourceType.includes(item.sourceType)) &&
        item.stageImpact
          .toLocaleLowerCase()
          .includes(stageFilter.toLocaleLowerCase()),
    )
    .sort((a, b) => {
      if (sort === "relevance")
        return (
          (descending ? 1 : -1) * ((b.relevance ?? -1) - (a.relevance ?? -1)) ||
          b.date.localeCompare(a.date)
        );
      return (descending ? 1 : -1) * b.date.localeCompare(a.date);
    });
  const currentPage = Math.min(
    page,
    Math.max(1, Math.ceil(filtered.length / 20)),
  );
  const eventRows: Row[] = [
    ...data.events.map((item) => ({ ...item, origin: "v2" })),
    ...data.legacyDecisionAlerts.map((item) => ({ ...item, origin: "v1" })),
  ];
  const catalystCount = eventRows.filter(
    (item) => item.kind === "catalyst" && !item.read_at,
  ).length;
  const reassessmentCount = eventRows.filter(
    (item) => item.kind !== "catalyst" && !item.read_at,
  ).length;
  const pendingReverse = data.evidence.filter(
    (item) =>
      item.stance === "contradicts" && item.review_state === "unreviewed",
  ).length;
  const choose = (name: string) => {
    setTab(name);
    setPage(1);
  };
  return (
    <div className="app-information-center v2-information-center">
      <Subnav
        names={["重要论证信息", "催化剂监控", "退出与再评估"]}
        selected={tab}
        onSelect={choose}
        counts={{
          重要论证信息: rows.length,
          催化剂监控: catalystCount,
          退出与再评估: reassessmentCount,
        }}
      />
      {tab === "重要论证信息" ? (
        <section className="panel v2-panel">
          <div className="panel-title">
            <div>
              <h2>重要论证信息</h2>
              <p>
                产业研究、RSSHub、手工 URL 与 v1.0
                历史资料合并展示；原始证据和复核状态保留。
              </p>
            </div>
          </div>
          <div className="table-scroll">
            <table className="info-table app-filter-table">
              <thead>
                <tr>
                  <th>
                    <span>重要信息</span>
                    <input
                      aria-label="筛选重要信息"
                      placeholder="标题、发布方或摘要…"
                      value={filter}
                      onChange={(event) => {
                        setFilter(event.target.value);
                        setPage(1);
                      }}
                    />
                  </th>
                  <th>
                    <span>产业方向</span>
                    <TableMultiSelectFilter
                      label="筛选产业方向"
                      values={technologies}
                      selected={technology}
                      onChange={(values) => {
                        setTechnology(values);
                        setPage(1);
                      }}
                    />
                  </th>
                  <th>
                    <span>类型</span>
                    <TableMultiSelectFilter
                      label="筛选类型"
                      values={[...INFORMATION_SOURCE_TYPES]}
                      selected={sourceType}
                      onChange={(values) => {
                        setSourceType(values);
                        setPage(1);
                      }}
                    />
                  </th>
                  <th>
                    <span>阶段影响</span>
                    <input
                      aria-label="筛选阶段影响"
                      placeholder="例如：E / 送样…"
                      value={stageFilter}
                      onChange={(event) => {
                        setStageFilter(event.target.value);
                        setPage(1);
                      }}
                    />
                  </th>
                  <th
                    aria-sort={
                      sort === "relevance"
                        ? descending
                          ? "descending"
                          : "ascending"
                        : "none"
                    }
                  >
                    <button
                      type="button"
                      className="app-sort-button"
                      onClick={() => {
                        setDescending(
                          sort === "relevance" ? !descending : true,
                        );
                        setSort("relevance");
                      }}
                    >
                      相关度{" "}
                      {sort === "relevance" ? (descending ? "↓" : "↑") : "↕"}
                    </button>
                  </th>
                  <th
                    aria-sort={
                      sort === "date"
                        ? descending
                          ? "descending"
                          : "ascending"
                        : "none"
                    }
                  >
                    <button
                      type="button"
                      className="app-sort-button"
                      onClick={() => {
                        setDescending(sort === "date" ? !descending : true);
                        setSort("date");
                      }}
                    >
                      日期 {sort === "date" ? (descending ? "↓" : "↑") : "↕"}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered
                  .slice((currentPage - 1) * 20, currentPage * 20)
                  .map((item) => (
                    <tr key={item.id}>
                      <td>
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <strong>{item.title}</strong> ↗
                        </a>
                        <small>
                          {item.publisher || "未知来源"} ·{" "}
                          {item.summary || "暂无摘要"}
                        </small>
                        {item.evidence && (
                          <details className="v2-information-detail">
                            <summary>查看证据状态与范围</summary>
                            <p>
                              {item.evidence.stance === "contradicts"
                                ? "反向证据"
                                : item.evidence.stance === "supports"
                                  ? "正向证据"
                                  : "中性资料"}{" "}
                              ·{" "}
                              {item.evidence.review_state === "unreviewed"
                                ? "待人工核验"
                                : item.evidence.review_state === "verified"
                                  ? "已人工核验"
                                  : item.evidence.review_state === "rejected"
                                    ? "不采用"
                                    : "自动入库"}
                            </p>
                            <form
                              onSubmit={(event) => {
                                event.preventDefault();
                                void onAction(
                                  "evidence.scope",
                                  {
                                    id: item.evidence!.id,
                                    ...Object.fromEntries(
                                      new FormData(
                                        event.currentTarget,
                                      ).entries(),
                                    ),
                                  },
                                  "证据范围已保存",
                                );
                              }}
                            >
                              <input
                                name="route"
                                aria-label="技术路线"
                                defaultValue={item.evidence.scope_route || ""}
                                placeholder="技术路线"
                              />
                              <input
                                name="application"
                                aria-label="下游应用"
                                defaultValue={
                                  item.evidence.scope_application || ""
                                }
                                placeholder="下游应用"
                              />
                              <input
                                name="bottleneck"
                                aria-label="工程瓶颈"
                                defaultValue={
                                  item.evidence.scope_bottleneck || ""
                                }
                                placeholder="工程瓶颈"
                              />
                              <input
                                name="factGroup"
                                aria-label="事实组"
                                defaultValue={item.evidence.fact_group || ""}
                                placeholder="事实组"
                              />
                              <button type="submit" disabled={busy}>
                                保存范围
                              </button>
                            </form>
                            {item.evidence.stance === "contradicts" &&
                              item.evidence.review_state === "unreviewed" && (
                                <div className="app-row-actions">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void onAction(
                                        "review",
                                        {
                                          entity: "evidence",
                                          id: item.evidence!.id,
                                          decision: "verified",
                                        },
                                        "已核验通过",
                                      )
                                    }
                                  >
                                    核验通过
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void onAction(
                                        "review",
                                        {
                                          entity: "evidence",
                                          id: item.evidence!.id,
                                          decision: "rejected",
                                        },
                                        "已标记不采用",
                                      )
                                    }
                                  >
                                    不采用
                                  </button>
                                </div>
                              )}
                          </details>
                        )}
                      </td>
                      <td>{item.technologyName}</td>
                      <td>
                        <span className="tag">{item.sourceType}</span>
                      </td>
                      <td>{item.stageImpact || "—"}</td>
                      <td>
                        {item.relevance == null ? "—" : `${item.relevance}%`}
                      </td>
                      <td>{shortDate(item.date)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {!filtered.length && (
              <p className="empty">没有符合筛选条件的重要论证信息。</p>
            )}
          </div>
          <Paging page={currentPage} count={filtered.length} onPage={setPage} />
        </section>
      ) : (
        <EventTable
          title={tab}
          rows={eventRows.filter((item) =>
            tab === "催化剂监控"
              ? item.kind === "catalyst"
              : item.kind !== "catalyst",
          )}
          data={data}
          busy={busy}
          onAction={onAction}
          pendingReverse={tab === "退出与再评估" ? pendingReverse : 0}
        />
      )}
    </div>
  );
}

function EventTable({
  title,
  rows,
  data,
  busy,
  onAction,
  pendingReverse,
}: {
  title: string;
  rows: Row[];
  data: Data;
  busy: boolean;
  onAction: Action;
  pendingReverse: number;
}) {
  const [page, setPage] = useState(1);
  const ordered = [...rows].sort((a, b) =>
    String(b.created_at).localeCompare(String(a.created_at)),
  );
  const currentPage = Math.min(
    page,
    Math.max(1, Math.ceil(ordered.length / 20)),
  );
  return (
    <section className="panel v2-panel">
      <div className="panel-title">
        <div>
          <h2>{title}</h2>
          <p>新事件提醒与历史记录按时间排列；已读状态可随时调整。</p>
        </div>
        {pendingReverse > 0 && (
          <button
            className="app-action-button"
            type="button"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  `将全库 ${pendingReverse} 条待核验的反向证据标记为通过？请先核对原文。`,
                )
              )
                void onAction("evidence.verifyAll", {}, "反向证据已批量核验");
            }}
          >
            一键核验反向证据（{pendingReverse}）
          </button>
        )}
      </div>
      <div className="app-monitor-table-wrap">
        <table className="app-monitor-table">
          <thead>
            <tr>
              <th>事件</th>
              <th>股票</th>
              <th>日期</th>
              <th>可能影响</th>
              <th>建议动作</th>
              <th>状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {ordered
              .slice((currentPage - 1) * 20, currentPage * 20)
              .map((item) => (
                <tr key={`${item.origin}:${item.id}`} data-read={Boolean(item.read_at)}>
                  <td>
                    <strong>{eventDisplayTitle(item.title)}</strong>
                    {(item.source_url || item.evidence_url) && (
                      <small>
                        <a
                          href={item.source_url || item.evidence_url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          阅读原文 ↗
                        </a>
                      </small>
                    )}
                  </td>
                  <td>
                    {item.ticker
                      ? data.eventStockNames.find((stock) => stock.ticker === item.ticker)?.company_name || item.ticker
                      : "未关联股票"}
                    {item.ticker && data.eventStockNames.some((stock) => stock.ticker === item.ticker) && <small>{item.ticker}</small>}
                  </td>
                  <td>{shortDate(item.source_date || item.created_at)}</td>
                  <td>{item.impact || "—"}</td>
                  <td>{item.action || item.suggested_action || "—"}</td>
                  <td>{item.read_at ? "已读" : "未读"}</td>
                  <td>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void onAction(
                          item.origin === "v1"
                            ? "legacyAlert.read"
                            : "event.read",
                          { id: item.id, read: !item.read_at },
                          item.read_at ? "已设为未读" : "已标记已读",
                        )
                      }
                    >
                      {item.read_at ? "标记未读" : "标记已读"}
                    </button>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
        {!ordered.length && <p className="empty">暂无此类事件。</p>}
      </div>
      <Paging page={currentPage} count={ordered.length} onPage={setPage} />
    </section>
  );
}

export function InformationSources({
  data,
  busy,
  onAction,
}: {
  data: Data;
  busy: boolean;
  onAction: Action;
}) {
  const [tab, setTab] = useState("RSSHub路由");
  const [draft, setDraft] = useState<Row>({});
  const [preview, setPreview] = useState("");
  const [pullStatus, setPullStatus] = useState("");
  const checkJob = data.activeJobs.find(
    (job) => job.kind === "manual-url-check",
  );
  const lastCheck = data.jobs.find((job) => job.kind === "manual-url-check");
  const watched = data.technologies.filter(
    (item) => item.watch_state === "watched",
  );
  return (
    <div className="app-information-center v2-information-center">
      <Subnav
        names={["RSSHub路由", "URL信息录入"]}
        selected={tab}
        onSelect={setTab}
      />
      {tab === "RSSHub路由" ? (
        <section className="panel v2-panel app-rsshub-routes">
          <div className="panel-title">
            <div>
              <h2>本机 RSSHub 路由</h2>
              <p>仅已启用的本机路径参与一键拉取；打开系统不会自动抓取文章。</p>
            </div>
            <div className="app-row-actions">
              <span>{data.routes.length} 条路径</span>
              <button
                type="button"
                className="app-action-button"
                disabled={busy || !data.routes.some((item) => item.enabled)}
                onClick={async () => {
                  const result = await onAction(
                    "route.pull",
                    {},
                    "RSSHub 拉取完成",
                  );
                  if (result)
                    setPullStatus(
                      `新增 ${result.added} 条，失败 ${result.failed} 条${result.errors?.length ? `：${result.errors.join("；")}` : ""}`,
                    );
                }}
              >
                <RefreshCw size={15} />
                {busy ? "执行中…" : "一键拉取本机 RSSHub"}
              </button>
            </div>
          </div>
          {pullStatus && (
            <p className="app-source-note" role="status">
              {pullStatus}
            </p>
          )}
          <p className="app-source-note">
            这里管理财联社话题等本机路径；机构与会议的检索关键词继续在“标签管理”维护。
          </p>
          <form
            key={draft.id || "new"}
            className="app-rsshub-route-form"
            onSubmit={async (event) => {
              event.preventDefault();
              const values = Object.fromEntries(
                new FormData(event.currentTarget).entries(),
              );
              const result = await onAction(
                "route.save",
                { ...values, id: draft.id, enabled: Boolean(values.enabled) },
                draft.id ? "路由已更新" : "路由已添加",
              );
              if (result) {
                setDraft({});
                setPreview("");
              }
            }}
          >
            <label>
              一级领域
              <select
                name="domainId"
                required
                defaultValue={draft.domain_id || ""}
              >
                <option value="">选择一级领域</option>
                {data.domains.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              来源名称
              <input
                name="name"
                required
                maxLength={120}
                defaultValue={draft.name || ""}
                placeholder="例如：财联社玻璃基板话题"
              />
            </label>
            <label>
              RSSHub 路径
              <input
                name="path"
                required
                maxLength={600}
                defaultValue={draft.path || ""}
                placeholder="/cls/subject/11626"
              />
            </label>
            <label>
              内容渠道
              <select name="channel" defaultValue={draft.channel || "media"}>
                <option value="media">行业媒体</option>
                <option value="conference">行业大会</option>
                <option value="leader">核心企业</option>
              </select>
            </label>
            <label>
              同步范围
              <select name="syncRange" defaultValue={draft.sync_range || "all"}>
                <option value="30">近 30 天</option>
                <option value="60">近 60 天</option>
                <option value="90">近 90 天</option>
                <option value="all">所有（增量）</option>
              </select>
            </label>
            <label className="v2-route-enabled">
              <input
                name="enabled"
                type="checkbox"
                defaultChecked={draft.enabled !== 0}
              />
              启用
            </label>
            <div className="app-rsshub-form-actions">
              <button
                type="button"
                className="app-action-button"
                disabled={busy}
                onClick={async () => {
                  const input = document.querySelector<HTMLInputElement>(
                    ".app-rsshub-route-form input[name='path']",
                  );
                  const result = await onAction(
                    "route.preview",
                    { path: input?.value || "" },
                    "路径预览已更新",
                  );
                  if (result)
                    setPreview(
                      `预览 ${result.items?.length || 0} 条文章 · ${result.url || ""}`,
                    );
                }}
              >
                预览路径
              </button>
              <button type="submit" className="primary" disabled={busy}>
                {draft.id ? "保存路径" : "添加路径"}
              </button>
              {draft.id && (
                <button
                  type="button"
                  className="app-action-button"
                  onClick={() => {
                    setDraft({});
                    setPreview("");
                  }}
                >
                  取消编辑
                </button>
              )}
            </div>
          </form>
          {preview && (
            <p className="app-source-note" role="status">
              {preview}
            </p>
          )}
          <div className="table-scroll">
            <table className="app-source-table">
              <thead>
                <tr>
                  <th>来源与路径</th>
                  <th>领域 / 范围</th>
                  <th>最近拉取</th>
                  <th>已入库</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {data.routes.map((route) => (
                  <tr key={route.id}>
                    <td>
                      <strong>{route.name}</strong>
                      <small className="app-rsshub-path">
                        <Rss size={13} />
                        {route.path}
                      </small>
                      <a
                        href={`http://127.0.0.1:1200${route.path}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        打开本机 Feed ↗
                      </a>
                    </td>
                    <td>
                      {data.domains.find((item) => item.id === route.domain_id)
                        ?.name || "未知"}
                      <small>
                        {route.sync_range === "all"
                          ? "所有（增量）"
                          : `近 ${route.sync_range || "all"} 天`}{" "}
                        · {route.enabled ? "已启用" : "已停用"}
                      </small>
                    </td>
                    <td>
                      {route.last_error ? (
                        <span className="app-source-error">
                          失败：{route.last_error}
                        </span>
                      ) : route.last_pull_at ? (
                        `成功 · ${shortDate(route.last_pull_at)}`
                      ) : (
                        "尚未拉取"
                      )}
                    </td>
                    <td>
                      {data.rsshubArticleCounts.find(
                        (item) => item.route_id === route.id,
                      )?.total || 0}{" "}
                      条文章
                      {data.rsshubArticles.some(
                        (item) => item.route_id === route.id,
                      ) && (
                        <details className="app-rsshub-items">
                          <summary>查看文章</summary>
                          <ul>
                            {data.rsshubArticles
                              .filter((item) => item.route_id === route.id)
                              .slice(0, 10)
                              .map((item) => (
                                <li key={item.id}>
                                  <a
                                    href={item.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                  >
                                    {item.title}
                                  </a>{" "}
                                  ·{" "}
                                  {item.status === "verified"
                                    ? "已核查原文"
                                    : item.status === "irrelevant"
                                      ? "不相关"
                                      : "待研判"}
                                </li>
                              ))}
                          </ul>
                        </details>
                      )}
                    </td>
                    <td>
                      <div className="app-row-actions">
                        <button
                          type="button"
                          className="app-action-button"
                          onClick={() => setDraft(route)}
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          className="app-action-button danger"
                          disabled={busy}
                          onClick={() => {
                            if (window.confirm(`删除 ${route.name} 路由？`))
                              void onAction(
                                "route.delete",
                                { id: route.id },
                                "路由已删除",
                              );
                          }}
                        >
                          删除
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!data.routes.length && (
              <p className="empty">尚未配置本机 RSSHub 路由。</p>
            )}
          </div>
          {data.rsshubArticles.some((item) => !item.route_id) && (
            <details className="v2-information-detail app-legacy-sources">
              <summary>
                查看历史或已删除路由的文章（
                {data.rsshubArticleCounts.find((item) => !item.route_id)
                  ?.total || 0}
                ）
              </summary>
              <div className="table-scroll">
                <table className="app-source-table">
                  <thead>
                    <tr>
                      <th>产业方向</th>
                      <th>文章</th>
                      <th>日期</th>
                      <th>研判状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rsshubArticles
                      .filter((item) => !item.route_id)
                      .map((item) => (
                        <tr key={item.id}>
                          <td>{item.technology_name}</td>
                          <td>
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {item.title}
                            </a>
                          </td>
                          <td>{shortDate(item.published_at)}</td>
                          <td>
                            {item.status === "verified"
                              ? "已核查原文"
                              : item.status === "irrelevant"
                                ? "不相关"
                                : "待研判"}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
          {data.legacySourceConfigs.some(
            (item) => item.kind !== "rsshub_local",
          ) && (
            <details className="v2-information-detail app-legacy-sources">
              <summary>
                查看 v1.0 历史信息源（
                {
                  data.legacySourceConfigs.filter(
                    (item) => item.kind !== "rsshub_local",
                  ).length
                }
                ）
              </summary>
              <p className="app-source-note">
                这些历史直连 RSS 来源已归档，不参与本机 RSSHub
                拉取；原始配置保留在数据库中。
              </p>
              <div className="table-scroll">
                <table className="app-source-table">
                  <thead>
                    <tr>
                      <th>来源</th>
                      <th>领域</th>
                      <th>原始地址</th>
                      <th>状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.legacySourceConfigs
                      .filter((item) => item.kind !== "rsshub_local")
                      .map((item) => (
                        <tr key={item.id}>
                          <td>{item.name}</td>
                          <td>{item.domain_name || "—"}</td>
                          <td>{item.feed_url || "—"}</td>
                          <td>历史归档</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </section>
      ) : (
        <section className="panel v2-panel">
          <div className="panel-title">
            <div>
              <h2>URL 信息录入</h2>
              <p>
                录入重要公开原文，按需核查可访问性；是否构成产业证据由研究流程另行判断。
              </p>
            </div>
            <div className="app-row-actions">
              <span>{data.manualInformationUrls.length} 个 URL</span>
              <button
                type="button"
                className="app-action-button"
                disabled={
                  busy ||
                  Boolean(checkJob) ||
                  !data.manualInformationUrls.length
                }
                onClick={() =>
                  void onAction("manualUrl.checkAll", {}, "URL 核查任务已排队")
                }
              >
                <RefreshCw size={15} />
                {checkJob?.status === "running"
                  ? "核查中…"
                  : checkJob
                    ? "排队中…"
                    : "一键核查所有 URL"}
              </button>
            </div>
          </div>
          {lastCheck && (
            <p className="app-source-note" role="status">
              最近核查：
              {lastCheck.status === "success"
                ? lastCheck.progress
                : lastCheck.status === "error"
                  ? lastCheck.error
                  : lastCheck.progress}
            </p>
          )}
          <form
            className="app-source-form app-url-source-form"
            onSubmit={async (event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const values = Object.fromEntries(new FormData(form).entries());
              const result = await onAction(
                "manualUrl.save",
                values,
                "URL 信息源已录入",
              );
              if (result) form.reset();
            }}
          >
            <label>
              产业方向
              <select name="technologyId" required>
                <option value="">选择已观察产业</option>
                {watched.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="wide">
              重要新闻 URL
              <input
                name="url"
                type="url"
                required
                placeholder="https://company.com/news/..."
              />
            </label>
            <button
              type="submit"
              className="primary"
              disabled={busy || !watched.length}
            >
              <LinkIcon size={15} />
              录入 URL 信息源
            </button>
          </form>
          <div className="table-scroll">
            <table className="app-source-table">
              <thead>
                <tr>
                  <th>产业方向</th>
                  <th>URL</th>
                  <th>URL 核查 / 引用状态</th>
                  <th>录入日期</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {data.manualInformationUrls.map((item) => (
                  <tr key={item.id}>
                    <td>
                      {item.technology_name ||
                        data.technologies.find(
                          (tech) => tech.id === item.technology_id,
                        )?.name ||
                        "历史产业"}
                    </td>
                    <td>
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {item.title || item.url} ↗
                      </a>
                    </td>
                    <td>
                      {item.last_error ? (
                        <span className="app-source-error">
                          {item.last_error}
                        </span>
                      ) : data.evidence.some(
                          (evidence) =>
                            evidence.technology_id === item.technology_id &&
                            evidence.url === item.url,
                        ) ? (
                        "已被产业研究引用"
                      ) : item.last_checked_at ? (
                        "已核查 · 待分析引用"
                      ) : (
                        "待核查 / 等待 AI 分析"
                      )}
                    </td>
                    <td>{shortDate(item.created_at)}</td>
                    <td>
                      <button
                        type="button"
                        className="app-action-button danger"
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm("确认删除这条 URL 信息源？"))
                            void onAction(
                              "manualUrl.delete",
                              { id: item.id },
                              "URL 信息源已删除",
                            );
                        }}
                      >
                        删除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!data.manualInformationUrls.length && (
              <p className="empty">尚未录入重要新闻 URL。</p>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
