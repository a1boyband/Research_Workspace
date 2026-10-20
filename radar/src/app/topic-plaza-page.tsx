"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CircleAlert, RefreshCw, ExternalLink, Rss } from "lucide-react";
type Domain = { id: string; name: string };
type Technology = {
  id: string;
  domain_id: string;
  name: string;
  watch_state: string;
};
type Route = { id: string; domain_id: string; path: string; enabled: number };

type Topic = {
  id: number;
  name: string;
  description: string;
  attention: number;
  categories: string[];
  firstSeenAt: string;
  sourceCreatedAt: string | null;
  plateId: number | null;
  plateName: string | null;
  lastVisibleAt: string | null;
  url: string;
};
type Result = {
  items: Topic[];
  total: number;
  allTotal: number;
  plateTotal: number;
  uncheckedTotal: number;
  page: number;
  pageSize: number;
  lastRun: null | {
    status: string;
    mode: string;
    found: number;
    added: number;
    error: string | null;
    finishedAt: string | null;
  };
  error?: string;
};

export function TopicPlazaPage({
  domains,
  technologies,
  subscriptions,
  onFollow,
}: {
  domains: Domain[];
  technologies: Technology[];
  subscriptions: Route[];
  onFollow: (topicId: number, domainId: string) => Promise<boolean>;
}) {
  const [page, setPage] = useState(1);
  const [scope, setScope] = useState<"plate" | "all">("plate");
  const [sort, setSort] = useState<"newest" | "oldest" | "attention">("newest");
  const [searchDraft, setSearchDraft] = useState("");
  const [search, setSearch] = useState("");
  const [domainId, setDomainId] = useState("");
  const [pendingTopic, setPendingTopic] = useState<Topic | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState<number | null>(null);
  const requestVersion = useRef(0);
  const load = useCallback(async () => {
    const version = ++requestVersion.current;
    try {
      const query = new URLSearchParams({
        page: String(page),
        search,
        scope,
        sort,
      });
      const response = await fetch(`/api/radar/topics?${query}`, {
        cache: "no-store",
      });
      const body = (await response.json()) as Result;
      if (!response.ok) throw new Error(body.error || "读取话题失败");
      if (version === requestVersion.current) {
        setResult(body);
        setError("");
      }
    } catch (cause) {
      if (version === requestVersion.current)
        setError(cause instanceof Error ? cause.message : "读取话题失败");
    }
  }, [page, search, scope, sort]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (pendingTopic && !dialogRef.current?.open)
      dialogRef.current?.showModal();
    if (!pendingTopic && dialogRef.current?.open) dialogRef.current.close();
  }, [pendingTopic]);
  const selectedDomain = domains.find((domain) => domain.id === domainId);
  const routeFor = (topic: Topic) => `/cls/subject/${topic.id}`;
  const pages = Math.max(1, Math.ceil((result?.total || 0) / 20));
  return (
    <section className="panel topic-plaza-page">
      <div className="panel-title">
        <div>
          <h2>
            话题广场{" "}
            <span className="app-direct-network-warning">
              <CircleAlert size={17} />
              请在网络直连情况下更新
            </span>
          </h2>
          <p>
            收录财联社话题，可按关注数或创建时间排序；关注后加入二级产业方向候选池，同时配置本机
            RSSHub 路由。
          </p>
        </div>
        <button
          className="app-action-button"
          disabled={updating}
          onClick={async () => {
            setUpdating(true);
            setError("");
            try {
              const response = await fetch("/api/radar/topics", {
                method: "POST",
              });
              const body = (await response.json()) as { error?: string };
              if (!response.ok) throw new Error(body.error || "更新失败");
              setPage(1);
              if (page === 1) await load();
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : "更新失败");
            } finally {
              setUpdating(false);
            }
          }}
        >
          <RefreshCw size={15} />
          {updating ? "更新中…" : "更新最新话题"}
        </button>
      </div>
      {error && (
        <p className="notice error-banner" role="alert">
          {error}
        </p>
      )}
      {result?.lastRun && (
        <p className="topic-sync-status">
          最近更新：
          {result.lastRun.status === "success"
            ? "成功"
            : result.lastRun.status === "running"
              ? "进行中"
              : "失败"}{" "}
          · {result.lastRun.mode === "full" ? "全量" : "增量"} · 新增{" "}
          {result.lastRun.added} 个
          {result.lastRun.finishedAt
            ? ` · ${new Date(result.lastRun.finishedAt).toLocaleString("zh-CN")}`
            : ""}
          {result.lastRun.error ? ` · ${result.lastRun.error}` : ""}
        </p>
      )}
      <div className="topic-plaza-controls">
        <div className="topic-filter-switch" aria-label="话题筛选">
          <button
            type="button"
            className={scope === "plate" ? "active" : ""}
            aria-pressed={scope === "plate"}
            onClick={() => {
              setScope("plate");
              setPage(1);
            }}
          >
            关联板块 {result?.plateTotal ?? 0}
          </button>
          <button
            type="button"
            className={scope === "all" ? "active" : ""}
            aria-pressed={scope === "all"}
            onClick={() => {
              setScope("all");
              setPage(1);
            }}
          >
            全部话题 {result?.allTotal ?? 0}
          </button>
        </div>
        <label className="topic-plaza-sort">
          排序
          <select
            value={sort}
            onChange={(event) => {
              setSort(event.target.value as "newest" | "oldest" | "attention");
              setPage(1);
            }}
          >
            <option value="newest">最新创建</option>
            <option value="oldest">最早创建</option>
            <option value="attention">关注数最多</option>
          </select>
        </label>
        <form
          className="topic-plaza-search"
          onSubmit={(event) => {
            event.preventDefault();
            setPage(1);
            setSearch(searchDraft.trim());
          }}
        >
          <input
            aria-label="搜索话题名称"
            placeholder="搜索话题名称"
            value={searchDraft}
            onChange={(event) => setSearchDraft(event.target.value)}
          />
          <button type="submit">查询</button>
        </form>
      </div>
      <p className="topic-count">
        {search ? `“${search}”共` : "共"} {result?.total || 0} 个话题 · 第{" "}
        {page}/{pages} 页 ·
        {sort === "attention"
          ? "按财联社关注数从高到低排序"
          : sort === "oldest"
            ? "按创建时间从旧到新排序"
            : "按创建时间从新到旧排序"}
        ；缺少创建时间时使用首次收录时间
        {result?.uncheckedTotal
          ? ` · ${result.uncheckedTotal} 个尚未核验板块`
          : ""}
      </p>
      {scope === "plate" && (
        <p className="topic-plate-note">
          关联板块仅表示财联社为话题关联了股票板块，仍可能包含白酒、地产等非技术话题。
        </p>
      )}
      <div className="topic-cloud">
        {result?.items.map((topic, index) => {
          const existingTechnology = technologies.find(
            (technology) =>
              technology.name.toLocaleLowerCase() ===
              topic.name.toLocaleLowerCase(),
          );
          const existingDomain = domains.find(
            (domain) => domain.id === existingTechnology?.domain_id,
          );
          const existingRoute = subscriptions.find(
            (source) => source.path === routeFor(topic),
          );
          const followed = Boolean(
            existingTechnology &&
            existingRoute?.enabled &&
            existingRoute.domain_id === existingDomain?.id &&
            existingTechnology?.watch_state === "watched",
          );
          return (
            <article
              className={`topic-cloud-card topic-cloud-tone-${index % 5}`}
              key={topic.id}
            >
              <div className="topic-cloud-top">
                <span className="topic-cloud-name">{topic.name}</span>
                {topic.lastVisibleAt && (
                  <span
                    className="topic-visible-dot"
                    title="出现在当前推荐/热门列表"
                  />
                )}
              </div>
              <small>
                {topic.categories.slice(0, 2).join(" · ") || "财联社话题"} ·{" "}
                {topic.sourceCreatedAt ? "创建" : "首次收录"}{" "}
                {new Date(
                  topic.sourceCreatedAt || topic.firstSeenAt,
                ).toLocaleDateString("zh-CN")}{" "}
                · ID {topic.id}
                {" · 关注 "}
                {new Intl.NumberFormat("zh-CN").format(topic.attention)}
              </small>
              {topic.plateName && (
                <span className="topic-plate-label">
                  板块：{topic.plateName}
                </span>
              )}
              <div className="topic-cloud-actions">
                <a href={topic.url} target="_blank" rel="noopener noreferrer">
                  查看原页 <ExternalLink size={12} />
                </a>
                <button
                  disabled={!domains.length || followed || adding !== null}
                  onClick={() => {
                    setDomainId(
                      existingDomain?.id || existingRoute?.domain_id || "",
                    );
                    setPendingTopic(topic);
                  }}
                >
                  <Rss size={13} />
                  {followed ? "已关注" : "关注话题"}
                </button>
              </div>
            </article>
          );
        })}
      </div>
      {!result?.items.length && (
        <p className="empty">
          {search
            ? "没有找到匹配的话题。"
            : result?.lastRun
              ? "尚未收录话题。"
              : "尚未收录话题，点击“更新最新话题”建立历史库。"}
        </p>
      )}
      <div className="topic-pages">
        <button type="button" disabled={page <= 1} onClick={() => setPage(1)}>
          首页
        </button>
        <button disabled={page <= 1} onClick={() => setPage(page - 1)}>
          上一页
        </button>
        <span>
          {page} / {pages}
        </span>
        <button disabled={page >= pages} onClick={() => setPage(page + 1)}>
          下一页
        </button>
        <button
          type="button"
          disabled={page >= pages}
          onClick={() => setPage(pages)}
        >
          尾页
        </button>
      </div>
      <dialog
        ref={dialogRef}
        className="topic-add-dialog"
        aria-labelledby="topic-add-title"
        onCancel={(event) => {
          if (adding !== null) event.preventDefault();
        }}
        onClose={() => setPendingTopic(null)}
        onClick={(event) => {
          if (event.target === event.currentTarget && adding === null)
            dialogRef.current?.close();
        }}
      >
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (!pendingTopic || !selectedDomain || adding !== null) return;
            setAdding(pendingTopic.id);
            try {
              const done = await onFollow(pendingTopic.id, selectedDomain.id);
              if (done) dialogRef.current?.close();
            } finally {
              setAdding(null);
            }
          }}
        >
          <h3 id="topic-add-title">关注财联社话题</h3>
          <p>
            关注“{pendingTopic?.name}
            ”后，会将其加入所选一级领域的二级产业方向候选池，并配置本机 RSSHub
            路由。
          </p>
          <code>{pendingTopic ? routeFor(pendingTopic) : ""}</code>
          <label htmlFor="topic-add-domain">一级领域</label>
          <select
            id="topic-add-domain"
            value={domainId}
            required
            disabled={adding !== null}
            onChange={(event) => setDomainId(event.target.value)}
          >
            <option value="">请选择一级领域</option>
            {domains.map((domain) => (
              <option key={domain.id} value={domain.id}>
                {domain.name}
              </option>
            ))}
          </select>
          <div className="topic-add-dialog-actions">
            <button
              type="button"
              disabled={adding !== null}
              onClick={() => dialogRef.current?.close()}
            >
              取消
            </button>
            <button
              type="submit"
              className="primary"
              disabled={!selectedDomain || adding !== null}
            >
              {adding !== null ? "保存中…" : "确认关注"}
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
