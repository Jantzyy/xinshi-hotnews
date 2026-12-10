# 芯势热点 · 行业资讯站

一个**不需要服务器**的行业热点网站。GitHub Actions 定时抓取七个板块的资讯，用 AIHOT 式的热点方法（事件聚类 + 独立来源计数 + 时间衰减）算出热度，DeepSeek 做筛选和中文摘要，输出静态 JSON；网站是纯静态页面，可挂 GitHub Pages 免费托管。

> **开始部署**：`凭证/部署操作步骤.txt` 有一步一步的操作和预填好的链接，`凭证/凭证填写.txt` 用来暂存密钥。凭证文件夹已被 `.gitignore` 排除，不会推送到 GitHub。照着操作即可，无需懂代码。

## 七个板块

存储芯片 · 光通信 · 封装 · 设备与材料 · 算力芯片 · 逻辑芯片 · AI

## 与 AIHOT 的关系

借鉴了 AIHOT 的热点方法（多家独立报道才算热点、事件聚簇、时间衰减、日报），但**没有用它的服务器架构**。你现有的 `storage-news-bot` 里已经有这套算法的核心（`clusterize` / 来源权重 / 时间衰减），本项目直接复用，只是把出口从云数据库换成静态 JSON。所以不需要服务器、不需要 PostgreSQL、不需要买域名。

## 目录

```
hot-news/
├── crawl.mjs              主抓取与精选脚本
├── boards.mjs             七个板块的关键词与提示词
├── lib/                   复用的抓取与热度算法（来自 storage-news-bot）
├── data/                  输出的静态 JSON（网站读这里）
├── docs/                  静态网站（index.html / style.css / app.js）
└── .github/workflows/     GitHub Actions 定时抓取
```

## 部署步骤

### 1. 建 GitHub 仓库

在 GitHub 新建一个仓库（建议公开，方便 GitHub Pages 免费托管），把本目录内容推上去。

### 2. 配置密钥

在仓库 Settings → Secrets and variables → Actions 新增一个 secret：

- `DEEPSEEK_API_KEY` = 你的 DeepSeek API Key

> 密钥只以 GitHub Secret 形式存在，workflow 运行时临时写入内存文件，结束后删除，永不入库。

### 3. 首次抓取

Actions 页 → 点左侧「行业热点抓取」→ Run workflow。首次跑约 20-40 分钟（七个板块各自检索 + 模型精选）。跑完 `data/` 里会有 `index.json`、`hot.json` 和七个板块 JSON。

### 4. 开启 GitHub Pages

Settings → Pages → Source 选 `main` 分支的 `/docs` 目录。保存后访问 `https://你的用户名.github.io/仓库名/`。workflow 每次抓取后会同时把 `data/*.json` 复制到 `docs/data/`，网站读的就是这一份。

### 5. 保证定时稳定（可选但建议）

私有仓库的 `schedule` 会被 GitHub 降频。用 cron-job.org 每 3 小时 POST 一次：

```
POST https://api.github.com/repos/<用户>/<仓库>/actions/workflows/daily.yml/dispatches
Header: Authorization: Bearer <一个只有 Actions:write 权限的 fine-grained token>
        Accept: application/vnd.github+json
Body:   {"ref":"main"}
```

这与你现在 storage-news-bot 的保活方式一致。

## 本地调试

```bash
# 在项目根目录
echo 'DEEPSEEK_API_KEY=sk-xxx' > lib/.env.local   # 本地临时密钥，已被 .gitignore 排除
node crawl.mjs --one=ai                            # 只跑 AI 板块
node crawl.mjs                                     # 跑全部
```

调试网站：在 `docs/` 目录起一个静态服务器（如 `python -m http.server 8080`），浏览器打开即可。站点读的是 `docs/data/`，与线上 GitHub Pages 完全一致；每次跑完 `crawl.mjs` 记得把 `data/*.json` 复制过去（workflow 已自动做这步）。

## 小程序如何跳转

小程序是个人主体，不能用 web-view 内嵌。用以下任一方式让用户打开本站：

1. 复制网站链接到剪贴板，提示用户在浏览器打开
2. 生成网站二维码，用户扫码打开
3. 在关于页放静态链接文案

## 成本

DeepSeek 按 token 计费，七个板块每天约 8 次抓取 × 每板块 1-2 次模型调用，成本很低（通常每月几元以内）。GitHub Actions 公开仓库免费，私有仓库有免费额度。GitHub Pages 免费。
