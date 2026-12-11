/*
 * vote.js —— 资讯 Attention / Ignore 投票（借鉴小程序的 👍/👎）
 *
 * 网站是静态站、无登录，所以身份用浏览器 localStorage 标识（类比小程序的 openid）。
 * 规则：每条新闻一个浏览器只能投一次，投了就锁定（计数服务不支持减票，故不做撤销）。
 *
 * 计数存 Tallywire（免注册、免费、跨域可用的公共计数器）：
 *   namespace = xinshi-club-votes，key = <newsId>.a / <newsId>.i
 * 读取用 /get/，投票用 /hit/，两者浏览器可直接 fetch。
 *
 * 数据用途：判断"大多数 Club 成员感兴趣的题材"。单个浏览器反复投影响有限；
 * 后台 workflow 每次抓取会把票数快照进仓库 data/votes.json 长期保存、便于分析。
 */

(function () {
  const NS = "xinshi-club-votes";
  const API = "https://tallywire.cronpulse.workers.dev";
  const LS_PREFIX = "hv_";
  const state = {};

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

  async function getCounts(newsId) {
    const out = { a: 0, i: 0 };
    await Promise.all(["a", "i"].map(async (k) => {
      try {
        const res = await fetch(API + "/get/" + NS + "/" + newsId + "." + k, { cache: "no-store" });
        if (res.ok) {
          const d = await res.json();
          out[k] = Number(d.value) || 0;
        }
      } catch (e) {}
    }));
    return out;
  }

  /* 投票：已投过则直接返回当前状态（锁定，不可改） */
  async function vote(newsId, type) {
    if (getLocal(newsId)) return { vote: getLocal(newsId), already: true };
    try { await fetch(API + "/hit/" + NS + "/" + newsId + "." + type, { cache: "no-store" }); } catch (e) {}
    setLocal(newsId, type);
    return { vote: type, already: false };
  }

  /* 渲染按钮到容器（首页列表每条 / 阅读页各一处） */
  function renderButtons(container, newsId, opts) {
    opts = opts || {};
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

    /* 阻止冒泡，避免点按钮触发整条 <a> 进阅读页 */
    box.addEventListener("click", (e) => e.stopPropagation());
    box.addEventListener("click", async (e) => {
      const btn = e.target.closest(".vote-btn");
      if (!btn || getLocal(newsId)) return;
      e.preventDefault();
      await vote(newsId, btn.dataset.type);
      const now = getLocal(newsId);
      box.querySelectorAll(".vote-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.type === now);
        b.classList.add("locked");
      });
      const c = await getCounts(newsId);
      box.querySelector('[data-num="a"]').textContent = c.a ? c.a : "";
      box.querySelector('[data-num="i"]').textContent = c.i ? c.i : "";
    });

    getCounts(newsId).then((c) => {
      const na = box.querySelector('[data-num="a"]');
      const ni = box.querySelector('[data-num="i"]');
      if (na) na.textContent = c.a ? c.a : "";
      if (ni) ni.textContent = c.i ? c.i : "";
    });
    return box;
  }

  window.HotVote = { getLocal, getCounts, vote, renderButtons, NS };
})();
