// AI Learn 全局共享配置与纯函数工具（单一数据源）
export const SITE_VERSION = "20261229-2200";
export const CURRENT_GOAL_FOCUS =
  "根据你的真实数据，有反馈、有监督、有进度地指导你实现 IELTS 7.0 与海外远程面试。";
export const SYSTEM_MISSION = CURRENT_GOAL_FOCUS;
export const SUPABASE_URL = "https://qydtzdewqkzonzwmxapa.supabase.co";
export const SUPABASE_KEY = "sb_publishable_979g0z6Xf84og_vjDliW-Q_Jyia_y4N";
export const R2_BASE = "https://pub-b3c4d99303d24c248ecae143fce58c61.r2.dev";
// Cloudflare Worker API 地址（自有子域直连，国内 5G 免代理秒通；原 workers.dev 保留作应急回滚）
export const DEFAULT_API_BASE = "https://ailearn-api.xiaohaixiong.com";
export const ROOT_PATH = new URL("../", import.meta.url).pathname;

export function getApiBase() {
  try {
    const custom = localStorage.getItem("ailearn_api_base");
    if (custom) return custom.replace(/\/+$/, "");
  } catch {}
  return DEFAULT_API_BASE;
}

export function resolveRoot(relPath) {
  return ROOT_PATH + String(relPath || "").replace(/^\/+/, "");
}

