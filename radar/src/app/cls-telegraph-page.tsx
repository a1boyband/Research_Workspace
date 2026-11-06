"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ClsTelegraphReader, pausedTelegraphId } from "./cls-telegraph-reader";
import "./cls-telegraph.css";

type Subject = { id: number; name: string };
type Category = "red" | "announcement" | "watch" | "hk_us" | "fund";
type Telegraph = { id: string; title: string; content: string; url: string; publishedAt: string | null; level: "A" | "B" | null; subjects: Subject[]; categories: Category[] };
type Filter = Category | "saved";
const tabs: [Filter, string][] = [["red", "加红"], ["announcement", "公司"], ["watch", "看盘"], ["hk_us", "港美股"], ["fund", "基金"], ["saved", "收藏"]];
const time = (date: string | null) => date ? new Date(date).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }) : "时间待核验";
function TopicTags({ subjects, linked = false, onFollow }: { subjects: Subject[]; linked?: boolean; onFollow?: (topic: Subject) => void }) {
  if (!subjects.length) return <span className="cls-topic-empty">来源未标注话题</span>;
  return <div className="cls-topic-tags">{subjects.map((subject, index) => linked
    ? <span key={subject.id} className="cls-topic-action"><a className={`cls-topic-tag cls-topic-tone-${index % 5}`} href={`https://www.cls.cn/subject/${subject.id}`} target="_blank" rel="noopener noreferrer">{subject.name} ↗</a>{onFollow && <button type="button" onClick={() => onFollow(subject)} aria-label={`关注话题${subject.name}`}>＋ 关注</button>}</span>
    : <span key={subject.id} className={`cls-topic-tag cls-topic-tone-${index % 5}`}>{subject.name}</span>
  )}</div>;
}

