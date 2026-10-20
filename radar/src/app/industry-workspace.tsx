"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ExternalLink, RefreshCw } from "lucide-react";
import "./industry-workspace.css";

type Row = Record<string, any>;
type Portrait = {
  driver?: { text: string; sourceUrls: string[] } | null;
  bottlenecks?: Row[];
  routes?: Row[];
  paths?: Row[];
  actors?: Row[];
  counterEvidence?: Row[];
  coverage?: { companiesConsidered: number; companiesLocated: number; companyLimitReached: boolean };
  sourceStatus?: string;
};
const STAGES = "ABCDEFGHIJK".split("");
const parsePortrait = (value: unknown): Portrait => {
  try { return JSON.parse(String(value || "{}")) as Portrait; } catch { return {}; }
};
const distinct = (values: string[]) => [...new Set(values.filter(Boolean))];
const cite = (urls?: string[]) => <span className="research-cites">{distinct(urls || []).filter((url) => /^https:\/\//i.test(url)).slice(0, 3).map((url, index) =>
  <a key={url} href={url} target="_blank" rel="noopener noreferrer" title={url}>原文 {index + 1}<ExternalLink size={12} aria-hidden="true" /></a>
)}</span>;

export function IndustryWorkspace({ technologies, domains, portraits, theses, projects, gates, milestones, evidence, jobs, selectedId, onSelect, activeJob, busy, onAnalyze }: {
  technologies: Row[]; domains: Row[]; portraits: Row[]; theses: Row[]; projects: Row[]; gates: Row[]; milestones: Row[]; evidence: Row[]; jobs: Row[];
  selectedId: string; onSelect: (id: string) => void; activeJob?: Row; busy: boolean; onAnalyze: (id: string) => void;
}) {
  const watched = technologies.filter((item) => item.watch_state === "watched");
  const technology = watched.find((item) => item.id === selectedId) || watched[0];
  useEffect(() => { if (technology && selectedId !== technology.id) onSelect(technology.id); }, [selectedId, technology?.id, onSelect]);
  const saved = portraits.find((item) => item.technology_id === technology?.id);
  const portrait = useMemo(() => parsePortrait(saved?.portrait_json), [saved?.portrait_json]);
  const routes = portrait.routes || [];
  const paths = portrait.paths || [];
  const actors = portrait.actors || [];
  const counterEvidence = portrait.counterEvidence || [];
  const domain = domains.find((item) => item.id === technology?.domain_id);
  const thesis = theses.find((item) => item.technology_id === technology?.id);
  const knownProjects = projects.filter((item) => item.technology_id === technology?.id);
  const knownGates = gates.filter((item) => item.technology_id === technology?.id);
  const knownMilestones = milestones.filter((item) => item.technology_id === technology?.id);
  const knownEvidence = evidence.filter((item) => item.technology_id === technology?.id);
  const companyNames = distinct([...actors.map((item) => String(item.company || "")), ...knownProjects.map((item) => String(item.company || ""))]);
  const [nodeKey, setNodeKey] = useState("driver");
  const [companyName, setCompanyName] = useState("");
  const [projectId, setProjectId] = useState("");
  const [chartMode, setChartMode] = useState<"dynamic" | "static">("dynamic");
  const [period, setPeriod] = useState("6");
  const [copyState, setCopyState] = useState("");
  useEffect(() => { setNodeKey("driver"); setCompanyName(""); setProjectId(""); }, [technology?.id]);
  const company = companyNames.includes(companyName) ? companyName : companyNames[0] || "";
  const companyActors = actors.filter((item) => item.company === company);
  const companyProjects = knownProjects.filter((item) => item.company === company);
  const project = companyProjects.find((item) => item.id === projectId) || companyProjects[0];
  const projectGates = knownGates.filter((item) => item.project_id === project?.id);
  const projectMilestones = knownMilestones.filter((item) => item.project_id === project?.id);
  const selectedNode = nodeKey === "driver" ? { title: "下游系统需求", detail: portrait.driver?.text || "需求证据待补充", urls: portrait.driver?.sourceUrls || [] }
    : nodeKey.startsWith("b-") ? (() => { const item = portrait.bottlenecks?.[Number(nodeKey.slice(2))]; return { title: item?.name || "工程瓶颈", detail: item?.impact || "待核验", urls: item?.sourceUrls || [] }; })()
    : (() => { const item = routes.find((route) => route.id === nodeKey); return { title: item?.name || "候选路线", detail: `${item?.description || ""} ${item?.advantage ? `相对优势：${item.advantage}` : ""} ${item?.risk ? `关键风险：${item.risk}` : ""}`.trim() || "待核验", urls: item?.sourceUrls || [] }; })();
  const selectedRoute = routes.find((route) => route.id === nodeKey);
  const shownPaths = selectedRoute ? paths.filter((item) => item.routeId === selectedRoute.id) : paths;
  const shownActors = selectedRoute ? actors.filter((item) => (item.routeIds || []).includes(selectedRoute.id)) : actors;
  const bySegment = Object.entries(shownActors.reduce((groups: Record<string, Row[]>, actor) => {
    (groups[String(actor.segment || "位置待明确")] ||= []).push(actor); return groups;
  }, {}));
  const latestJob = jobs.find((item) => item.kind === "industry-portrait" && item.subject_id === technology?.id);
  const driverText = portrait.driver?.text || "尚无可核验的下游驱动力";
  const commercialState = thesis?.score_model_version === 2 ? thesis.commercial_state || "S0" : "待核验";
  const risk = counterEvidence[0]?.claim || routes.find((item) => item.risk)?.risk || "关键风险待核验";
  const citedUrls = new Set([portrait.driver, ...(portrait.bottlenecks || []), ...routes, ...paths, ...actors, ...counterEvidence]
    .flatMap((item) => item?.sourceUrls || []));
  const citedEvidence = knownEvidence.filter((item) => citedUrls.has(item.url)).slice(0, 8);
  const fallbackEvidence = citedEvidence.length ? citedEvidence : knownEvidence.slice(0, 8);
  const running = activeJob?.status === "running";
  async function copySummary() {
    if (!technology) return;
    const summary = `${technology.name}\n下游需求：${driverText}\n技术路径：${routes.map((item) => item.name).join("、") || "待核验"}\n商业落地途径：${paths.length} 条\n公司位置：${distinct(actors.map((item) => item.company)).join("、") || "待核验"}\n关键反证：${risk}\n资料状态：AI 检索线索，需核对原文`;
    try { await navigator.clipboard.writeText(summary); setCopyState("研究摘要已复制"); }
    catch { setCopyState("复制失败，请检查浏览器剪贴板权限"); }
  }
  return <div className="research-workspace">
    <div className="research-top"><div><div className="research-eyebrow">INDUSTRY INTELLIGENCE / INDUSTRIAL RESEARCH</div><h2>产业研究工作台</h2><p>从技术需求 → 商业必要性 → 公司产业化 → 市场预期差</p></div><div className="research-tools"><select aria-label="选择已观察的研究方向" value={technology?.id || ""} disabled={!watched.length} onChange={(event) => onSelect(event.target.value)}>{!watched.length && <option value="">暂无已观察产业</option>}{watched.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><button type="button" onClick={() => void copySummary()} disabled={!technology}>复制研究摘要</button></div></div>
    {!watched.length && <div className="research-alert">请先在产业候选池将一个产业方向加入观察，再进行产业研究。</div>}
    {technology && <>
      <div className="research-hero"><div><div className="research-pills"><span className="blue">{domain?.name || "产业研究"}</span><span className="amber">商业逻辑：{commercialState}</span><span>已加入观察</span></div><h3>{technology.name} · 产业研究</h3><p>{technology.definition || "产业方向介绍待补充。"}</p><small>研究原则：需求已验证 ≠ 某条技术路线胜出 ≠ 具体公司盈利兑现</small></div><div className="research-hero-actions"><button type="button" className="research-primary" disabled={busy || Boolean(activeJob)} aria-busy={Boolean(activeJob)} onClick={() => onAnalyze(technology.id)}><RefreshCw size={15} aria-hidden="true" />{activeJob ? running ? "画像分析中" : "画像排队中" : busy ? "提交中" : saved ? "重新生成画像" : "AI 分析画像"}</button><button type="button" onClick={() => document.getElementById("research-demand-map")?.scrollIntoView({behavior:"smooth"})}>查看需求地图 ↓</button></div></div>
      {activeJob && <div className="research-alert" role="status">{activeJob.progress || (running ? "分析中" : "排队中")} · 按路径和公司串行核查，完成后自动更新。</div>}
      {!activeJob && ["error", "interrupted"].includes(String(latestJob?.status)) && <div className="research-alert error" role="alert">上次画像未完成：{latestJob?.error || "请查看 AI 运行日志"}。已有版本保留。</div>}
      {copyState && <div className="research-copy-status" role="status">{copyState}</div>}
      <div className="research-metrics"><div><small>主要下游驱动力</small><strong>{portrait.driver?.text ? portrait.driver.text.slice(0, 24) : "待核验"}</strong><span>{portrait.bottlenecks?.length || 0} 个工程瓶颈</span></div><div><small>商业逻辑状态</small><strong>{commercialState}</strong><span>{thesis?.score_model_version === 2 ? `证据覆盖 ${thesis.verified_coverage ?? 0}% · 限定具体路线/应用` : "需针对具体路线与应用核验"}</span></div><div><small>产业关注阶段</small><strong>{technology.stage || "待判断"}</strong><span>项目阶段按公司与产品分别跟踪</span></div><div><small>关键风险</small><strong>{risk.slice(0, 25)}</strong><span>{counterEvidence.length} 条带来源的反证</span></div></div>

      <div className="research-section" id="research-demand-map"><h3>01 / 产业需求地图</h3><small>点击节点，查看商业假设、反证与原始来源</small></div>
      <div className="research-grid2"><section className="research-card"><div className="research-card-head"><h4>需求 → 瓶颈 → 技术路径</h4><span className="research-pill blue">因果推演</span></div><div className="research-demand"><button type="button" className={`research-node root ${nodeKey === "driver" ? "active" : ""}`} onClick={() => setNodeKey("driver")}><strong>{driverText}</strong><em>下游系统需求</em></button><ArrowDown size={18} aria-hidden="true" /><div className="research-node-grid">{(portrait.bottlenecks || []).map((item, index) => <button type="button" className={`research-node ${nodeKey === `b-${index}` ? "active" : ""}`} key={`${item.name}-${index}`} onClick={() => setNodeKey(`b-${index}`)}><strong>{item.name}</strong><em>{item.impact}</em></button>)}{!portrait.bottlenecks?.length && <div className="research-placeholder">工程瓶颈待核验</div>}</div><ArrowDown size={18} aria-hidden="true" /><div className="research-node-grid">{routes.map((route) => <button type="button" className={`research-node ${nodeKey === route.id ? "active" : ""}`} key={route.id} onClick={() => setNodeKey(route.id)}><strong>{route.name}</strong><em>{route.application || "应用待核验"}</em></button>)}{!routes.length && <div className="research-placeholder">候选技术路径待分析</div>}</div></div><div className="research-insight"><strong>{selectedNode.title}</strong><p>{selectedNode.detail}</p>{cite(selectedNode.urls)}</div></section>
        <section className="research-card"><div className="research-card-head"><h4>产业基本信息 & 商业验证</h4><span className="research-pill amber">{saved ? "待原文复核" : "等待画像"}</span></div><div className="research-field"><span>技术定义</span><strong>{technology.definition || "待补充"}</strong></div><div className="research-field"><span>主要应用</span><strong>{distinct(routes.map((item) => item.application)).join("、") || "待核验"}</strong></div><div className="research-field"><span>技术路径</span><strong>{routes.length ? `${routes.length} 条：${routes.map((item) => item.name).join("、")}` : "待分析"}</strong></div><div className="research-field"><span>商业落地途径</span><strong>{paths.length ? `${paths.length} 条` : "待核验"}</strong></div><div className="research-field"><span>替代 / 竞争路线</span><strong>{routes.map((item) => item.name).join("、") || "待分析"}</strong></div><div className="research-field"><span>商业化核心指标</span><strong>{distinct(paths.map((item) => item.nextGate)).join("、") || "客户验证、经济性与可持续交付待核验"}</strong></div><p className="research-desc">核心假设：{thesis?.commercial_necessity || portrait.driver?.text || "尚未形成有来源的商业必要性论点。"}</p><div className="research-insight amber"><strong>关键反证</strong><p>{risk}</p>{cite(counterEvidence[0]?.sourceUrls)}</div></section></div>
      <div className="research-layer"><div className="research-card-head"><h4>各路径的商业落地方式</h4><span>{selectedRoute ? `当前：${selectedRoute.name}` : `全部 ${paths.length} 条`}</span></div><div className="research-paths">{shownPaths.map((path) => <article key={path.id}><strong>{path.product}</strong><small>{routes.find((route) => route.id === path.routeId)?.name || "路线待明确"} · {path.application}</small><p>采购方：{path.buyer || "未披露"} · 付费/交付：{path.payment || "待验证"}</p><p>当前：{path.status || "待验证"} · 下一门禁：{path.nextGate || "待定义"}</p>{cite(path.sourceUrls)}</article>)}{!shownPaths.length && <div className="research-placeholder">没有可追溯的商业落地途径；技术可行不等于付费订单。</div>}</div><div className="research-chain"><strong>公司产业链位置</strong>{bySegment.map(([segment, positions]) => <div key={segment}><span>{segment}</span><p>{positions.map((actor) => <button key={actor.id} type="button" onClick={() => { setCompanyName(actor.company); document.getElementById("research-timeline")?.scrollIntoView({behavior:"smooth"}); }}>{actor.company}<small>{actor.role || "角色待核验"}</small></button>)}</p></div>)}{!bySegment.length && <small>尚未找到有对应来源的公司位置。</small>}</div></div>

      <div className="research-section" id="research-timeline"><h3>02 / 公司产业化时间轴</h3><div className="research-tools"><select aria-label="选择公司" value={company} disabled={!companyNames.length} onChange={(event) => { setCompanyName(event.target.value); setProjectId(""); }}>{!companyNames.length && <option value="">暂无已定位公司</option>}{companyNames.map((name) => <option key={name} value={name}>{name}</option>)}</select></div></div>
      <div className="research-timeline-grid"><section className="research-card"><div className="research-card-head"><div><h4>{company || "公司待定位"} · 产业化进程</h4><small>项目级跟踪：不同路线和产品不共享统一阶段</small></div><span className="research-pill amber">{project ? "项目记录" : "AI 画像线索"}</span></div><div className="research-project-select"><label>跟踪产品路线：</label><select aria-label="选择公司项目路线" value={project?.id || ""} disabled={!companyProjects.length} onChange={(event) => setProjectId(event.target.value)}>{!companyProjects.length && <option value="">暂无已存项目</option>}{companyProjects.map((item) => <option key={item.id} value={item.id}>{item.route || item.product || "未命名路线"} · {item.application || "应用待明确"}</option>)}</select></div><div className="research-stages" aria-label="A 到 K 产业化阶段">{STAGES.map((stage) => <span key={stage} className={project?.stage === stage ? "active" : ""}>{stage}</span>)}</div><div className="research-events">{project && <div><strong>{project.company} · {project.product || project.route || "项目"}</strong><small>{project.stage || "阶段未知"} · {project.stage_state || "待核验"}</small><p>{project.application || "下游应用待明确"}</p></div>}{projectGates.map((item) => <div key={item.id}><strong>阶段门禁：{item.criterion || "待核验"}</strong><small>{item.state} · {item.to_stage || "阶段待判"}</small><p>{item.observed || "公开进展待观察"}</p></div>)}{projectMilestones.map((item) => <div key={item.id}><strong>未来观察：{item.title}</strong><small>{item.target_at || "日期待确定"} · {item.state}</small><p>{item.expected_impact || "影响待判断"}</p></div>)}{!project && !projectGates.length && !projectMilestones.length && <div><strong>暂无已核验的项目时间轴</strong><p>画像中的公司位置是待核验线索，不自动确认项目阶段。</p></div>}</div></section><section className="research-card"><div className="research-card-head"><h4>下一阶段进入门禁</h4><span className="research-pill blue">{projectGates.length + projectMilestones.length} 项记录</span></div><p className="research-caption">这里列出数据库已存的门禁与待验证里程碑，不把公开信息缺失当作企业内部未完成。</p><div className="research-gates">{project?.next_gate && <div>{project.next_gate}<small>项目下一门禁</small></div>}{projectGates.map((item) => <div key={item.id}>{item.criterion || "门禁待定义"}<small>{item.state}</small></div>)}{projectMilestones.map((item) => <div key={item.id}>{item.title}<small>{item.target_at || "时间待定"}</small></div>)}{!project?.next_gate && !projectGates.length && !projectMilestones.length && <div>下一阶段门禁待建立。</div>}</div><div className="research-insight amber"><strong>下次重点观察</strong><p>{project?.next_gate || projectMilestones[0]?.title || companyActors[0]?.claim || "等待可核对的客户、订单、良率与经济性信息。"}</p></div></section></div>

      <div className="research-section"><h3>03 / 动态机会四象限</h3><div className="research-tools"><select aria-label="四象限模式" value={chartMode} onChange={(event) => setChartMode(event.target.value as "dynamic" | "static")}><option value="dynamic">动态：证据改善 × 预期升温</option><option value="static">静态：兑现度 × 预期透支</option></select><select aria-label="观察期间" value={period} onChange={(event) => setPeriod(event.target.value)}><option value="3">近 3 个月</option><option value="6">近 6 个月</option><option value="12">近 12 个月</option></select></div></div>
      <div className="research-grid2"><section className="research-card"><div className="research-card-head"><h4>{chartMode === "dynamic" ? "产业证据改善幅度 × 市场预期升温" : "产业兑现度 × 市场预期透支度"}</h4><small>需可追溯时间序列后定位公司</small></div><div className="research-quadrant" role="img" aria-label="四象限结构图，目前没有足够的市场预期与产业证据时间序列，未绘制公司坐标"><div>预期差机会</div><div>高热度验证</div><div>低关注观察</div><div>预期先行风险</div><span className="research-quadrant-empty">暂无真实坐标<br />待接入产业证据与市场预期时间序列</span></div><p className="research-caption">{period} 个月窗口 · 当前没有可追溯的市场预期序列，不能使用参考稿的模拟点位。</p></section><section className="research-card"><div className="research-card-head"><h4>公司观察卡</h4><span className="research-pill blue">研究情景</span></div><h4 className="research-company-title">{company || "请选择公司"}</h4><div className="research-mini"><div><small>产业证据改善</small><strong>待计算</strong></div><div><small>市场预期升温</small><strong>待接入</strong></div></div><div className="research-field"><span>投资观察区</span><strong>待定位</strong></div><div className="research-field"><span>项目阶段</span><strong>{project?.stage || "需按具体项目判断"}</strong></div><div className="research-field"><span>当前产业角色</span><strong>{distinct(companyActors.map((item) => item.segment)).join("、") || "待核验"}</strong></div><div className="research-insight"><strong>核心待验证</strong><p>{project?.next_gate || companyActors[0]?.claim || "公司项目资料待补充"}</p></div></section></div>

      <div className="research-section"><h3>04 / 证据链 & 公司清单</h3><small>支持源和反证同屏展示</small></div>
      <div className="research-grid2"><section className="research-card"><div className="research-card-head"><h4>研究依据</h4><small>优先核对原始资料</small></div>{fallbackEvidence.map((item) => <div className="research-evidence" key={item.id}><strong>{item.title}</strong><small>{item.disclosed_at || item.collected_at || "日期未知"} · {item.publisher || "来源待确认"} · {item.review_state === "verified" ? "已人工核验" : item.review_state === "unreviewed" ? "反向证据待核验" : "自动入库"}</small>{/^https:\/\//i.test(String(item.url)) && <a href={item.url} target="_blank" rel="noopener noreferrer">查看原文 <ExternalLink size={12} aria-hidden="true" /></a>}</div>)}{counterEvidence.map((item, index) => <div className="research-evidence negative" key={`counter-${index}`}><strong>反证：{item.claim}</strong>{cite(item.sourceUrls)}</div>)}{!fallbackEvidence.length && !counterEvidence.length && <div className="research-placeholder">暂无可展示的研究依据。</div>}</section><section className="research-card"><div className="research-card-head"><h4>公司项目观察列表</h4><span className="research-pill blue">{companyNames.length} 家公司 · {actors.length} 个位置</span></div><div className="research-table-wrap"><table><thead><tr><th>公司</th><th>产业链位置</th><th>项目阶段</th><th>核心待验证</th></tr></thead><tbody>{companyNames.map((name) => { const positions = actors.filter((item) => item.company === name); const actual = knownProjects.find((item) => item.company === name); return <tr key={name} className={company === name ? "active" : ""} onClick={() => { setCompanyName(name); document.getElementById("research-timeline")?.scrollIntoView({behavior:"smooth"}); }}><td><button type="button" onClick={(event) => { event.stopPropagation(); setCompanyName(name); document.getElementById("research-timeline")?.scrollIntoView({behavior:"smooth"}); }}>{name}</button></td><td>{distinct(positions.map((item) => item.segment)).join("、") || "待定位"}</td><td>{actual?.stage || "待核验"}</td><td>{actual?.next_gate || positions[0]?.claim || "待核验"}</td></tr>; })}</tbody></table>{!companyNames.length && <div className="research-placeholder">尚未定位公司；不会用核心企业检索词代替真实参与证据。</div>}</div><div className="research-insight">以“公司 × 技术路线 × 产品 × 应用 × 客户项目”为最小跟踪单元，避免把一家企业的不同业务合并为同一阶段。</div></section></div>
      <div className="research-footer">{saved ? `画像 v${saved.version} · ${new Date(saved.created_at).toLocaleString("zh-CN")} · ` : "尚未生成画像 · "}{portrait.sourceStatus || "正向资料自动入库；反向线索待人工核验"}。本轮最多核查 20 家候选公司；市场预期四象限在真实序列可用前保持空白。</div>
    </>}
  </div>;
}


