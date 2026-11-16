"use client";

import { useMemo, useState } from "react";
import { RefreshCw, Rss } from "lucide-react";
import { TableMultiSelectFilter } from "./table-multi-select-filter";
import { AppPagination } from "./app-pagination";
import { eventDisplayTitle, informationSourceType } from "@/lib/v2/information-display";
import { informationUrlKey } from "@/lib/v2/information-url";
import { informationDate, informationDateLabel, type InformationDate } from "@/lib/v2/information-date";

type Row = Record<string, any>;
type Data = {
  technologies: Row[];
  domains: Row[];
  evidence: Row[];
  legacyInformation: Row[];
  events: Row[];
  legacyDecisionAlerts: Row[];
  informationReadStates: Row[];
  informationStockLinks: Row[];
  routes: Row[];
  rsshubArticles: Row[];
  rsshubPublicationDates?: Row[];
  rsshubArticleCounts: Row[];
  activeJobs: Row[];
  jobs: Row[];
};
type Action = (action: string, payload?: Row, success?: string) => Promise<any>;
type InformationRow = {
  id: string;
  title: string;
  url: string;
  technologyName: string;
  technologyId: string;
  stockNames: string[];
  sourceType: string;
  publisher: string;
  summary: string;
  stageImpact: string;
  date: string;
  dateOrigin: InformationDate["origin"];
  evidence?: Row;
  readAt?: string | null;
  readAction?: { action: string; id: string };
};
const shortDate = (value: unknown) =>
  value ? String(value).slice(0, 10) : "未知";
const key = (technology: string, url: string, id: string) =>
  `${technology.normalize("NFKC").trim().toLocaleLowerCase()}|${informationUrlKey(url) || `missing:${id}`}`;

function publishedDates(data: Partial<Pick<Data, "rsshubArticles" | "rsshubPublicationDates">>): Map<string, string> {
  const dates = new Map<string, string>();
  for (const item of [...(data.rsshubArticles || []), ...(data.rsshubPublicationDates || [])]) {
    const url = informationUrlKey(item.url);
    if (item.technology_id && url && item.published_at)
      dates.set(`${item.technology_id}|${url}`, String(item.published_at));
  }
  return dates;
}

export function mergedMonitoringRows(data: Pick<Data, "events" | "legacyDecisionAlerts"> & Partial<Pick<Data, "evidence" | "rsshubArticles" | "rsshubPublicationDates" | "legacyInformation">>): Row[] {
  const unique = new Map<string, Row>();
  const all: Row[] = [
    ...data.events.map((row) => ({ ...row, origin: "v2" })),
    ...data.legacyDecisionAlerts.map((row) => ({ ...row, origin: "v1" })),
  ];
  for (const item of all) {
    const url = informationUrlKey(item.source_url || item.evidence_url);
    const group = item.kind === "catalyst" ? "catalyst" : "reassessment";
    const identity = url
      ? `${item.technology_id || item.technology_name}|${group}|${url}`
      : `${item.origin}:${item.id}`;
    const previous = unique.get(identity);
    if (!previous || (previous.read_at && !item.read_at)) unique.set(identity, item);
  }
  const evidence = new Map((data.evidence || []).map((item) => [String(item.id), item]));
  const articleDates = publishedDates(data);
  const legacyDates = new Map((data.legacyInformation || []).map((item) =>
    [`${item.technology_id}|${informationUrlKey(item.url)}`, item.published_at]));
  return [...unique.values()].map((item) => {
    const source = evidence.get(String(item.evidence_id));
    const url = informationUrlKey(item.source_url || item.evidence_url || source?.url);
    const lookup = `${item.technology_id}|${url}`;
    return { ...item, information_date: informationDate({
      eventAt: source?.event_at,
      rssPublishedAt: articleDates.get(lookup),
      legacyPublishedAt: item.source_date || legacyDates.get(lookup),
      disclosedAt: source?.disclosed_at,
      ingestedAt: source?.collected_at || item.created_at,
    }) };
  });
}

