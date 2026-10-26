/** Keep verbatim windows throughout the document, prioritizing the requested subject. */
export function researchExcerpt(content: string, query: string, budget = 6000) {
  if (content.length <= budget) return content;
  const terms = [...new Set(query.toLowerCase().split(/\s+/).filter((term) => term.length > 1))];
  const chunks = Array.from({ length: Math.ceil(content.length / 700) }, (_, index) => {
    const start = index * 700;
    const text = content.slice(start, start + 1000);
    const lower = text.toLowerCase();
    return { start, text, score: terms.reduce((score, term) => score + (lower.includes(term) ? 3 : 0), 0)
      + (/(产品|订单|营收|净利润|现金流|客户|良率|成本|验证|出货|revenue|profit|customer)/i.test(text) ? 1 : 0) };
  });
  const selected: typeof chunks = [];
  for (const chunk of chunks.sort((a,b)=>b.score-a.score||a.start-b.start)) {
    if (selected.some((old)=>chunk.start < old.start+old.text.length && old.start < chunk.start+chunk.text.length)) continue;
    if (selected.reduce((n,item)=>n+item.text.length+40,0)+chunk.text.length+40 > budget) continue;
    selected.push(chunk);
  }
  selected.sort((a,b)=>a.start-b.start);
  return selected.map((chunk) => `[原文字符位置 ${chunk.start + 1}]\n${chunk.text}`).join("\n\n");
}