type Domain = { id: string; name: string };
type Technology = { id: string; domain_id: string; name: string };
type Route = { path: string; domain_id: string; technology_id: string };
type AddPayload = { domainId: string; topics: Subject[]; mode: "candidate" | "merge"; technologyId?: string; name?: string };
export function ClsTelegraphPage({ domains, technologies, routes, onAddTopics }: { domains: Domain[]; technologies: Technology[]; routes: Route[]; onAddTopics: (payload: AddPayload) => Promise<boolean> }) {
  const [items, setItems] = useState<Telegraph[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [fetchedAt, setFetchedAt] = useState("");
  const [feedDate, setFeedDate] = useState("");
  const [complete, setComplete] = useState(true);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [categoryErrors, setCategoryErrors] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<Filter>("red");
  const [query, setQuery] = useState("");
  const [archiveItems, setArchiveItems] = useState<Telegraph[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [saved, setSaved] = useState<string[]>([]);
  const [copyStatus, setCopyStatus] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerItem, setDrawerItem] = useState<Telegraph | null>(null);
  const [chosenTopics, setChosenTopics] = useState<number[]>([]);
  const [domainId, setDomainId] = useState("");
  const [mode, setMode] = useState<"candidate" | "merge" | "bookmark">("candidate");
  const [technologyId, setTechnologyId] = useState("");
  const [candidateName, setCandidateName] = useState("");
  const [saving, setSaving] = useState(false);
  const [drawerError, setDrawerError] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/v2/cls-telegraph", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "电报读取失败");
      const next = body.items as Telegraph[];
      setItems(next); setFetchedAt(body.fetchedAt); setFeedDate(body.date); setComplete(body.complete); setCounts(body.counts || {}); setCategoryErrors(body.errors || {});
      const paused = next.find((item) => item.id === pausedTelegraphId());
      if (paused) setFilter(paused.categories[0]);
      setSelectedId((current) => paused?.id || (next.some((item) => item.id === current) ? current : next[0]?.id || ""));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "电报读取失败"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const term = query.trim();
    if (!term) { setArchiveItems([]); setSearchLoading(false); setSearchError(""); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearchLoading(true); setSearchError("");
      try {
        const response = await fetch(`/api/v2/cls-telegraph?mode=search&q=${encodeURIComponent(term)}`, { cache: "no-store", signal: controller.signal });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "搜索失败");
        setArchiveItems(body.items as Telegraph[]);
      } catch (cause) { if (!controller.signal.aborted) { setArchiveItems([]); setSearchError(cause instanceof Error ? cause.message : "搜索失败"); } }
      finally { if (!controller.signal.aborted) setSearchLoading(false); }
    }, 300);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [query]);
  const categoryItems = useMemo(() => items.filter((item) => filter === "saved" ? saved.includes(item.id) : item.categories.includes(filter)), [items, filter, saved]);
  const visible = query.trim() ? archiveItems : categoryItems;
  const selected = visible.find((item) => item.id === selectedId) || visible[0];
  const toggleSaved = (id: string) => setSaved((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  const copy = async (item: Telegraph) => {
    try { await navigator.clipboard.writeText(`${item.title}\n\n${item.content}\n\n${item.url}`); setCopyStatus("已复制"); }
    catch { setCopyStatus("复制失败"); }
  };
  const openDrawer = (item: Telegraph, initialIds?: number[]) => {
    const topics = item.subjects;
    setDrawerItem(item);
    setChosenTopics(initialIds || topics.map((topic) => topic.id));
    setCandidateName(initialIds?.length === 1 ? topics.find((topic) => topic.id === initialIds[0])?.name || "" : topics.length === 1 ? topics[0].name : "");
    setDrawerError(""); setDrawerOpen(true);
  };
  useEffect(() => {
    if (!drawerOpen) return;
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape" && !saving) setDrawerOpen(false); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [drawerOpen, saving]);
  const submitTopics = async () => {
    if (!drawerItem) return;
    if (mode === "bookmark") { if (!saved.includes(drawerItem.id)) toggleSaved(drawerItem.id); setDrawerOpen(false); return; }
    const topics = drawerItem.subjects.filter((topic) => chosenTopics.includes(topic.id));
    if (!topics.length || !domainId || (mode === "merge" && !technologyId)) { setDrawerError("请选择话题、一级领域和处理方式所需的方向。"); return; }
    setSaving(true); setDrawerError("");
    try {
      const done = await onAddTopics({ domainId, topics, mode, technologyId: mode === "merge" ? technologyId : undefined, name: mode === "candidate" ? candidateName : undefined });
      if (done) setDrawerOpen(false);
      else setDrawerError("保存失败，请检查页面顶部提示或候选池中的已有方向。");
    } finally { setSaving(false); }
  };
  return <section className="cls-console" aria-label="财联社电报">
    <header className="cls-top">
      <div className="cls-top-row"><div><div className="cls-eyebrow">MARKET INTELLIGENCE / NEWS MONITOR</div><h2>电报资讯监控台 <span className="cls-live-dot" aria-hidden="true">●</span></h2><p>财联社 · 多分类电报 · 原文阅读</p></div><button type="button" onClick={() => void refresh()} disabled={loading}>{loading ? "读取中…" : "↻ 刷新电报"}</button></div>
      <div className="cls-metrics" role="group" aria-label="电报分类">{tabs.map(([key, label]) => <button key={key} type="button" className={filter === key ? "active" : ""} onClick={() => setFilter(key)} aria-pressed={filter === key}><span>{label}</span><strong>{key === "saved" ? saved.length : counts[key] ?? 0}</strong><small>{key === "saved" ? "本次页面会话" : categoryErrors[key] ? "读取失败" : feedDate || "北京时间今日"}</small></button>)}</div>
    </header>
    <div className="cls-toolbar"><input aria-label="搜索近7天电报" placeholder="搜索近7天电报的标题、正文或话题…" value={query} onChange={(event) => setQuery(event.target.value)} /><button type="button" onClick={() => setQuery("")}>清除</button><span role="status" className="cls-search-status">{query.trim() ? searchLoading ? "搜索中…" : "搜索范围：近7天全部分类" : "列表仅显示今日电报"}</span></div>
    <ClsTelegraphReader items={categoryItems} selectedId={selected?.id || ""} onSelect={(id) => { setQuery(""); setSelectedId(id); }} />
    {Object.keys(categoryErrors).length > 0 && <div className="cls-error" role="alert">部分分类读取失败：{Object.entries(categoryErrors).map(([key, value]) => `${tabs.find(([id]) => id === key)?.[1] || key}（${value}）`).join("；")}。可点击刷新重试。</div>}
    {error && <div className="cls-error" role="alert">{error}。请确认本机财联社电报采集服务可用。<button type="button" onClick={() => void refresh()}>重试</button></div>}
    {searchError && <div className="cls-error" role="alert">近7天电报搜索失败：{searchError}</div>}
    <div className="cls-workspace"><div className="cls-feed"><div className="cls-feedhead"><strong>{query.trim() ? "近7天搜索结果" : "今日电报时间流"} · {visible.length} 条</strong><span>{query.trim() ? "全部分类" : fetchedAt ? `更新于 ${time(fetchedAt)}` : "等待数据"}</span></div><div className="cls-entries">{visible.length ? visible.map((item) => <button key={item.id} type="button" className={`cls-entry ${selected?.id === item.id ? "active" : ""}`} onClick={() => { setSelectedId(item.id); setCopyStatus(""); }} aria-current={selected?.id === item.id ? "true" : undefined}><time>{time(item.publishedAt)}</time><div><div className="cls-entry-meta"><span className={`cls-level ${item.level || "red"}`}>{item.level ? `${item.level} 级` : "电报"}</span>{saved.includes(item.id) && <span aria-label="已收藏">★</span>}</div><strong>{item.title}</strong><p>{item.content || "原文摘要暂缺，请查看来源链接。"}</p><TopicTags subjects={item.subjects} /></div></button>) : <div className="cls-empty">{searchLoading ? "正在搜索近7天电报…" : loading && !query.trim() ? "正在读取电报…" : "没有符合条件的电报"}</div>}</div></div><article className="cls-detail">{selected ? <><div className="cls-detail-meta"><span>TELEGRAPH DETAIL / 电报详情</span><span className={`cls-level ${selected.level || "red"}`}>{selected.level ? `${selected.level} 级` : "电报"}</span></div><h3>{selected.title}</h3><p className="cls-source">发布时间 · {time(selected.publishedAt)}　|　来源 · 财联社，经本机采集服务获取</p><div className="cls-copy">{selected.content || "该订阅条目没有提供正文，请点击原文链接阅读。"}</div><div className="cls-detail-section"><h4>财联社话题</h4><TopicTags subjects={selected.subjects} linked onFollow={(topic) => openDrawer(selected, [topic.id])} /><button className="cls-topic-follow" type="button" disabled={!selected.subjects.length} onClick={() => openDrawer(selected)}>＋ 关注话题并加入候选池</button></div><div className="cls-detail-section"><h4>来源与研究状态</h4><p>分类和等级来自财联社原始数据；该电报尚未经过本系统事实核验或产业证据研判。</p><a href={selected.url} target="_blank" rel="noopener noreferrer">查看财联社原文 ↗</a></div><div className="cls-actions"><button type="button" onClick={() => toggleSaved(selected.id)}>{saved.includes(selected.id) ? "★ 已收藏" : "☆ 收藏电报"}</button><button type="button" onClick={() => void copy(selected)}>复制内容</button>{copyStatus && <span role="status">{copyStatus}</span>}</div></> : <div className="cls-empty">选择左侧电报阅读详情</div>}</article></div>
    {drawerOpen && drawerItem && <div className="cls-drawer-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setDrawerOpen(false); }}><aside className="cls-drawer" role="dialog" aria-modal="true" aria-labelledby="cls-drawer-title"><div className="cls-drawer-head"><h3 id="cls-drawer-title">加入二级产业方向候选池</h3><button type="button" autoFocus onClick={() => setDrawerOpen(false)} disabled={saving} aria-label="关闭抽屉">×</button></div><div className="cls-drawer-body"><div className="cls-drawer-source"><strong>来源电报</strong><p>{drawerItem.title}</p></div><fieldset><legend>选择电报话题（可多选）</legend><div className="cls-drawer-topics">{drawerItem.subjects.map((topic) => <label key={topic.id}><input type="checkbox" checked={chosenTopics.includes(topic.id)} onChange={() => { const next = chosenTopics.includes(topic.id) ? chosenTopics.filter((id) => id !== topic.id) : [...chosenTopics, topic.id]; setChosenTopics(next); if (next.length === 1) setCandidateName(drawerItem.subjects.find((item) => item.id === next[0])?.name || ""); }} />{topic.name}{routes.some((route) => route.path === `/cls/subject/${topic.id}`) && <small>已关注</small>}</label>)}</div></fieldset><label className="cls-drawer-field">归属一级领域<select value={domainId} onChange={(event) => { setDomainId(event.target.value); setTechnologyId(""); }} disabled={saving}><option value="">请选择</option>{domains.map((domain) => <option key={domain.id} value={domain.id}>{domain.name}</option>)}</select></label><fieldset><legend>处理方式</legend><label><input type="radio" name="cls-topic-mode" checked={mode === "candidate"} onChange={() => setMode("candidate")} />加入候选池</label><label><input type="radio" name="cls-topic-mode" checked={mode === "merge"} onChange={() => setMode("merge")} />合并到已有方向</label><label><input type="radio" name="cls-topic-mode" checked={mode === "bookmark"} onChange={() => setMode("bookmark")} />仅收藏电报</label></fieldset>{mode === "candidate" && <label className="cls-drawer-field">{chosenTopics.length === 1 ? "二级产业方向名称" : "候选方向名称"}<input value={chosenTopics.length === 1 ? candidateName : "多个话题将分别以原名加入"} onChange={(event) => setCandidateName(event.target.value)} disabled={saving || chosenTopics.length !== 1} maxLength={120} /></label>}{mode === "merge" && <label className="cls-drawer-field">已有二级产业方向<select value={technologyId} onChange={(event) => setTechnologyId(event.target.value)} disabled={saving || !domainId}><option value="">请选择</option>{technologies.filter((item) => item.domain_id === domainId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}<p className="cls-drawer-note">加入候选池只建立待研究方向与话题订阅，不代表电报已经核实，也不会自动确认产业发展阶段。</p>{drawerError && <p className="cls-drawer-error" role="alert">{drawerError}</p>}</div><div className="cls-drawer-actions"><button type="button" onClick={() => setDrawerOpen(false)} disabled={saving}>取消</button><button type="button" className="primary" onClick={() => void submitTopics()} disabled={saving || (mode !== "bookmark" && (!chosenTopics.length || !domainId || (mode === "merge" && !technologyId)))}>{saving ? "保存中…" : mode === "bookmark" ? "收藏电报" : "确认加入候选池"}</button></div></aside></div>}
    <footer className="cls-bottom"><span>数据来源：本机财联社电报采集服务 · 本地保存近7天，列表仅显示今日</span><span>{complete && !Object.keys(categoryErrors).length ? "各分类增量同步完成" : "部分分类可能不完整"} · 每日滚动清理</span></footer>
  </section>;
}



