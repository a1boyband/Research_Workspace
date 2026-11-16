"use client";

import { BUILTIN_ARTICLE_DATE_RULES } from "@/lib/v2/article-date-rules";

export function ArticleDateRulesPage() {
  return (
    <section className="panel v2-panel article-date-rules-page">
      <div className="panel-title"><div><h2>文章时间规则</h2><p>所有文章统一按以下条件匹配发布时间，不按来源或域名限制。</p></div></div>
      <div className="table-scroll"><table className="info-table"><thead><tr><th>匹配条件</th></tr></thead><tbody>
        {BUILTIN_ARTICLE_DATE_RULES.map((rule) => <tr key={rule.name}><td><code>{rule.pattern}</code></td></tr>)}
      </tbody></table></div>
    </section>
  );
}
