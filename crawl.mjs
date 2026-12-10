/*
 * crawl.mjs —— 七个板块热点抓取与精选（零依赖，Node 20+）
 *
 * 借鉴 AIHOT 的热点方法，但不引入它的服务器架构：
 *   1) 公共源只抓一次，板块各自做定向检索（Google News / 东财 / 见闻）
 *   2) 事件聚类：同一件事的多家报道合并（复用 news-bot 的 clusterize）
 *   3) 热度 = 可信来源权重 × 独立家数 × 时间衰减 + 爆发奖励（脚本算，不让模型猜）
 *   4) 大模型只做「剔跑题 + 翻中文 + 写摘要」，用 DeepSeek
 *   5) 输出静态 JSON，网站直接读，不写云数据库
 *
 * 用法：
 *   node crawl.mjs            正常抓取并写 data/*.json
 *   node crawl.mjs --one=ai   只跑一个板块（调试用）
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadEnv, fetchFeed, fetchEastmoney, fetchHN, googleNews, fetchWallstreetcn, fetchBingNews,
  fetchEastmoneyFlash, fetchZhihuHot, fetchToutiaoHot, fetchWallstreetcnLive, fetchSinaRoll,
  clusterize, dedupe, pickWindow, formatGroups, assemble, llmJson,
  hitKeyword, isNoise, isTitleUsable, resolveLinks, regionOf,
} from "./lib/lib.mjs";
import { BOARDS, BOARD_MAP, SYS_AI, sysForBoard, OUT_SCHEMA } from "./boards.mjs";

loadEnv(); // 从 lib/.env.local 载入 DEEPSEEK_API_KEY 等环境变量

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = join(HERE, "data");
const HOURS = 30;
const PER_BOARD = Number(process.env.PER_BOARD || 10);

/* 公共站点源：所有板块共用，抓一次。filter 模式只保留命中关键词的条目。 */
const COMMON_SITES = [
  ["https://www.tmtpost.com/rss.xml", "钛媒体"],
  ["https://www.ifanr.com/feed", "爱范儿"],
  ["https://a.jiemian.com/index.php?m=article&a=rss", "界面新闻"],
  ["https://www.geekpark.net/rss", "极客公园"],
  ["https://www.qbitai.com/feed", "量子位"],
  ["https://www.ithome.com/rss/", "IT之家"],
  ["https://www.leiphone.com/feed", "雷锋网"],
  ["https://rss.sina.com.cn/tech/rollnews.xml", "新浪科技"],
  ["https://techcrunch.com/feed/", "TechCrunch"],
  ["https://www.theverge.com/rss/index.xml", "The Verge"],
  ["https://feeds.arstechnica.com/arstechnica/index", "Ars Technica"],
  ["https://www.tomshardware.com/feeds/all", "Tom's Hardware"],
  ["https://semiengineering.com/feed/", "SemiEngineering"],
  ["https://www.lightreading.com/rss.xml", "Light Reading"],
  ["https://www.eetimes.com/feed/", "EE Times"],
  /* 日本 */
  ["https://xtech.nikkei.com/rss/index.rdf", "Nikkei xTECH"],
  ["https://pc.watch.impress.co.jp/data/rss/1.0/pcw/feed.rdf", "PC Watch"],
  ["https://gigazine.net/news/rss_2.0/", "GIGAZINE"],
  /* 韩国 */
  ["https://www.thelec.kr/rss/allArticle.xml", "The Elec"],
  ["https://feeds.feedburner.com/zdkorea", "ZDNet Korea"],
  /* 荷兰 */
  ["https://bits-chips.nl/feed/", "Bits&Chips"],
  /* 中国台湾 */
  ["https://www.digitimes.com/rss/daily.xml", "Digitimes"],
  ["https://technews.tw/feed/", "科技新报"],
  ["https://www.ithome.com.tw/rss", "iThome"],
  ["https://www.eettaiwan.com/feed/", "EE Times Taiwan"],
  /* 新加坡 */
  ["https://www.techinasia.com/feed", "Tech in Asia"],
];

