const decode = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|nbsp|amp|lt|gt|quot|apos);/gi, (full, token: string) => {
  if (token[0] === "#") { const code = token[1]?.toLowerCase() === "x" ? parseInt(token.slice(2), 16) : parseInt(token.slice(1), 10); return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full; }
  return ({ nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[token.toLowerCase()] || full;
});
const plain = (html: string) => decode(html.replace(/<br\s*\/?\s*>/gi, "\n").replace(/<\/(?:p|div)>/gi, "\n").replace(/<[^>]*>/g, "")).replace(/[\t ]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
export function parseClsTelegraphDetail(html: string) {
  const title = plain(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").slice(0, 300);
  const content = plain(html.match(/<div\b[^>]*class=["'][^"']*\btelegraph-content\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "").slice(0, 20000);
  const article = html.match(/<section\b[^>]*class=["'][^"']*\bcontent-box\b[^"']*["'][^>]*>([\s\S]*?)<\/section>/i)?.[1] || "";
  const images = [...article.matchAll(/<img\b[^>]*\b(?:data-src|src)=["']([^"']+)["'][^>]*>/gi)].map(match => match[1]).filter(url => { try { const parsed = new URL(url); return parsed.protocol === "https:" && parsed.hostname === "image.cls.cn"; } catch { return false; } }).slice(0, 10);
  return { title, content, images: [...new Set(images)] };
}