export function mergedInformation(
  data: Pick<Data, "technologies" | "evidence" | "legacyInformation"> & Partial<Pick<Data, "rsshubArticles" | "rsshubPublicationDates" | "events" | "legacyDecisionAlerts" | "informationReadStates" | "informationStockLinks">>,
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
  const activeIds = new Map(data.technologies.map((item) => [String(item.name).normalize("NFKC").trim().toLocaleLowerCase(), String(item.id)]));
  const resolvedTechnologyId = (item: Row, name: string) => String(item.technology_id || activeIds.get(name.normalize("NFKC").trim().toLocaleLowerCase()) || "");
  const currentName = (item: Row) =>
    technologyName.get(String(item.technology_id)) ||
    activeNames.get(String(item.technology_name).normalize("NFKC").trim().toLocaleLowerCase());
  // The v1 import keeps historical rows after a direction is deleted. Show them
  // only while that direction still exists; do not erase the archived records.
  const activeLegacy = data.legacyInformation.filter((item) => currentName(item));
  const legacy = new Map<string, Row>();
  for (const item of activeLegacy) {
    const lookup = key(currentName(item)!, String(item.url), String(item.id));
    if (!legacy.has(lookup)) legacy.set(lookup, item);
  }
  const articleDates = publishedDates(data);
  const matched = new Set<string>();
  const rows: InformationRow[] = [];
  const shown = new Set<string>();
  const readStates = new Map((data.informationReadStates || []).map((item) => [`${item.technology_id}|${item.url_key}`, item.read_at]));
  const monitored = [...(data.events || []), ...(data.legacyDecisionAlerts || [])];
  const previousReads = new Map(monitored.filter((item) => item.read_at).map((item) => [`${resolvedTechnologyId(item, currentName(item) || "")}|${informationUrlKey(item.source_url || item.evidence_url)}`, item.read_at]));
  const readAt = (technologyId: string, url: string) => readStates.has(`${technologyId}|${informationUrlKey(url)}`)
    ? readStates.get(`${technologyId}|${informationUrlKey(url)}`) : previousReads.get(`${technologyId}|${informationUrlKey(url)}`);
  for (const item of data.evidence) {
    const name = technologyName.get(String(item.technology_id)) || "未知产业";
    const lookup = key(name, String(item.url), String(item.id));
    const old = legacy.get(lookup);
    if (old) matched.add(lookup);
    if (shown.has(lookup)) continue;
    shown.add(lookup);
    const resolvedDate = informationDate({
      rssPublishedAt: articleDates.get(`${item.technology_id}|${informationUrlKey(item.url)}`),
      legacyPublishedAt: old?.published_at,
      disclosedAt: item.disclosed_at,
      ingestedAt: item.collected_at || item.created_at,
    });
    rows.push({
      id: `evidence:${item.id}`,
      title: String(item.title || old?.title || "未命名资料"),
      url: String(item.url || ""),
      technologyName: name,
      technologyId: String(item.technology_id),
      sourceType: informationSourceType(old?.source_type || item.source_kind),
      publisher: String(item.publisher || old?.publisher || ""),
      summary: String(item.claim || item.content_excerpt || old?.summary || ""),
      stageImpact: String(old?.stage_impact || ""),
      stockNames: [],
      date: resolvedDate.value,
      dateOrigin: resolvedDate.origin,
      evidence: item,
      readAt: readAt(String(item.technology_id), String(item.url)),
    });
  }
  for (const item of activeLegacy) {
    const name = currentName(item)!;
    const lookup = key(name, String(item.url), String(item.id));
    if (matched.has(lookup) || shown.has(lookup))
      continue;
    shown.add(lookup);
    const resolvedDate = informationDate({ legacyPublishedAt: item.published_at, ingestedAt: item.created_at });
    rows.push({
      id: `legacy:${item.id}`,
      title: String(item.title),
      url: String(item.url),
      technologyName: name,
      technologyId: resolvedTechnologyId(item, name),
      sourceType: informationSourceType(item.source_type),
      publisher: String(item.publisher || ""),
      summary: String(item.summary || ""),
      stageImpact: String(item.stage_impact || ""),
      stockNames: [],
      date: resolvedDate.value,
      dateOrigin: resolvedDate.origin,
      readAt: readAt(resolvedTechnologyId(item, name), String(item.url)),
    });
  }
  for (const item of monitored) {
    const name = currentName(item);
    if (!name) continue;
    const url = String(item.source_url || item.evidence_url || "");
    const lookup = key(name, url, String(item.id));
    if (shown.has(lookup)) continue;
    shown.add(lookup);
    const resolvedDate = informationDate({ legacyPublishedAt: item.source_date, ingestedAt: item.created_at });
    const technologyId = resolvedTechnologyId(item, name);
    rows.push({ id: `monitor:${item.id}`, title: eventDisplayTitle(item.title), url,
      technologyName: name, technologyId,
      sourceType: "研究线索", publisher: "", summary: String(item.impact || ""), stageImpact: "", stockNames: [],
      date: resolvedDate.value, dateOrigin: resolvedDate.origin,
      readAt: url ? readAt(technologyId, url) : item.read_at,
      readAction: url ? undefined : { action: item.source_url !== undefined ? "legacyAlert.read" : "event.read", id: String(item.id) },
    });
  }
  const stockLinks = new Map((data.informationStockLinks || []).map((item) => [`${item.technology_id}|${item.url_key}`, item.stock_names as string[]]));
  for (const row of rows) row.stockNames = stockLinks.get(`${row.technologyId}|${informationUrlKey(row.url)}`) || [];
  return rows;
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
  return <AppPagination page={page} count={count} pageSize={20} onPage={onPage} label="信息库分页" />;
}

