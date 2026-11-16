"use client";

import { useState } from "react";
import { BUILTIN_ARTICLE_DATE_RULES, type ArticleDateRule } from "@/lib/v2/article-date-rules";

type Action = (action: string, payload?: Record<string, unknown>, success?: string) => Promise<unknown>;
const initial = { name: "", host: "", source: "content" as const, pattern: "" };

export function ArticleDateRulesPage({ rules, busy, onAction }: { rules: ArticleDateRule[]; busy: boolean; onAction: Action }) {
  const [draft, setDraft] = useState<{ id?: string; name: string; host: string; source: "content" | "html"; pattern: string }>(initial);
  const [sample, setSample] = useState("");
  const [preview, setPreview] = useState("");
  const test = () => {
    try {
      const match = new RegExp(draft.pattern, "iu").exec(sample);
      setPreview(match?.[1] ? `匹配到日期：${match[1]}` : "未匹配到第一捕获组中的日期");
    } catch { setPreview("正则表达式语法无效"); }
  };
  return <section className="panel v2-panel article-date-rules-page">
    <div className="panel-title"><div><h2>文章时间规则</h2><p>按优先级提取原文发布日期。已有资料可在保存规则后重新运行日期回填。</p></div></div>
    <h3>当前内置判断条件</h3>
    <div className="table-scroll"><table className="info-table"><thead><tr><th>规则</th><th>适用来源</th><th>匹配条件</th><th>域名</th></tr></thead><tbody>
      {BUILTIN_ARTICLE_DATE_RULES.map((rule) => <tr key={rule.name}><td><strong>{rule.name}</strong></td><td>{rule.source}</td><td><code>{rule.pattern}</code></td><td>{rule.host}</td></tr>)}
    </tbody></table></div>
    <h3>自定义正则</h3><p>提取结果以第一组括号中的日期为准，例如 <code>发布时间[:：]\\s*((?:19|20)\\d&#123;2&#125;-\\d&#123;1,2&#125;-\\d&#123;1,2&#125;)</code>。留空域名可用于所有网站；有多个不同日期时保留冲突状态，不自动取任意一个。</p>
    <div className="table-scroll"><table className="info-table"><thead><tr><th>名称</th><th>域名</th><th>文本位置</th><th>表达式</th><th>启用</th><th>操作</th></tr></thead><tbody>
      {rules.map((rule) => <tr key={rule.id}><td>{rule.name}</td><td>{rule.host || "所有网站"}</td><td>{rule.source === "html" ? "HTML" : "正文"}</td><td><code>{rule.pattern}</code></td><td>{rule.enabled ? "是" : "否"}</td><td><button type="button" className="app-action-button" onClick={() => setDraft({ id: rule.id, name: rule.name, host: rule.host, source: rule.source, pattern: rule.pattern })}>编辑</button> <button type="button" className="app-action-button" disabled={busy} onClick={() => void onAction("articleDateRule.save", { ...rule, enabled: !rule.enabled }, "规则状态已更新")}>{rule.enabled ? "停用" : "启用"}</button> <button type="button" className="app-action-button" disabled={busy} onClick={() => { if (window.confirm(`删除规则「${rule.name}」？`)) void onAction("articleDateRule.delete", { id: rule.id }, "规则已删除"); }}>删除</button></td></tr>)}
      {!rules.length && <tr><td colSpan={6}>暂无自定义规则</td></tr>}
    </tbody></table></div>
    <form className="article-date-rule-form" onSubmit={async (event) => { event.preventDefault(); const result = await onAction("articleDateRule.save", draft, "文章时间规则已保存"); if (result) { setDraft(initial); setPreview(""); } }}>
      <h3>{draft.id ? "编辑规则" : "新增规则"}</h3>
      <div className="article-date-rule-fields"><label>规则名称<input required maxLength={80} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
      <label>适用域名（选填）<input placeholder="example.com" value={draft.host} onChange={(event) => setDraft({ ...draft, host: event.target.value })} /></label>
      <label>匹配文本<select value={draft.source} onChange={(event) => setDraft({ ...draft, source: event.target.value as "content" | "html" })}><option value="content">正文文本</option><option value="html">原始 HTML</option></select></label></div>
      <label>正则表达式<input required spellCheck={false} value={draft.pattern} onChange={(event) => setDraft({ ...draft, pattern: event.target.value })} /></label>
      <label>测试文本<textarea rows={3} value={sample} onChange={(event) => setSample(event.target.value)} placeholder="粘贴网页中的时间附近文字以测试" /></label>
      {preview && <p role="status">{preview}</p>}
      <div className="card-actions"><button type="button" className="app-action-button" onClick={test} disabled={!draft.pattern}>测试匹配</button><button type="submit" className="app-action-button" disabled={busy}>保存规则</button>{draft.id && <button type="button" className="app-action-button" onClick={() => setDraft(initial)}>取消编辑</button>}</div>
    </form>
  </section>;
}