async function fetchCommon() {
  console.log("== 公共源（抓一次） ==");
  const out = [];
  const lists = await Promise.all(COMMON_SITES.map(([u, t]) => fetchFeed(u, t)));
  lists.forEach((list) => { for (const it of list) out.push({ ...it, fromCommon: true }); });

  const misc = await Promise.all([
    fetchHN(HOURS, "AI"), fetchHN(HOURS, "semiconductor"),
    fetchEastmoneyFlash(2), fetchZhihuHot(40), fetchToutiaoHot(),
    fetchWallstreetcnLive(30), fetchSinaRoll(2),
  ]);
  for (const list of misc) for (const it of list) out.push({ ...it, fromCommon: true });
  console.log("  公共候选", out.length, "条");
  return out;
}

/* 板块定向检索：Google News（中英）+ 东财 + 见闻 + Bing，只用该板块前几个关键词 */
async function fetchBoardSpecific(board) {
  const zh = board.zh.slice(0, 4);
  const en = board.en.slice(0, 3);
  const jobs = [];
  for (const k of zh) jobs.push([googleNews(k, "zh", 2), "GN·" + k]);
  if (en.length) {
    jobs.push([googleNews(en.map((k) => '"' + k + '"').join(" OR "), "en", 2), "GN·EN组合"]);
    for (const k of en.slice(0, 2)) jobs.push([googleNews('"' + k + '"', "en", 2), "GN·" + k]);
  }
  const out = [];
  const lists = await Promise.all(jobs.map(([u, t]) => fetchFeed(u, t)));
  lists.forEach((list) => { for (const it of list) out.push({ ...it, lang: /[\u4e00-\u9fa5]/.test(it.title) ? "zh" : "en" }); });

  const em = await Promise.all(zh.slice(0, 3).map((k) => fetchEastmoney(k, 40)));
  for (const list of em) for (const it of list) out.push({ ...it, lang: "zh" });

  const ws = await Promise.all(zh.slice(0, 2).map((k) => fetchWallstreetcn(k)));
  for (const list of ws) for (const it of list) out.push({ ...it, lang: "zh" });

  if (en.length) {
    const bing = await Promise.all(en.slice(0, 2).map((k) => fetchBingNews('"' + k + '"')));
    for (const list of bing) for (const it of list) out.push({ ...it, lang: "en" });
  }
  console.log("  " + board.name + " 定向候选", out.length, "条");
  return out;
}

/* 板块关键词过滤：公共源必须命中才进该板块 */
function boardFilter(items, board) {
  return items.filter((it) => {
    if (isNoise(it)) return false;
    return hitKeyword(it.title + " " + (it.desc || ""), board.zh, board.en);
  });
}

