/* common.js —— 新闻 ID 计算与跨板块查找（首页与阅读页共用） */

/* 用 URL 生成稳定 ID：同一篇新闻即使标题被模型微调，URL 不变则 ID 不变 */
function newsId(item) {
  const key = item.url || item.title || "";
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/* 板块 key 列表（与 boards.mjs 一致） */
const BOARD_KEYS = ["storage", "optical", "packaging", "equipment", "compute", "logic", "ai"];

/* 从所有板块 JSON 里按 id 找一条新闻，返回 { item, board } */
async function findNewsById(id) {
  for (const key of BOARD_KEYS) {
    let data;
    try {
      const res = await fetch("data/" + key + ".json?t=" + Date.now());
      if (!res.ok) continue;
      data = await res.json();
    } catch (e) { continue; }
    const item = (data.items || []).find((x) => newsId(x) === id);
    if (item) return { item, board: { key, name: data.name } };
  }
  /* 热榜里可能有跨板块聚合条目，兜底再查一次 */
  try {
    const res = await fetch("data/hot.json?t=" + Date.now());
    if (res.ok) {
      const data = await res.json();
      const item = (data.items || []).find((x) => newsId(x) === id);
      if (item) return { item, board: { key: item.board || "hot", name: item.boardName || "热点" } };
    }
  } catch (e) {}
  return null;
}

window.HotNews = { newsId, findNewsById, BOARD_KEYS };
