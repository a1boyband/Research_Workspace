const ofcPage = "https://www.ofcconference.org/news-media/news-releases";
const waicApi =
  "https://api2025.worldaic.com.cn/official/website/journalism/queryJournalismList";
const months = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

function decodeHtml(value) {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (_, code) => {
      const point =
        code[0].toLowerCase() === "x"
          ? Number.parseInt(code.slice(1), 16)
          : Number(code);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : "";
    })
    .replace(
      /&(amp|quot|apos|lt|gt|nbsp);/gi,
      (_, entity) =>
        ({ amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " })[
          entity.toLowerCase()
        ],
    )
    .replace(/\s+/g, " ")
    .trim();
}

export function parseOfcNews(html) {
  const pattern =
    /<strong>\s*<a\s+href="(\/news-media\/news-releases\/\d{4}\/[^"<>]+)"[^>]*>([\s\S]*?)<\/a>\s*<\/strong>\s*<br\s*\/?>\s*<small>\s*(\d{1,2}\s+[A-Za-z]+\s+\d{4})\s*<\/small>/gi;
  const seen = new Set();
  const item = [];
  for (const match of html.matchAll(pattern)) {
    const link = new URL(match[1], ofcPage).href;
    if (seen.has(link)) continue;
    const title = decodeHtml(match[2]);
    const [day, monthName, year] = match[3].trim().split(/\s+/);
    const month = months.indexOf(monthName.toLowerCase());
    const date = new Date(Date.UTC(Number(year), month, Number(day), 12));
    if (!title || Number.isNaN(date.getTime())) continue;
    if (
      month < 0 ||
      date.getUTCMonth() !== month ||
      date.getUTCDate() !== Number(day)
    )
      continue;
    seen.add(link);
    item.push({ title, link, guid: link, pubDate: date, description: title });
    if (item.length === 100) break;
  }
  return item;
}

export function parseWaicNews(payload) {
  if (payload?.code !== "0000" || !Array.isArray(payload.data))
    throw new Error("WAIC 新闻接口返回格式无效");
  const seen = new Set();
  return payload.data
    .flatMap((record) => {
      const uuid = String(record?.uuid || "");
      const title = String(record?.journalismTitle || "").trim();
      const date = String(record?.releaseTime || "").slice(0, 10);
      if (
        !/^[a-f0-9]{32}$/i.test(uuid) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        Number.isNaN(Date.parse(date)) ||
        !title ||
        seen.has(uuid)
      )
        return [];
      seen.add(uuid);
      const link = `https://www.worldaic.com.cn/news/${uuid}?tab=0`;
      return [
        {
          title,
          link,
          guid: link,
          pubDate: new Date(`${date}T12:00:00Z`),
          description: String(record?.journalismShort || title).slice(0, 500),
        },
      ];
    })
    .sort((a, b) => b.pubDate - a.pubDate)
    .slice(0, 100);
}

async function fetchLimited(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(15000),
    redirect: "error",
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`官网返回 HTTP ${response.status}`);
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > 1_000_000) throw new Error("官网响应过大");
  const body = await response.text();
  if (body.length > 1_000_000) throw new Error("官网响应过大");
  return body;
}

export async function registerRadarRoutes(registerRoute) {
  await registerRoute("radar", {
    path: "/ofc-news",
    name: "OFC News Releases",
    handler: async () => {
      const item = parseOfcNews(await fetchLimited(ofcPage));
      if (!item.length) throw new Error("OFC 新闻页没有可核验的文章和日期");
      return { title: "OFC News Releases", link: ofcPage, item };
    },
  });
  await registerRoute("radar", {
    path: "/waic-news",
    name: "世界人工智能大会新闻",
    handler: async () => {
      const text = await fetchLimited(waicApi, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pageNum: 1, pageSize: 100, viewTypes: [1] }),
      });
      const item = parseWaicNews(JSON.parse(text));
      if (!item.length) throw new Error("WAIC 新闻接口没有可核验的文章和日期");
      return {
        title: "世界人工智能大会新闻",
        link: "https://www.worldaic.com.cn/about/news",
        item,
      };
    },
  });
}
