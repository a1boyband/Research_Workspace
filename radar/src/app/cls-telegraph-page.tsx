"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ClsTelegraphReader, activeTelegraphId, browseTelegraphWhileReading } from "./cls-telegraph-reader";
import "./cls-telegraph.css";

type Subject = { id: number; name: string };
type Category = "red" | "announcement" | "watch" | "hk_us" | "fund";
type Telegraph = { id: string; title: string; content: string; url: string; publishedAt: string | null; level: "A" | "B" | null; subjects: Subject[]; categories: Category[]; images?: string[] };
type Filter = Category | "followed" | "saved";
const tabs: [Filter, string][] = [["red", "加红"], ["followed", "关注话题"], ["watch", "看盘"], ["hk_us", "港美股"], ["announcement", "公司"], ["fund", "基金"], ["saved", "收藏"]];
const time = (date: string | null) => date ? new Date(date).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }) : "时间待核验";
const localDate = (date: string | null) => {
  if (!date) return "";
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(date));
  const part = (type: string) => parts.find(item => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
};
const weekdays = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
function weekDates(today: string, weekOffset: number) {
  if (!today) return [];
  const start = new Date(`${today}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7 + weekOffset * 7);
  return weekdays.map((name, index) => {
    const date = new Date(start);
    date.setUTCDate(date.getUTCDate() + index);
    return { date: date.toISOString().slice(0, 10), name };
  });
}
export function TopicTags({ subjects, linked = false }: { subjects: Subject[]; linked?: boolean }) {
  if (!subjects.length) return <span className="cls-topic-empty">来源未标注话题</span>;
  return <div className="cls-topic-tags">{subjects.map((subject, index) => linked
    ? <a key={subject.id} className={`cls-topic-tag cls-topic-tone-${index % 5}`} href={`https://www.cls.cn/subject/${subject.id}`} target="_blank" rel="noopener noreferrer">{subject.name} ↗</a>
    : <span key={subject.id} className={`cls-topic-tag cls-topic-tone-${index % 5}`}>{subject.name}</span>
  )}</div>;
}

