/* 实体 / 动作 / 数字锚 词典 —— 路线① 聚类改进（方案-路线1-聚类改进.md §3）
 *
 * 用途（三个，全部 lowercase 匹配）：
 *   1. 同语言 0.4~0.6 分数段闸门：要求「共享实体 或 共享数字」
 *   2. 跨语言实体桥：共享实体 + 共享动作/数字 才放行
 *   3. 前端事件指纹（P3，待实施）
 *
 * 维护约定：
 *   - 别名按长度降序匹配，避免「三星」命中「三星堆」一类误伤（短英文别名用词边界）
 *   - 新公司/新产品持续补录；判断标准：历史入库标题 Top100 里出现 ≥2 次的专名
 *   - 动作别名注意语义窄化：「raise」单独放 price_up 会误中「raise funding」，
 *     所以筹资类归 invest、涨价类用「raise price」整词
 */

/* ---------- 实体词典：标准名 → 别名数组 ---------- */
export const ENTITIES = {
  nvidia:    ["nvidia", "英伟达", "輝達", "엔비디아", "エヌビディア", "黄仁勋", "jensen huang"],
  tsmc:      ["tsmc", "台积电", "台積電", "台湾积体电路", "台灣積體電路"],
  samsung:   ["samsung", "三星电子", "三星", "삼성", "삼성전자"],
  skhynix:   ["sk hynix", "海力士", "하이닉스", "에스케이하이닉스"],
  micron:    ["micron", "美光", "마이크론"],
  huawei:    ["huawei", "华为", "華為", "화웨이"],
  smic:      ["smic", "中芯国际", "中芯"],
  ymtc:      ["ymtc", "长江存储"],
  cxmt:      ["cxmt", "长鑫存储"],
  kingston:  ["kingston", "金士顿"],
  anthropic: ["anthropic", "claude"],
  openai:    ["openai", "chatgpt", "gpt-5", "gpt5", "sora"],
  google:    ["google", "谷歌", "deepmind", "gemini", "tpu"],
  microsoft: ["microsoft", "微软", "copilot", "maicode", "mai code"],
  meta:      ["meta", "脸书", "facebook"],
  amazon:    ["amazon", "亚马逊", "aws", "아마존"],
  amd:       ["amd", "超威"],
  intel:     ["intel", "英特尔", "인텔"],
  apple:     ["apple", "苹果公司", "애플"],
  qualcomm:  ["qualcomm", "高通"],
  arm:       ["arm holdings", "arm"],
  spacex:    ["spacex", "space x"],
  tesla:     ["tesla", "特斯拉", "테슬라"],
  xiaomi:    ["xiaomi", "小米"],
  bytedance: ["bytedance", "字节跳动", "字节"],
  alibaba:   ["alibaba", "阿里巴巴", "阿里云"],
  tencent:   ["tencent", "腾讯", "騰訊"],
  baidu:     ["baidu", "百度", "文心"],
  deepseek:  ["deepseek", "深度求索"],
  zhipu:     ["zhipu", "智谱", "glm"],
  moonshot:  ["moonshot", "月之暗面", "kimi"],
  mistral:   ["mistral"],
  cohere:    ["cohere"],
  hbm:       ["hbm", "高带宽内存", "高頻寬記憶體"],
  dram:      ["dram", "内存芯片", "記憶體", "内存"],
  nand:      ["nand", "闪存", "快閃記憶體"],
  euv:       ["euv", "极紫外"],
  gpu:       ["gpu", "显卡", "顯示卡", "그래픽"],
  asml:      ["asml", "阿斯麦"],
  applied:   ["applied materials", "应用材料"],
  lam:       ["lam research", "泛林"],
  kla:       ["kla"],
  tokyoe:    ["tokyo electron", "东京电子", "東京威力科創"],
  sec:       ["sec", "证券交易委员会"],
};

/* ---------- 动作词表：动作类别 → 别名数组 ---------- */
export const ACTIONS = {
  investigate: ["调查", "立案", "probe", "investigation"],
  acquire:     ["收购", "并购", "acquisition", "acquire", "buyout", "매각"],
  ipo:         ["上市", "ipo", "挂牌", "纳斯达克", "나스닥"],
  launch:      ["发布", "推出", "上线", "亮相", "launch", "unveil", "release", "출시"],
  price_up:    ["涨价", "提价", "价格上涨", "raise price", "price hike", "가격 인상"],
  price_down:  ["降价", "跌价", "price cut", "가격 인하"],
  layoff:      ["裁员", "layoff", "job cut", "해고"],
  invest:      ["投资", "注资", "募资", "融资", "invest", "funding", "자금"],
  earnings:    ["财报", "营收", "净利", "业绩", "earnings", "revenue", "실적"],
  ban:         ["禁令", "限制", "断供", "sanction", "ban", "restrict", "규제"],
  lawsuit:     ["起诉", "诉讼", "专利战", "lawsuit", "sue"],
  shortage:    ["短缺", "缺货", "供应紧张", "shortage", "부족"],
  upgrade:     ["升级", "迭代", "update", "upgrade", "업그레이드"],
  partner:     ["合作", "携手", "达成协议", "partnership", "deal with"],
};

