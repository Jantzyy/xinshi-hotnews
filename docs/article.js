/*
 * article.js —— 单条新闻阅读页
 *
 * 从 URL 的 ?id= 读取新闻 ID，用 common.js 找到对应新闻，
 * 渲染标题/摘要/来源/热度 + 查看原文按钮，并在底部挂 Twikoo 评论区。
 * 每条新闻用稳定 ID 作为 Twikoo 的 path，评论区互相独立（像朋友圈每条动态）。
 */

(function () {
  const box = document.getElementById("article");
  const commentsBlock = document.getElementById("commentsBlock");
  const hint = document.getElementById("commentsHint");
  if (!box) return;

  /* Twikoo 环境地址：部署 EdgeOne 后填入，形如 https://xxx.edgeone.link/ 或自定义域名 */
  const TWIKOO_ENV = window.TWIKOO_ENV_ID || "";
  const params = new URLSearchParams(location.search);
  const id = params.get("id") || "";

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function timeAgo(ms) {
    if (!ms) return "";
    const d = Date.now() - ms;
    const m = Math.floor(d / 60000);
    if (m < 60) return m + " 分钟前";
    const h = Math.floor(m / 60);
    if (h < 24) return h + " 小时前";
    return Math.floor(h / 24) + " 天前";
  }

  async function initTwikoo(newsId) {
    if (!TWIKOO_ENV) {
      commentsBlock.hidden = false;
      hint.textContent = "评论区正在部署中，稍后开放。";
      return;
    }
    /* 加载国内镜像的 twikoo 前端（版本锁定，避免升级破坏） */
    const CDN = "https://registry.npmmirror.com/twikoo/2.0.20/files/dist/twikoo.min.js";
    function load() {
      if (window.twikoo && window.twikoo.init) {
        window.twikoo.init({
          envId: TWIKOO_ENV,
          el: "#twikoo",
          path: "news-" + newsId,   // 每条新闻独立评论区
          lang: "zh-CN",
        });
        commentsBlock.hidden = false;
      }
    }
    if (window.twikoo && window.twikoo.init) return load();
    const s = document.createElement("script");
    s.src = CDN;
    s.onload = load;
    s.onerror = function () {
      commentsBlock.hidden = false;
      hint.textContent = "评论组件加载失败，请检查网络后刷新。";
    };
    document.head.appendChild(s);
  }

  (async function () {
    if (!id) { box.innerHTML = '<div class="empty">缺少新闻编号，请从列表页进入。</div>'; return; }
    const found = await window.HotNews.findNewsById(id);
    if (!found) { box.innerHTML = '<div class="empty">没有找到这条资讯，可能已被更新替换。<br><a href="index.html">返回列表</a></div>'; return; }
    const x = found.item;

    const chips = [
      found.board.name ? '<span class="chip board">' + esc(found.board.name) + "</span>" : "",
      x.lang && x.lang !== "zh" ? '<span class="chip">国际</span>' : "",
      x.region && x.region !== "其他" ? '<span class="chip">' + esc(x.region) + "</span>" : "",
      x.heat != null ? '<span class="heat">热度 ' + x.heat + "</span>" : "",
    ].filter(Boolean).join("");
    const meta = [x.source ? esc(x.source) : "", x.mediaCount > 1 ? x.mediaCount + " 家媒体报道" : "", x.pub ? timeAgo(x.pub) : ""].filter(Boolean).join(" · ");

    box.innerHTML =
      '<div class="article-head">' + chips + "</div>" +
      "<h1>" + esc(x.title || "") + "</h1>" +
      (x.summary ? '<p class="article-summary">' + esc(x.summary) + "</p>" : "") +
      '<div class="article-meta">' + meta + "</div>" +
      '<div class="article-actions">' +
        (x.url ? '<a class="primary-btn" href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer">查看原文 →</a>' : "") +
        '<a class="ghost-btn" href="index.html">← 返回列表</a>' +
      "</div>" +
      '<div class="article-vote" id="articleVote"></div>';

    /* 阅读页也放一组投票按钮 */
    if (window.HotVote) window.HotVote.renderButtons(document.getElementById("articleVote"), id);
    await initTwikoo(id);
  })();
})();
