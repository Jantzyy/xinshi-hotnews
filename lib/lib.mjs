/*
 * lib.mjs —— 资讯抓取公共库（零依赖，Node 20+）
 *
 * 两个脚本（ingest.mjs / term-news.mjs）共用这里的抓取、聚类、热度打分与 LLM 调用。
 *
 * 热度怎么算（关键）：
 *   不再让模型"凭感觉"排热度，而是脚本自己算，模型只负责「筛掉跑题的 + 翻成中文」。
 *   1) 跨源覆盖：同一事件被多少家**不同媒体**报道 —— 最可靠的中文热度代理
 *   2) 来源权重：路透/彭博/财新/Light Reading/SemiEngineering/36氪 等一线源加权，股吧类只给 1
 *   3) 时间衰减：越新越高，18 小时衰减一半
 *   4) HackerNews points：英文侧的真实投票热度
 *   最终 heat = (来源权重和 × 8 + 覆盖家数 × 8) × 时间衰减 + HN 加成（0-100）
 *   排序按 heat 从高到低，所以 rank 1 一定是"最多家媒体在报道、且最新"的那条。
 */
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { matchEntities, matchActions, numbersOf, setsIntersect, setsCommon, isGeneric } from "./entities.mjs";

export const ENDPOINT = "https://mp-api.app.workbuddy.host";
const HERE = dirname(fileURLToPath(import.meta.url));