type Domain = { id: string; name: string };
type Technology = { id: string; domain_id: string; name: string };
type Route = { path: string; domain_id: string; technology_id: string; enabled?: boolean };
type AddPayload = { domainId: string; topics: Subject[] };
export function ClsTelegraphPage({ domains, technologies, journalIndustries, routes, onAddTopics }: { domains: Domain[]; technologies: Technology[]; journalIndustries: { id: string; name: string }[]; routes: Route[]; onAddTopics: (payload: AddPayload) => Promise<boolean> }) {
  const [items, setItems] = useState<Telegraph[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [fetchedAt, setFetchedAt] = useState("");
  const [feedDate, setFeedDate] = useState("");
  const [todayDate, setTodayDate] = useState("");
  const [selectedDate, setSelectedDate] = useState("");
  const [weekOffset, setWeekOffset] = useState(0);
  const [complete, setComplete] = useState(true);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [categoryErrors, setCategoryErrors] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<Filter>("red");
  const [query, setQuery] = useState("");
  const [archiveItems, setArchiveItems] = useState<Telegraph[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [detailError, setDetailError] = useState("");
  const [detailLoading, setDetailLoading] = useState(false);
  const [zoomedImage, setZoomedImage] = useState<{ id: string; index: number; title: string } | null>(null);
  const [favoriteItems, setFavoriteItems] = useState<Telegraph[]>([]);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState("");
  const [infoOpen, setInfoOpen] = useState(false);
  const [infoError, setInfoError] = useState("");
  const [infoTechnology, setInfoTechnology] = useState("");
  const [infoDestination, setInfoDestination] = useState("important");
  const [journalItem, setJournalItem] = useState<Telegraph | null>(null);
  const [journalDate, setJournalDate] = useState("");
  const [journalTitle, setJournalTitle] = useState("");
  const [journalIndustry, setJournalIndustry] = useState("");
  const [journalContent, setJournalContent] = useState("");
  const [journalError, setJournalError] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerItem, setDrawerItem] = useState<Telegraph | null>(null);
  const [chosenTopicId, setChosenTopicId] = useState<number | null>(null);
  const [domainId, setDomainId] = useState("");
  const [saving, setSaving] = useState(false);
  const [drawerError, setDrawerError] = useState("");
  const requestId = useRef(0);
  const entriesRef = useRef<HTMLDivElement>(null);
  const relocateId = useRef("");
  useEffect(() => { if (!journalItem) return; const close = (event: KeyboardEvent) => { if (event.key === "Escape" && !actionBusy) setJournalItem(null); }; window.addEventListener("keydown", close); return () => window.removeEventListener("keydown", close); }, [journalItem, actionBusy]);

  const refresh = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true); setError("");
    try {
      const response = await fetch(`/api/v2/cls-telegraph${selectedDate ? `?date=${selectedDate}` : ""}`, { cache: "no-store" });
      const body = await response.json();
      if (id !== requestId.current) return;
      if (!response.ok) throw new Error(body.error || "电报读取失败");
      const next = body.items as Telegraph[];
      setItems(next); setFetchedAt(body.fetchedAt); setFeedDate(body.date); setTodayDate(body.todayDate); setComplete(body.complete); setCounts(body.counts || {}); setCategoryErrors(body.errors || {});
      const active = next.find((item) => item.id === activeTelegraphId());
      if (active) { setFilter(active.categories[0] === "watch" ? "saved" : active.categories[0]); relocateId.current = active.id; }
      setSelectedId((current) => active?.id || (next.some((item) => item.id === current) ? current : next[0]?.id || ""));
    } catch (cause) { if (id === requestId.current) setError(cause instanceof Error ? cause.message : "电报读取失败"); }
    finally { if (id === requestId.current) setLoading(false); }
  }, [selectedDate]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { void fetch("/api/v2/cls-telegraph?mode=favorites", { cache: "no-store" }).then(response => response.json()).then(body => { if (Array.isArray(body.items)) setFavoriteItems(body.items); }).catch(() => setActionMessage("收藏列表读取失败，请刷新页面重试")); }, []);
  useEffect(() => {
    const term = query.trim();
    if (!term) { setArchiveItems([]); setSearchLoading(false); setSearchError(""); return; }
    setArchiveItems([]); setSearchLoading(true); setSearchError("");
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
  const saved = useMemo(() => favoriteItems.map(item => item.id), [favoriteItems]);
  const followedTopicIds = useMemo(() => new Set(routes.filter(route => route.enabled !== false).map(route => /^\/cls\/subject\/(\d+)$/.exec(route.path)?.[1]).filter((id): id is string => Boolean(id))), [routes]);
  const followedItems = useMemo(() => items.filter(item => item.subjects.some(subject => followedTopicIds.has(String(subject.id)))), [items, followedTopicIds]);
  const categoryItems = useMemo(() => filter === "saved" ? favoriteItems : filter === "followed" ? followedItems : items.filter((item) => item.categories.includes(filter)), [items, favoriteItems, followedItems, filter]);
  const visible = query.trim() ? archiveItems : categoryItems;
  const scrollToEntry = (id: string) => {
    const list = entriesRef.current;
    const target = Array.from(list?.querySelectorAll<HTMLButtonElement>("[data-telegraph-id]") || []).find(button => button.dataset.telegraphId === id);
    if (!list || !target) return false;
    const offset = target.getBoundingClientRect().top - list.getBoundingClientRect().top;
    list.scrollTo({ top: list.scrollTop + offset - (list.clientHeight - target.clientHeight) / 2, behavior: "smooth" });
    return true;
  };
  useEffect(() => {
    if (!relocateId.current || !visible.some(item => item.id === relocateId.current)) return;
    if (scrollToEntry(relocateId.current)) relocateId.current = "";
  }, [visible, selectedId]);
  const dates = useMemo(() => weekDates(todayDate, weekOffset), [todayDate, weekOffset]);
  const oldestDate = todayDate ? new Date(new Date(`${todayDate}T00:00:00Z`).getTime() - 6 * 86400_000).toISOString().slice(0, 10) : "";
  const selected = visible.find((item) => item.id === selectedId) || visible[0];
  const activeMessageId = useRef("");
  activeMessageId.current = selected?.id || "";
  useEffect(() => { setActionMessage(""); }, [selected?.id]);
  const relocate = (id: string) => {
    relocateId.current = id;
    setQuery("");
    const item = items.find(row => row.id === id) || favoriteItems.find(row => row.id === id);
    if (item) { setFilter(item.categories[0] === "watch" ? "saved" : item.categories[0]); setSelectedId(id); return; }
    void fetch(`/api/v2/cls-telegraph?mode=detail&id=${encodeURIComponent(id)}`, { cache: "no-store" }).then(response => response.json()).then(body => {
      if (!body.item) return;
      const row = body.item as Telegraph;
      setSelectedDate(localDate(row.publishedAt));
      setFilter(row.categories[0] === "watch" ? "saved" : row.categories[0]);
      setSelectedId(id);
    }).catch(() => setActionMessage("当前朗读电报暂时无法重新定位，请切回对应日期后重试。"));
  };
  useEffect(() => { if (!zoomedImage) return; const close = (event: KeyboardEvent) => { if (event.key === "Escape") setZoomedImage(null); }; window.addEventListener("keydown", close); return () => window.removeEventListener("keydown", close); }, [zoomedImage]);
  useEffect(() => {
    if (!selected?.id) return;
    const controller = new AbortController();
    const id = selected.id;
    setDetailError("");
    setDetailLoading(true);
    void fetch(`/api/v2/cls-telegraph?mode=detail&id=${encodeURIComponent(id)}`, { cache: "no-store", signal: controller.signal })
      .then(async response => { const body = await response.json(); if (!response.ok) throw new Error(body.error || "原文补全失败"); return body.item as Telegraph; })
      .then(item => { if (!controller.signal.aborted) { setItems(current => current.map(row => row.id === id ? item : row)); setArchiveItems(current => current.map(row => row.id === id ? item : row)); setFavoriteItems(current => current.map(row => row.id === id ? item : row)); } })
      .catch(error => { if (!controller.signal.aborted) setDetailError(error instanceof Error ? error.message : "原文补全失败"); })
      .finally(() => { if (!controller.signal.aborted) setDetailLoading(false); });
    return () => controller.abort();
  }, [selected?.id]);
  const action = async (payload: Record<string, unknown>) => { const response = await fetch("/api/v2/cls-telegraph", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }); const body = await response.json(); if (!response.ok) throw new Error(body.error || "操作失败"); return body; };
  const toggleSaved = async (id: string) => { setActionBusy(true); setActionMessage(""); try { const wasSaved=saved.includes(id); const body = await action({ action: "favorite", id, favorite: !wasSaved }); setFavoriteItems(body.items); if(activeMessageId.current===id)setActionMessage(wasSaved ? "已取消收藏" : "已收藏，长期保留"); return true; } catch (error) { if(activeMessageId.current===id)setActionMessage(error instanceof Error ? error.message : "收藏操作失败"); return false; } finally { setActionBusy(false); } };
  const openJournal = (item: Telegraph) => { setJournalItem(item); setJournalDate(localDate(item.publishedAt) || localDate(new Date().toISOString())); setJournalTitle(""); setJournalIndustry(""); setJournalContent(`${item.content || item.title}\n\n来源：${item.url}`.slice(0, 10000)); setJournalError(""); setActionMessage(""); };
  const saveJournal = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!journalItem || actionBusy) return;
    setActionBusy(true); setJournalError("");
    try {
      const response = await fetch("/api/v2/market-journal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date: journalDate, kind: "随笔", title: journalTitle, cycle: journalIndustry, content: journalContent }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "保存手记失败");
      setJournalItem(null); setActionMessage("手记已保存");
    } catch (error) { setJournalError(error instanceof Error ? error.message : "保存手记失败"); }
    finally { setActionBusy(false); }
  };
  const addInformation = async (id: string) => {
    if (actionBusy || !infoTechnology) return;
    setActionBusy(true); setInfoError(""); setActionMessage("");
    try {
      await action({ action: "information", id, technologyId: infoTechnology, destination: infoDestination });
      setInfoOpen(false);
      setActionMessage("已录入信息库");
    } catch (error) {
      setInfoError(error instanceof Error ? error.message : "录入信息库失败，请重试");
    } finally { setActionBusy(false); }
  };
  const openDrawer = (item: Telegraph) => {
    setDrawerItem(item);
    setChosenTopicId(null);
    setDomainId("");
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
    const topic = drawerItem.subjects.find((item) => item.id === chosenTopicId);
    if (!topic || !domainId) { setDrawerError("请选择一个话题和归属一级领域。"); return; }
    setSaving(true); setDrawerError("");
    try {
      const done = await onAddTopics({ domainId, topics: [topic] });
      if (done) setDrawerOpen(false);
      else setDrawerError("保存失败，请检查页面顶部提示或候选池中的已有方向。");
    } finally { setSaving(false); }
  };
  return <section className="cls-console" aria-label="财联社电报">
    <header className="cls-top">
      <div className="cls-top-row"><div><div className="cls-eyebrow">MARKET INTELLIGENCE / NEWS MONITOR</div><h2>电报资讯监控台 <span className="cls-live-dot" aria-hidden="true">●</span></h2><p>财联社 · 多分类电报 · 原文阅读</p></div><button type="button" onClick={() => void refresh()} disabled={loading}>{loading ? "读取中…" : "↻ 刷新电报"}</button></div>
      <div className="cls-metrics" role="group" aria-label="电报分类">{tabs.map(([key, label]) => <button key={key} type="button" className={filter === key ? "active" : ""} onClick={() => setFilter(key)} aria-pressed={filter === key}><span>{label}</span><strong>{key === "saved" ? saved.length : key === "followed" ? followedItems.length : counts[key] ?? 0}</strong><small>{key === "saved" ? "长期保留" : key === "followed" ? feedDate || "北京时间今日" : categoryErrors[key] ? "读取失败" : feedDate || "北京时间今日"}</small></button>)}</div>
    </header>
    <div className="cls-days" role="group" aria-label="选择近7天电报日期"><button type="button" disabled={!dates.length || dates[0].date <= oldestDate} onClick={() => setWeekOffset(value => value - 1)} aria-label="上一周">‹ 上周</button><strong>{weekOffset === 0 ? "本周电报" : "上周电报"}</strong>{dates.map(({date,name}) => <button key={date} type="button" disabled={date > todayDate || date < oldestDate} aria-pressed={date === (selectedDate || todayDate)} onClick={() => { setQuery(""); setSelectedId(""); setSelectedDate(date); }}><span>{name}</span><small>{date.slice(5)}</small></button>)}<button type="button" disabled={weekOffset === 0} onClick={() => setWeekOffset(value => value + 1)} aria-label="下一周">下周 ›</button></div>
    <div className="cls-toolbar"><input aria-label="搜索近7天电报" placeholder="搜索近7天电报的标题、正文或话题…" value={query} onChange={(event) => setQuery(event.target.value)} /><button type="button" onClick={() => setQuery("")}>清除</button><span role="status" className="cls-search-status">{query.trim() ? searchLoading ? "搜索中…" : "搜索范围：近7天全部分类" : `当前查看 ${feedDate || "今日"} 的电报`}</span></div>
    <ClsTelegraphReader items={categoryItems} selectedId={selected?.id || ""} onSelect={(id) => { relocateId.current = id; setQuery(""); setSelectedId(id); window.requestAnimationFrame(() => { if (relocateId.current === id && scrollToEntry(id)) relocateId.current = ""; }); }} onRelocate={relocate} />
    {Object.keys(categoryErrors).length > 0 && <div className="cls-error" role="alert">部分分类读取失败：{Object.entries(categoryErrors).map(([key, value]) => `${tabs.find(([id]) => id === key)?.[1] || key}（${value}）`).join("；")}。可点击刷新重试。</div>}
    {error && <div className="cls-error" role="alert">{error}。请确认本机财联社电报采集服务可用。<button type="button" onClick={() => void refresh()}>重试</button></div>}
    {searchError && <div className="cls-error" role="alert">近7天电报搜索失败：{searchError}</div>}
    <div className="cls-workspace"><div className="cls-feed"><div className="cls-feedhead"><strong>{query.trim() ? "近7天搜索结果" : `${feedDate || "今日"}电报时间流`} · {visible.length} 条</strong><span>{query.trim() ? "全部分类" : fetchedAt ? `更新于 ${time(fetchedAt)}` : "等待数据"}</span></div><div ref={entriesRef} className="cls-entries">{visible.length ? visible.map((item) => <button key={item.id} data-telegraph-id={item.id} type="button" className={`cls-entry ${selected?.id === item.id ? "active" : ""}`} onClick={() => { browseTelegraphWhileReading(); relocateId.current = ""; setSelectedId(item.id); }} aria-current={selected?.id === item.id ? "true" : undefined}><time>{time(item.publishedAt)}</time><div><div className="cls-entry-meta"><span className={`cls-level ${item.level || "red"}`}>{item.level ? `${item.level} 级` : "电报"}</span>{saved.includes(item.id) && <span aria-label="已收藏">★</span>}</div><strong>{item.title}</strong><p>{item.content || "原文摘要暂缺，请查看来源链接。"}</p><TopicTags subjects={item.subjects} /></div></button>) : <div className="cls-empty">{searchLoading ? "正在搜索近7天电报…" : loading && !query.trim() ? "正在读取电报…" : "没有符合条件的电报"}</div>}</div></div><article className="cls-detail">{selected ? <><div className="cls-detail-meta"><span>TELEGRAPH DETAIL / 电报详情</span><span className={`cls-level ${selected.level || "red"}`}>{selected.level ? `${selected.level} 级` : "电报"}</span></div><div className="cls-actions"><button type="button" disabled={actionBusy} onClick={() => void toggleSaved(selected.id)}>{saved.includes(selected.id) ? "★ 已收藏" : "☆ 收藏电报"}</button><button type="button" disabled={actionBusy || detailLoading} onClick={() => openJournal(selected)}>添加到行情手记</button><button type="button" disabled={actionBusy || detailLoading} onClick={() => { setInfoTechnology(""); setInfoDestination("important"); setInfoError(""); setInfoOpen(true); }}>添加到信息库</button>{detailLoading && <span role="status">正在补全原文…</span>}{actionMessage && <span role="status">{actionMessage}</span>}</div><h3>{selected.title}</h3><p className="cls-source">发布时间 · {time(selected.publishedAt)}　|　来源 · 财联社，经本机采集服务获取</p><div className="cls-copy">{selected.content || "该订阅条目没有提供正文，请点击原文链接阅读。"}</div>{selected.images?.length ? <div className="cls-detail-images">{selected.images.map((url, index) => <button type="button" key={url} onClick={() => setZoomedImage({ id: selected.id, index, title: selected.title })} aria-label={`放大查看第 ${index + 1} 张附图`}><img src={`/api/v2/cls-telegraph?mode=image&id=${encodeURIComponent(selected.id)}&index=${index}`} alt={`${selected.title}附图 ${index + 1}`} loading="lazy" /></button>)}</div> : null}{detailError && <p className="cls-detail-warning" role="status">原文更新暂不可用：{detailError}。可通过下方原文链接查看。</p>}<div className="cls-detail-section"><h4>财联社话题</h4><TopicTags subjects={selected.subjects} linked />{selected.subjects.length > 0 && <button className="cls-topic-follow" type="button" onClick={() => openDrawer(selected)}>＋ 关注话题并加入候选池</button>}</div><div className="cls-detail-section"><h4>来源与研究状态</h4><p>分类和等级来自财联社原始数据；该电报尚未经过本系统事实核验或产业证据研判。</p><a href={selected.url} target="_blank" rel="noopener noreferrer">查看财联社原文 ↗</a></div></> : <div className="cls-empty">选择左侧电报阅读详情</div>}</article></div>
    {drawerOpen && drawerItem && <div className="cls-drawer-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setDrawerOpen(false); }}>
      <aside className="cls-drawer" role="dialog" aria-modal="true" aria-labelledby="cls-drawer-title">
        <div className="cls-drawer-head"><h3 id="cls-drawer-title">加入二级产业方向候选池</h3><button type="button" autoFocus onClick={() => setDrawerOpen(false)} disabled={saving} aria-label="关闭抽屉">×</button></div>
        <div className="cls-drawer-body">
          <div className="cls-drawer-source"><strong>来源电报</strong><p>{drawerItem.title}</p></div>
          <fieldset><legend>选择一个电报话题</legend><div className="cls-drawer-topics">{drawerItem.subjects.map((topic) => {
            const followed = routes.some((route) => route.path === `/cls/subject/${topic.id}`);
            return <label key={topic.id}><input type="radio" name="cls-topic" checked={chosenTopicId === topic.id} onChange={() => setChosenTopicId(topic.id)} disabled={saving || followed} />{topic.name}{followed && <small>已关注</small>}</label>;
          })}</div></fieldset>
          <label className="cls-drawer-field">归属一级领域<select value={domainId} onChange={(event) => setDomainId(event.target.value)} disabled={saving}><option value="">请选择</option>{domains.map((domain) => <option key={domain.id} value={domain.id}>{domain.name}</option>)}</select></label>
          <p className="cls-drawer-note">加入候选池只建立待研究方向与话题订阅，不代表电报已经核实，也不会自动确认产业发展阶段。</p>
          {drawerError && <p className="cls-drawer-error" role="alert">{drawerError}</p>}
        </div>
        <div className="cls-drawer-actions"><button type="button" onClick={() => setDrawerOpen(false)} disabled={saving}>取消</button><button type="button" className="primary" onClick={() => void submitTopics()} disabled={saving || chosenTopicId === null || !domainId}>{saving ? "保存中…" : "确认加入候选池"}</button></div>
      </aside>
    </div>}    {journalItem && <div className="cls-journal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !actionBusy) setJournalItem(null); }}>
      <section className="cls-journal-dialog" role="dialog" aria-modal="true" aria-labelledby="cls-journal-title">
        <div className="cls-drawer-head"><h3 id="cls-journal-title">添加到行情手记</h3><button type="button" autoFocus disabled={actionBusy} onClick={() => setJournalItem(null)} aria-label="关闭手记窗口">×</button></div>
        <form onSubmit={event => void saveJournal(event)}>
          <p className="cls-journal-hint">已填入电报日期、随笔类型和碎碎念。标题与关联产业由你选择填写，确认后保存。</p>
          <div className="cls-journal-grid"><label className="cls-drawer-field">日期<input type="date" value={journalDate} onChange={event => setJournalDate(event.target.value)} required disabled={actionBusy} /></label><label className="cls-drawer-field">类型<input value="随笔" readOnly aria-readonly="true" /></label></div>
          <label className="cls-drawer-field">标题（选填）<input value={journalTitle} onChange={event => setJournalTitle(event.target.value)} maxLength={80} placeholder="填写自己的手记标题" disabled={actionBusy} /></label>
          <label className="cls-drawer-field">产业<select value={journalIndustry} onChange={event => setJournalIndustry(event.target.value)} disabled={actionBusy}><option value="">不关联产业</option>{journalIndustries.map(industry => <option key={industry.id} value={industry.name}>{industry.name}</option>)}</select></label>
          <label className="cls-drawer-field">碎碎念<textarea value={journalContent} onChange={event => setJournalContent(event.target.value)} maxLength={10000} rows={9} required disabled={actionBusy} /></label>
          {journalError && <p className="cls-drawer-error" role="alert">{journalError}</p>}
          <div className="cls-drawer-actions"><button type="button" disabled={actionBusy} onClick={() => setJournalItem(null)}>取消</button><button type="submit" className="primary" disabled={actionBusy}>{actionBusy ? "保存中…" : "保存手记"}</button></div>
        </form>
      </section>
    </div>}
    {infoOpen && selected && <div className="cls-drawer-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !actionBusy) setInfoOpen(false); }}><aside className="cls-drawer" role="dialog" aria-modal="true" aria-labelledby="cls-info-title"><div className="cls-drawer-head"><h3 id="cls-info-title">添加到信息库</h3><button type="button" autoFocus disabled={actionBusy} onClick={() => setInfoOpen(false)} aria-label="关闭信息库面板">×</button></div><div className="cls-drawer-body"><div className="cls-drawer-source"><strong>来源电报</strong><p>{selected.title}</p></div><label className="cls-drawer-field">二级产业方向<select value={infoTechnology} disabled={actionBusy} onChange={event => { setInfoTechnology(event.target.value); setInfoError(""); }}><option value="">请选择</option>{technologies.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label className="cls-drawer-field">录入栏目<select value={infoDestination} disabled={actionBusy} onChange={event => { setInfoDestination(event.target.value); setInfoError(""); }}><option value="important">重要论证信息</option><option value="catalyst">催化剂监控</option><option value="exit">退出与再评估</option></select></label><p className="cls-drawer-note">电报原文与来源链接将一起保存；录入不代表内容已经核验。</p></div><div className="cls-drawer-actions"><p className="cls-drawer-feedback" role={infoError ? "alert" : "status"}>{infoError || (actionBusy ? "正在录入信息库…" : "")}</p><button type="button" disabled={actionBusy} onClick={() => setInfoOpen(false)}>取消</button><button type="button" className="primary" disabled={actionBusy || !infoTechnology} onClick={() => void addInformation(selected.id)}>{actionBusy ? "保存中…" : "确认录入"}</button></div></aside></div>}
    {zoomedImage && <div className="cls-image-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setZoomedImage(null); }}><div className="cls-image-dialog" role="dialog" aria-modal="true" aria-label={`放大查看${zoomedImage.title}附图`}><button type="button" autoFocus onClick={() => setZoomedImage(null)} aria-label="关闭图片">×</button><img src={`/api/v2/cls-telegraph?mode=image&id=${encodeURIComponent(zoomedImage.id)}&index=${zoomedImage.index}`} alt={`${zoomedImage.title}附图`} /></div></div>}
    <footer className="cls-bottom"><span>数据来源：本机财联社电报采集服务 · 本周日期可切换，普通电报保留近7天，收藏长期保留</span><span>{complete && !Object.keys(categoryErrors).length ? "数据读取完成" : "部分分类可能不完整"} · 每日滚动清理</span></footer>
  </section>;
}



