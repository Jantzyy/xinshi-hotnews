/*
 * snapshot-votes.mjs —— 把 Tallywire 上的投票数快照到仓库 data/votes.json
 *
 * 由 GitHub Actions 在每次抓取后运行。读取 data/*.json 里所有新闻的 ID，
 * 逐个从 Tallywire 拉取 Attention / Ignore 计数，汇总成一份 JSON：
 *   data/votes.json = { updatedAt, total:{attention, ignore}, items:[{id,title,board,a,i}] }
 * 数据落在我们自己的仓库里，长期保存、便于后续筛选"大多数成员感兴趣的题材"。
 *
 * 用法：node snapshot-votes.mjs
 */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = join(HERE, "data");
const API = "https://tallywire.cronpulse.workers.dev";
const NS = "xinshi-club-votes";

function newsId(item) {
  const key = item.url || item.title || "";
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

async function getCount(id, suffix) {
  try {
    const res = await fetch(API + "/get/" + NS + "/" + id + "." + suffix, { cache: "no-store" });
    if (!res.ok) return 0;
    const d = await res.json();
    return Number(d.value) || 0;
  } catch (e) { return 0; }
}

(async () => {
  const files = readdirSync(DATA).filter((f) => f.endsWith(".json") && f !== "index.json" && f !== "hot.json" && f !== "votes.json");
  const seen = new Set();
  const items = [];
  for (const f of files) {
    let data;
    try { data = JSON.parse(readFileSync(join(DATA, f), "utf8")); } catch (e) { continue; }
    for (const x of (data.items || [])) {
      const id = newsId(x);
      if (seen.has(id)) continue;
      seen.add(id);
      items.push({ id, title: x.title, board: data.key || f.replace(".json", ""), a: 0, i: 0 });
    }
  }
  console.log("新闻总数", items.length, "→ 拉取投票快照");

  /* 并发拉取，控制并发数避免触发限流 */
  const CONC = 8;
  for (let i = 0; i < items.length; i += CONC) {
    const batch = items.slice(i, i + CONC);
    await Promise.all(batch.map(async (it) => {
      it.a = await getCount(it.id, "a");
      it.i = await getCount(it.id, "i");
    }));
  }

  items.sort((a, b) => (b.a - b.i) - (a.a - a.i) || b.a - a.a);
  const total = {
    attention: items.reduce((s, x) => s + x.a, 0),
    ignore: items.reduce((s, x) => s + x.i, 0),
  };
  const payload = { updatedAt: new Date().toISOString(), total, items };
  writeFileSync(join(DATA, "votes.json"), JSON.stringify(payload, null, 2));
  console.log("✅ 快照完成：Attention", total.attention, "/ Ignore", total.ignore, "→ data/votes.json");
})().catch((e) => { console.error("❌", e); process.exit(1); });