export function resolveAudioUrl(url) {
  if (!url) return "";
  const s = String(url).trim();
  if (s.startsWith(R2_BASE)) return s;
  const mAudio = s.match(/listening\/audio\/([^/?#]+)$/);
  if (mAudio) return `${R2_BASE}/${mAudio[1]}`;
  const mEp = s.match(/(?:listening\/)?englishpod\/([^/?#]+\.(?:mp3|pdf))$/i);
  if (mEp) return `${R2_BASE}/englishpod/${mEp[1]}`;
  if (/^audio\/([^/?#]+\.mp3)$/i.test(s)) return `${R2_BASE}/${s.slice(6)}`;
  return s;
}

export function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function escAttr(s) {
  return esc(s).replace(/'/g, "&#39;");
}

// 所有“今日”与日期换算统一按 Asia/Shanghai
export function shanghaiToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

export function shanghaiYMD(iso) {
  if (!iso) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(iso))) return String(iso);
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(d);
}

export function shanghaiStamp(iso) {
  const d = iso ? new Date(iso) : new Date();
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(d);
  const g = (t) => (parts.find((p) => p.type === t) || {}).value || "";
  return `${g("year")}-${g("month")}-${g("day")} ${g("hour")}:${g("minute")}`;
}

export function addDays(ymd, n) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

export function weekdayMon0(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return day === 0 ? 6 : day - 1;
}

export function mondayOf(ymd) {
  return addDays(ymd, -weekdayMon0(ymd));
}

export function fmtTime(sec) {
  if (sec == null || Number.isNaN(Number(sec))) return "0秒";
  const total = Math.max(0, Math.round(Number(sec)));
  if (total < 60) return `${total}秒`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  return s ? `${m}分${s}秒` : `${m}分`;
}

export function fmtClock(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function currentStreak(dateSet, today = shanghaiToday()) {
  let cur = dateSet.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (dateSet.has(cur)) {
    n++;
    cur = addDays(cur, -1);
  }
  return n;
}

export function bestStreak(dateSet) {
  const days = [...dateSet].sort();
  let best = 0;
  let run = 0;
  let prev = null;
  for (const d of days) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    if (run > best) best = run;
    prev = d;
  }
  return best;
}

// ---------- LCS 词级对齐与判分（标点不敏感，漏词/多词不连环错位） ----------
export function normWords(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9']+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

export function alignWords(exp, got) {
  const m = exp.length;
  const n = got.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = exp[i] === got[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < m || j < n) {
    if (i < m && j < n && exp[i] === got[j]) {
      ops.push({ t: "ok", e: exp[i] });
      i++;
      j++;
    } else if (j < n && (i >= m || dp[i][j + 1] >= dp[i + 1][j])) {
      ops.push({ t: "extra", g: got[j] });
      j++;
    } else {
      ops.push({ t: "miss", e: exp[i] });
      i++;
    }
  }
  const out = [];
  let run = [];
  function flushRun() {
    if (!run.length) return;
    const es = run.filter((o) => o.t === "miss").map((o) => o.e);
    const gs = run.filter((o) => o.t === "extra").map((o) => o.g);
    const pairs = Math.min(es.length, gs.length);
    for (let k = 0; k < pairs; k++) out.push({ t: "sub", e: es[k], g: gs[k] });
    for (let k = pairs; k < es.length; k++) out.push({ t: "miss", e: es[k] });
    for (let k = pairs; k < gs.length; k++) out.push({ t: "extra", g: gs[k] });
    run = [];
  }
  for (const op of ops) {
    if (op.t === "ok") {
      flushRun();
      out.push(op);
    } else {
      run.push(op);
    }
  }
  flushRun();
  return out;
}

export function scoreText(expected, actual) {
  const exp = normWords(expected);
  const got = normWords(actual);
  const ops = alignWords(exp, got);
  let correct = 0;
  let extraCount = 0;
  let missCount = 0;
  let subCount = 0;
  const mistakes = [];
  let html = "";
  for (const op of ops) {
    if (op.t === "ok") {
      correct++;
      html += `<span class="diff-ok">${esc(op.e)}</span> `;
    } else if (op.t === "sub") {
      subCount++;
      html += `<span class="diff-miss">${esc(op.e)}</span><span class="diff-extra">${esc(op.g)}</span> `;
      mistakes.push({ expected: op.e, actual: op.g });
    } else if (op.t === "miss") {
      missCount++;
      html += `<span class="diff-miss">${esc(op.e)}</span> `;
      mistakes.push({ expected: op.e, actual: "(未写)" });
    } else {
      extraCount++;
      html += `<span class="diff-extra">${esc(op.g)}</span> `;
      mistakes.push({ expected: "(多写)", actual: op.g });
    }
  }
  // 标准 WER 准确率口径：多说/多写的插入词(extraCount)必须扣分，防止 "I am feel tired" 拿 100 分！
  const score = exp.length ? Math.max(0, Math.round(((correct - extraCount) / exp.length) * 100)) : 0;
  return { score, mistakes, html, correct, extraCount, missCount, subCount, total: exp.length };
}

// ---------- 错题薄弱点分类 & IELTS 里程碑粗估 ----------
export const WK_ARTICLES = new Set(["a", "an", "the"]);
export const WK_IRREG = new Set([
  "went", "saw", "took", "got", "made", "came", "gave", "found", "thought", "told",
  "said", "left", "felt", "knew", "heard", "began", "brought", "became", "ran", "sat",
  "stood", "wrote", "was", "were", "had", "did", "lost", "woke", "slept", "kept",
  "spent", "built", "sent", "paid", "met", "read", "grew", "drove", "spoke", "broke",
  "chose", "forgot", "understood", "won", "held", "bought", "caught", "taught", "fell"
]);
export const WK_PREPS = new Set([
  "in", "on", "at", "to", "of", "for", "with", "from", "by", "about", "into", "over",
  "under", "after", "before", "between", "through", "during", "behind", "near", "up", "down", "off", "out"
]);

export const WK_CATS = [
  { key: "ed", name: "过去式 -ed / 不规则过去式", tip: "听辨时优先抓动词尾音 /t/ /d/ /ɪd/ 和时间锚点。" },
  { key: "prep", name: "介词与短语动词小词", tip: "连读时 in/on/at/up/down 常弱读，按词块整体听辨更稳。" },
  { key: "articles", name: "冠词 a / an / the", tip: "a/the 常被吞音，结合名词单复数和特指语境补全。" },
  { key: "s", name: "词尾 -s（复数 / 三单）", tip: "注意句末和名词后的轻微 /s/ /z/ 摩擦音。" },
  { key: "content", name: "实词听错 / 漏听", tip: "记下声音再查释义，加入错词本按间隔听音复现。" }
];

export const WK_ED_ADJ = new Set([
  "tired", "bored", "excited", "interested", "worried", "surprised", "confused", "scared",
  "married", "crowded", "pleased", "relaxed", "amazed", "stressed", "frustrated",
  "satisfied", "disappointed", "ashamed", "embarrassed", "used", "supposed", "related",
  "based", "located", "united", "naked", "wicked", "red", "bed", "fed", "led", "hundred", "speed", "need"
]);

export function wkClassify(word) {
  const w = String(word || "").toLowerCase().replace(/[^a-z']/g, "");
  if (!w) return null;
  if (WK_ARTICLES.has(w)) return "articles";
  if (WK_IRREG.has(w) || (w.endsWith("ed") && w.length > 3 && !WK_ED_ADJ.has(w))) return "ed";
  if (WK_PREPS.has(w)) return "prep";
  if (w.endsWith("s") && w.length > 2) return "s";
  return "content";
}

export function wkAggregate(sdRows) {
  const cats = {};
  WK_CATS.forEach((c) => {
    cats[c.key] = { count: 0, pairs: new Map() };
  });
  let total = 0;
  for (const r of sdRows || []) {
    for (const m of r.mistakes || []) {
      const key = wkClassify(m.expected);
      if (!key) continue;
      total++;
      const c = cats[key];
      c.count++;
      const pk = `${m.expected}=>${m.actual}`;
      const cur = c.pairs.get(pk) || { expected: m.expected, actual: m.actual, n: 0 };
      cur.n++;
      c.pairs.set(pk, cur);
    }
  }
  return { total, cats };
}

export const IELTS_MILES = [
  [4.5, "4.5 A2"],
  [5.0, "5.0"],
  [5.5, "5.5 B1"],
  [6.0, "6.0"],
  [6.5, "6.5 B2"],
  [7.0, "7.0 🎯"]
];

export function ieltsEstimate(sessions) {
  const scores = [];
  for (const s of sessions || []) {
    const sc = s && s.modules && s.modules.dictation ? s.modules.dictation.score : null;
    if (sc != null) {
      scores.push(Number(sc));
      if (scores.length >= 7) break;
    }
  }
  const avg = scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null;
  // 严禁把日常短听写换算成伪 IELTS Band：仅返回真实听写均分与样本数，band 保持 null！
  return { enough: scores.length >= 3, n: scores.length, band: null, avg };
}

export function computeStage1Evidence(drillsDone, sdRows, speakingRows = [], writingRows = [], today = shanghaiToday()) {
  const d7 = addDays(today, -6);
  const scores = (drillsDone || [])
    .map((s) => Number(s?.modules?.dictation?.score))
    .filter((n) => Number.isFinite(n))
    .slice(0, 10);
  const dictAvg = scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null;

  let ed7d = 0;
  let sd7dCount = 0;
  for (const r of sdRows || []) {
    if (!r.drill_date || r.drill_date < d7) continue;
    sd7dCount++;
    for (const m of r.mistakes || []) {
      if (wkClassify(m.expected) === "ed") ed7d++;
    }
  }

  const output7d =
    (speakingRows || []).filter((s) => s.speak_date && s.speak_date >= d7).length +
    (writingRows || []).filter((w) => w.write_date && w.write_date >= d7).length;

  let level = "B1";
  let speed = 85;
  if (dictAvg != null) {
    if (scores.length >= 6 && dictAvg >= 86 && sd7dCount >= 3 && ed7d <= 2) {
      level = "B2";
      speed = 95;
    } else if (scores.length >= 4 && dictAvg >= 80) {
      level = "B1+";
      speed = 90;
    } else if (dictAvg < 68) {
      level = "A2+";
      speed = 80;
    }
  }

  return {
    dictAvg,
    dictSamples: scores.length,
    dictPassed: dictAvg != null && scores.length >= 5 && dictAvg >= 85,
    ed7d,
    sd7dCount,
    edPassed: sd7dCount >= 3 && ed7d === 0,
    output7d,
    outputPassed: output7d >= 3,
    level,
    speed
  };
}

// ---------- 海外远程 Java 面试 6 大 Boss 关卡（真刀真枪 AI 考官 Band >=6.0 银章 / >=6.5 金章） ----------
export const REMOTE_INTERVIEW_BOSSES = [
  {
    id: "boss_intro",
    num: 1,
    short: "自我介绍",
    title: "Boss 1 · 90 秒英文自我介绍与核心项目",
    desc: "清晰讲出你的 Java 后端背景、核心业务成果与远程工作优势",
    category: "boss_intro",
    badge_cn: "💼 Boss 1 · 自我介绍与项目亮点",
    prompt_en: "Could you introduce yourself in about 60 to 90 seconds, focusing on your Java backend experience, one project you are proud of, and why you want to work remotely?",
    prompt_cn: "按「当前角色与年限 → 最拿手的 1 个项目成果（带数字）→ 远程协作优势」三段式回答。",
    target_words: ["distributed", "reliable", "collaborate"],
    idea_cues_cn: ["1 句话定调：Java 后端年限 + 核心领域", "挑 1 个最有亮点的项目：解决了什么瓶颈、量化结果", "收尾：为什么适合英文异步远程团队"],
    starter_en: "Sure! I'm a Java backend engineer with several years of experience building high-reliability services...",
    matchRe: /introduce yourself|background|proud of|why.*remote/i
  },
  {
    id: "boss_incident",
    num: 2,
    short: "故障排障",
    title: "Boss 2 · 线上故障排查复盘（STAR 法则）",
    desc: "用英文讲清线上故障现象、定位手段、止血修复与防复发机制",
    category: "boss_incident",
    badge_cn: "🔥 Boss 2 · 线上排障复盘 (STAR)",
    prompt_en: "Walk me through a tough production incident you debugged. What was the root cause, how did you narrow it down, and what did you change to prevent it from happening again?",
    prompt_cn: "严格走 STAR：故障影响 → 排查日志/监控步骤 → 根因与修复 → 监控/幂等/压测防复发。",
    target_words: ["narrow down", "root cause", "rollback"],
    idea_cues_cn: ["背景与影响：什么时候、什么接口报错或超时", "排查动作：看指标/慢 SQL/线程池/GC 日志定位根因", "长期防护：加告警、限流、幂等或回归测试"],
    starter_en: "One tough production incident I handled happened during a peak traffic window when...",
    matchRe: /production|incident|bug|debug|root cause|narrow.*down/i
  },
  {
    id: "boss_sysdesign",
    num: 3,
    short: "架构设计",
    title: "Boss 3 · Java 核心与系统设计口述",
    desc: "用简明英文讲清幂等性、缓存一致性、并发控制或数据库索引权衡",
    category: "boss_sysdesign",
    badge_cn: "🏗️ Boss 3 · Java 与系统设计口述",
    prompt_en: "How would you design an idempotent payment or order API in Java so that client retries never cause duplicate charges or inconsistent database state?",
    prompt_cn: "像在白板前跟海外 Tech Lead 讨论：讲清幂等键、唯一索引/状态机、并发锁和失败重试边界。",
    target_words: ["idempotent", "trade-off", "consistency"],
    idea_cues_cn: ["先明确问题：网络超时导致客户端重试", "核心机制：客户端传 idempotency key + DB 唯一约束/状态机", "权衡补充：缓存/锁过期时间与异常兜底"],
    starter_en: "To guarantee idempotency under network retries, I would start by requiring a unique idempotency key...",
    matchRe: /idempotent|cache|concurrency|system design|database|architecture|scal/i
  },
  {
    id: "boss_async",
    num: 4,
    short: "异步协作",
    title: "Boss 4 · 跨时区异步沟通与延期预警",
    desc: "讲清需求风险提前同步、PR Review 沟通与跨时区高效协作习惯",
    category: "boss_async",
    badge_cn: "🌍 Boss 4 · 跨时区异步沟通",
    prompt_en: "Imagine you realize on Wednesday that a backend feature promised for Friday is blocked by an unexpected legacy dependency. How do you communicate this to a distributed team across time zones?",
    prompt_cn: "展示高成熟度远程工程师素养：早透明、不甩锅、给方案选项（先保核心 vs 顺延）。",
    target_words: ["heads-up", "blocker", "deliver"],
    idea_cues_cn: ["第一时间书面发清晰上下文（不藏风险到周五）", "拆出两个具体选项：先上核心 MVP 或新 ETA", "写清需要谁配合解除 blocker"],
    starter_en: "In a distributed team, I'd give stakeholders an immediate written heads-up as soon as I confirm the blocker...",
    matchRe: /time zone|deadline|async|distributed team|pull request|code review|heads-up/i
  },
  {
    id: "boss_behavioral",
    num: 5,
    short: "技术分歧",
    title: "Boss 5 · 行为面试高频拷问（分歧与权衡）",
    desc: "客观处理技术方案分歧、展现数据驱动与团队协作意识",
    category: "boss_behavioral",
    badge_cn: "⚖️ Boss 5 · 技术分歧与权衡",
    prompt_en: "Tell me about a time you disagreed with a teammate or manager on a technical approach. How did you handle the discussion and reach an agreement?",
    prompt_cn: "海外团队极看重无 ego 沟通：先听懂对方顾虑 → 用基准测试/数据对比利弊 → 对齐共同目标。",
    target_words: ["perspective", "benchmark", "compromise"],
    idea_cues_cn: ["简述双方不同方案与各自出发点", "你没有硬吵，而是列指标/写小原型验证权衡", "最终达成共识以及你从对方身上学到什么"],
    starter_en: "There was a case where a teammate and I had different opinions on how to refactor a core module...",
    matchRe: /disagree|conflict|teammate|manager|trade-off|compromise/i
  },
  {
    id: "boss_mock3",
    num: 6,
    short: "连环追问",
    title: "Boss 6 · 海外面试官 3 轮连环追问通关",
    desc: "完成一轮主回答后点击「🔥 让面试官继续追问」，扛住真实压力测试",
    category: "boss_mock3",
    badge_cn: "🏆 Boss 6 · 3 轮连环模拟面试",
    prompt_en: "Describe the most complex backend service you have maintained. What were its biggest bottlenecks under load, and what would you redesign if you could rebuild it today?",
    prompt_cn: "终极综合实战：讲完第一轮后，点结果页的「🔥 面试官继续追问」再接住 1–2 轮深挖！",
    target_words: ["bottleneck", "throughput", "maintainable"],
    idea_cues_cn: ["概述服务职责与流量规模", "指出最痛的 1–2 个性能或扩展性瓶颈", "如果推倒重来，你会怎么解耦或简化架构"],
    starter_en: "The most complex service I maintained handled core order processing under heavy burst traffic...",
    matchRe: /bottleneck|redesign|complex.*service|rebuild|follow-up/i
  }
];

// ---------- 精选分级站外沉浸素材库（8h/4h/1h 混合排课：带 3 问题看视频 + 回站 60 秒复述验收） ----------
export const EXTERNAL_IMMERSION_LIBRARY = [
  {
    id: "ext_bbc6",
    level: "B1",
    tag: "🎧 听感起飞",
    minutes: 20,
    source: "BBC Learning English · 6 Minute English",
    title: "BBC 6 分钟真实英式对话（每周最新话题）",
    url: "https://www.bbc.co.uk/learningenglish/english/features/6-minute-english",
    why_cn: "极度贴近雅思听力英音语速与高频话题，每期仅 6 分钟且自带原文和 6 个核心词，零门槛进入沉浸状态。",
    watch_questions_cn: [
      "开头主持人抛出的核心问题（quiz question）是什么？",
      "嘉宾举了哪 1 个具体例子或数据支撑观点？",
      "记下 2 个你听到但平时自己说不出口的地道表达。"
    ],
    retell_prompt_en: "Summarize the BBC 6 Minute English episode you just listened to in 60 seconds: what was the main question, what key point surprised you, and what is your own opinion?"
  },
  {
    id: "ext_bytebytego",
    level: "B1+",
    tag: "💻 Java 架构英语",
    minutes: 25,
    source: "ByteByteGo · YouTube",
    title: "ByteByteGo 系统设计动画短片（选 1 期 6–10 分钟）",
    url: "https://www.youtube.com/@ByteByteGo/videos",
    why_cn: "全英文讲缓存、消息队列、API 网关、支付幂等——你本身懂技术图，靠画面就能猜懂 70%+ 英文，是程序员最爽的“可理解输入”。",
    watch_questions_cn: [
      "这期视频解决的核心系统痛点是什么？",
      "视频里对比了哪两种架构方案，各自的 trade-off 是什么？",
      "挑 2 个工程英文术语或动词搭配（如 scale out / handle spikes）复述出来。"
    ],
    retell_prompt_en: "Explain the system design concept you just watched on ByteByteGo as if you were presenting it to an overseas teammate in 60 seconds, including one key trade-off."
  },
  {
    id: "ext_ielts_adv",
    level: "B1→B2",
    tag: "🎓 雅思 7.0 提分",
    minutes: 30,
    source: "IELTS Advantage · YouTube",
    title: "IELTS Advantage 雅思口语/写作高分示范拆解",
    url: "https://www.youtube.com/@Ieltsadvantage/videos",
    why_cn: "专门拆解中国考生卡在 5.5–6.0 的真实原因，对比 Band 6 与 Band 7+ 的现场口语答题差异。",
    watch_questions_cn: [
      "考官在这期视频里指出的最致命扣分习惯是什么？",
      "高分示范是怎么自然展开细节而不是背模板的？",
      "你打算把哪 1 条技巧直接用到下一题微口语里？"
    ],
    retell_prompt_en: "In 60 seconds, summarize the main IELTS tip you just learned from IELTS Advantage and explain how you will apply it in your own speaking practice today."
  },
  {
    id: "ext_spring",
    level: "B2",
    tag: "💻 Spring/Java 原声",
    minutes: 30,
    source: "Spring Developer / Amigoscode · YouTube",
    title: "Java / Spring 工程实战英语视频（开英文字幕看 10 分钟）",
    url: "https://www.youtube.com/@SpringSourceDev/videos",
    why_cn: "直接适应海外 Java 开发者真实语速、口音和代码讲解句式，为全英文技术面和日常 Code Review 预热。",
    watch_questions_cn: [
      "讲者在演示哪个 Spring/Java 特性或最佳实践？",
      "他怎么用英文口头描述代码改动和潜在坑点？",
      "记下 2 个讲者高频使用的衔接句（如 Let's walk through... / Under the hood...）。"
    ],
    retell_prompt_en: "Explain the Java or Spring engineering topic you just watched in 60 seconds: what problem does it solve and when would you use it in production?"
  },
  {
    id: "ext_all_ears",
    level: "B1",
    tag: "🗣️ 地道美式连读",
    minutes: 25,
    source: "All Ears English Podcast",
    title: "All Ears English 美式真实职场与日常连读播客",
    url: "https://www.allearsenglish.com/episodes/",
    why_cn: "两位母语主播自然对话，专门练弱读、连读和地道职场闲聊（Small Talk），补足精听和海外团队日常破冰。",
    watch_questions_cn: [
      "这期重点教了哪 2–3 个地道口语短语？",
      "哪些场景适合用这些短语，哪些场景不适合？",
      "试着把其中 1 个短语直接套进你自己的工作日常说一遍。"
    ],
    retell_prompt_en: "Teach back the 2 English expressions you just heard on All Ears English in 60 seconds, and give one real example from your own work or daily life."
  },
  {
    id: "ext_mock_interview",
    level: "B2",
    tag: "💼 海外真人模拟面",
    minutes: 35,
    source: "Exponent · System Design & Behavioral Mock",
    title: "海外大厂真人模拟面试（看 15 分钟 + 暂停抢答）",
    url: "https://www.youtube.com/@tryexponent/videos",
    why_cn: "近距离观察真实英文面试官怎么追问、候选人卡壳时怎么用英文买思考时间（Let me think through the trade-offs...）。",
    watch_questions_cn: [
      "面试官一开始抛出的核心需求与追问点分别是什么？",
      "候选人在思考/纠偏时用了哪些自然过渡句？",
      "如果换你来答同一题，你的前 30 秒开场白会怎么说？"
    ],
    retell_prompt_en: "Give your own 60-second opening answer to the mock interview question you just watched, focusing on clear structure and key engineering trade-offs."
  }
];

// ---------- 双轨严格闯关计算引擎（不可手动勾选作弊，100% 真实云端证据驱动；含 IELTS 冲刺模考实绩） ----------
export function computeStrictDualTracks(drillsDone, sdRows, readSess, speakRows, writeRows, today = shanghaiToday(), ieltsAttempts = []) {
  const ev = computeStage1Evidence(drillsDone, sdRows, speakRows, writeRows, today);
  const ieltsByMod = { listening: [], reading: [], writing: [], speaking: [] };
  for (const a of ieltsAttempts || []) {
    if (a && ieltsByMod[a.module] && a.band_est != null) {
      ieltsByMod[a.module].push(Number(a.band_est));
    }
  }
  const avgTop = (arr, n = 4) => {
    const sl = arr.filter(Number.isFinite).slice(0, n);
    return sl.length ? sl.reduce((x, y) => x + y, 0) / sl.length : 0;
  };

  // 严格拒绝跨题型伪 Band 换算：
  // 短听写、外链阅读、微写作均只报告真实原始数据；仅实际 IELTS 模考/考官写作/口语评估才计入对应维度 Band！
  // 1) 听力维度（仅认雅思完整听力模考成绩；日常听写单独显示原始均分）
  const ieltsL = avgTop(ieltsByMod.listening);
  const listenBand = ieltsL > 0 ? Math.round(Math.min(8.5, ieltsL) * 2) / 2 : 0;

  // 2) 阅读维度（绝不用外链 60 秒阅读换算 6.5！仅认雅思阅读成绩；站内阅读单独显示篇数与站内均分）
  const passedReads = (readSess || []).filter((r) => r.passed);
  const gradedReads = passedReads.filter((r) => r.quiz_score != null && Number.isFinite(Number(r.quiz_score)));
  const gradedReadAvg = gradedReads.length
    ? Math.round(gradedReads.slice(0, 10).reduce((a, b) => a + Number(b.quiz_score), 0) / Math.min(10, gradedReads.length))
    : null;
  const ieltsR = avgTop(ieltsByMod.reading);
  const readBand = ieltsR > 0 ? Math.round(Math.min(8.5, ieltsR) * 2) / 2 : 0;

  // 3) 口语维度（AI 口语估算或雅思口语记录，明确标非官方）
  const validSpeaks = (speakRows || []).filter((s) => s.band_est != null && Number(s.band_est) >= 4.0).slice(0, 6);
  let speakBand = 0;
  if (validSpeaks.length > 0) {
    const avg = validSpeaks.reduce((a, b) => a + Number(b.band_est), 0) / validSpeaks.length;
    speakBand = Math.round(Math.min(7.5, Math.max(4.0, avg)) * 2) / 2;
  }
  const ieltsS = avgTop(ieltsByMod.speaking);
  if (ieltsS > 0) {
    speakBand = Math.round(Math.max(speakBand, Math.min(8.5, ieltsS)) * 2) / 2;
  }

  // 4) 写作维度（仅认 IELTS Task 1/2 考官作文实绩；微写作不换算为雅思 Band）
  const validWrites = (writeRows || []).filter((w) => w.score != null && Number(w.score) >= 60).slice(0, 6);
  const writeRawAvg = validWrites.length
    ? Math.round(validWrites.reduce((a, b) => a + Number(b.score), 0) / validWrites.length)
    : null;
  const ieltsW = avgTop(ieltsByMod.writing);
  const writeBand = ieltsW > 0 ? Math.round(Math.min(8.5, ieltsW) * 2) / 2 : 0;

  const skills = [
    { key: "listening", icon: "🎧", name: "听力", band: listenBand, note: ieltsL > 0 ? `雅思模考 ${ieltsByMod.listening.length} 次` : (ev.dictAvg != null ? `听写均分 ${ev.dictAvg}（非整卷）` : "待整卷实测") },
    { key: "reading", icon: "📖", name: "阅读", band: readBand, note: ieltsR > 0 ? `雅思冲刺 ${ieltsByMod.reading.length} 次` : (gradedReadAvg != null ? `站内测验均分 ${gradedReadAvg}` : (passedReads.length ? `已读 ${passedReads.length} 篇（非整卷）` : "待整卷实测")) },
    { key: "speaking", icon: "🎙️", name: "口语", band: speakBand, note: ieltsS > 0 ? `雅思口语 ${ieltsByMod.speaking.length} 次` : (validSpeaks.length ? `AI 估算 · 近 ${validSpeaks.length} 次` : "待实测") },
    { key: "writing", icon: "✍️", name: "写作", band: writeBand, note: ieltsW > 0 ? `雅思作文 ${ieltsByMod.writing.length} 篇` : (writeRawAvg != null ? `微写作均分 ${writeRawAvg}（非大作文）` : "待作文实测") }
  ];

  // 四科均有真实实绩时才算严格总分；任一科缺失时绝不拿 0 分拉平均或硬编总分！
  const activeSkills = skills.filter((s) => s.band > 0);
  const minBand = Math.min(...skills.map((s) => s.band));
  let strictBand = 0;
  if (minBand > 0) {
    const rawAvg = skills.reduce((a, b) => a + b.band, 0) / 4;
    strictBand = Math.min(Math.round(rawAvg * 2) / 2, minBand + 1.0);
  }

  // 5 级 IELTS 闯关阶梯
  const levels = [
    { lv: 1, band: 5.0, name: "Lv.1 基础破冰", pass: listenBand >= 5.0 },
    { lv: 2, band: 5.5, name: "Lv.2 听读稳固", pass: listenBand >= 5.5 && readBand >= 5.0 },
    { lv: 3, band: 6.0, name: "Lv.3 输出觉醒", pass: listenBand >= 5.5 && readBand >= 5.5 && speakBand >= 5.5 && writeBand >= 5.5 },
    { lv: 4, band: 6.5, name: "Lv.4 雅思准实战", pass: listenBand >= 6.5 && readBand >= 6.0 && speakBand >= 6.0 && writeBand >= 6.0 },
    { lv: 5, band: 7.0, name: "Lv.5 IELTS 7.0", pass: listenBand >= 7.0 && readBand >= 6.5 && speakBand >= 6.5 && writeBand >= 6.5 }
  ];
  const passedLevels = levels.filter((l) => l.pass).length;
  const nextLevel = levels.find((l) => !l.pass) || levels[levels.length - 1];
  const bottleneckSkill = skills.slice().sort((a, b) => a.band - b.band)[0];

  const ieltsPct = Math.max(0, Math.min(100, Math.round((strictBand / 7.0) * 100)));

  // 轨道 B：海外远程 Java 面试 6 大 Boss 真实解锁状态
  const bosses = REMOTE_INTERVIEW_BOSSES.map((b) => {
    const hits = (speakRows || []).filter((s) => {
      if (s.category === b.id) return true;
      if (b.matchRe && b.matchRe.test(String(s.prompt_en || ""))) return true;
      return false;
    });
    const bestBand = hits.length
      ? Math.max(...hits.map((h) => Number(h.band_est) || 0))
      : 0;
    let status = "locked"; // locked | trying | silver | gold
    if (bestBand >= 6.5) status = "gold";
    else if (bestBand >= 6.0) status = "silver";
    else if (hits.length > 0) status = "trying";
    return { ...b, attempts: hits.length, bestBand, status };
  });
  const bossScorePts = bosses.reduce((acc, b) => acc + (b.status === "gold" ? 1 : b.status === "silver" ? 0.7 : b.status === "trying" ? 0.25 : 0), 0);
  const bossGoldCount = bosses.filter((b) => b.status === "gold").length;
  const bossClearedCount = bosses.filter((b) => b.status === "gold" || b.status === "silver").length;
  const interviewPct = Math.min(100, Math.round((bossScorePts / bosses.length) * 100));

  return {
    ev,
    skills,
    strictBand,
    ieltsPct,
    levels,
    passedLevels,
    nextLevel,
    bottleneckSkill,
    bosses,
    bossGoldCount,
    bossClearedCount,
    interviewPct
  };
}

// ---------- 本地秒出弹性时长防疲劳课表（3m / 15m / 60m / 240m / 480m） ----------
export function buildDefaultElasticPlan(minutes, { latestDrillDate = "", dueCount = 0 } = {}) {
  const m = Math.max(3, Math.round(Number(minutes) || 15));
  const drillHref = latestDrillDate ? `listening/practice.html?date=${encodeURIComponent(latestDrillDate)}` : "listening/practice.html";
  const quickHref = latestDrillDate ? `listening/practice.html?date=${encodeURIComponent(latestDrillDate)}&mode=quick` : "listening/practice.html?mode=quick";

  if (m <= 5) {
    return {
      minutes: m,
      summary_cn: "极速保底流：零心理负担，3 分钟保住连胜不断签。",
      blocks: [
        { id: "b1", minutes: m, type: "listening", title_cn: "⚡ 3 句智能挖空（不手写长句）", detail_cn: "只听核心 3 句选词填空，完成后直接续签今日连胜。", action_label: "开始专注", action_href: quickHref }
      ]
    };
  }
  if (m <= 25) {
    return {
      minutes: m,
      summary_cn: "黄金 15 分钟输入 + 输出小闭环：听懂 1 篇 + 开口 1 次。",
      blocks: [
        { id: "b1", minutes: 8, type: "listening", title_cn: "🎧 今日精听 + 3 句挖空", detail_cn: "盲听 1 遍抓大意，挖空错句顺手点 1 次 AI 错因解析。", action_label: "开始专注", action_href: drillHref },
        { id: "b2", minutes: 5, type: "speaking", title_cn: "🎙️ 60 秒微口语（破口语零输出）", detail_cn: "开口录 45 秒，听 Gemini 真人 7.0 改写原声跟读 1 遍。", action_label: "开口练", action_href: "speaking/index.html" },
        { id: "b3", minutes: 2, type: "review", title_cn: `🧠 速刷 5 个到期错词（当前 ${dueCount} 待复）`, detail_cn: "听音回忆释义，把薄弱词钉进长期记忆。", action_label: "刷错词", action_href: "review/index.html?mode=quick" }
      ]
    };
  }
  if (m <= 90) {
    const ext = EXTERNAL_IMMERSION_LIBRARY[1]; // ByteByteGo
    return {
      minutes: m,
      summary_cn: "1 小时听说读写四维均衡推进：站内刻意练习 + 站外技术视频复述闭环。",
      blocks: [
        { id: "b1", minutes: 15, type: "listening", title_cn: "🎧 今日精听完整三步（盲听→听写→跟读）", detail_cn: "死磕过去式 -ed 与弱读，错句全看 AI 连读拆解。", action_label: "开启专注舱", action_href: drillHref },
        { id: "b2", minutes: 15, type: "boss", title_cn: "💼 挑战 1 个海外 Java 面试 Boss", detail_cn: "真刀真枪录 60 秒回答 → AI 四维批改 → 跟读 Band 7.0 改写 2 遍。", action_label: "去打 Boss", action_href: "speaking/index.html?boss=boss_intro" },
        { id: "b3", minutes: 15, type: "external_video", title_cn: `🌍 站外沉浸：${ext.title}`, detail_cn: ext.why_cn, external_url: ext.url, source_name: ext.source, watch_questions_cn: ext.watch_questions_cn, retell_prompt_en: ext.retell_prompt_en, action_label: "去外部看视频", action_href: ext.url },
        { id: "b4", minutes: 15, type: "review", title_cn: "✍️ 错词复习 10 词 + 2 句错词微写作", detail_cn: "把听读查过的词立刻写进 2 句英文里激活成主动词汇。", action_label: "开启专注舱", action_href: "review/index.html?tab=write" }
      ]
    };
  }
  if (m <= 270) {
    const ext1 = EXTERNAL_IMMERSION_LIBRARY[0]; // BBC 6 min
    const ext2 = EXTERNAL_IMMERSION_LIBRARY[1]; // ByteByteGo
    return {
      minutes: m,
      summary_cn: "4 小时半日深度攻坚：站内刻意练习与站外真实英语交替，每 35 分钟切模态防走神。",
      blocks: [
        { id: "b1", minutes: 35, type: "listening", title_cn: "🎧 块 1 · 今日精听 + 往期高错题回炉", detail_cn: "完成今日精听全闭环，再挑 1 篇往期精听把 -ed 错词彻底清零。", action_label: "开启专注舱", action_href: drillHref },
        { id: "b2", minutes: 35, type: "boss", title_cn: "💼 块 2 · 连打 2 关海外面试 Boss（自我介绍 + 排障）", detail_cn: "每关录音 → AI 考官点评 → 用 Gemini 真人原声影子跟读 2 遍。", action_label: "去打 Boss", action_href: "speaking/index.html?boss=boss_incident" },
        { id: "b3", minutes: 35, type: "external_video", title_cn: `🌍 块 3 · 站外沉浸：${ext1.title}`, detail_cn: ext1.why_cn, external_url: ext1.url, source_name: ext1.source, watch_questions_cn: ext1.watch_questions_cn, retell_prompt_en: ext1.retell_prompt_en, action_label: "去外部听播客", action_href: ext1.url },
        { id: "b4", minutes: 40, type: "reading", title_cn: "📖 块 4 · 今日联动阅读 + AI 拆 4 句长难句 + 测验", detail_cn: "读完意群切分，有余力点页面上方「➕ 加餐再来 1 篇」连刷。", action_label: "开启专注舱", action_href: "reading/reading.html" },
        { id: "b5", minutes: 40, type: "external_video", title_cn: `💻 块 5 · 站外工程沉浸：${ext2.title}`, detail_cn: ext2.why_cn, external_url: ext2.url, source_name: ext2.source, watch_questions_cn: ext2.watch_questions_cn, retell_prompt_en: ext2.retell_prompt_en, action_label: "去外部看视频", action_href: ext2.url },
        { id: "b6", minutes: 35, type: "review", title_cn: "🧠 块 6 · 清仓 25 个到期错词 + 2 轮错词微写作", detail_cn: "把今天站内外攒下的新表达全部激活并写入 SRS 曲线。", action_label: "开启专注舱", action_href: "review/index.html" }
      ]
    };
  }

  // 8 小时全天沉浸攻坚日（严格 4 轮交替 + 站外顶级语料 + 合法休息防疲劳）
  const extBbc = EXTERNAL_IMMERSION_LIBRARY[0];
  const extByte = EXTERNAL_IMMERSION_LIBRARY[1];
  const extIelts = EXTERNAL_IMMERSION_LIBRARY[2];
  const extMock = EXTERNAL_IMMERSION_LIBRARY[5];
  return {
    minutes: m,
    summary_cn: "8 小时全天实战沉浸：40% 站内硬核输出 + 60% 站外真实语料复述，8 个交替块防疲劳。",
    blocks: [
      { id: "b1", minutes: 45, type: "listening", title_cn: "🎧 上午① · 今日自适应精听 + 加餐 1 套新精听", detail_cn: "全神贯注攻克连读与 -ed，错句逐句点 AI 微解析并跟读到 85+ 分。", action_label: "开启专注舱", action_href: drillHref },
      { id: "b2", minutes: 45, type: "external_video", title_cn: `🌍 上午② · 站外英音沉浸：${extBbc.title}`, detail_cn: extBbc.why_cn, external_url: extBbc.url, source_name: extBbc.source, watch_questions_cn: extBbc.watch_questions_cn, retell_prompt_en: extBbc.retell_prompt_en, action_label: "去外部看视频", action_href: extBbc.url },
      { id: "b3", minutes: 60, type: "englishpod", title_cn: "📻 上午③ · EnglishPod365 完整精学 1 章", detail_cn: "真实美式对话盲听 + 挑出 B 类听不出词进入错词本。", action_label: "开启专注舱", action_href: "listening/englishpod.html" },
      { id: "b4", minutes: 60, type: "boss", title_cn: "💼 午后① · 海外 Java 面试 Boss 连闯 2 关 + 面试官追问", detail_cn: "挑战 Boss 1–3，每关录完跟读 Gemini 真人 7.0 改写，体验 3 轮连问。", action_label: "去打 Boss", action_href: "speaking/index.html?boss=boss_sysdesign" },
      { id: "b5", minutes: 55, type: "external_video", title_cn: `💻 午后② · 站外架构视频：${extByte.title}`, detail_cn: extByte.why_cn, external_url: extByte.url, source_name: extByte.source, watch_questions_cn: extByte.watch_questions_cn, retell_prompt_en: extByte.retell_prompt_en, action_label: "去外部看视频", action_href: extByte.url },
      { id: "b6", minutes: 65, type: "reading", title_cn: "📖 下午① · 联动阅读 + 加餐 1 篇精读 + 语法专项 1 关", detail_cn: "点 🔍 拆解 5 句长难句收藏可复用写作模板，再过 1 关语法测验。", action_label: "开启专注舱", action_href: "reading/reading.html" },
      { id: "b7", minutes: 60, type: "external_video", title_cn: `🎓 傍晚 · 站外高分示范：${extIelts.title} / ${extMock.source}`, detail_cn: extMock.why_cn, external_url: extMock.url, source_name: extMock.source, watch_questions_cn: extMock.watch_questions_cn, retell_prompt_en: extMock.retell_prompt_en, action_label: "看模拟面试", action_href: extMock.url },
      { id: "b8", minutes: 60, type: "review", title_cn: "🧠 晚间收官 · 清仓 40 个错词 + 3 轮微写作 + 刷新 AI 今日战报", detail_cn: "把一整天的新词写进真实句子，最后回首页点「刷新诊断」看四维进度条上涨！", action_label: "开启专注舱", action_href: "review/index.html" }
    ]
  };
}
