/* 芯势热点 · 前端：读取静态 JSON，支持板块切换、搜索、排序、深浅色 */

const $ = (s) => document.querySelector(s);
const state = { board: "hot", sort: "heat", query: "", items: [], boards: [], updated: "" };
const cache = {};

function timeAgo(ms) {
  if (!ms) return "";
  const d = Date.now() - ms;
  if (d < 0) return "刚刚";
  const m = Math.floor(d / 60000);
  if (m < 60) return m + " 分钟前";
  const h = Math.floor(m / 60);
  if (h < 24) return h + " 小时前";
  const day = Math.floor(h / 24);
  return day <= 7 ? day + " 天前" : new Date(ms).toLocaleDateString("zh-CN");
}

function fmtUpdated(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const bj = new Date(d.getTime() + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, "0");
  return "更新于 " + bj.getUTCFullYear() + "-" + p(bj.getUTCMonth() + 1) + "-" + p(bj.getUTCDate()) +
    " " + p(bj.getUTCHours()) + ":" + p(bj.getUTCMinutes()) + "（北京）";
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function renderTabs() {
  const el = $("#tabs");
  const all = [{ key: "hot", name: "全部热点" }, ...state.boards];
  el.innerHTML = all.map((b) =>
    '<button class="tab' + (b.key === state.board ? " active" : "") + '" data-key="' + b.key + '">' + esc(b.name) + "</button>"
  ).join("");
  el.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.board = btn.dataset.key;
      renderTabs();
      render();
      await refreshData();
    });
  });
}

function renderHero() {
  const cur = state.boards.find((b) => b.key === state.board);
  if (state.board === "hot") {
    $("#heroTitle").textContent = "今日热点";
    $("#heroDesc").textContent = "七大板块按独立报道家数与时效计算的行业热点 · 每 6 小时更新";
  } else {
    $("#heroTitle").textContent = cur ? cur.name : "板块资讯";
    $("#heroDesc").textContent = cur ? cur.desc : "";
  }
}

function render() {
  renderHero();
  let items = state.items.slice();
  if (state.query) {
    const q = state.query.toLowerCase();
    items = items.filter((x) => (x.title + " " + (x.summary || "")).toLowerCase().includes(q));
  }
  if (state.sort === "time") items.sort((a, b) => (b.pub || 0) - (a.pub || 0));
  else items.sort((a, b) => (b.heat || 0) - (a.heat || 0));

  const box = $("#list");
  if (!items.length) {
    box.innerHTML = '<div class="empty">这个板块暂时没有内容，稍后再来看看</div>';
    return;
  }
  box.innerHTML = items.map((x, i) => {
    const chipBoard = state.board === "hot" && x.boardName
      ? '<span class="chip board">' + esc(x.boardName) + "</span>" : "";
    const chipLang = x.lang && x.lang !== "zh" ? '<span class="chip">国际</span>' : "";
    const chipRegion = x.region && x.region !== "其他" ? '<span class="chip">' + esc(x.region) + "</span>" : "";
    const heat = x.heat != null ? '<span class="heat">热度 ' + x.heat + "</span>" : "";
    const foot = [
      x.source ? esc(x.source) : "",
      x.mediaCount > 1 ? x.mediaCount + " 家媒体报道" : "",
      x.pub ? timeAgo(x.pub) : "",
    ].filter(Boolean).join(" · ");
    const nid = window.HotNews.newsId(x);
    const inner =
      '<div class="item-head">' +
        '<span class="rank' + (i < 3 ? " top" : "") + '">' + (i + 1) + "</span>" +
        chipBoard + chipLang + chipRegion + heat +
      "</div>" +
      "<h2>" + esc(x.title || "") + "</h2>" +
      (x.summary ? "<p>" + esc(x.summary) + "</p>" : "") +
      '<div class="item-foot"><span>' + foot + "</span>" +
      '<span>阅读与评论 →</span></div>';
    /* 外层 div 包住：链接负责进阅读页，右下角投票按钮在链接之外 */
    return '<div class="item" data-nid="' + nid + '">' +
      '<a class="item-link" href="article.html?id=' + encodeURIComponent(nid) + '">' + inner + "</a>" +
      '<div class="vote-slot"></div>' +
      "</div>";
  }).join("");
  /* 给每条注入 Attention / Ignore 按钮 */
  if (window.HotVote) {
    box.querySelectorAll(".item").forEach((el) => {
      window.HotVote.renderButtons(el.querySelector(".vote-slot"), el.getAttribute("data-nid"));
    });
  }
}

async function loadJSON(path) {
  /* 去掉强制时间戳：让浏览器与 CDN 缓存生效，避免每次切换板块都重新下载 */
  const res = await fetch(path);
  if (!res.ok) throw new Error(path + " HTTP " + res.status);
  return res.json();
}

async function refreshData() {
  const box = $("#list");
  box.innerHTML = '<div class="loading">正在加载资讯…</div>';
  try {
    if (state.board === "hot") {
      if (!cache.hot) {
        const hot = await loadJSON("data/hot.json");
        cache.hot = hot.items || [];
      }
      state.items = cache.hot;
    } else {
      if (!cache[state.board]) {
        const data = await loadJSON("data/" + state.board + ".json");
        cache[state.board] = data.items || [];
      }
      state.items = cache[state.board];
    }
    render();
  } catch (e) {
    box.innerHTML = '<div class="empty">数据加载失败：' + esc(e.message) + "</div>";
  }
}

async function init() {
  const saved = localStorage.getItem("hot-theme");
  if (saved) document.documentElement.dataset.theme = saved;
  const themeBtn = $("#themeBtn");
  if (themeBtn) themeBtn.addEventListener("click", () => {
    const cur = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = cur;
    localStorage.setItem("hot-theme", cur);
  });
  /* 以下只在首页（有列表结构）执行；阅读页引用本文件仅为复用主题切换 */
  if (!$("#tabs") || !$("#search") || !$("#list")) return;
  $("#search").addEventListener("input", (e) => { state.query = e.target.value.trim(); render(); });
  $("#sort").addEventListener("change", (e) => { state.sort = e.target.value; render(); });

  /* index 与 hot 并行拉取，缩短首屏等待 */
  const [idxResult, hotResult] = await Promise.allSettled([
    loadJSON("data/index.json"),
    loadJSON("data/hot.json"),
  ]);
  if (idxResult.status === "fulfilled") {
    state.boards = idxResult.value.boards || [];
    state.updated = idxResult.value.updatedAt;
    $("#updated").textContent = fmtUpdated(state.updated);
  } else {
    console.warn("index 读取失败", idxResult.reason);
  }
  if (hotResult.status === "fulfilled") {
    cache.hot = hotResult.value.items || [];
  }
  renderTabs();
  await refreshData();
}

init();
