/*
 * boards.mjs —— iga 行业热点站的板块定义
 *
 * 7 个板块：6 个芯片/通信细分 + AI。
 * 每个板块的中英文关键词用于把候选池分流；AI 板块沿用原 news-bot 的关键词。
 * 关键词宁精不滥：太宽会让财经稿涌进来，太窄会漏掉产业动态。
 */

export const BOARDS = [
  {
    key: "storage",
    name: "存储芯片",
    desc: "DRAM、NAND、HBM 与新型存储",
    zh: ["存储芯片", "DRAM", "NAND", "HBM", "内存", "闪存", "固态硬盘", "SSD", "存储器件", "长江存储", "长鑫存储", "兆易创新", "存储涨价", "存储产能"],
    en: ["DRAM", "NAND", "HBM", "memory chip", "flash memory", "SSD", "Micron", "SK hynix", "Kioxia", "memory controller"],
  },
  {
    key: "optical",
    name: "光通信",
    desc: "光模块、硅光、CPO 与光互连",
    zh: ["光模块", "光通信", "硅光", "CPO", "800G", "1.6T", "光芯片", "光互连", "光纤", "激光器", "中际旭创", "新易盛", "天孚通信", "光引擎"],
    en: ["optical transceiver", "silicon photonics", "co-packaged optics", "CPO", "800G", "1.6T", "DWDM", "optical interconnect", "laser diode", "photonic integrated"],
  },
  {
    key: "packaging",
    name: "封装",
    desc: "先进封装、Chiplet 与测试",
    zh: ["先进封装", "Chiplet", "CoWoS", "封装", "3D封装", "2.5D封装", "TSV", "扇出", "晶圆级封装", "长电科技", "通富微电", "日月光", "封测"],
    en: ["advanced packaging", "chiplet", "CoWoS", "3D packaging", "TSV", "fan-out", "wafer-level packaging", "ASE", "Amkor", "UCIe"],
  },
  {
    key: "equipment",
    name: "设备与材料",
    desc: "半导体设备、光刻、材料与零部件",
    zh: ["光刻机", "刻蚀", "薄膜沉积", "半导体设备", "光刻胶", "硅片", "电子特气", "CMP", "量测设备", "北方华创", "中微公司", "拓荆科技", "ASML", "应用材料", "泛林"],
    en: ["lithography", "EUV", "etching", "deposition", "semiconductor equipment", "photoresist", "wafer", "CMP", "ASML", "Applied Materials", "Lam Research", "Tokyo Electron"],
  },
  {
    key: "compute",
    name: "算力芯片",
    desc: "GPU、AI 加速器与数据中心芯片",
    zh: ["算力芯片", "GPU", "AI芯片", "算力", "NPU", "TPU", "加速卡", "英伟达", "AMD", "寒武纪", "壁仞", "摩尔线程", "数据中心芯片", "推理芯片"],
    en: ["GPU", "AI accelerator", "NPU", "TPU", "data center chip", "inference chip", "NVIDIA", "AMD MI", "H100", "B200", "accelerator"],
  },
  {
    key: "logic",
    name: "逻辑芯片",
    desc: "CPU、制程节点与晶圆代工",
    zh: ["逻辑芯片", "CPU", "制程", "晶圆代工", "先进制程", "3nm", "2nm", "台积电", "中芯国际", "三星代工", "英特尔", "流片", "良率"],
    en: ["logic chip", "CPU", "foundry", "process node", "3nm", "2nm", "TSMC", "Samsung Foundry", "Intel Foundry", "wafer fab", "yield"],
  },
  {
    key: "ai",
    name: "AI",
    desc: "大模型、AI 产品与行业动态（沿用原资讯口径）",
    zh: ["人工智能", "AI", "大模型", "算力", "智能体", "AI芯片", "英伟达", "机器人", "人工知能", "半導体", "データセンター", "인공지능", "반도체", "데이터센터", "人工智慧", "晶片", "半導體", "記憶體", "資料中心", "輝達"],
    en: ["AI", "LLM", "OpenAI", "Anthropic", "NVIDIA", "Gemini", "AI chip", "model", "semiconductor", "datacenter", "data center", "halfgeleider", "fotonica"],
  },
];

export const BOARD_MAP = Object.fromEntries(BOARDS.map((b) => [b.key, b]));

/* AI 板块的精选口味：沿用原 ingest.mjs 的提示词，保证与小程序口径一致 */
export const SYS_AI =
  "你是中文科技资讯编辑。从候选里选出与 AI（大模型、AI 芯片与算力、AI 产品与应用、行业与监管动态）" +
  "**真正相关**且热度最高的条目。要求：\n" +
  "1) 优先：模型发布与能力跃迁、大厂战略与人事、算力与芯片、监管与诉讼、重大融资并购、有数据支撑的行业变化；\n" +
  "2) 排除：纯股价波动、个股点评、券商研报、榜单排行、招聘与活动预告、标题党、小道传闻；\n" +
  "2b) 再排除与 AI 产业无实质关系的：创始人私生活/离职八卦/蹭流量/口水战，以及只有一家名不见经传的网站在报的孤稿；\n" +
  "3) 同一事件只保留热度最高的一条；\n" +
  "4) 各国来源一律平等，不设国内/国际配额；**标题和摘要一律用简体中文**，公司名与型号保留原文；\n" +
  "5) 候选前缀标注了「N家媒体」「热度X」，热度由脚本按跨源覆盖计算，请作为排序依据。\n" +
  "6) 同一家媒体最多 3 条。\n" +
  "7) 摘要 100-160 字：讲清「发生了什么 + 关键数字/型号/人名 + 对行业意味着什么」，不要空话。\n";

/* 6 个细分板块的通用精选口味 */
export function sysForBoard(board) {
  return (
    "你是中文产业资讯编辑。负责「" + board.name + "」板块（" + board.desc + "）。\n" +
    "从候选里挑出与该板块**紧密相关**且热度最高的条目。要求：\n" +
    "1) 优先：技术路线与产品进展、产能与供给变化、政策与标准、产业链数据、重要财报指引、重大合作与并购；\n" +
    "2) 排除：单纯股价涨跌与个股点评、券商研报摘要、榜单排行、招聘/展会通知、标题党、传闻；\n" +
    "2b) 再排除与本板块技术路线无实质关系的蹭热点、口水战、人事八卦，以及来源不明的小站孤稿；\n" +
    "3) 候选里标了「公告」的是个股/公司公告类，最多选 2 条，其余名额留给行业趋势与全球动态；\n" +
    "4) 各国来源一律平等，不设国内/境外配额：中国、美国、日本、韩国、荷兰、新加坡、中国台湾的候选按" +
    "时效、权威性与热度平等竞争；**标题和摘要一律用简体中文**，专业术语保留英文写法；\n" +
    "5) 同一事件只保留热度最高的一条，不同语种报道同一件事也算同一条；\n" +
    "6) 候选前缀已标注「N家媒体」「热度X」，热度是脚本按跨源覆盖算出来的，请作为排序的重要依据；\n" +
    "7) 同一家媒体最多 3 条。\n" +
    "8) 摘要 100-160 字：讲清「发生了什么 + 关键数字/产品型号/公司名 + 对本板块的意义」，不要复读标题。\n"
  );
}

export const OUT_SCHEMA =
  '只输出一个 JSON 对象：{"items":[{"idx":候选编号(整数),"title":"中文标题(≤30字)","summary":"中文摘要(100-160字)","source":"媒体名"}]}。' +
  "url 由脚本自动处理，不需要你输出链接。";
