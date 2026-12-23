// AI Learn 全局共享配置与纯函数工具（单一数据源）
export const SITE_VERSION = "20261223-2338";
export const CURRENT_GOAL_FOCUS =
  "根据你的真实数据，有反馈、有监督、有进度地指导你实现 IELTS 7.0 与海外远程面试。";
export const SYSTEM_MISSION = CURRENT_GOAL_FOCUS;
export const SUPABASE_URL = "https://qydtzdewqkzonzwmxapa.supabase.co";
export const SUPABASE_KEY = "sb_publishable_979g0z6Xf84og_vjDliW-Q_Jyia_y4N";
export const R2_BASE = "https://pub-b3c4d99303d24c248ecae143fce58c61.r2.dev";
// Cloudflare Worker API 地址（部署后启用秒级 Whisper 转写与督促接口；为空或不可达时前端优雅降级）
export const DEFAULT_API_BASE = "https://ailearn-api.schaohai.workers.dev";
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
  const mistakes = [];
  let html = "";
  for (const op of ops) {
    if (op.t === "ok") {
      correct++;
      html += `<span class="diff-ok">${esc(op.e)}</span> `;
    } else if (op.t === "sub") {
      html += `<span class="diff-miss">${esc(op.e)}</span><span class="diff-extra">${esc(op.g)}</span> `;
      mistakes.push({ expected: op.e, actual: op.g });
    } else if (op.t === "miss") {
      html += `<span class="diff-miss">${esc(op.e)}</span> `;
      mistakes.push({ expected: op.e, actual: "(未写)" });
    } else {
      html += `<span class="diff-extra">${esc(op.g)}</span> `;
      mistakes.push({ expected: "(多写)", actual: op.g });
    }
  }
  const score = exp.length ? Math.round((correct / exp.length) * 100) : 0;
  return { score, mistakes, html };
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

export function wkClassify(word) {
  const w = String(word || "").toLowerCase().replace(/[^a-z']/g, "");
  if (!w) return null;
  if (WK_ARTICLES.has(w)) return "articles";
  if (WK_IRREG.has(w) || (w.endsWith("ed") && w.length > 3)) return "ed";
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
  if (scores.length < 3) {
    return {
      enough: false,
      n: scores.length,
      band: 4.5,
      avg: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null
    };
  }
  const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
  const band = Math.min(6.0, 4.5 + Math.max(0, avg - 70) * 0.05);
  return { enough: true, n: scores.length, band, avg };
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
