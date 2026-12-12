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

/* 所有板块数据只加载一次并缓存；并行请求，避免逐个串行等待 */
let allNewsPromise = null;
function loadAllNews() {
  if (allNewsPromise) return allNewsPromise;
  const keys = BOARD_KEYS.concat(["hot"]);
  allNewsPromise = Promise.all(keys.map(async (key) => {
    try {
      const res = await fetch("data/" + key + ".json");   // 可缓存，无时间戳
      if (!res.ok) return null;
      const data = await res.json();
      return { key, data };
    } catch (e) { return null; }
  })).then((results) => results.filter(Boolean));
  return allNewsPromise;
}

/* 建索引：id -> { item, board }，一次遍历，后续 O(1) 查找 */
let idIndexPromise = null;
function getIdIndex() {
  if (idIndexPromise) return idIndexPromise;
  idIndexPromise = loadAllNews().then((results) => {
    const idx = {};
    for (const { key, data } of results) {
      for (const x of (data.items || [])) {
        const nid = newsId(x);
        if (!idx[nid]) idx[nid] = { item: x, board: { key, name: data.name || x.boardName || "热点" } };
      }
    }
    return idx;
  });
  return idIndexPromise;
}

async function findNewsById(id) {
  const idx = await getIdIndex();
  return idx[id] || null;
}

window.HotNews = { newsId, findNewsById, BOARD_KEYS };