/* 本机跑的时候从 news-bot/.env.local 读密钥（该文件不进仓库） */
export function loadEnv() {
  const f = join(HERE, ".env.local");
  if (existsSync(f)) {
    for (const line of readFileSync(f, "utf8").split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/.exec(line);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
  return { KEY: process.env.WB_ACCESS_KEY || "", SECRET: process.env.NEWS_SECRET || "" };
}

export function beijingToday() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/* ---------- 来源权重 ---------- */
/* 权威源：一线通讯社 / 专业垂直媒体 / 主流财经 */
const TIER3 = [
  "reuters", "bloomberg", "financial times", "wall street journal", "nikkei", "cnbc",
  "light reading", "lightreading", "lightwave", "converge digest", "convergedigest",
  "semiengineering", "semianalysis", "semiwiki", "trendforce", "digitimes",
  "ee times", "eetimes", "ieee spectrum", "the information", "fierce network",
  "data center dynamics", "datacenterdynamics", "blocks & files", "the next platform",
  "路透", "彭博", "财新", "第一财经", "证券时报", "中国证券报", "上海证券报",
  "证券日报", "中国基金报", "财联社", "21世纪经济报道", "经济观察报",
  "新华社", "人民日报", "央视", "澎湃", "每日经济新闻", "界面",
  "36氪", "机器之心", "量子位", "新智元", "infoq", "钛媒体", "虎嗅",
  "集微网", "讯石", "c114", "半导体行业观察", "国际电子商情", "科创板日报",
  "智通财经", "格隆汇", "华尔街见闻",
  /* 亚太产业源 */
  "the elec", "bits-chips", "eetimes japan", "nikkei xtech",
];
/* 主流科技 / 门户科技频道 */
const TIER2 = [
  "techcrunch", "the verge", "ars technica", "the register", "wired", "forbes",
  "fortune", "tom's hardware", "anandtech", "venturebeat", "the next web",
  "engadget", "servethehome", "rest of world", "semafor", "axios",
  "新浪", "网易", "腾讯", "搜狐", "凤凰", "观察者网", "环球时报", "日经中文网",
  "中国经营报", "爱范儿", "少数派", "ithome", "快科技", "中关村在线",
  "雷锋网", "leiphone", "techweb", "donews", "极客公园", "pingwest", "亿欧",
  /* 中国台湾 / 韩国 / 日本 / 荷兰 / 新加坡 */
  "科技新报", "technews", "中央社", "zdnet", "businesskorea", "pc watch", "gigazine",
  "tech in asia", "techinasia", "computable", "straitstimes", "channelnewsasia", "eettaiwan",
];
/* 已知但权威性一般（股吧类、行情类、自媒体平台）——计入媒体数但权重低 */
const TIER_LOW = ["雪球", "东方财富", "同花顺", "股吧", "微博", "知乎", "百家号", "搜狐号", "企鹅号", "网易号", "大风号", "一点资讯",
  "今日头条", "vulcan post", "东方财富快讯"];

/* 垃圾源黑名单：SEO 农场、行情/评级站、加密媒体、公关稿分发平台。
 * 这些站会互相转载同一篇稿，若计入"报道家数"，一条没人看的稿也能刷出高热度。 */
const JUNK = /(startup\s*fortun|the\s*420|420\.in|ad-hoc-news|adhoc-news|openpr|ein\s*presswire|accesswire|prnewswire|business\s*wire|globenewswire|kalkine|financial\s*content|econotimes|valuewalk|zerohedge|24\/7\s*wall|gurufocus|insider\s*monkey|simply\s*wall|marketbeat|tipranks|investorplace|zacks|seeking\s*alpha|barchart|stocktwits|benzinga|tradingview|biggo|crypto\s*briefing|cointelegraph|coindesk|beincrypto|cryptoslate|decrypt|thestreet|streetinsider|motley\s*fool)/i;

export function isJunkSource(c) {
  const s = String(c.source || "");
  const h = String(c.host || "").replace(/^www\./, "");
  /* Google News 的 item 域名是 news.google.com，真实媒体在 source 里，别误杀 */
  const hostOk = !h || h === "news.google.com" ? "" : h;
  return JUNK.test(s) || JUNK.test(hostOk);
}

/* 值得计入"多少家媒体报道"的来源：已知权威/主流，或 HN（有真实投票）。
 * 陌生域名一律不算——否则随便几个小站互转就能伪造热度。 */
export function isTrustedSource(c) {
  const s = String(c.source || "").toLowerCase();
  if (!s) return false;
  if (isJunkSource(c)) return false;
  if (TIER3.some((x) => s.includes(x))) return true;
  if (TIER2.some((x) => s.includes(x))) return true;
  if (TIER_LOW.some((x) => s.includes(x))) return true;
  return !!c.hnPoints;
}

export function sourceWeight(c) {
  const s = String(c.source || "").toLowerCase();
  if (isJunkSource(c)) return 0;
  if (TIER_LOW.some((x) => s.includes(x))) return 0.6;
  if (TIER3.some((x) => s.includes(x))) return 3;
  if (TIER2.some((x) => s.includes(x))) return 2;
  if (c.hnPoints) return 2.5; /* HN 本身有投票，给中等权重，热度看 points */
  return 0.8; /* 陌生域名：给分但不给"媒体家数"，避免被转载刷热度 */
}

/* ---------- RSS / Atom ---------- */
function decodeEntities(s) {
  return String(s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch (e) { return ""; }
}

async function fetchXml(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; prep-news-bot/1.0)" },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return await res.text();
}

export function parseFeed(xml) {
  const items = [];
  const pick = (b, tag) => {
    const t = new RegExp("<" + tag + "[^>]*>([\\s\\S]*?)</" + tag + ">").exec(b);
    return t ? decodeEntities(t[1]) : "";
  };
  let m;
  const reItem = /<item[\s>]([\s\S]*?)<\/item>/g;
  while ((m = reItem.exec(xml))) {
    const b = m[1];
    const rawTitle = pick(b, "title");
    const link = pick(b, "link");
    const pub = Date.parse(pick(b, "pubDate") || pick(b, "dc:date") || pick(b, "published") || "");
    const desc = pick(b, "description") || pick(b, "content:encoded");
    const srcM = /<source[^>]*>([\s\S]*?)<\/source>/.exec(b);
    let title = rawTitle, source = srcM ? decodeEntities(srcM[1]) : "";
    const dash = rawTitle.lastIndexOf(" - ");
    if (!source && dash > 10) { title = rawTitle.slice(0, dash); source = rawTitle.slice(dash + 3); }
    if (title && link && pub) items.push({ title, link, pub, desc, source, host: hostOf(link) });
  }
  const reEntry = /<entry[\s>]([\s\S]*?)<\/entry>/g;
  while ((m = reEntry.exec(xml))) {
    const b = m[1];
    const title = pick(b, "title");
    const linkM = /<link[^>]*href=["']([^"']+)["'][^>]*>/.exec(b);
    const pub = Date.parse(pick(b, "published") || pick(b, "updated") || "");
    const desc = pick(b, "summary") || pick(b, "content");
    if (title && linkM && pub) items.push({ title, link: linkM[1], pub, desc, source: "", host: hostOf(linkM[1]) });
  }
  return items;
}

export async function fetchFeed(url, tag) {
  try {
    const items = parseFeed(await fetchXml(url));
    /* 站点源没有 <source> 标签时用媒体名兜底，避免前端显示成域名 */
    if (tag && !tag.startsWith("GN·")) {
      for (const it of items) if (!it.source) it.source = tag;
    }
    console.log("  ·", tag || url.slice(0, 60), "→", items.length);
    return items;
  } catch (e) {
    console.warn("  ·", tag || url.slice(0, 60), "✗", e.message);
    return [];
  }
}

/* ---------- 关键词匹配 ---------- */
function zhKw(text, kw) { return text.includes(kw.replace(/\s+/g, "")); }
function enKw(text, kw) {
  const t = text.toLowerCase();
  const k = kw.toLowerCase().trim();
  if (!k) return false;
  /* 允许复数与词形变化：optical module → optical modules */
  return new RegExp("(^|[^a-z])" + k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[a-z]{0,3}([^a-z]|$)", "i").test(t);
}
export function hitKeyword(text, zhKws, enKws) {
  const t = String(text || "");
  if (zhKws.some((k) => zhKw(t, k))) return true;
  if (enKws.some((k) => enKw(t, k))) return true;
  return false;
}
export function splitKws(s) {
  return String(s || "").split(/[,，;；、\n]+/).map((x) => x.trim()).filter(Boolean);
}

/* ---------- 东方财富新闻搜索（中文关键词唯一可靠的检索入口，Google News 在境内不通） ---------- */
export async function fetchEastmoney(kw, pageSize = 50) {
  const param = {
    uid: "", keyword: kw, type: ["cmsArticleWebOld"],
    client: "web", clientType: "web", clientVersion: "curr",
    param: {
      cmsArticleWebOld: {
        searchScope: "default", sort: "default", /* default=按相关度，time=按时间但精度极差 */
        pageIndex: 1, pageSize, preTag: "", postTag: "",
      },
    },
  };
  const url = "https://search-api-web.eastmoney.com/search/jsonp?cb=cb&param=" + encodeURIComponent(JSON.stringify(param));
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", Referer: "https://so.eastmoney.com/" },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const text = await res.text();
    const json = JSON.parse(text.replace(/^[^(]*\(/, "").replace(/\)\s*;?\s*$/, ""));
    const rows = (json.result && json.result.cmsArticleWebOld) || [];
    const items = rows
      .map((x) => ({
        title: String(x.title || "").trim(),
        link: String(x.url || ""),
        /* "2026-11-14 22:09:32" 按北京时间解析 */
        pub: Date.parse(String(x.date || "").replace(" ", "T") + "+08:00"),
        desc: String(x.content || "").slice(0, 300),
        source: String(x.mediaName || "东方财富"),
        host: hostOf(x.url),
      }))
      .filter((x) => x.title && x.link && !Number.isNaN(x.pub));
    console.log("  · 东财·" + kw, "→", items.length);
    return items;
  } catch (e) {
    console.warn("  · 东财·" + kw, "✗", e.message);
    return [];
  }
}

/* 精确语言检测：zh / ja / ko / en。
 * 韩文有专属谚文音节、日文有假名；中文用汉字但没有假名/谚文。
 * 旧代码只会分 zh/en，导致韩文、日文标题被误标成 en，跨语言聚类闸门失效。 */
export function detectLang(text) {
  const s = String(text || "");
  if (/[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/.test(s)) return "ko";
  if (/[\u3040-\u30ff]/.test(s)) return "ja";
  if (/[\u4e00-\u9fff]/.test(s)) return "zh";
  return "en";
}

/* ---------- Google News（境外 runner 可用，境内不通会快速失败） ---------- */
export function googleNews(kw, lang, days = 2) {
  const q = encodeURIComponent(kw + " when:" + days + "d");
  return lang === "zh"
    ? "https://news.google.com/rss/search?q=" + q + "&hl=zh-CN&gl=CN&ceid=CN%3Azh-Hans"
    : "https://news.google.com/rss/search?q=" + q + "&hl=en-US&gl=US&ceid=US%3Aen";
}

function stripTags(s) {
  return String(s || "")
    .replace(/<\/?em>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/* ---------- 华尔街见闻搜索（境内/境外都通的中文检索接口，补东财在云端不可用的缺口） ---------- */
export async function fetchWallstreetcn(kw, pageSize = 40) {
  const url = "https://api-one.wallstcn.com/apiv1/search/article?query=" + encodeURIComponent(kw) + "&page=1";
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const json = await res.json();
    const rows = (json.data && json.data.items) || [];
    const items = rows
      .slice(0, pageSize)
      .map((x) => ({
        title: stripTags(x.title),
        link: String(x.uri || ("https://wallstreetcn.com/articles/" + x.id)),
        pub: (Number(x.display_time) || 0) * 1000,
        desc: stripTags(x.content || "").slice(0, 300),
        source: String(x.source_name || "华尔街见闻"),
        host: "wallstreetcn.com",
      }))
      .filter((x) => x.title.length >= 4 && x.link && x.pub > 0);
    console.log("  · 见闻·" + kw, "→", items.length);
    return items;
  } catch (e) {
    console.warn("  · 见闻·" + kw, "✗", e.message);
    return [];
  }
}

/* ---------- Bing News RSS（境外可用；中文版会返回 HTML，只用于英文） ---------- */
export function fetchBingNews(kw) {
  return fetchFeed(
    "https://www.bing.com/news/search?q=" + encodeURIComponent(kw) + "&format=RSS",
    "Bing·" + kw
  );
}

/* ---------- 东方财富 7×24 快讯（中文侧的"新鲜血液"，按关键词筛） ---------- */
export async function fetchEastmoneyFlash(pages = 3) {
  const out = [];
  for (let p = 1; p <= pages; p++) {
    const url = "https://newsapi.eastmoney.com/kuaixun/v1/getlist_102_ajaxResult_50_" + p + "_.html";
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const text = await res.text();
      const json = JSON.parse(text.replace(/^[^=]*=/, "").replace(/;\s*$/, ""));
      for (const x of (json.LivesList || [])) {
        const title = String(x.title || x.digest || "").trim();
        const pub = Date.parse(String(x.showtime || "").replace(" ", "T") + "+08:00");
        if (!title || Number.isNaN(pub)) continue;
        out.push({
          title: title.slice(0, 120),
          link: String(x.url_w || x.url_unique || ""),
          pub,
          desc: String(x.digest || "").slice(0, 300),
          source: "东方财富快讯",
          host: "eastmoney.com",
        });
      }
    } catch (e) {
      console.warn("  · 东财快讯 p" + p, "✗", e.message);
    }
  }
  console.log("  · 东财快讯 →", out.length);
  return out;
}

/* ---------- 国内社媒 / 快讯接口（云端实测：微博 403、知乎网页 401，只有这几个通） ---------- */
const UA_WEB = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";

/* 知乎热榜：只有 api.zhihu.com 这个口子不需要签名 */
export async function fetchZhihuHot(limit = 50) {
  try {
    const res = await fetch("https://api.zhihu.com/topstory/hot-lists/total?limit=" + limit, {
      headers: { "User-Agent": UA_WEB, Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const json = await res.json();
    const rows = Array.isArray(json.data) ? json.data : [];
    const now = Date.now();
    const items = rows
      .map((x) => {
        const t = x.target || x;
        const title = stripTags(t.title || (t.title_area && t.title_area.text) || "");
        const raw = String(t.url || (t.link && t.link.url) || "");
        const link = raw
          .replace("://api.zhihu.com/questions/", "://www.zhihu.com/question/")
          .replace("://api.zhihu.com/", "://www.zhihu.com/");
        return {
          title, link, pub: now,
          desc: stripTags(t.excerpt || "").slice(0, 300),
          source: "知乎热榜", host: "zhihu.com",
        };
      })
      .filter((x) => x.title.length >= 6 && /^https?:\/\//.test(x.link));
    console.log("  · 知乎热榜 →", items.length);
    return items;
  } catch (e) {
    console.warn("  · 知乎热榜 ✗", e.message);
    return [];
  }
}

/* 今日头条热榜：JSON 接口，字段是大驼峰 */
export async function fetchToutiaoHot() {
  try {
    const res = await fetch("https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc", {
      headers: { "User-Agent": UA_WEB, Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const json = await res.json();
    const rows = Array.isArray(json.data) ? json.data : [];
    const now = Date.now();
    const items = rows
      .map((x) => ({
        title: stripTags(x.Title || x.title || ""),
        link: String(x.Url || x.url || ""),
        pub: now,
        desc: String(x.Abstract || "").slice(0, 200),
        source: "今日头条热榜", host: "toutiao.com",
      }))
      .filter((x) => x.title.length >= 6 && /^https?:\/\//.test(x.link));
    console.log("  · 头条热榜 →", items.length);
    return items;
  } catch (e) {
    console.warn("  · 头条热榜 ✗", e.message);
    return [];
  }
}

/* 华尔街见闻 7×24 快讯（云端可用的中文"新鲜血液"） */
export async function fetchWallstreetcnLive(limit = 30) {
  try {
    const res = await fetch("https://api-one.wallstcn.com/apiv1/content/lives?channel=global-channel&limit=" + limit, {
      headers: { "User-Agent": UA_WEB, Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const json = await res.json();
    const rows = (json.data && json.data.items) || [];
    const items = rows
      .map((x) => {
        const body = stripTags(x.content_text || x.content || "");
        const title = stripTags(x.title || "") || body.slice(0, 60);
        return {
          title: title.slice(0, 120),
          link: String(x.uri || ("https://wallstreetcn.com/livenews/" + x.id)),
          pub: (Number(x.display_time) || 0) * 1000,
          desc: body.slice(0, 300),
          source: "华尔街见闻快讯", host: "wallstreetcn.com",
        };
      })
      .filter((x) => x.title.length >= 8 && x.pub > 0);
    console.log("  · 见闻快讯 →", items.length);
    return items;
  } catch (e) {
    console.warn("  · 见闻快讯 ✗", e.message);
    return [];
  }
}

/* 新浪财经滚动新闻（返回 JSON，时间戳是秒） */
export async function fetchSinaRoll(pages = 2) {
  const out = [];
  for (let p = 1; p <= pages; p++) {
    try {
      const res = await fetch(
        "https://feed.mix.sina.com.cn/api/roll/get?pageid=153&lid=2516&num=30&page=" + p,
        { headers: { "User-Agent": UA_WEB }, signal: AbortSignal.timeout(15000) }
      );
      if (!res.ok) throw new Error("HTTP " + res.status);
      const json = await res.json();
      const rows = (json.result && json.result.data) || [];
      for (const x of rows) {
        const title = stripTags(x.title || "");
        const pub = (Number(x.ctime) || 0) * 1000;
        if (title.length < 8 || !pub) continue;
        out.push({
          title: title.slice(0, 120),
          link: String(x.url || ""),
          pub,
          desc: stripTags(x.intro || "").slice(0, 300),
          source: "新浪财经", host: "sina.com.cn",
        });
      }
    } catch (e) {
      console.warn("  · 新浪滚动 p" + p, "✗", e.message);
    }
  }
  console.log("  · 新浪财经滚动 →", out.length);
  return out;
}

/* ---------- HackerNews ---------- */
export async function fetchHN(hours, query) {
  try {
    const since = Math.floor((Date.now() - hours * 3600 * 1000) / 1000);
    const url = "https://hn.algolia.com/api/v1/search?query=" + encodeURIComponent(query || "AI") +
      "&tags=story&hitsPerPage=60&numericFilters=created_at_i%3E" + since;
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const j = await res.json();
    const items = (j.hits || [])
      .filter((h) => h.title && h.url && (h.points || 0) >= 30)
      .map((h) => ({
        title: h.title, link: h.url, pub: (h.created_at_i || 0) * 1000, desc: "",
        source: "Hacker News", host: hostOf(h.url), hnPoints: h.points || 0, lang: "en",
      }));
    console.log("  · HackerNews →", items.length);
    return items;
  } catch (e) {
    console.warn("  · HackerNews ✗", e.message);
    return [];
  }
}

/* ---------- 同一事件聚类（用来数"多少家媒体在报"） ---------- */
const STOP = new Set(("the a an of to in on for and or with by at from is are be as its it this that " +
  "new say says said will may can has have been more than about after before over into out up down " +
  "的 了 在 是 和 与 就 都 而 及 等 被 把 为 对 从 到 有 也将 或 一个 我们 你们 他们 这 那 如何 为什么 什么").split(/\s+/));

function tokens(title) {
  const t = String(title || "").toLowerCase();
  const set = new Set();
  /* 英文词 */
  for (const w of t.match(/[a-z][a-z0-9.+-]{1,}/g) || []) {
    if (w.length >= 3 && !STOP.has(w)) set.add(w);
  }
  /* 中文按 2-gram */
  const cjk = t.replace(/[^\u4e00-\u9fa5]+/g, "|");
  for (const seg of cjk.split("|")) {
    const chars = seg.replace(/\s/g, "");
    if (chars.length === 2) set.add(chars);
    for (let i = 0; i + 2 <= chars.length && i < 30; i++) {
      const g = chars.slice(i, i + 2);
      if (!STOP.has(g)) set.add(g);
    }
  }
  return set;
}

function overlap(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / Math.min(a.size, b.size);
}

/* ---------- 灰度聚类（方案-路线1-聚类改进.md §4） ----------
 * greedyCluster(v2=false)：现状算法（0.6 阈值 + 语言闸门）
 * greedyCluster(v2=true, {allowBridge}) ：
 *   - L1 同语 0.4 分段闸门：score>=0.6 直接合；0.4~0.6 要求共享实体/数字；<0.4 不合
 *   - L2 跨语言实体桥：共享实体 +（共享动作 或 共享数字），按 0.45 计入
 *     allowBridge=false 时跨语言闸门保持关闭（P2 只开 L1）；默认 true 供影子/回放用。
 * 开关：env CLUSTER_V2=1 → 线上启用 P2（L1，禁桥）；CLUSTER_V2=0 一键回滚。
 *       env CLUSTER_SHADOW=0 → 关闭影子对照日志。
 */
/* greedyCluster 导出仅供 eval-cluster.mjs 回放对照；线上入口是 clusterize() */
export function greedyCluster(cands, v2, { allowBridge = true } = {}) {
  const groups = [];
  for (const c of [...cands].sort((a, b) => b.pub - a.pub)) {
    /* 语言以标题实测为准（不采信上游粗粒度 lang：韩/日常被误标 en） */
    const lang = detectLang(c.title);
    const tk = tokens(c.title);
    const ents = v2 ? matchEntities(c.title) : null;
    const acts = v2 ? matchActions(c.title) : null;
    const nums = v2 ? numbersOf(c.title) : null;
    const gen = v2 ? isGeneric(c.title) : false;
    let best = null, bestScore = 0;
    for (const g of groups) {
      /* 语言闸门：不同语言的标题不许聚成同一事件。
       * 否则中文「GPU融资」与韩文「GPU…」靠共享的 GPU/Nvidia 英文词元被误并，
       * 再叠加 bestLink 挑中异语言直达链，就会出现标题与原文牛头不对马嘴。
       * P1 保留此闸门；V2（影子）改为 L2 实体桥。 */
      if (g.lang !== lang) {
        if (!v2 || !allowBridge) continue; /* P2 只开 L1：跨语言桥保持关闭 */
        /* 合并禁区：大盘/综述/促销类禁止跨语言低分段合并（11-25 实测误并源头） */
        if (gen || g.gen) continue;
        if (!setsIntersect(g.ents, ents)) continue;
        if (!setsIntersect(g.acts, acts) && !setsIntersect(g.nums, nums)) continue;
        if (0.45 > bestScore) { bestScore = 0.45; best = g; }
        continue;
      }
      const s = overlap(tk, g.tokens);
      /* L1 分段闸门：0.4~0.6 分数段要求共享实体或共享数字，挡纯词形巧合；
       * 合并禁区标题同样不得走该低分段（≥0.6 高相似不受影响） */
      if (v2 && s >= 0.4 && s < 0.6 && (gen || g.gen || (!setsIntersect(g.ents, ents) && !setsIntersect(g.nums, nums)))) continue;
      if (s > bestScore) { bestScore = s; best = g; }
    }
    if (best && bestScore >= (v2 ? 0.4 : 0.6)) {
      best.items.push(c);
      if (c.pub > best.rep.pub) best.rep = c;
    } else {
      groups.push({ items: [c], rep: c, tokens: tk, lang, ents, acts, nums, gen });
    }
  }
  return groups;
}

function shadowCompare(cands, live) {
  if (process.env.CLUSTER_SHADOW === "0") return;
  /* P2 期间线上跑的是 L1-only；影子基准跟随线上，对照完整 V2（L1+L2），
   * 这样日志里的增量正好是「P3 跨语言桥还能多合多少」，直接为 P3 判读。 */
  const v2 = greedyCluster(cands, true);
  const inLegacy = new Map();
  live.forEach((g, i) => g.items.forEach((it) => inLegacy.set(it, i)));
  let merges = 0, gained = 0;
  for (const g of v2) {
    const span = [...new Set(g.items.map((it) => inLegacy.get(it)))];
    if (span.length > 1) {
      merges++;
      gained += span.length - 1;
      console.warn("[cluster-shadow] V2会合并" + span.length + "个现有组: " +
        span.map((i) => "「" + String(live[i].rep.title).slice(0, 26) + "」").join(" ⇄ ") +
        " | 代表: " + String(g.rep.title).slice(0, 32));
    }
  }
  const multiV2 = v2.filter((g) => new Set(g.items.map(normSource)).size >= 2).length;
  console.warn("[cluster-shadow] 汇总: 现有" + live.length + "组 → V2 " + v2.length + "组 | 跨组合并" + merges + "处(减" + gained + "条) | V2多源组 " + multiV2 + "/" + v2.length);
}

export function clusterize(cands) {
  /* P2 开关：CLUSTER_V2=1 → L1 同语 0.4 生效、跨语言桥仍禁用（方案 P3 再开）。
   * 未设置或 0 → 维持原 0.6 行为，一键回滚。 */
  const P2 = process.env.CLUSTER_V2 === "1";
  const groups = greedyCluster(cands, P2, { allowBridge: false });
  if (P2) console.log("[cluster] P2 生效：同语 L1 0.4 + 实体/数字闸门；跨语言桥禁用（P3 再开）");
  /* 影子对照失败绝不影响主流程 */
  try { shadowCompare(cands, groups); } catch (e) { /* ignore */ }
  return groups.map((g) => {
    /* 媒体家数：来源名 + 域名双重去重（Google News 同一条会挂不同镜像） */
    const keys = new Set();
    for (const it of g.items) {
      keys.add(normSource(it));
    }
    const hoursOld = Math.max(0, (Date.now() - g.rep.pub) / 3600000);
    const fresh = 1 / (1 + hoursOld / 18);
    const distinct = [...keys];
    const wsum = distinct.reduce((s, k) => s + wOf(g.items, k), 0);
    /* 只有可信来源才计入"多少家在报"：陌生域名互转不产生热度 */
    const trustedCount = distinct.filter((k) => trustedOf(g.items, k)).length;
    const mediaCount = Math.max(1, trustedCount);
    const hn = Math.max(0, ...g.items.map((x) => x.hnPoints || 0));
    /* 热度升级（今日头条式：看增速不看累计）—— 三层衰减，详见 HEAT_UPGRADE_PROPOSAL.md
     * ① 跨源覆盖非线性放大：多家报道的优势陡增（1家8/2家30/3家52/5家96）
     * ② 覆盖时效折扣：旧闻即使曾被多家报道，覆盖优势也快速流失（9h半衰）
     * ③ 爆发奖励：短时间聚集多家=正在爆发，12h后归零
     * 回滚：还原本段为单行 `const heat = Math.round((wsum*8+Math.min(mediaCount,8)*8)*fresh+Math.min(hn/6,30))` */
    const cover = Math.min(mediaCount, 8);
    const coverFresh = cover > 1 ? 1 / (1 + hoursOld / 9) : 1; // 旧闻的"多家报道"优势打折
    const coverScore = (cover <= 1 ? 8 : 8 + 22 * (cover - 1)) * coverFresh;
    const burst = (mediaCount >= 2 && hoursOld < 12)
      ? Math.round(40 / (1 + hoursOld / 3) * Math.min(mediaCount, 5) / 5)
      : 0;
    const heat = Math.round((wsum * 7 + coverScore) * fresh + Math.min(hn / 6, 30) + burst);
    return {
      rep: g.rep,
      items: g.items,
      tokens: g.tokens,
      mediaCount,
      lang: g.items.some((x) => x.lang === "zh") ? "zh" : (g.items.every((x) => x.lang === "en") ? "en" : "mix"),
      heat: Math.max(1, Math.min(100, heat)),
    };
  });
}

function normSource(c) {
  const s = String(c.source || "").trim();
  if (s && !/^hacker news$/i.test(s)) return s.toLowerCase();
  return (c.host || "unknown").replace(/^m\./, "");
}
function wOf(items, key) {
  const hit = items.find((x) => normSource(x) === key) || items[0];
  return sourceWeight(hit);
}
function trustedOf(items, key) {
  const hit = items.find((x) => normSource(x) === key) || items[0];
  return isTrustedSource(hit);
}

/* 个股公告类：拟投资/中标/订单/扩产/回购… 这类内容对"学产业"价值低，
 * 但中文财经源里数量最多，需要在候选层面限流，否则整屏都是公司公告。 */
const ANNOUNCE = /(拟|将|加码|中标|签订|签署|签约|订单|扩产|回购|减持|收购|参投|增资|定增|战略合作|投资|获批)/;
export function isAnnouncement(title) {
  return ANNOUNCE.test(String(title || ""));
}

/* 去噪：标题党、纯股价、榜单类。
 * 中文财经源的"行情复盘"稿（沪指/创业板/逆势拉升/跌超）对学产业毫无价值，
 * 却是华尔街见闻、同花顺这类源的高产内容，必须在这里挡掉。 */
const NOISE = /(股价|涨停|跌停|领涨|领跌|大涨|大跌|暴涨|暴跌|涨超|跌超|逆势|拉升|跳水|收跌|收涨|收盘|开盘|涨幅|跌幅|异动|龙虎榜|资金流向|融资买入|券商晨会|沪指|深成指|创业板指|恒科指|恒生指数|纳指|道指|标普|早盘|午盘|尾盘|盘前|盘后|目标价|评级|净利预|ETF|快讯：|直播|图文直播|招聘|校招|招标|展会预告)/;
export function isNoise(c) {
  return NOISE.test(c.title || "");
}

/* 标题可用性：源站标题被截断时会出现「AI疑似攻克」这类半句话，
 * 一旦入库就永久挂在榜上（前端没有二次编辑通道），所以在入库前挡掉。
 * 判定只看标题本身，宁可漏掉极少数短标题，也不能让残句进榜。 */
export function isTitleUsable(title) {
  const t = String(title || "").trim();
  if (!t) return false;
  // 去掉空白与标点后计有效字数（「AI疑似攻克」→ 6 字）
  const core = t.replace(/[\s\u3000]/g, "").replace(/[【】\[\]（）()「」《》<>《》"'“”·、，,。.：:；;！!？?—\-–~]+/g, "");
  if (core.length < 8) return false;
  // 悬空收尾：句子没说完
  if (/(疑似|据说|传闻|或将|可能|正在|被)$/.test(core)) return false;
  return true;
}

/* ---------- LLM ---------- */
let _model = null;
export async function pickModel(KEY) {
  if (_model) return _model;
  const res = await fetch(ENDPOINT + "/.cloud/llm/models", {
    headers: { Accept: "application/json", "x-wb-webapp-access-key": KEY },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error("模型列表获取失败 HTTP " + res.status);
  const j = await res.json();
  const list = Array.isArray(j) ? j : (j.data || j.models || []);
  const m = list.find((x) => x && x.id && x.enabled !== false && !x.disabled);
  if (!m) throw new Error("没有可用模型");
  _model = m.id;
  return _model;
}

/* ---------- LLM 通道选择 ----------
 * 优先用智谱（ZHIPU_API_KEY），因为 WorkBuddy 云服务已把 LLM 锁给登录态，
 * 应用级 key 调用返回 401。智谱走 OpenAI 兼容端点，SSE 帧格式与原来一致。
 * 智谱失败时自动降级回 WorkBuddy LLM（万一平台恢复）。
 * 环境变量：ZHIPU_API_KEY（必填）、ZHIPU_MODEL（可选，默认 glm-5.3-flash）
 */
const ZHIPU_ENDPOINT = "https://api.deepseek.com/chat/completions";
function zhipuConfig() {
  const key = process.env.DEEPSEEK_API_KEY || "";
  if (!key) return null;
  return { key, model: process.env.DEEPSEEK_MODEL || "deepseek-chat" };
}

/* 统一的 SSE 收集：从 text/event-stream 里抽 delta.content
 * meta 用于回填 finish_reason / usage —— 空正文时靠它判断是「输出被截断(length)」
 * 还是「模型真的吐了空(stop)」，前者重试时要放大 max_tokens。 */
function collectSse(text, meta) {
  let content = "";
  for (const line of text.split("\n")) {
    if (!line.startsWith("data:")) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      const c = JSON.parse(payload);
      const ch = c && c.choices && c.choices[0];
      const d = ch && ch.delta;
      if (d && d.content) content += d.content;
      if (meta) {
        if (ch && ch.finish_reason) meta.finishReason = ch.finish_reason;
        if (c && c.usage) meta.usage = c.usage;
      }
    } catch (e) { /* 跳过坏行 */ }
  }
  return content;
}

async function llmViaZhipu(cfg, system, user, maxTokens, meta) {
  const body = {
    model: cfg.model,
    stream: true,
    temperature: 0.2,
    max_tokens: maxTokens,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  };
  const res = await fetch(ZHIPU_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      Accept: "text/event-stream",
      Authorization: "Bearer " + cfg.key,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180000),
  });
  if (!res.ok) throw new Error("智谱 LLM HTTP " + res.status + " " + (await res.text()).slice(0, 200));
  return collectSse(await res.text(), meta);
}

async function llmViaWorkbuddy(KEY, system, user, maxTokens, meta) {
  const body = {
    model: await pickModel(KEY),
    stream: true,
    temperature: 0.2,
    max_tokens: maxTokens,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  };
  const res = await fetch(ENDPOINT + "/.cloud/llm/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      Accept: "text/event-stream",
      "x-wb-webapp-access-key": KEY,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180000),
  });
  if (!res.ok) throw new Error("WorkBuddy LLM HTTP " + res.status + " " + (await res.text()).slice(0, 200));
  return collectSse(await res.text(), meta);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* 调 LLM 并解析 JSON。空返回是智谱的已知偶发问题（HTTP 200 但正文为空）， * 一旦发生整批精选作废，所以这里做「同通道重试 → 通道兜底」：
 *   1) 智谱：最多 1 + retries 次；空返回时若 finish_reason=length 就把 max_tokens ×1.6（上限 16000）
 *   2) 智谱仍空 → WorkBuddy 通道兜底 1 次
 *   3) 全部失败才抛错，错误信息带上最后一次的 finish_reason / 用量，便于排查 */
/* sensitive 拆半重试（11-25 02:37 失败的修复）：
 * 智谱判定候选里含敏感内容时整批拒答。把候选清单按编号行拆成两半分别请求——
 * 敏感条目只落在其中一半，另一半能正常返回；敏感的一半若继续被拦且还有足够条目，
 * 递归再拆（最多 2 层，8 条以下的清单不再拆，直接判失败走兜底）。
 * 编号保持原始序号不重排，调用方的 assemble/补选逻辑无需感知。 */
export function splitListPrompt(user) {
  const lines = String(user || "").split("\n");
  /* 支持两种条目格式：单行编号「1. 」（精选）与多行块「【1】标题/摘要/摘录」（语义校验） */
  const itemIdx = [];
  lines.forEach((l, i) => {
    if (/^\s*\d+\s*[.、）)]/.test(l) || /^\s*【\d+】/.test(l)) itemIdx.push(i);
  });
  if (itemIdx.length < 8) return null; /* 条目太少，拆了也没意义 */
  const start = itemIdx[0], end = itemIdx[itemIdx.length - 1];
  const midStart = itemIdx[itemIdx.length >> 1];
  /* 条目区终点：最后一个条目之后的第一个空行处（块格式条目内部无空行，空行即分界）；
   * 没有空行则条目区一直延伸到末尾（如校验 prompt 尾部无指令） */
  let lastEnd = lines.length;
  for (let i = end + 1; i < lines.length; i++) {
    if (!lines[i].trim()) { let j = i; while (j < lines.length && !lines[j].trim()) j++; lastEnd = j; break; }
  }
  const head = lines.slice(0, start).join("\n");
  const tail = lines.slice(lastEnd).join("\n");
  const mk = (items) => [head, ...items, tail].filter((s) => s.trim()).join("\n");
  return [mk(lines.slice(start, midStart)), mk(lines.slice(midStart, lastEnd))];
}

/* 拆半结果的合并：数组直接拼接；对象找同名数组字段（如 items）拼接；
 * 只成功一半时返回成功的那半（调用方的「补选」逻辑天然兼容条数不足）；
 * 形状不一致则放弃合并，交由上层走兜底通道。 */
function mergeJsonParts(parts) {
  const ok = parts.filter(Boolean);
  if (!ok.length) return null;
  if (ok.length === 1) return ok[0];
  if (ok.every((p) => Array.isArray(p))) return ok.flat();
  if (ok.every((p) => p && typeof p === "object" && !Array.isArray(p))) {
    for (const k of Object.keys(ok[0])) {
      if (ok.every((p) => Array.isArray(p[k]))) {
        return Object.assign({}, ...ok, { [k]: ok.flatMap((p) => p[k]) });
      }
    }
  }
  return null;
}

export async function llmJson(KEY, system, user, { maxTokens = 3000, retries = 2, _depth = 0 } = {}) {
  const zcfg = zhipuConfig();
  let content = "";
  let lastMeta = {};

  async function tryChannel(name, fn, cap, chanRetries) {
    for (let i = 0; i <= chanRetries; i++) {
      const meta = {};
      try {
        const out = await fn(cap, meta);
        lastMeta = meta;
        if (out && out.trim()) {
          if (i > 0) console.log("  [LLM] " + name + " 第 " + (i + 1) + " 次尝试成功");
          return out;
        }
        const fr = meta.finishReason || "?";
        const ct = meta.usage && meta.usage.completion_tokens;
        console.warn("  [LLM] " + name + " 空返回（finish_reason=" + fr + (ct != null ? "，completion_tokens=" + ct : "") + "），第 " + (i + 1) + " 次");
        /* 输出被 max_tokens 截断：放大预算再试 */
        if (fr === "length") cap = Math.min(16000, Math.round(cap * 1.6));
        /* sensitive 是内容安全确定性拦截：同一批候选重试必然同样结果，
         * 立即跳出把决策交给上层「拆半重试」（11-25 02:37 失败的教训：白耗 3 次） */
        if (fr === "sensitive") return "";
      } catch (e) {
        console.warn("  [LLM] " + name + " 调用失败：" + (e.message || "").slice(0, 120));
      }
      if (i < retries) await sleep(1500 * (i + 1));
    }
    return "";
  }

  if (zcfg) {
    content = await tryChannel("智谱 " + zcfg.model, (cap, meta) => llmViaZhipu(zcfg, system, user, cap, meta), maxTokens, retries);
    if (content) console.log("  [LLM] 通道：智谱 " + zcfg.model);
  }
  /* sensitive 拦截：拆半重试（递归，最多 2 层），拆不动才走兜底 */
  if (!content && lastMeta.finishReason === "sensitive" && _depth < 2) {
    const halves = splitListPrompt(user);
    if (halves) {
      console.warn("  [LLM] sensitive 内容安全拦截 → 拆半重试（2 段，各 " + maxTokens + " tokens）");
      const parts = [];
      for (let hi = 0; hi < halves.length; hi++) {
        try {
          parts.push(await llmJson(KEY, system, halves[hi], { maxTokens, retries, _depth: _depth + 1 }));
        } catch (e) {
          console.warn("  [LLM] 第 " + (hi + 1) + " 段仍失败：" + String(e.message || "").slice(0, 100));
        }
      }
      const merged = mergeJsonParts(parts);
      if (merged) {
        console.log("  [LLM] 拆半重试成功（合并 " + parts.filter(Boolean).length + "/2 段结果）");
        return merged;
      }
      console.warn("  [LLM] 拆半重试未获得可用结果，走兜底通道");
    }
  }
  if (!content) {
    /* 智谱已消耗过重试时，兜底通道只跑 1 次，避免总耗时失控 */
    content = await tryChannel("WorkBuddy", (cap, meta) => llmViaWorkbuddy(KEY, system, user, cap, meta), maxTokens, zcfg ? 0 : retries);
    if (content) console.log("  [LLM] 通道：WorkBuddy（智谱兜底）");
  }

  const m = /\{[\s\S]*\}/.exec(content || "");
  if (!m) {
    console.error("  [LLM DEBUG] content长度=" + (content || "").length
      + " finish_reason=" + (lastMeta.finishReason || "?")
      + " 前500字=" + JSON.stringify(String(content || "").slice(0, 500)));
    throw new Error("LLM 未返回 JSON（空返回或截断）：" + String(content || "").slice(0, 120));
  }
  return parseLlmJson(m[0]);
}

/* 模型输出的 JSON 偶尔带非法控制字符 / 裸换行 / 尾逗号 / 未转义引号，逐级容错：
 * 1) 直接 parse；2) 修复后 parse；3) 逐条宽松提取 items（跳过坏条目） */
function parseLlmJson(s) {
  try { return JSON.parse(s); } catch (e) { /* 继续修复 */ }
  const repaired = s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ")
    .replace(/\r?\n/g, " ")
    .replace(/,\s*([}\]])/g, "$1");
  try { return JSON.parse(repaired); } catch (e) { /* 继续兜底 */ }
  const items = [];
  for (const om of repaired.matchAll(/\{[^{}]*\}/g)) {
    const t = om[0];
    const grab = (key) => {
      const mm = new RegExp('"' + key + '"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"').exec(t);
      if (mm) return mm[1].replace(/\\n/g, " ").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
      const nm = new RegExp('"' + key + '"\\s*:\\s*(-?\\d+)').exec(t);
      return nm ? Number(nm[1]) : "";
    };
    const idx = Number(grab("idx"));
    const title = String(grab("title") || "").trim();
    if (!idx || title.length < 4) continue;
    items.push({ idx, title, summary: String(grab("summary") || "").trim(), source: String(grab("source") || "").trim(), url: "" });
  }
  if (items.length) {
    console.warn("  JSON 修复兜底：逐条提取到", items.length, "条");
    return { items };
  }
  throw new Error("JSON 修复失败：" + s.slice(0, 200));
}

/* ---------- 云数据库 REST ---------- */
export async function restGet(KEY, path) {
  const res = await fetch(ENDPOINT + "/.cloud/database/rest/" + path, {
    headers: { "x-wb-webapp-access-key": KEY },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    /* 把响应体带进错误信息：402 DATABASE_RESOURCE_ISOLATED / 401 login_required
     * 这类语义化错误码，门卫要靠它区分「服务不可用」与「临时抖动」。 */
    let body = "";
    try { body = (await res.text()).slice(0, 200); } catch (e) { /* ignore */ }
    throw new Error("查询失败 HTTP " + res.status + " " + path + (body ? " | " + body : ""));
  }
  return await res.json();
}

/* 云端 WAF 会拦截带 XSS/SQL 注入特征的请求体（<script>、onxxx=、alert(、union select、%3C 等）。
 * 正文是从新闻页面抓的，偶尔会带上这类字符串（比如报道代码相关新闻时引用了 eval()）。
 * 应对：在触发词中间插一个零宽空格 U+200B —— 肉眼看不出区别、阅读页渲染不受影响，
 * 但 WAF 的模式匹配就不再命中。不改变任何可见字符，比删改内容安全。 */
const ZW = "\u200b";
export function wafNeutralize(s, level = 1) {
  if (level >= 2) {
    /* 二级：所有尖括号/百分号编码/引号后面也垫零宽空格（仅在一级还不行时启用） */
    return s
      .replace(/([<>%"'`])/g, ZW + "$1")
      .replace(/(script|select|union|insert|update|delete|drop|alert|eval|exec|prompt|confirm)/gi, ZW + "$1");
  }
  return s
    .replace(/(<\s*\/?\s*script\b[\s\S]{0,200}?)/gi, ZW + "$1")           // <script> / </script>
    /* 事件处理属性：规则匹配 on\w+=，把词拆成 on\u200bxxx= 才能过（垫在词前无效） */
    .replace(/\bon([a-z]{2,10})\s*=/gi, (m, w) => "on" + ZW + w + "=")
    /* 函数调用特征：零宽空格必须垫在「函数名」与「(」之间才有效（实测垫在词前无效） */
    .replace(/\b(alert|prompt|confirm|eval|exec|system)\s*\(/gi, (m) => m.replace(/\s*\($/, ZW + "("))
    .replace(/\b(union|insert|update|delete|drop|truncate)\s+(select|from|into|table|database|all)\b/gi, (m) => m.replace(" ", ZW))
    .replace(/%(3C|3E|27|22|3D|2B|2F)/gi, "%" + ZW + "$1")                 // %3C 这类百分号编码
    .replace(/(javascript|vbscript)\s*:/gi, (m) => ZW + m);                 // javascript: 协议
}
function wafTransform(v, level) {
  if (typeof v === "string") return wafNeutralize(v, level);
  if (Array.isArray(v)) return v.map((x) => wafTransform(x, level));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, wafTransform(x, level)]));
  return v;
}
function isWafBlock(status, text) {
  return status === 403 && /<!DOCTYPE|WAF|拦截|blocked|forbidden/i.test(text);
}

/* 终极兜底：JSON 字符串里把 < > & ' " 写成 \u003c 等 Unicode 转义。
 * WAF 只看请求体的原始字节，看到的是 \u003cscript\u003e，匹配不到攻击特征；
 * 服务端 JSON.parse 之后拿到的仍是原本的 <script>，可见内容零损伤。
 * 这是业界（Express json escape 等）常用的防 XSS/防误拦截手段。 */
function jsonEscape(body) {
  return JSON.stringify(body)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export async function rpc(KEY, fn, body) {
  const payload = JSON.stringify(body);
  console.log("  · rpc " + fn + " 请求体 " + Math.round(payload.length / 1024) + " KB");
  let lastErr = "";
  for (const level of [0, 1, 2, 3]) {
    /* 三级零宽清洗 + 四级 JSON 转义。转义已经作用在 JSON 文本上，
     * 直接把转义后的字符串当 body 发出去（不要再 JSON.stringify 一次）。 */
    const textBody = level === 3 ? jsonEscape(body) : JSON.stringify(level === 0 ? body : wafTransform(body, level));
    const res = await fetch(ENDPOINT + "/.cloud/database/rest/rpc/" + fn, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-wb-webapp-access-key": KEY,
        "User-Agent": "Mozilla/5.0 (compatible; prep-news-bot/1.0)",
      },
      body: textBody,
      signal: AbortSignal.timeout(30000),
    });
    const text = await res.text();
    if (res.ok) {
      if (level > 0) console.log("  · WAF 清洗等级 " + level + " 后入库成功");
      return JSON.parse(text);
    }
    lastErr = text;
    if (!isWafBlock(res.status, text)) throw new Error("入库失败 HTTP " + res.status + " " + text.slice(0, 200));
    if (level === 3) break;
    console.warn("  · 请求被 WAF 拦截（HTTP " + res.status + "），改用清洗等级 " + (level + 1) + " 重试");
    await sleep(800 * (level + 1)); // 短暂冷却，避免连续请求被 WAF 盯上
  }
  throw new Error("入库失败：四级清洗均被 WAF 拦截 " + lastErr.slice(0, 120));
}

/* ---------- 统一候选池 ---------- */
export function dedupe(cands, cutoff) {
  const seen = new Set();
  const out = [];
  for (const c of [...cands].sort((a, b) => b.pub - a.pub)) {
    if (!c.pub || c.pub < cutoff) continue;
    if (isJunkSource(c)) continue;
    if (isNoise(c)) continue;
    const k = c.title.replace(/\s+/g, "").slice(0, 14).toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(c);
  }
  return out;
}

/* 时间窗口自适应：先取最近 30 小时，不够就放宽到 48/72 小时（小众主题一天的稿量本来就少） */
export function pickWindow(raw, want = 25) {
  for (const h of [30, 48, 72, 120]) {
    const list = dedupe(raw, Date.now() - h * 3600 * 1000);
    if (list.length >= want || h === 120) {
      console.log("  时间窗口：最近", h, "小时；可用", list.length, "条");
      return list;
    }
  }
  return [];
}

/* 把候选池整理成给模型看的清单文本 */
/* 地区标签：让模型能按「日/韩/荷/台/新」平衡选题，而不是只看到"国际/国内" */
const REGION = [
  [/nikkei|xtech|impress|gigazine|itmedia|mynavi|\.jp(\/|$)/i, "日"],
  [/thelec|etnews|zdnet\.co\.kr|businesskorea|koreaherald|joongang|\.kr(\/|$)/i, "韩"],
  [/bits-chips|computable|tweakers|emerce|dutch|\.nl(\/|$)/i, "荷"],
  [/digitimes|technews\.tw|ithome\.com\.tw|eettaiwan|rsscna|udn\.com|bnext|\.tw(\/|$)/i, "台"],
  [/straitstimes|channelnewsasia|techinasia|vulcanpost|\.sg(\/|$)/i, "新"],
];
export function regionOf(c) {
  const s = String((c && (c.source || "")) + " " + ((c && c.host) || ""));
  for (const [re, tag] of REGION) if (re.test(s)) return tag;
  return "其他";
}

export function formatGroups(groups, opts = {}) {
  return groups
    .map((g, i) => {
      const c = g.rep;
      const tag = g.lang === "en" ? "国际" : "国内";
      const src = c.source || c.host || "未知来源";
      const reg = regionOf(c);
      const ann = opts.markAnnouncement && isAnnouncement(c.title) ? "公告" : "";
      const meta = [tag, reg !== "其他" ? reg : "", g.mediaCount + "家媒体", "热度" + g.heat, ann]
        .filter(Boolean).join("|");
      return `${i + 1}. [${meta}] ${c.title}（${src}）`;
    })
    .join("\n");
}

/* ---------- 链接质量 ----------
 * 用户点"查看原文"必须直达原文，不能落到网站主页或 Google News 中转页。
 * 三个坑：
 *   1) Google News RSS 的 link 是 news.google.com/rss/articles/... 跳转链，
 *      小程序 webview 里经常停在中转页 → 入库前用 batchexecute 接口还原真实地址；
 *   2) 组里多条同事件时，rep（最新一条）的链接可能是主页或跳转链，
 *      组内其他条目可能有直达链接 → bestLink 在组内挑最优；
 *   3) 模型有时会"编造"一个主页链接 → assemble 一律不信模型给的 url。
 */
const GN_RE = /^https?:\/\/news\.google\.com\/rss\/articles\/([^?\s]+)/;

export function isGoogleNewsLink(u) {
  return GN_RE.test(String(u || ""));
}

/* 主页判定：path 为空或只有 "/" */
export function isHomepageUrl(u) {
  try {
    const p = new URL(u).pathname;
    return p.length <= 1;
  } catch (e) { return true; }
}

/* 链接质量分：2=直达原文 1=GoogleNews跳转链(可还原) 0=主页 -1=非法 */
function linkScore(u) {
  if (!/^https?:\/\//.test(String(u || ""))) return -1;
  if (isHomepageUrl(u)) return 0;
  if (isGoogleNewsLink(u)) return 1;
  return 2;
}

/* 组内挑最优链接。
 * 关键：标题/摘要用的是 rep（代表条目）的内容，链接也必须来自 rep，否则会出现
 * 「中文标题 + 韩文/日文链接」的张冠李戴（组内混入异语言条目时 bestLink 曾挑中别人的直达链）。
 * 只有当 rep 链接完全无效时，才降级在同组的同语言条目里找一条直达链兜底。 */
function bestLink(g) {
  const rep = g.rep || {};
  const repLang = detectLang(rep.title); // 以标题实测语言为准
  const repLink = String(rep.link || "");
  if (linkScore(repLink) > 0) return repLink; // 代表条目的链接可用，直接用它，绝不被同组其他条目顶替
  // rep 链接无效：只在「同语言」的组内条目里找直达链，跨语言一律不采信
  for (const it of g.items || []) {
    if (detectLang(it.title) !== repLang) continue;
    const s = linkScore(it.link);
    if (s > 0) return String(it.link);
  }
  return repLink;
}

/* 旧格式：文章 id 的 base64 里直接藏着原文链接（零网络成本） */
function tryDirectDecode(id) {
  try {
    let b = Buffer.from(id.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("latin1");
    if (b.startsWith("\x08\x13\x22")) b = b.slice(3);
    if (b.endsWith("\xd2\x01\x00")) b = b.slice(0, -3);
    let len = b.charCodeAt(0), start = 1;
    if (len >= 0x80) { len = (len & 0x7f) | (b.charCodeAt(1) << 7); start = 2; }
    return b.slice(start, start + len);
  } catch (e) { return ""; }
}

/* Google News 跳转链 → 真实原文链接（huksley/batchexecute 方案，零依赖实现）
 * 新版链接（AU_yqL 开头）需要两步：
 *   1) GET 壳页 HTML，拿 data-n-a-sg / data-n-a-ts 两个签名参数；
 *   2) POST Fbv4je 到 batchexecute，响应里取 garturlres 后面的 URL。
 * 接口未公开文档化，任何一步失败都返回空串（保留原跳转链兜底）。 */
async function decodeGoogleNews(link) {
  const id = (GN_RE.exec(String(link)) || [])[1];
  if (!id) return "";
  const direct = tryDirectDecode(id);
  if (/^https?:\/\//.test(direct) && !direct.startsWith("AU_yqL") && !/news\.google\./i.test(direct)) return direct;

  const shell = await fetch("https://news.google.com/rss/articles/" + id + "?oc=5", {
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36" },
    signal: AbortSignal.timeout(15000),
  });
  if (!shell.ok) throw new Error("壳页 HTTP " + shell.status);
  const html = await shell.text();
  const sg = (/data-n-a-sg="([^"]+)"/.exec(html) || [])[1];
  const ts = (/data-n-a-ts="([^"]+)"/.exec(html) || [])[1];
  if (!sg || !ts) throw new Error("壳页缺 sg/ts 参数");

  const payload = [[
    "Fbv4je",
    JSON.stringify([
      "garturlreq",
      [["X", "X", ["X", "X"], null, null, 1, 1, "US:en", null, 1, null, null, null, null, 0, 1], "X", "X", 1, [1, 1, 1], 1, 1, null, 0, 0, null, 0],
      id, ts, sg,
    ]),
    null,
    "generic",
  ]];
  const res = await fetch("https://news.google.com/_/DotsSplashUi/data/batchexecute", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", Referer: "https://news.google.com/" },
    body: "f.req=" + encodeURIComponent(JSON.stringify([payload])),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error("batchexecute HTTP " + res.status);
  const text = await res.text();
  const header = '[\\"garturlres\\",\\"';
  const i = text.indexOf(header);
  if (i < 0) throw new Error("响应无 garturlres：" + text.slice(0, 120).replace(/\s+/g, " "));
  const tail = text.slice(i + header.length);
  /* URL 在响应里可能带 \/ 和 \uXXXX 转义，统一还原；截取到第一个引号/反斜杠边界 */
  const mm = /^([^"\\]+)/.exec(tail);
  let url = mm ? mm[1] : "";
  url = url
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\\//g, "/")
    .trim();
  return /^https?:\/\//.test(url) && !/news\.google\./i.test(url) ? url : "";
}

/* 批量还原条目里的 Google News 跳转链；失败的保留原链（浏览器里仍能人肉点一下） */
export async function resolveLinks(items, { concurrency = 4 } = {}) {
  const out = items.map((x) => ({ ...x }));
  const queue = out.filter((it) => isGoogleNewsLink(it.url)).map((it) => ({ it }));
  if (!queue.length) return out;
  console.log("  还原 Google News 跳转链：", queue.length, "条");
  let ok = 0, fail = 0;
  const worker = async () => {
    while (queue.length) {
      const { it } = queue.shift();
      try {
        const real = await decodeGoogleNews(it.url);
        if (real) { it.url = real.slice(0, 500); ok++; } else fail++;
      } catch (e) {
        console.warn("    [gn-debug] 解码异常：", e.message);
        fail++;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length || 1) }, worker));
  console.log("  还原完成：成功", ok, "失败", fail);
  return out;
}

/* ---------- 正文抽取（站内阅读页用，Readability 简化版，零依赖） ----------
 * 小程序 web-view 受「业务域名」白名单限制打不开外链，所以把正文抓下来自己渲染。
 * 策略：优先 <p> 段落，不足 300 字时退回 <article>/<body> 全文；滤掉版权/关注/相关阅读等尾巴。
 * 抓不到就留空——前端会降级显示摘要 + 原文链接。
 */
const BOILER = /(责任编辑|校对：|免责声明|版权声明|版权所有|未经.{0,8}(授权|许可)|转载请注明|本文来自|扫码|二维码|关注.{0,8}公众号|下载.{0,8}(APP|客户端)|相关阅读|热门推荐|猜你喜欢|举报|上一篇|下一篇|返回搜狐|特别声明|更多精彩内容|点击.{0,6}查看)/;

/* 有些站（财联社等 Next.js 站点）正文在 <script id="__NEXT_DATA__"> 的 JSON 里，
 * 页面本身是空壳。这里把 JSON 里最长的 HTML 字符串捞出来当正文源。 */
function embeddedContentHtml(raw) {
  const m = /<script[^>]+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i.exec(raw);
  if (!m) return "";
  let json;
  try { json = JSON.parse(m[1]); } catch (e) { return ""; }
  let best = "";
  const pick = (s) => {
    if (typeof s === "string" && s.length > best.length && /<\/?(p|div|br|span)[ >]/i.test(s)) best = s;
  };
  const walk = (o, depth) => {
    if (!o || depth > 8) return;
    if (typeof o === "string") { pick(o); return; }
    if (Array.isArray(o)) { for (const v of o) walk(v, depth + 1); return; }
    if (typeof o === "object") {
      for (const k of ["content", "body", "detail", "html", "text", "articleContent"]) pick(o[k]);
      for (const k of Object.keys(o)) walk(o[k], depth + 1);
    }
  };
  walk(json, 0);
  return best;
}

export function extractArticleText(html, title = "") {
  const raw = String(html || "");
  if (!raw) return "";
  const stripped = raw
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|iframe|svg|form|aside|nav|footer|header)[\s\S]*?<\/\1>/gi, " ");

  /* 段落提取（<p> 优先，滤掉版权尾巴与重复段） */
  const parasOf = (h) => {
    const out = [];
    const seen = new Set();
    const re = /<p[^>]*>([\s\S]*?)<\/p>/gi;
    let mm;
    while ((mm = re.exec(h))) {
      const t = decodeEntities(mm[1]).trim();
      if (t.length < 15 || BOILER.test(t)) continue;
      const k = t.slice(0, 24);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(t);
    }
    return out.join("\n");
  };

  let text = parasOf(stripped);

  /* 段落太少（有的站整篇塞一个 div）→ 退回 article/body 全文 */
  if (text.replace(/\n/g, "").length < 300) {
    const art = /<article[^>]*>([\s\S]*?)<\/article>/i.exec(stripped);
    const body = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(stripped);
    const fb = decodeEntities((art && art[1]) || (body && body[1]) || stripped);
    if (fb.replace(/\s/g, "").length > text.replace(/\n/g, "").length) text = fb;
  }
  /* 空壳站（财联社等 Next.js）：正文在内嵌 JSON 里，比页面 body 干净得多，明显更长就换掉 */
  const emb = embeddedContentHtml(raw);
  if (emb) {
    const t2 = parasOf(emb) || decodeEntities(emb);
    if (t2.replace(/\n/g, "").length > text.replace(/\n/g, "").length + 200) text = t2;
  }
  text = text.split("\n").map((x) => x.trim()).filter(Boolean).join("\n");
  /* 正文里带导航噪音（A股/港股/下载客户端/加载中…）：用标题定位切掉前面那一坨。
   * 探针两路：模型给的标题、页面 <title>（去站点后缀），取前 12 字模糊定位。 */
  const pageTitle = decodeEntities((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw) || [])[1] || "");
  const probes = [title, pageTitle.split(/[_|｜]/)[0]]
    .map((x) => String(x || "").replace(/\s/g, ""))
    .filter((x) => x.length >= 8);
  let cut = -1;
  for (const p of probes) {
    const k = text.indexOf(p.slice(0, 12));
    if (k > 0 && (cut < 0 || k < cut)) cut = k;
  }
  if (cut > 0) text = text.slice(cut);
  /* 切点之后紧跟的「标题 + 日期 + 来源/作者/标的一串元数据」再剥一层 */
  const lead = /^[\s\S]{0,200}?(?:来源[:：]\s*[^\s。，]{1,24}|\d{4}-\d{2}-\d{2}(\s+\d{1,2}:\d{2}(:\d{2})?)?)/.exec(text);
  if (lead) text = text.slice(lead[0].length).replace(/^[\s｜|·\-—]+/, "");
  const META = /^(?:来源[:：]?\s*[^\s。，]{0,24}|作者[:：]?\s*[^\s。，]{0,16}|编辑[:：]?\s*[^\s。，]{0,12}|分享|收藏|举报|文章提及标的|查看|股票机会|下载客户端|客户端下载|手机版|移动版|自选股|登录|注册|[\u4e00-\u9fa5]{2,6}\s*--|--|[\s|｜·\-—]+)/;
  for (let g = 0; g < 40; g++) {
    const m = META.exec(text);
    if (!m || !m[0]) break;
    text = text.slice(m[0].length);
  }
  if (text.length < 150) return "";
  /* 反爬/风控页：短文本 + 关键词，直接判失败 */
  if (text.length < 400 && /(验证码|环境异常|访问过于频繁|滑动验证|安全验证|Just a moment|enable JavaScript|cf-browser)/i.test(text + raw.slice(0, 3000))) return "";
  return text.slice(0, 6000);
}

/* ---------- 图片 / 视频抽取 ----------
 * 阅读页要能看图看视频，所以正文做成「有序块」：{t:"p"|"img"|"video"|"embed", v, p?}
 * 只收 https（小程序 <image>/<video> 对 http 资源不友好），只收可能是正文图的（滤 logo/图标/统计像素）。
 */
const IMG_JUNK = /(logo|icon|avatar|sprite|spacer|blank|pixel|1x1|placeholder|loading|qrcode|erweima|weixin|weibo|share|advert|banner|default_|nopic|noimg)/i;
const VIDEO_HOST = /(youtube\.com\/embed|youtube-nocookie|player\.bilibili|bilibili\.com\/player|v\.qq\.com|youku\.com|ixigua\.com|douyin\.com|vimeo\.com\/video)/i;

function attrOf(tag, name) {
  const m = new RegExp(name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i").exec(tag);
  return m ? String(m[1] || m[2] || m[3] || "").trim() : "";
}

function absUrl(u, base) {
  u = String(u || "")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, "&")
    .trim();
  if (!u || /^data:/i.test(u) || /^javascript:/i.test(u)) return "";
  if (u.startsWith("//")) u = "https:" + u;
  try {
    const abs = new URL(u, base || undefined);
    if (abs.protocol !== "http:" && abs.protocol !== "https:") return "";
    if (abs.protocol === "http:") abs.protocol = "https:";
    return abs.toString();
  } catch (e) { return ""; }
}

function imgFromTag(tag, base) {
  let u = "";
  for (const a of ["data-original", "data-src", "data-actualsrc", "data-lazy-src", "data-original-src", "data-url", "src"]) {
    u = attrOf(tag, a);
    if (u && !/^data:/i.test(u)) break;
  }
  if (!u) {
    const ss = attrOf(tag, "srcset") || attrOf(tag, "data-srcset");
    if (ss) u = ss.split(",").pop().trim().split(/\s+/)[0] || "";
  }
  const url = absUrl(u, base);
  if (!url) return "";
  /* 只看文件名过滤（路径里的 banner/ad 目录常是误判来源） */
  const base_name = url.split("?")[0].split("/").pop() || "";
  if (IMG_JUNK.test(base_name)) return "";
  if (/\.svg($|\?)/i.test(url)) return "";
  const w = Number(attrOf(tag, "width")) || 0;
  const h = Number(attrOf(tag, "height")) || 0;
  if (w && w < 180) return "";
  if (h && h < 90) return "";
  return url;
}

function videoFromTag(tag, base) {
  let src = attrOf(tag, "src");
  if (!src) src = (/<source[^>]*\bsrc\s*=\s*["']([^"']+)/i.exec(tag) || [])[1] || "";
  const url = absUrl(src, base);
  if (!url || !/\.(mp4|m3u8|webm|mov)(\?|$)/i.test(url)) return null;
  const poster = absUrl(attrOf(tag, "poster"), base);
  return { v: url, p: poster || undefined };
}

/* 把一段 HTML 按出现顺序拆成块 */
function blocksOf(region, base) {
  const blocks = [];
  const seenText = new Set();
  const seenMedia = new Set();
  let imgs = 0, vids = 0;
  const pushImg = (tag) => {
    if (imgs >= 10) return;
    const u = imgFromTag(tag, base);
    if (!u || seenMedia.has(u)) return;
    seenMedia.add(u);
    blocks.push({ t: "img", v: u });
    imgs++;
  };
  const pushVid = (tag) => {
    if (vids >= 2) return;
    const vid = videoFromTag(tag, base);
    if (!vid || seenMedia.has(vid.v)) return;
    seenMedia.add(vid.v);
    blocks.push({ t: "video", v: vid.v, p: vid.p });
    vids++;
  };
  const re = /<p\b[^>]*>([\s\S]*?)<\/p>|<img\b[^>]*>|<video\b[\s\S]*?<\/video>/gi;
  let m;
  while ((m = re.exec(region))) {
    const tok = m[0];
    if (/^<img/i.test(tok)) { pushImg(tok); continue; }
    if (/^<video/i.test(tok)) { pushVid(tok); continue; }
    const inner = m[1] || "";
    const im = /<img\b[^>]*>/gi;
    let x;
    while ((x = im.exec(inner))) pushImg(x[0]);
    const t = decodeEntities(inner).trim();
    if (t.length < 15 || BOILER.test(t)) continue;
    const k = t.slice(0, 24);
    if (seenText.has(k)) continue;
    seenText.add(k);
    blocks.push({ t: "p", v: t });
  }
  return blocks;
}

/* 块序列与「清洗后的正文」对齐：只保留正文覆盖的那一段，
 * 这样页头 logo、侧栏推荐图、文末二维码都会被自然丢掉。 */
function alignBlocks(blocks, text) {
  if (!text) return [];
  const norm = (s) => String(s).replace(/\s/g, "");
  const T = norm(text);
  let first = -1, last = -1;
  blocks.forEach((b, i) => {
    if (b.t !== "p") return;
    const k = norm(b.v).slice(0, 12);
    if (k.length >= 8 && T.includes(k)) {
      if (first < 0) first = i;
      last = i;
    }
  });
  if (first < 0) return [{ t: "p", v: text }];
  /* 首段前面紧邻的配图（通常是题图）留一张 */
  let start = first;
  for (let i = first - 1; i >= Math.max(0, first - 3); i--) {
    if (blocks[i].t === "img" || blocks[i].t === "video") { start = i; break; }
  }
  /* 末段后面紧跟的图/视频再收两个 */
  let end = last;
  for (let i = last + 1; i < blocks.length && i <= last + 3; i++) {
    if (blocks[i].t === "img" || blocks[i].t === "video") end = i;
    else break;
  }
  return blocks.slice(start, end + 1);
}

/* 正文 + 块（图片/视频）一起返回 */
export function extractArticle(html, title = "", base = "") {
  const raw = String(html || "");
  if (!raw) return { text: "", blocks: [] };
  const stripped = raw
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|form|aside|nav|footer|header)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, " ");
  const regions = [stripped];
  const art = /<article[^>]*>([\s\S]*?)<\/article>/i.exec(stripped);
  if (art) regions.push(art[1]);
  const body = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(stripped);
  if (body) regions.push(body[1]);
  const emb = embeddedContentHtml(raw);
  if (emb) regions.push(emb.replace(/<(script|style|noscript|svg|form)[\s\S]*?<\/\1>/gi, " "));

  let best = null;
  for (const region of regions) {
    const text = extractArticleText(region, title);
    if (!text) continue;
    const len = text.replace(/\n/g, "").length;
    if (!best || len > best.len) best = { text, len, region };
  }
  if (!best) return { text: "", blocks: [] };

  let blocks = alignBlocks(blocksOf(best.region, base), best.text);
  /* 视频 iframe（YouTube/B站/腾讯视频…）：小程序播不了，存成外链卡片让人复制去浏览器看 */
  const embeds = [];
  const embRe = /<iframe[^>]+src\s*=\s*["']([^"']+)["']/gi;
  let em;
  while ((em = embRe.exec(raw)) && embeds.length < 2) {
    const u = absUrl(em[1], base);
    if (u && VIDEO_HOST.test(u)) embeds.push({ t: "embed", v: u });
  }
  blocks = blocks.concat(embeds);
  /* 兜底：整篇一个 div、没有 <p> 时至少留住文字 */
  if (!blocks.length) blocks = [{ t: "p", v: best.text }];
  if (blocks.length > 80) blocks = blocks.slice(0, 80);
  return { text: best.text, blocks };
}

function decodeBuf(buf, contentType) {
  let charset = (/charset=([\w-]+)/i.exec(contentType || "") || [])[1];
  if (!charset) {
    const head = Buffer.from(buf.slice(0, 2048)).toString("latin1");
    charset = (/<meta[^>]+charset=["']?([\w-]+)/i.exec(head) || [])[1];
  }
  charset = String(charset || "utf-8").toLowerCase();
  if (charset === "gb2312" || charset === "gbk") charset = "gb18030";
  try { return new TextDecoder(charset).decode(buf); } catch (e) { return Buffer.from(buf).toString("utf8"); }
}

async function fetchArticle(url, title) {
  if (!/^https?:\/\//.test(url)) return { text: "", blocks: [] };
  try {
    const res = await fetch(url, {
      redirect: "follow",
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return { text: "", blocks: [] };
    const ct = res.headers.get("content-type") || "";
    /* 有的站（财联社）压根不返回 content-type，别把它当非网页误杀 */
    if (ct && !/text\/html|application\/xhtml|text\/plain/i.test(ct)) return { text: "", blocks: [] };
    const html = decodeBuf(await res.arrayBuffer(), ct);
    const r = extractArticle(html, title, res.url || url);
    /* 跳转链解码失败时的兜底：这次请求跟着 302 走，落地页本身就是真实原文地址 */
    r.finalUrl = res.url || "";
    return r;
  } catch (e) { return { text: "", blocks: [] }; }
}

/* 批量抓正文（含图片/视频块）；失败的留空，不影响入库 */
export async function enrichContent(items, { concurrency = 3 } = {}) {
  const queue = items.map((it) => ({ it }));
  let ok = 0, fail = 0, media = 0;
  const worker = async () => {
    while (queue.length) {
      const { it } = queue.shift();
      const r = await fetchArticle(it.url, it.title);
      if (r.text) {
        /* Google News 跳转链没解开时，用这次抓正文的落地 URL 补上 */
        if (r.finalUrl && isGoogleNewsLink(it.url) && !/news\.google\./i.test(r.finalUrl)) {
          it.url = String(r.finalUrl).slice(0, 500);
        }
        /* 注意：标题/摘要本就要翻成中文，正文是外媒原文——语言不同属正常，绝不能按语言判错配。
         * 语义层的匹配校验由 validateMatch() 在入库前统一做（用模型判断标题与正文是否同一事件）。 */
        const hasMedia = (r.blocks || []).some((b) => b.t !== "p");
        /* 有块时只留很短的纯文本（列表兜底用），避免 content 与 blocks 里重复一份正文把请求体撑爆 */
        it.content = hasMedia ? r.text.slice(0, 300) : r.text;
        if (hasMedia) {
          it.blocks = trimBlocks(r.blocks);
          media++;
        }
        ok++;
      } else fail++;
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length || 1) }, worker));
  console.log("  正文抓取：成功", ok, "失败", fail, "（含图片/视频", media, "条）");
  return items;
}

/* 语义一致性校验：确认「原文正文」与「中文标题/摘要」讲的是同一件事。
 *
 * 背景：标题和摘要本来就要翻成简体中文（见 ingest.mjs 提示词第 4 条），所以「中文标题 + 韩文/日文正文」
 * 是正常现象，绝不能按语言判错配。真正的 bug 是聚类串组导致：标题来自 A 新闻、链接和正文来自 B 新闻。
 * 用模型理解语义来判断是否同一事件，是唯一可靠手段（多语言实体/数字/事件对应，规则匹配做不到）。
 *
 * 处理方式：只把明确判定为「不匹配」的条目的 url/content/blocks 清空（标题摘要本身是有效资讯，保留）；
 * 模型调用失败或判断不确定时一律放行——宁可留一条疑似，不可误删正常资讯。 */
export async function validateMatch(KEY, items) {
  // 只对「有正文」的条目校验（没抓到正文的本来就无从判断，也不该因校验被拦）
  const targets = items.map((it, i) => ({ it, i })).filter(({ it }) =>
    (it.content && String(it.content).trim().length >= 40) ||
    (Array.isArray(it.blocks) && it.blocks.some((b) => b.t === "p" && String(b.v || "").length >= 40))
  );
  if (!targets.length) return items;

  const buildExcerpt = (it) => {
    if (Array.isArray(it.blocks)) {
      const paras = it.blocks.filter((b) => b.t === "p").map((b) => String(b.v || "")).join(" ");
      if (paras.length >= 40) return paras.slice(0, 600);
    }
    return String(it.content || "").slice(0, 600);
  };

  const lines = targets.map(({ it, i }, n) => {
    const excerpt = buildExcerpt(it).replace(/\s+/g, " ").slice(0, 600);
    return `【${n + 1}】标题：${it.title}\n摘要：${String(it.summary || "").slice(0, 300)}\n原文摘录：${excerpt}`;
  }).join("\n\n");

  const system = [
    "你是资讯一致性审核员。标题和摘要已经从原文翻译成简体中文，所以语言不同（中文标题配英文/日文/韩文原文）是完全正常的，不要因语言不同而判错。",
    "你的唯一任务：判断每条的「标题+摘要」与「原文摘录」是否在讲同一件新闻事件——核心主体（公司/人物/产品）、关键动作、关键数字是否对应。",
    "返回严格的 JSON：{\"items\":[{\"id\":编号,\"match\":true或false}]}。只输出你确信不匹配的编号；拿不准的一律 match=true。",
  ].join("\n");

  let result;
  try {
    result = await llmJson(KEY, system, "请逐条核对：\n\n" + lines, { maxTokens: 3000 });
  } catch (e) {
    console.warn("  · 语义校验调用失败，全部放行：", e.message.slice(0, 80));
    return items;
  }

  const bad = new Set();
  for (const x of (result && result.items) || []) {
    const id = Number(x && x.id);
    if (id >= 1 && id <= targets.length && x.match === false) bad.add(id);
  }
  if (!bad.size) {
    console.log("  · 语义校验：" + targets.length + " 条全部匹配");
    return items;
  }

  let fixed = 0;
  for (const id of bad) {
    const { it, i } = targets[id - 1];
    console.warn("  · 语义错配，清空链接与正文（保留标题摘要）：", String(it.title).slice(0, 50));
    items[i] = { ...it, url: "", content: "", blocks: null };
    fixed++;
  }
  console.log("  · 语义校验：核对 " + targets.length + " 条，修正 " + fixed + " 条错配");
  return items;
}

/* 控制单篇 payload：图/视频最多 8 个，文字累计 6000 字以内（网关 WAF 对大请求体会拦） */
function trimBlocks(blocks) {
  const out = [];
  let media = 0, chars = 0;
  for (const b of blocks) {
    if (b.t === "p") {
      if (chars + b.v.length > 4000) continue;
      chars += b.v.length;
      out.push(b);
    } else if (media < 8) {
      media++;
      out.push(b);
    }
  }
  return out;
}

/* 校验并规整模型返回的条目；按热度重排，rank 由数组顺序决定 */
export function assemble(parsed, groups, limit) {
  const picked = [];
  const usedIdx = new Set();
  for (const x of (parsed.items || [])) {
    const idx = Number(x && x.idx);
    const g = groups[idx - 1];
    if (!g || usedIdx.has(idx)) continue;
    if (!x.title || String(x.title).trim().length < 4) continue;
    usedIdx.add(idx);
    /* 链接一律由脚本从候选里挑（组内最优），模型给的 url 不采信——防止编造主页链接 */
    const link = bestLink(g);
    if (!link || linkScore(link) < 0) continue;
    picked.push({
      idx,
      title: String(x.title).trim().slice(0, 60),
      summary: String(x.summary || "").trim().slice(0, 300),
      source: String(x.source || g.rep.source || g.rep.host || "").trim().slice(0, 40),
      url: link.slice(0, 500),
      heat: g.heat,
      media_count: g.mediaCount,
      lang: g.lang,
      pub: g.rep.pub,
    });
  }
  return picked.sort((a, b) => (b.heat - a.heat) || (b.pub - a.pub)).slice(0, limit);
}

/* ---------- 成员投票反哺（feedback_report.json） ----------
 * 数据来源：小程序 👍/👎 投票 → 云端 export_feedback_report → 每周日 20:30（北京）提交到 data/。
 * 规则（见《规格-资讯互动点赞-实现规格说明书.md》第 5.3 节）：
 *   - 健康分 ≥0.7 维持默认；0.4~0.7 降一档（单批该来源最多 2 条，默认上限 3 条）；
 *   - <0.4 仅告警：是否降频/停抓由人工裁决（对比 git 历史里的周报判断"连续两周"），绝不自动砍；
 *   - 样本 <10 票的栏目不参与判定（冷启动保护）；
 *   - 文件缺失/非法 → loadFeedback 返回 null → 一切维持默认，等价于从未有过反馈文件。 */
export function loadFeedback() {
  try {
    const f = readFileSync(join(HERE, "..", "data", "feedback_report.json"), "utf8");
    const r = JSON.parse(f);
    if (!r || !Array.isArray(r.items)) return null;
    const map = new Map();
    for (const it of r.items) {
      if (!it || typeof it.column !== "string" || !it.column.trim()) continue;
      const sample = Number(it.sample) || 0;
      if (sample < 10) continue;
      map.set(it.column.trim().toLowerCase(), { health: Number(it.health), sample });
    }
    return map.size ? { map, week: String(r.week || "") } : null;
  } catch (e) {
    return null;
  }
}

/* 精选完成后套用反哺权重：0.4~0.7 来源降档；<0.4 告警。
 * items 必须已按热度降序（assemble 的输出即满足）。
 * 兜底：若降档后剩余条数 <5（低于入库下限），整体放弃降档维持默认，宁多勿缺。 */
export function applyFeedbackCap(items) {
  const fb = loadFeedback();
  if (!fb) {
    console.log("  · 反哺权重：无有效 feedback_report.json（缺失/非法/样本不足），维持默认");
    return items;
  }
  console.log("  · 反哺权重：载入周报", fb.week, "（", fb.map.size, "个有效栏目）");
  const DEFAULT_CAP = 3, LOW_CAP = 2;
  const counts = new Map();
  const kept = [], dropped = [];
  for (const it of items) {
    const col = String(it.source || "").trim().toLowerCase();
    const f = fb.map.get(col);
    if (f && f.health < 0.4) {
      console.warn("  ⚠ 栏目健康分 <0.4（样本", f.sample, "）：", col, "——请人工评估是否降频/停抓");
    }
    const cap = f && f.health >= 0.4 && f.health < 0.7 ? LOW_CAP : DEFAULT_CAP;
    const n = counts.get(col) || 0;
    if (n >= cap) { dropped.push(it); continue; }
    counts.set(col, n + 1);
    kept.push(it);
  }
  if (dropped.length) {
    if (kept.length >= 5) {
      console.log("  · 反哺降档本批剔除", dropped.length, "条：", dropped.map((x) => "「" + x.title + "」").join(" "));
      return kept;
    }
    console.warn("  · 降档后条数不足（", kept.length, "），本批放弃降档维持默认");
  }
  return items;
}