async function runBoard(board, common) {
  console.log("\n===== 板块：" + board.name + " =====");
  const specific = await fetchBoardSpecific(board);
  const raw = [
    ...boardFilter(common, board).map((it) => ({ ...it, fromCommon: true })),
    ...specific,
  ];
  const cands = pickWindow(dedupe(raw, Date.now() - HOURS * 3600 * 1000), 25);
  let groups = clusterize(cands).sort((a, b) => b.heat - a.heat).slice(0, 40);
  console.log("  候选", cands.length, "条 →", groups.length, "个事件");
  if (groups.length < 5) {
    console.warn("  ⚠ 事件不足（" + groups.length + "），本板块跳过，保留旧数据");
    return null;
  }

  const sys = (board.key === "ai" ? SYS_AI : sysForBoard(board)) + OUT_SCHEMA;
  const prompt = "候选：\n" + formatGroups(groups) + "\n\n请选 " + PER_BOARD + " 条：按热度与时效选最强，标题摘要用简体中文。";
  let items;
  try {
    items = assemble(await llmJson("", sys, prompt, { maxTokens: 6500 }), groups, PER_BOARD);
  } catch (e) {
    console.error("  ❌ 模型精选失败：" + e.message.slice(0, 120));
    return null;
  }
  /* 数量不足补选一次 */
  for (let round = 0; round < 2 && items.length < PER_BOARD; round++) {
    const used = new Set(items.map((x) => x.idx));
    const pool = groups.map((g, i) => ({ g, i })).filter((x) => !used.has(x.i + 1)).slice(0, 25);
    if (!pool.length) break;
    const sub = pool.map((x) => x.g);
    try {
      const more = assemble(
        await llmJson("", sys, "候选：\n" + formatGroups(sub) + "\n\n请再选 " + (PER_BOARD - items.length) + " 条，编号从清单里取。", { maxTokens: 3500 }),
        sub, PER_BOARD
      );
      for (const m of more) {
        const g = sub[m.idx - 1];
        const gi = groups.indexOf(g);
        if (gi < 0 || used.has(gi + 1)) continue;
        used.add(gi + 1);
        items.push({ ...m, idx: gi + 1, heat: g.heat, media_count: g.mediaCount, lang: g.lang, pub: g.rep.pub });
      }
      items = items.sort((a, b) => (b.heat - a.heat) || (b.pub - a.pub)).slice(0, PER_BOARD);
    } catch (e) { console.warn("  补选失败：" + e.message.slice(0, 80)); break; }
  }
  if (items.length < 4) { console.warn("  ⚠ 精选过少（" + items.length + "），跳过"); return null; }

  console.log("  == 链接还原 ==");
  items = await resolveLinks(items);
  items = items.filter((x) => isTitleUsable(x.title));
  items.forEach((x, i) =>
    console.log("  " + (i + 1) + ". [" + (x.lang === "zh" ? "国内" : "国际") + "·" + x.media_count + "家·热度" + x.heat + "] " + x.title)
  );
  return items.map((x, i) => ({
    rank: i + 1,
    title: x.title,
    summary: x.summary,
    source: x.source,
    url: x.url || "",
    heat: x.heat,
    mediaCount: x.media_count,
    lang: x.lang,
    pub: x.pub,
    region: regionOf(x),
  }));
}

(async () => {
  const onlyOne = process.argv.find((a) => a.startsWith("--one="));
  const targets = onlyOne ? BOARDS.filter((b) => b.key === onlyOne.slice(6)) : BOARDS;
  if (!targets.length) throw new Error("未知板块：" + onlyOne);

  const common = await fetchCommon();
  mkdirSync(DATA, { recursive: true });
  const index = { updatedAt: new Date().toISOString(), boards: [] };
  const allHot = [];

  for (const board of targets) {
    const items = await runBoard(board, common);
    if (!items) continue;
    const payload = { board: board.key, name: board.name, desc: board.desc, updatedAt: new Date().toISOString(), items };
    writeFileSync(join(DATA, board.key + ".json"), JSON.stringify(payload, null, 2));
    index.boards.push({ key: board.key, name: board.name, desc: board.desc, count: items.length });
    for (const it of items) allHot.push({ ...it, board: board.key, boardName: board.name });
  }

  /* 跨板块热榜：按热度排序，取前 30 */
  allHot.sort((a, b) => (b.heat - a.heat) || (b.pub - a.pub));
  writeFileSync(join(DATA, "hot.json"), JSON.stringify({
    updatedAt: new Date().toISOString(),
    items: allHot.slice(0, 30),
  }, null, 2));
  writeFileSync(join(DATA, "index.json"), JSON.stringify(index, null, 2));
  console.log("\n✅ 完成：", index.boards.length, "个板块，热榜", Math.min(allHot.length, 30), "条 →", DATA);
})().catch((e) => { console.error("❌", e); process.exit(1); });