/* ---------- 合并禁区：大盘/综述/汇总/促销/教程类 ----------
 * 这类标题天然共享实体（都提英伟达/纳斯达克/AI），但不是同一事件：
 *   - 大盘涨跌类：「Nvidia stock falls」「Trading Day」「台股」「韩股」——同日跌多个股属同一行情而非同一事件
 *   - 综述/科普类：「What are AI chips」「explainer」「盘点」「外盘头条」
 *   - 促销/教程类（日语高发）：「セール」「ブラックフライデー」「節約」「使い方」——广告稿与正经报道共享实体
 * 规则：isGeneric 命中的标题禁止参与 V2 的「低分段合并」（同语 0.4~0.6 段、跨语言实体桥）；
 * ≥0.6 的传统高相似合并不受影响（真正的重复稿仍然合并）。
 * 实测依据（11-25 06:37 批次 44 处合并中约 10% 误并）：
 *   「Claude Codeトークン消費」⇄「ブラックフライデーセール」、「Marvell 股价」⇄「Nvidia/AMD/Broadcom 领跌」、
 *   「What are AI chips」五组大簇、「Nvidia slips」⇄「Lawmakers demand answers」等 */
const GENERIC_RE = new RegExp(
  "\\b(s&p|nasdaq|dow jones|trading day|sell-?off|stock futures|relief rally" +
  "|stocks? (slide|slip|falls?|fell|drops?|dropped|tumbles?|tumbled|plunges?|plunged|rallies?|rallied|rallying|jumps?|jumped|climbs?|climbed|rises?|rose|gains?|recovers?|sink|sinks|sank|move|moves|moved|wobble|sway|lower|down|up|high|mixed)" +
  "|(chip|tech|ai|semiconductor) stocks?" +
  "|stock is (moving|rising|falling|sliding)" +
  "|(nvidia|amd|intel|broadcom|marvell|micron|tsmc|qualcomm|alphabet|apple|tesla)\\s+(slips?|slipped|falls?|fell|drops?|dropped|plunges?|plunged|jumps?|jumped|surges?|surged|climbs?|climbed|rises?|rose|rallies?|rallied|extends|pares|slides?)" +
  "|what (are|is)|what'?s new|what we know|everything (you|we) need to know" +
  "|explainer|roundup|recap|wrap-?up|digest|daily brief|morning brief|week in review|hot in ai)" +
  "|(股指|大盘|股市|美股|韩股|台股|港股|日经|股价|外盘头条|早报|晚报|日报|周报|午报|要闻|早知道|盘点|汇总|一览" +
  "|指数|株価|코스피|증시|요약|종합" +
  "|回应.{0,12}(话题|传闻|关切)|互动平台|投资者问答" +
  "|まとめ|セール|ブラックフライデー|キャンペーン|節約|無料|使い方)",
  "i"
);
export function isGeneric(title) {
  return GENERIC_RE.test(String(title || ""));
}

/* ---------- 工具 ---------- */
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isAscii = (s) => /^[\x20-\x7e]+$/.test(s);

/* 预编译：实体别名 → 标准名（按长度降序，长别名优先，防短别名误伤） */
const ENT_PAIRS = Object.entries(ENTITIES)
  .flatMap(([std, aliases]) => aliases.map((a) => [a.toLowerCase(), std]))
  .sort((x, y) => y[0].length - x[0].length);
const ACT_PAIRS = Object.entries(ACTIONS)
  .flatMap(([std, aliases]) => aliases.map((a) => [a.toLowerCase(), std]))
  .sort((x, y) => y[0].length - x[0].length);

function matchPairs(pairs, titleLower) {
  const out = new Set();
  for (const [alias, std] of pairs) {
    if (out.has(std)) continue;
    if (isAscii(alias)) {
      /* 英文别名加词边界：防止 "arm" 命中 "alarm"、"sec" 命中 "second" */
      if (new RegExp("\\b" + escapeRe(alias) + "\\b").test(titleLower)) out.add(std);
    } else if (titleLower.includes(alias)) {
      out.add(std);
    }
  }
  return out;
}

/* 标题 → 实体集合（如 {nvidia, sec}） */
export function matchEntities(title) {
  return matchPairs(ENT_PAIRS, String(title || "").toLowerCase());
}

/* 标题 → 动作集合（如 {investigate}） */
export function matchActions(title) {
  return matchPairs(ACT_PAIRS, String(title || "").toLowerCase());
}

/* 数字锚：≥2 位数字串（含小数）。146%、500、75 等；「约/超/近」等修饰词天然被丢弃。
 * 11-25 P1 观察期修正三处误并源头：
 *   1. 年份（2026/2025）不是事件锚：「金山2026Q3亏损」⇄「理想2026Q3亏损」曾靠年份误并
 *   2. 千分位先整体化再取锚：$60,000 → 60000（而不是拆出 "000" 与 46,000 的 "000" 共享）
 *   3. 日期（11月25日）的 11/25 仍会进锚，但「回应话题」模板稿已由 GENERIC_RE 挡住 */
export function numbersOf(title) {
  const s = String(title || "");
  const out = new Set();
  const commaRe = /\d{1,3}(?:,\d{3})+(?:\.\d+)?/g;
  for (const x of s.match(commaRe) || []) {
    const v = x.replace(/,/g, "");
    if (v.length >= 2) out.add(v);
  }
  const rest = s.replace(commaRe, " ");
  for (const x of rest.match(/\d+(?:\.\d+)?/g) || []) {
    if (x.length < 2) continue;
    if (/^(?:19|20|21)\d{2}$/.test(x)) continue; /* 年份不是事件锚 */
    out.add(x);
  }
  return out;
}

/* 两个集合的交集是否非空（供闸门快速判断） */
export function setsIntersect(a, b) {
  if (!a || !b) return false;
  for (const x of a) if (b.has(x)) return true;
  return false;
}

/* 两个集合的交集内容（供日志打印共用实体/动作/数字） */
export function setsCommon(a, b) {
  const out = [];
  for (const x of a || []) if (b && b.has(x)) out.push(x);
  return out;
}
