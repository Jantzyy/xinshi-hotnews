/*
 * vote.js —— 资讯 Attention / Ignore 投票（借鉴小程序的 👍/👎）
 *
 * 性能设计（关键）：
 *   - 票数从本站静态 data/votes.json 读取（同源、可被浏览器缓存），
 *     后台 workflow 每次抓取会把 Tallywire 的计数快照进去。
 *     绝不在列表里逐条请求境外 Tallywire——那是之前加载慢的根因。
 *   - 投票时立即更新本机高亮，再 fire-and-forget 异步写 Tallywire，
 *     不 await 网络，点击零延迟。
 *
 * 规则：每台设备对每条新闻只能投一次（localStorage 标识，类比小程序 openid），
 *       投了就锁定；计数服务不支持减票，故不做撤销/切换。
 */

(function () {
  const API = "https://tallywire.cronpulse.workers.dev";
  const NS = "xinshi-club-votes";
  const LS_PREFIX = "hv_";
  const state = {};
  let countsCache = null;          // { [newsId]: {a, i} }，从 votes.json 加载一次
  let countsPromise = null;

  function getLocal(newsId) {
    if (newsId in state) return state[newsId];
    let v = null;
    try { v = localStorage.getItem(LS_PREFIX + newsId); } catch (e) {}
    state[newsId] = v;
    return v;
  }
  function setLocal(newsId, vote) {
    state[newsId] = vote;
    try { if (vote) localStorage.setItem(LS_PREFIX + newsId, vote); } catch (e) {}
  }

  /* 一次性加载本站票数快照（同源、快、可缓存） */
  function loadCounts() {
    if (countsCache) return Promise.resolve(countsCache);
    if (countsPromise) return countsPromise;
    countsPromise = fetch("data/votes.json", { cache: "no-store" })
      .then((r) => r.ok ? r.json() : { items: [] })
      .then((d) => {
        const m = {};
        for (const it of (d.items || [])) m[it.id] = { a: it.a || 0, i: it.i || 0 };
        countsCache = m;
        return m;
      })
      .catch(() => { countsCache = {}; return countsCache; });
    return countsPromise;
  }

  /* 取某新闻票数（本地内存查，无网络请求）；投票后本机预增 1 */
  async function getCounts(newsId) {
    const m = await loadCounts();
    const base = m[newsId] || { a: 0, i: 0 };
    const v = getLocal(newsId);
    return {
      a: base.a + (v === "a" ? 1 : 0),
      i: base.i + (v === "i" ? 1 : 0),
    };
  }

  /* 投票：立即记录本机状态；网络写入后台进行，不阻塞 */
  function vote(newsId, type) {
    if (getLocal(newsId)) return { vote: getLocal(newsId), already: true };
    setLocal(newsId, type);                       // 先落地，界面立即高亮
    /* fire-and-forget：失败也不影响本机体验，后台快照会兜底统计 */
    try { fetch(API + "/hit/" + NS + "/" + newsId + "." + type, { cache: "no-store", mode: "cors" }).catch(() => {}); } catch (e) {}
    return { vote: type, already: false };
  }

  function applyState(box, newsId) {
    const now = getLocal(newsId);
    box.querySelectorAll(".vote-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.type === now);
      b.classList.toggle("locked", !!now);
    });
  }

  /* 渲染按钮到容器（首页列表每条 / 阅读页各一处） */
  function renderButtons(container, newsId) {
    const cur = getLocal(newsId);
    const box = document.createElement("div");
    box.className = "vote-box";
    box.innerHTML =
      '<button class="vote-btn attention' + (cur === "a" ? " active" : "") + (cur ? " locked" : "") + '" data-type="a">' +
        '<span class="vote-ico">▲</span> Attention <span class="vote-num" data-num="a"></span>' +
      "</button>" +
      '<button class="vote-btn ignore' + (cur === "i" ? " active" : "") + (cur ? " locked" : "") + '" data-type="i">' +
        '<span class="vote-ico">▼</span> Ignore <span class="vote-num" data-num="i"></span>' +
      "</button>";
    container.appendChild(box);

    box.addEventListener("click", (e) => e.stopPropagation());
    box.addEventListener("click", (e) => {
      const btn = e.target.closest(".vote-btn");
      if (!btn || getLocal(newsId)) return;
      e.preventDefault();
      vote(newsId, btn.dataset.type);              // 同步、立即
      applyState(box, newsId);                     // 立即高亮
      getCounts(newsId).then((c) => {              // 票数从内存更新
        box.querySelector('[data-num="a"]').textContent = c.a ? c.a : "";
        box.querySelector('[data-num="i"]').textContent = c.i ? c.i : "";
      });
    });

    getCounts(newsId).then((c) => {
      const na = box.querySelector('[data-num="a"]');
      const ni = box.querySelector('[data-num="i"]');
      if (na) na.textContent = c.a ? c.a : "";
      if (ni) ni.textContent = c.i ? c.i : "";
    });
    return box;
  }

  window.HotVote = { getLocal, getCounts, vote, renderButtons, loadCounts };
})();