export function InformationLibrary({
  data,
  busy,
  onAction,
  section = "信息库",
}: {
  data: Data;
  busy: boolean;
  onAction: Action;
  section?: string;
}) {
  const tab = section === "信息库" ? "重要论证信息" : section;
  const [filter, setFilter] = useState("");
  const [technology, setTechnology] = useState<string[]>([]);
  const [stockFilter, setStockFilter] = useState("");
  const [readFilter, setReadFilter] = useState<string[]>([]);
  const [descending, setDescending] = useState(true);
  const [page, setPage] = useState(1);
  const rows = useMemo(() => mergedInformation(data), [data]);
  const technologies = [
    ...new Set(rows.map((item) => item.technologyName)),
  ].sort();
  const stockQuery = stockFilter.trim().toLocaleLowerCase();
  const filtered = rows
    .filter(
      (item) =>
        `${item.title} ${item.publisher} ${item.summary} ${item.stockNames.join(" ")}`
          .toLocaleLowerCase()
          .includes(filter.toLocaleLowerCase()) &&
        (!technology.length || technology.includes(item.technologyName)) &&
        (!stockQuery || item.stockNames.some((name) => name.toLocaleLowerCase().includes(stockQuery))) &&
        (!readFilter.length || readFilter.includes(item.readAt ? "已读" : "未读")),
    )
    .sort((a, b) => {
      const aPublished = a.dateOrigin === "published" || a.dateOrigin === "event";
      const bPublished = b.dateOrigin === "published" || b.dateOrigin === "event";
      if (aPublished !== bPublished) return aPublished ? -1 : 1;
      return (descending ? 1 : -1) * b.date.localeCompare(a.date);
    });
  const currentPage = Math.min(
    page,
    Math.max(1, Math.ceil(filtered.length / 20)),
  );
  const eventRows = mergedMonitoringRows(data);
  const pendingReverse = data.evidence.filter(
    (item) =>
      item.stance === "contradicts" && item.review_state === "unreviewed",
  ).length;
  return (
    <div className="app-information-center v2-information-center">
      {tab === "重要论证信息" ? (
        <section className="panel v2-panel">
          <div className="panel-title">
            <div>
              <h2>信息库</h2>
              <p>
                产业研究、RSSHub、历史资料与旧监控消息合并展示；阅读状态不影响证据复核。
              </p>
            </div>
          </div>
          <div className="table-scroll">
            <table className="info-table app-filter-table">
              <thead>
                <tr>
                  <th>
                    <span>信息</span>
                    <input
                      aria-label="筛选信息"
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
                    <span>关联股票</span>
                    <input
                      type="search"
                      aria-label="按关联股票名称模糊筛选"
                      placeholder="输入股票名称…"
                      value={stockFilter}
                      onChange={(event) => {
                        setStockFilter(event.target.value);
                        setPage(1);
                      }}
                    />
                  </th>
                  <th
                    aria-sort={descending ? "descending" : "ascending"}
                  >
                    <button
                      type="button"
                      className="app-sort-button"
                      onClick={() => setDescending(!descending)}
                    >
                      日期 {descending ? "↓" : "↑"}
                    </button>
                  </th>
                  <th><span>阅读状态</span><TableMultiSelectFilter label="筛选阅读状态" values={["未读", "已读"]} selected={readFilter} onChange={(values) => { setReadFilter(values); setPage(1); }} /></th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered
                  .slice((currentPage - 1) * 20, currentPage * 20)
                  .map((item) => (
                    <tr key={item.id} data-read={Boolean(item.readAt)}>
                      <td>
                        {item.url ? <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <strong>{item.title}</strong> ↗
                        </a> : <strong>{item.title}</strong>}
                      </td>
                      <td>{item.technologyName}</td>
                      <td>{item.stockNames.length ? item.stockNames.join("、") : "-"}</td>
                      <td>{informationDateLabel({ value: item.date, origin: item.dateOrigin })}</td>
                      <td>{item.readAt ? "已读" : "未读"}</td>
                      <td><button type="button" className="app-action-button" disabled={busy} onClick={() => void onAction(item.readAction?.action || "information.read", item.readAction
                        ? { id: item.readAction.id, read: !item.readAt }
                        : { technologyId: item.technologyId, url: item.url, read: !item.readAt }, item.readAt ? "已设为未读" : "已标记已读")}>{item.readAt ? "设为未读" : "标记已读"}</button></td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {!filtered.length && (
              <p className="empty">没有符合筛选条件的信息。</p>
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
  const [eventFilter, setEventFilter] = useState("");
  const [industryFilter, setIndustryFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [descending, setDescending] = useState(true);
  const industries = [...new Set(rows.map((item) => data.technologies.find((technology) => technology.id === item.technology_id)?.name || item.technology_name || "未关联产业方向"))].sort();
  const ordered = rows.filter((item) => {
    const industry = data.technologies.find((technology) => technology.id === item.technology_id)?.name || item.technology_name || "未关联产业方向";
    return (!eventFilter || eventDisplayTitle(item.title).toLocaleLowerCase().includes(eventFilter.trim().toLocaleLowerCase())) &&
      (!industryFilter.length || industryFilter.includes(industry)) &&
      (!statusFilter.length || statusFilter.includes(item.read_at ? "已读" : "未读"));
  }).sort((a, b) => (descending ? -1 : 1) * String(a.information_date.value).localeCompare(String(b.information_date.value)));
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
        <table className="app-monitor-table app-filter-table">
          <thead>
            <tr>
              <th><span>事件</span><input aria-label="筛选事件" placeholder="筛选事件标题…" value={eventFilter} onChange={(event) => { setEventFilter(event.target.value); setPage(1); }} /></th>
              <th><span>产业方向</span><TableMultiSelectFilter label="筛选产业方向" values={industries} selected={industryFilter} onChange={(values) => { setIndustryFilter(values); setPage(1); }} /></th>
              <th aria-sort={descending ? "descending" : "ascending"}><button type="button" className="app-sort-button" onClick={() => setDescending(!descending)}>日期 {descending ? "↓" : "↑"}</button></th>
              <th><span>状态</span><TableMultiSelectFilter label="筛选状态" values={["未读", "已读"]} selected={statusFilter} onChange={(values) => { setStatusFilter(values); setPage(1); }} /></th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {ordered
              .slice((currentPage - 1) * 20, currentPage * 20)
              .map((item) => (
                <tr key={`${item.origin}:${item.id}`} data-read={Boolean(item.read_at)}>
                  <td>
                    {item.source_url || item.evidence_url ? (
                      <a href={item.source_url || item.evidence_url} target="_blank" rel="noopener noreferrer">
                        <strong>{eventDisplayTitle(item.title)}<span className="app-monitor-title-arrow">&nbsp;↗</span></strong>
                      </a>
                    ) : <strong>{eventDisplayTitle(item.title)}</strong>}
                  </td>
                  <td>
                    {data.technologies.find((technology) => technology.id === item.technology_id)?.name || item.technology_name || "未关联产业方向"}
                  </td>
                  <td>{informationDateLabel(item.information_date)}</td>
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

export function InformationSources({ data, busy, onAction }: { data: Data; busy: boolean; onAction: Action }) {
  const [draft, setDraft] = useState<Row>({});
  const [domainChoice, setDomainChoice] = useState("");
  const [preview, setPreview] = useState("");
  const [pullStatus, setPullStatus] = useState("");
  return (
    <div className="app-information-center v2-information-center">
        <section className="panel v2-panel app-rsshub-routes">
          <div className="panel-title">
            <div>
              <h2>本机 RSSHub 路由</h2>
              <p>已启用的本机路径在产业研究任务启动时拉取一次最新文章。</p>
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
                setDomainChoice("");
                setPreview("");
              }
            }}
          >
            <label>
              一级领域
              <select
                name="domainId"
                required
                value={domainChoice || draft.domain_id || ""}
                onChange={(event) => setDomainChoice(event.target.value)}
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
              二级产业方向（可选）
              <select name="technologyId" defaultValue={draft.technology_id || ""}>
                <option value="">仅关联一级领域</option>
                {data.technologies.filter((item) => item.domain_id === (domainChoice || draft.domain_id)).map((item) =>
                  <option key={item.id} value={item.id}>{item.name}</option>)}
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
                    setDomainChoice("");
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
                  <th>一级领域 / 二级产业</th>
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
                        href={`/api/v2/rsshub-feed?id=${encodeURIComponent(route.id)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        打开本机 Feed ↗
                      </a>
                    </td>
                    <td>
                      {data.domains.find((item) => item.id === route.domain_id)
                        ?.name || "未知"}
                      <small>{data.technologies.find((item) => item.id === route.technology_id)?.name || "整个一级领域"}</small>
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
                                  </a>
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
                          onClick={() => { setDraft(route); setDomainChoice(String(route.domain_id)); }}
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
        </section>
    </div>
  );
}
