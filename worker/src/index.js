// XHX Learn Cloudflare Worker v3.5（AI 私人教练版）
// 核心使命：用 AI 教练替你做学习决策，把每天 3–15 分钟的碎片训练，稳步转化为 IELTS 7.0 与海外远程 Java 实战力。
//
// 路由总览（除 /api/health 外全部强制校验 Supabase Auth JWT）：
//  1) GET  /api/health                -> 健康检查与多模型配置状态（绝不返回密钥）
//  2) POST /api/transcribe            -> Workers AI Whisper 秒级录音转写（2–4s）
//  3) POST /api/tts                   -> Workers AI Deepgram Aura 按需合成 MP3（用于 7.0 口语改写原声示范）
//  4) POST /api/coach/diagnose        -> 读取全量学习数据 + Stage 1 毕业证据 -> 旗舰 AI 诊断与动态处方
//  5) POST /api/coach/ask             -> 带着完整学习画像随时「问教练」
//  6) POST /api/coach/explain-mistake -> 听写 / 跟读错句按需微解析（连读/弱读/-ed/10 秒口诀）
//  7) POST /api/coach/speaking-prompt -> 结合当日主题与错词生成 60 秒微口语题（IELTS / 海外 Java 面试）
//  8) POST /api/coach/speaking-eval   -> 雅思 4 维批改 + 中式表达纠偏 + Band 7.0 地道改写 + 入库打卡
//  9) POST /api/coach/writing-eval    -> 错词造句微写作秒批 + Band 7.0 升级 + 入库打卡
// 10) POST /api/coach/analyze-sentence-> 阅读页一键 AI 拆解长难句 + 可复用写作模板
// 11) POST /api/coach/test-providers  -> 一键实测 OpenRouter / OpenAI / Gemini / Workers AI 连通性
// 12) POST /api/test-reminder         -> 鉴权手动验收 21:00 保底提醒
// 13) POST /api/test-morning          -> 鉴权手动触发自适应晨间出题 + R2 音频 + 单 Commit + 阅读入库
//
// Cron 定时任务：
//  - 0 13 * * *  (北京 21:00)  -> 未完成今日打卡时发 Resend / Telegram 3 分钟保底提醒
//  - 0 21 * * *  (北京 05:00)  -> 动态自适应晨间出题（听读同主题联动 + 欧路同步 + 每日2句 + R2 TTS）
//  - 30 21 * * * (北京 05:30)  -> 晨间失败幂等补齐重试
//  - 30 12 * * 0 (北京周日20:30)-> 每周自动生成一次 AI 教练周报并写入 coach_reports

import { CURRENT_GOAL_FOCUS, getProviderConfig, callLlm, callDualLlm, probeAllProviders, BudgetExceededError } from "./llm.js";
import { getBillingSummary, saveBudgetConfig, recordBillingEvent } from "./billing.js";
const SYSTEM_MISSION = CURRENT_GOAL_FOCUS;

function readDepth(body) {
  const d = String(body?.depth || "").trim().toLowerCase();
  return ["light", "medium", "deep"].includes(d) ? d : "";
}

function errResp(req, e) {
  if (e instanceof BudgetExceededError || e?.name === "BudgetExceededError" || e?.status === 429) {
    return jsonResp(req, { ok: false, error: e.message || "今日 AI 费用已达上限", budgetExceeded: true, details: e.details || null }, 429);
  }
  return jsonResp(req, { ok: false, error: e?.message || String(e) }, 500);
}

const ALLOWED_ORIGINS = new Set([
  "https://learn.xiaohaixiong.com",
  "https://daily-learn-sch.github.io",
  "http://127.0.0.1:8080",
  "http://localhost:8080"
]);

function corsHeaders(req) {
  const origin = req.headers.get("Origin") || "";
  const allow =
    ALLOWED_ORIGINS.has(origin) || /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)
      ? origin
      : "https://learn.xiaohaixiong.com";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Expose-Headers": "X-TTS-Engine",
    Vary: "Origin"
  };
}

function jsonResp(req, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(req) }
  });
}

function shanghaiToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

function shanghaiYMD(iso) {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return String(iso).slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(dt);
}

function addDaysYmd(ymd, n) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

function decodeBase64Utf8(b64) {
  const bin = atob(String(b64 || "").replace(/\s+/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder("utf-8").decode(bytes);
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

const verifiedJwtCache = new Map();

async function verifySupabaseJwt(req, env) {
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const token = auth.slice(7).trim();
  if (!token || token.startsWith("sb_publishable_")) return null;
  const apikey = env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!apikey) return null;
  const cached = verifiedJwtCache.get(token);
  if (cached && Date.now() < cached.until) return cached.user;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 7000);
  try {
    const resp = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey, Authorization: `Bearer ${token}` },
      signal: ctrl.signal
    });
    clearTimeout(timer);
    if (!resp.ok) return null;
    const user = await resp.json().catch(() => null);
    if (user) {
      if (verifiedJwtCache.size > 32) verifiedJwtCache.clear();
      verifiedJwtCache.set(token, { user, until: Date.now() + 5 * 60 * 1000 });
    }
    return user;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

function sbAdminHeaders(env, extra = {}) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY || "";
  const h = { apikey: key };
  if (key && !key.startsWith("sb_secret_")) {
    h.Authorization = `Bearer ${key}`;
  }
  return Object.assign(h, extra);
}

async function sbAdminGet(env, table, query) {
  if (!env.SUPABASE_SERVICE_ROLE_KEY) return [];
  const resp = await fetch(`${env.SUPABASE_URL}/rest/v1/${table}?${query}`, {
    headers: sbAdminHeaders(env)
  });
  if (!resp.ok) return [];
  return resp.json().catch(() => []);
}

async function sbAdminInsert(env, table, body) {
  if (!env.SUPABASE_SERVICE_ROLE_KEY) return { ok: false, status: 0 };
  const resp = await fetch(`${env.SUPABASE_URL}/rest/v1/${table}`, {
    method: "POST",
    headers: sbAdminHeaders(env, {
      "Content-Type": "application/json",
      Prefer: "return=representation"
    }),
    body: JSON.stringify(body)
  });
  const text = await resp.text().catch(() => "");
  let data = null;
  try { data = JSON.parse(text); } catch {}
  return { ok: resp.ok, status: resp.status, data, text };
}

async function sbAdminPatch(env, table, query, body) {
  if (!env.SUPABASE_SERVICE_ROLE_KEY) return { ok: false, status: 0 };
  const resp = await fetch(`${env.SUPABASE_URL}/rest/v1/${table}?${query}`, {
    method: "PATCH",
    headers: sbAdminHeaders(env, {
      "Content-Type": "application/json",
      Prefer: "return=representation"
    }),
    body: JSON.stringify(body)
  });
  const text = await resp.text().catch(() => "");
  let data = null;
  try { data = JSON.parse(text); } catch {}
  return { ok: resp.ok, status: resp.status, data, text };
}

async function sbAdminUpsert(env, table, body, onConflict = "") {
  if (!env.SUPABASE_SERVICE_ROLE_KEY) return { ok: false, status: 0 };
  const q = onConflict ? `?on_conflict=${encodeURIComponent(onConflict)}` : "";
  const resp = await fetch(`${env.SUPABASE_URL}/rest/v1/${table}${q}`, {
    method: "POST",
    headers: sbAdminHeaders(env, {
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=minimal"
    }),
    body: JSON.stringify(body)
  });
  return { ok: resp.ok, status: resp.status, text: resp.ok ? "" : await resp.text().catch(() => "") };
}

// ---------- R2 JSON 读写与统一 Cron 守护 / 失败告警层（v4.0 零单点故障 + 欧路双向闭环） ----------
const R2_DRILLS_INDEX_KEY = "drills/index.json";
const R2_CRON_STATUS_KEY = "ops/cron-status.json";
const R2_EUDIC_META_KEY = "ops/eudic-meta.json";
const R2_EUDIC_SNAPSHOT_KEY = "ops/eudic-snapshot.json";
const R2_EUDIC_AUTOSYNC_KEY = "ops/eudic-autosync-log.json";
const R2_DAILY_SENTENCES_KEY = "ops/daily-sentences-feed.json";
const EUDIC_CORE_BOOK_NAME = "01_核心高频与实战词";

function isSentenceOnlyModel(m) {
  return m === "manual_sentence" || m === "auto_sentence";
}

const EUDIC_STOPWORDS = new Set([
  "a", "an", "the", "is", "am", "are", "was", "were", "be", "been", "being",
  "to", "of", "in", "on", "at", "by", "for", "with", "from", "into", "onto", "upon", "about", "after", "before", "over", "under", "out", "off", "down", "up", "as",
  "it", "its", "this", "that", "these", "those", "he", "she", "we", "they", "you", "me", "him", "her", "us", "them", "myself", "yourself", "himself", "herself",
  "my", "your", "his", "our", "their", "mine", "yours", "ours", "theirs", "and", "or", "but", "so", "if", "not", "no", "yes", "nor", "yet", "than", "then",
  "do", "does", "did", "done", "doing", "have", "has", "had", "having", "will", "would", "can", "could", "may", "might", "must", "shall", "should",
  "very", "just", "only", "also", "too", "here", "there", "now", "when", "where", "what", "who", "whom", "whose", "which", "how", "why",
  "good", "bad", "big", "small", "new", "old", "day", "days", "time", "times", "year", "years", "week", "month", "today", "tomorrow", "yesterday", "tonight", "night", "morning",
  "work", "make", "made", "get", "got", "go", "goes", "went", "gone", "come", "came", "see", "saw", "seen", "know", "knew", "known", "say", "said", "tell", "told",
  "want", "need", "think", "thought", "feel", "felt", "look", "take", "took", "give", "gave", "find", "found", "call", "try", "ask", "put", "let", "help", "talk", "turn", "start", "show", "hear", "play", "run", "move", "live", "pay", "paid", "buy", "bought", "use", "used", "keep", "kept",
  "like", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "first", "second", "last", "next", "half",
  "more", "most", "some", "any", "all", "many", "much", "few", "less", "each", "every", "both", "such", "same", "own", "other", "another",
  "well", "really", "actually", "still", "even", "ever", "never", "always", "again", "back", "away", "right", "left", "long", "high", "little", "great", "best", "better", "hard", "real", "true", "free", "full", "open", "close",
  "thing", "things", "people", "person", "man", "men", "woman", "way", "lot", "lots", "sir", "mr", "mrs", "ms", "dr", "yeah", "yep", "nope", "ok", "okay", "oh", "ah", "uh", "um", "hey", "hi", "hello", "bye", "thank", "thanks", "please", "sorry", "sure",
  "son", "dad", "mom", "car", "job", "home", "house", "room", "money", "name", "life", "hand", "part", "place", "world", "point", "line", "side", "head", "eye", "eyes"
]);

// 常见教材对话人名/拼写错误黑名单（绝不自动塞进核心词本）
const EUDIC_PROPER_NOUN_NOISE = new Set([
  "corlone", "corleone", "charlie", "aaron", "jill", "mckenna", "liv", "sally", "john",
  "darren", "rebecca", "sarah", "paul", "greg", "emma", "louise", "duncan", "tom",
  "lucille", "carrington", "joanna", "brighton", "snowdon", "nicholas", "nicolas", "cage", "eddy", "andrea"
]);

function isWorthSyncingToEudic(rawWord, { allowManualShort = false } = {}) {
  const clean = String(rawWord || "")
    .replace(/[\u4e00-\u9fff（(].*$/g, "")
    .trim()
    .replace(/^[^a-zA-Z]+|[^a-zA-Z'-]+$/g, "")
    .replace(/\s+/g, " ");
  if (!clean || clean.length > 42) return "";
  if (!/[a-zA-Z]{2,}/.test(clean)) return "";
  const lower = clean.toLowerCase();
  const parts = lower.split(" ");
  if (parts.length > 5) return "";
  // 拦截常见缩写（i'm / don't / it's / you're / we've / can't 等）
  if (parts.length === 1 && /'(m|s|re|ve|ll|d|t)$/.test(lower)) return "";
  // 单词自动同步门槛：必须 ≥4 字母（杜绝 my/in/to/an/at/lot/can/has 等），短语（≥2词）放行！
  const minSingleLen = allowManualShort ? 3 : 4;
  if (parts.length === 1 && lower.length < minSingleLen) return "";
  if (parts.length === 1 && (EUDIC_STOPWORDS.has(lower) || EUDIC_PROPER_NOUN_NOISE.has(lower))) return "";
  if (parts.every((p) => EUDIC_STOPWORDS.has(p) || EUDIC_PROPER_NOUN_NOISE.has(p))) return "";
  return clean;
}

function shanghaiTimeStr() {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(new Date());
}

async function appendEudicAutoSyncLog(env, entry) {
  if (!env.AUDIO_BUCKET || !entry || !entry.pushed) return;
  try {
    const cur = await r2GetJson(env, R2_EUDIC_AUTOSYNC_KEY, { items: [] });
    const items = Array.isArray(cur?.items) ? cur.items : [];
    items.unshift({
      at: new Date().toISOString(),
      date: shanghaiToday(),
      time_cst: shanghaiTimeStr(),
      source: String(entry.source || "系统自动").slice(0, 32),
      pushed: Number(entry.pushed) || 0,
      words: Array.isArray(entry.words) ? entry.words.slice(0, 12) : [],
      categoryName: String(entry.categoryName || EUDIC_CORE_BOOK_NAME)
    });
    await r2PutJson(env, R2_EUDIC_AUTOSYNC_KEY, { updatedAt: new Date().toISOString(), items: items.slice(0, 40) }, "private, no-cache");
  } catch {}
}

const EUDIC_AUTO_DAILY_CAP = 8;

async function autoSyncHighValueWordsToEudic(
  env,
  candidates,
  { source = "系统自动", defaultContext = "", maxItems = 5, categoryName = EUDIC_CORE_BOOK_NAME, star = 3, enabled = true } = {}
) {
  if (!enabled || !env.EUDIC_API_TOKEN) {
    return { ok: false, configured: !!env.EUDIC_API_TOKEN, pushed: 0, words: [], skipped: !enabled };
  }
  // 每日自动同步硬上限保护（默认 8 词/天，防止囤词重新撑爆「01_核心高频与实战词」！）
  const today = shanghaiToday();
  let todayAutoCount = 0;
  try {
    const curLog = await r2GetJson(env, R2_EUDIC_AUTOSYNC_KEY, { items: [] });
    const todayWords = new Set(
      (Array.isArray(curLog?.items) ? curLog.items : [])
        .filter((x) => x.date === today && x.source !== "手动推送")
        .flatMap((x) => x.words || [])
        .map((w) => String(w).toLowerCase())
    );
    todayAutoCount = todayWords.size;
  } catch {}
  const remainingQuota = Math.max(0, EUDIC_AUTO_DAILY_CAP - todayAutoCount);
  if (remainingQuota <= 0) {
    return {
      ok: true,
      configured: true,
      pushed: 0,
      words: [],
      capped: true,
      dailyCap: EUDIC_AUTO_DAILY_CAP,
      message: `今日自动同步已达 ${EUDIC_AUTO_DAILY_CAP} 词护栏上限（防词本膨胀，仍可手动精选推送）`
    };
  }
  const effectiveMax = Math.min(maxItems, remainingQuota);
  const arr = Array.isArray(candidates) ? candidates : [candidates];
  const filtered = [];
  const seen = new Set();
  for (const c of arr) {
    const rawW = typeof c === "string" ? c : (c?.word || c?.phrase || c?.term || "");
    const clean = isWorthSyncingToEudic(rawW);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const ctx = String((typeof c === "object" && (c?.context_line || c?.example_en)) || defaultContext || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 260);
    filtered.push({
      word: clean,
      context_line: ctx,
      star: Math.max(1, Math.min(5, Number((typeof c === "object" && c?.star) || star) || 3))
    });
    if (filtered.length >= effectiveMax) break;
  }
  if (!filtered.length) {
    return { ok: true, configured: true, pushed: 0, words: [] };
  }
  try {
    const res = await pushWordsToEudic(env, filtered, categoryName, defaultContext, { source });
    if (res.ok && res.pushed > 0) {
      await appendEudicAutoSyncLog(env, {
        source,
        pushed: res.pushed,
        words: res.words,
        categoryName: res.categoryName
      });
    }
    return res;
  } catch (e) {
    return { ok: false, configured: true, pushed: 0, words: [], error: e.message || String(e) };
  }
}

async function syncEudicDailySnapshot(env, { force = false } = {}) {
  const today = shanghaiToday();
  const prev = await r2GetJson(env, R2_EUDIC_SNAPSHOT_KEY, null);
  if (!env.EUDIC_API_TOKEN) {
    return { ok: false, configured: false, snapshot: prev, message: "未配置 EUDIC_API_TOKEN" };
  }
  if (!force && prev && prev.synced_at) {
    const ageMs = Date.now() - Date.parse(prev.synced_at);
    if (ageMs >= 0 && ageMs < 6 * 3600 * 1000 && prev.synced_date === today) {
      return { ok: true, configured: true, cached: true, snapshot: prev };
    }
  }
  try {
    const catRes = await eudicApiFetch(env, "/studylist/category?language=en");
    const cats = Array.isArray(catRes?.data) ? catRes.data : (Array.isArray(catRes) ? catRes : []);
    const core =
      cats.find((c) => String(c?.name || "").trim() === EUDIC_CORE_BOOK_NAME) ||
      cats.find((c) => String(c?.name || "").includes("核心高频")) ||
      cats.find((c) => String(c?.id) === "0") ||
      cats[0] ||
      { id: "0", name: EUDIC_CORE_BOOK_NAME };
    const coreId = String(core.id ?? "0");
    const coreName = String(core.name || EUDIC_CORE_BOOK_NAME);

    // 同步刷新分类缓存
    await r2PutJson(env, R2_EUDIC_META_KEY, {
      categoryId: coreId,
      categoryName: coreName,
      totalCategories: cats.length,
      updatedAt: new Date().toISOString()
    }, "private, no-cache").catch(() => {});

    // 拉取核心词本词条（最多 6 页 × 100 = 600 词，个人核心词本秒级拉全）
    const allItems = [];
    for (let page = 1; page <= 6; page++) {
      const wRes = await eudicApiFetch(
        env,
        `/studylist/words/${encodeURIComponent(coreId)}?language=en&page=${page}&page_size=100`
      );
      const batch = Array.isArray(wRes?.data) ? wRes.data : (Array.isArray(wRes) ? wRes : []);
      for (const it of batch) {
        const w = typeof it === "string" ? it : String(it?.word || "").trim();
        if (!w) continue;
        allItems.push({
          word: w,
          add_time: typeof it === "object" ? String(it?.add_time || it?.addTime || "") : "",
          star: typeof it === "object" ? Number(it?.star || 0) : 0
        });
      }
      if (batch.length < 100) break;
    }

    // 拉取欧路最新笔记（官方 /studylist/notes 接口，捕获你在欧路里刚查词记下的笔记）
    let recentNotesWords = [];
    try {
      const nRes = await eudicApiFetch(env, "/studylist/notes?language=en&page=1&page_size=20");
      const nList = Array.isArray(nRes?.data) ? nRes.data : (Array.isArray(nRes) ? nRes : []);
      recentNotesWords = nList
        .map((n) => String(n?.word || n?.title || "").trim())
        .filter(isPracticalActivationWord)
        .slice(0, 12);
    } catch {}

    const d7 = addDaysYmd(today, -6);
    const sorted = allItems.slice().sort((a, b) => String(b.add_time || "").localeCompare(String(a.add_time || "")));
    const recentWords = sorted.map((x) => x.word).filter(isPracticalActivationWord).slice(0, 25);
    const byAddTime7d = sorted
      .filter((x) => x.add_time && String(x.add_time).slice(0, 10) >= d7)
      .map((x) => x.word)
      .filter(isPracticalActivationWord);

    const prevSet = new Set(Array.isArray(prev?.sample_words_lower) ? prev.sample_words_lower : []);
    const diffNewWords = prevSet.size
      ? allItems.map((x) => x.word).filter((w) => !prevSet.has(w.toLowerCase()) && isPracticalActivationWord(w))
      : [];
    const newWords7d = [...new Set([...byAddTime7d, ...diffNewWords])].slice(0, 20);
    const prevCount = Number(prev?.core_count);
    const deltaFromPrev = Number.isFinite(prevCount) ? allItems.length - prevCount : 0;

    const snapshot = {
      synced_at: new Date().toISOString(),
      synced_date: today,
      synced_time_cst: shanghaiTimeStr(),
      category_id: coreId,
      category_name: coreName,
      total_categories: cats.length,
      categories: cats.slice(0, 12).map((c) => ({ id: String(c?.id ?? ""), name: String(c?.name || "") })),
      core_count: allItems.length,
      core_count_capped: allItems.length >= 600,
      delta_from_prev: deltaFromPrev,
      recent_words: recentWords,
      new_words_7d: newWords7d,
      recent_notes_words: recentNotesWords,
      sample_words_lower: allItems.slice(0, 600).map((x) => x.word.toLowerCase())
    };
    await r2PutJson(env, R2_EUDIC_SNAPSHOT_KEY, snapshot, "private, no-cache").catch(() => {});

    // 每日落库 1 条轻快照至 Supabase study_events (page = 'eudic_snapshot') 以便回溯历史趋势
    try {
      const existsToday = await sbAdminGet(env, "study_events", `page=eq.eudic_snapshot&event_date=eq.${today}&select=id&limit=1`);
      if (!Array.isArray(existsToday) || !existsToday.length) {
        const hourCst = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Shanghai", hour: "2-digit", hour12: false }).format(new Date())) || 7;
        await sbAdminInsert(env, "study_events", {
          event_date: today,
          hour_cst: hourCst,
          page: "eudic_snapshot",
          event_type: "daily_pull",
          duration_sec: 0,
          meta: {
            category_name: coreName,
            core_count: allItems.length,
            total_categories: cats.length,
            delta_from_prev: deltaFromPrev,
            new_words_7d: newWords7d.slice(0, 10),
            recent_notes_words: recentNotesWords.slice(0, 8)
          }
        });
      }
    } catch {}

    return { ok: true, configured: true, cached: false, snapshot };
  } catch (e) {
    return { ok: false, configured: true, snapshot: prev, error: e.message || String(e) };
  }
}

async function getEudicDashboardData(env, { force = false } = {}) {
  const [snapRes, logDoc] = await Promise.all([
    syncEudicDailySnapshot(env, { force }),
    r2GetJson(env, R2_EUDIC_AUTOSYNC_KEY, { items: [] })
  ]);
  const today = shanghaiToday();
  const items = Array.isArray(logDoc?.items) ? logDoc.items : [];
  const todayItems = items.filter((x) => x.date === today);
  const todayWords = [...new Set(todayItems.flatMap((x) => x.words || []))];
  const snap = snapRes.snapshot ? { ...snapRes.snapshot } : null;
  if (snap) delete snap.sample_words_lower;
  return {
    ok: snapRes.ok || !!snap,
    configured: !!env.EUDIC_API_TOKEN,
    cached: !!snapRes.cached,
    error: snapRes.error || "",
    snapshot: snap,
    today_autosync: {
      count: todayWords.length,
      events: todayItems.length,
      words: todayWords.slice(0, 15),
      items: todayItems.slice(0, 8)
    },
    recent_autosync: items.slice(0, 15)
  };
}

// 来自小海兄 Murphy 蓝皮书 Units 1–43 真实扫描批改提炼的 9 条高频语法错点基线
const MURPHY_TOP_9_RULES = [
  "1. 第三人称单数漏 -s / has / does（he phones, the river flows, does it take）",
  "2. have done（强调结果/数量）与 have been doing（强调持续）分不清",
  "3. have/has 后接过去分词（have known / written / seen，绝不用 have knew / wrote）",
  "4. 常用不规则过去式（took, slept, fell, threw, caught, spent, flew, made, felt）",
  "5. 状态动词不用进行时（know, consist, believe, understand）",
  "6. It's ... since + 一般过去时；for + 时间段",
  "7. 过去分词不熟（forgotten, known, worn, woken, stolen, chosen）",
  "8. 虚拟语气与 wish（if + 过去时 / had done，wish 往后退一个时态）",
  "9. 基本书写纪律（句首大写、冠词 a/an/the 遗漏、完整主谓结构）",
  "10. 【Andrea 外教 6 课高频纠错】严禁 be + 动词原形（如 I'm feel / I am work，必须用 I feel / We get along well）",
  "11. 【Andrea 外教 6 课高频纠错】讲日常习惯用一般现在时、过去习惯用 used to，严禁乱用 will（I work 13 hours every day，不是 I will work）",
  "12. 【Andrea 外教 6 课高频纠错】高频易混词对与 -ed/-ing 形容词（stay at vs live at a hotel、rent vs lease、tired vs tiring: Work is tiring、every other week、There's one not far from here）"
].join("\n");

// 植入小海兄《学习路线校验机制》信号闸门，杜绝焦虑制造假信号
const SIGNAL_GATE_RULE = `【学习路线校验信号闸门（铁律）】：
1. 感觉不是信号：必须有客观数字 + 跨检查点趋势 + 执行率 >=80% 才允许调方法；
2. 若近 14 天有效执行率不足 60% 或睡眠/精力亮红灯，问题 100% 是执行过载或杂事劫持，严禁建议推翻路线、换新教材或加量，只给「缩回 15-20 分钟最小原子闭环 + 保睡眠」的指令；
3. 当前阶段（4.25 -> 5.5）核心战略是「激活 8,490 词存量、打通开口与微日记输出、补齐长难句阅读短板」，绝不提前强推 C1 书面长难句或盲目刷全套雅思模考。`;

// ---------- 欧路词典 OpenAPI 双向闭环引擎（需本机配置 wrangler secret put EUDIC_API_TOKEN） ----------
async function eudicApiFetch(env, path, { method = "GET", body = null } = {}) {
  const token = String(env.EUDIC_API_TOKEN || "").trim();
  if (!token) throw new Error("EUDIC_API_TOKEN not configured");
  const resp = await fetch(`https://api.frdic.com/api/open/v1${path}`, {
    method,
    headers: {
      Authorization: token,
      "Content-Type": "application/json",
      "User-Agent": "ailearn-api-v4"
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await resp.text().catch(() => "");
  let data = null;
  try { data = JSON.parse(text); } catch {}
  if (!resp.ok) {
    throw new Error(`Eudic API ${resp.status}: ${(data?.message || text || "error").slice(0, 160)}`);
  }
  return data || {};
}

async function resolveEudicCoreCategory(env, preferredName = EUDIC_CORE_BOOK_NAME, { forceRefresh = false } = {}) {
  if (!env.EUDIC_API_TOKEN) return null;
  if (!forceRefresh) {
    const cached = await r2GetJson(env, R2_EUDIC_META_KEY, null);
    if (cached && cached.categoryId && cached.categoryName === preferredName && cached.updatedAt) {
      const ageMs = Date.now() - Date.parse(cached.updatedAt);
      if (ageMs >= 0 && ageMs < 12 * 3600 * 1000) return cached;
    }
  }
  const res = await eudicApiFetch(env, "/studylist/category?language=en");
  const list = Array.isArray(res?.data) ? res.data : (Array.isArray(res) ? res : []);
  const hit =
    list.find((c) => String(c?.name || "").trim() === preferredName) ||
    list.find((c) => String(c?.name || "").includes("核心高频")) ||
    list.find((c) => String(c?.id) === "0") ||
    list[0] ||
    { id: "0", name: "我的生词本" };
  const meta = {
    categoryId: String(hit.id ?? "0"),
    categoryName: String(hit.name || preferredName),
    totalCategories: list.length,
    updatedAt: new Date().toISOString()
  };
  await r2PutJson(env, R2_EUDIC_META_KEY, meta, "private, no-cache").catch(() => {});
  return meta;
}

async function pushWordsToEudic(env, words, categoryName = EUDIC_CORE_BOOK_NAME, defaultContextLine = "", { source = "XHX Learn", allowManualShort = false } = {}) {
  if (!env.EUDIC_API_TOKEN) {
    return { ok: false, configured: false, pushed: 0, message: "尚未配置 EUDIC_API_TOKEN（本机终端运行 wrangler secret put EUDIC_API_TOKEN 即可秒通）" };
  }
  const srcLabel = String(source || "XHX Learn").replace(/\s+/g, " ").trim().slice(0, 28);
  const formatCtx = (rawCtx) => {
    const c = String(rawCtx || "").replace(/\s+/g, " ").trim();
    if (!c) return `[XHX Learn · ${srcLabel}]`.slice(0, 260);
    if (c.includes("XHX Learn")) return c.slice(0, 260);
    return `[XHX Learn · ${srcLabel}] ${c}`.slice(0, 260);
  };
  const fallbackCtx = String(defaultContextLine || "").replace(/\s+/g, " ").trim();
  const rawArr = Array.isArray(words) ? words : [words];
  const dedup = new Map();
  let filteredOut = 0;
  for (const item of rawArr) {
    const rawW = typeof item === "string" ? item : item?.word;
    const cleanW = isWorthSyncingToEudic(rawW, { allowManualShort });
    if (!cleanW) {
      filteredOut++;
      continue;
    }
    const key = cleanW.toLowerCase();
    const rawCtx = String((typeof item === "object" && item?.context_line) || fallbackCtx).replace(/\s+/g, " ").trim();
    const ctx = formatCtx(rawCtx);
    const star = Math.max(1, Math.min(5, Number(typeof item === "object" ? item?.star : 3) || 3));
    if (!dedup.has(key) || (rawCtx && !dedup.get(key)._hasRealCtx)) {
      dedup.set(key, { word: cleanW, context_line: ctx, star, _hasRealCtx: !!rawCtx });
    }
  }
  const items = [...dedup.values()].slice(0, 15);
  if (!items.length) {
    return { ok: true, configured: true, pushed: 0, filteredOut, message: "均已过滤基础词/人名噪声，无需写入欧路核心本" };
  }
  const meta = await resolveEudicCoreCategory(env, categoryName);
  // 1) 先批量入指定核心生词本分组
  await eudicApiFetch(env, "/studylist/words", {
    method: "POST",
    body: {
      id: meta.categoryId,
      language: "en",
      words: items.map((x) => x.word)
    }
  });
  // 2) 对带真实语境例句的词条，逐条写入 context_line 与星级（欧路官方单字接口）
  const withCtx = items.filter((x) => x.context_line).slice(0, 10);
  let contextAttached = 0;
  if (withCtx.length) {
    const results = await Promise.allSettled(
      withCtx.map((x) =>
        eudicApiFetch(env, "/studylist/word", {
          method: "POST",
          body: {
            language: "en",
            word: x.word,
            star: x.star,
            context_line: x.context_line
          }
        })
      )
    );
    contextAttached = results.filter((r) => r.status === "fulfilled").length;
  }
  return {
    ok: true,
    configured: true,
    pushed: items.length,
    contextAttached,
    words: items.map((x) => x.word),
    categoryId: meta.categoryId,
    categoryName: meta.categoryName
  };
}

function isPracticalActivationWord(w) {
  const s = String(w || "").trim();
  if (s.length < 3 || s.length > 26) return false;
  if (!/^[a-zA-Z][a-zA-Z\s'-]+$/.test(s)) return false;
  // 过滤生僻拉丁/超长冷门词（如 pronunciamento）与单字母噪声
  const parts = s.split(/\s+/);
  if (parts.length === 1 && s.length > 13) return false;
  if (/^(pronunciamento|antidisestablishment|sesquipedalian|perspicacious|obstreperous)$/i.test(s)) return false;
  return true;
}

async function fetchEudicCoreWords(env, limit = 40) {
  if (!env.EUDIC_API_TOKEN) {
    return { ok: false, configured: false, words: [] };
  }
  try {
    const meta = await resolveEudicCoreCategory(env, EUDIC_CORE_BOOK_NAME);
    const res = await eudicApiFetch(env, `/studylist/words/${encodeURIComponent(meta.categoryId)}?language=en&page=1&page_size=${Math.min(100, Math.max(30, limit * 2))}`);
    const raw = Array.isArray(res?.data) ? res.data : (Array.isArray(res) ? res : []);
    const words = raw
      .map((item) => (typeof item === "string" ? item : String(item?.word || "")).trim())
      .filter(isPracticalActivationWord)
      .slice(0, limit);
    return { ok: true, configured: true, categoryId: meta.categoryId, categoryName: meta.categoryName, words };
  } catch (e) {
    return { ok: false, configured: true, words: [], error: e.message || String(e) };
  }
}

async function r2GetJson(env, key, fallback = null) {
  if (!env.AUDIO_BUCKET) return fallback;
  try {
    const obj = await env.AUDIO_BUCKET.get(key);
    if (!obj) return fallback;
    return await obj.json();
  } catch {
    return fallback;
  }
}

async function r2PutJson(env, key, data, cacheControl = "public, max-age=60") {
  if (!env.AUDIO_BUCKET) throw new Error("AUDIO_BUCKET not bound");
  await env.AUDIO_BUCKET.put(key, JSON.stringify(data, null, 2) + "\n", {
    httpMetadata: {
      contentType: "application/json; charset=utf-8",
      cacheControl
    }
  });
}

async function sendOpsAlertEmail(env, { job, summary, detail }) {
  if (!env.RESEND_API_KEY || !env.REMINDER_TO_EMAIL) return "not_configured";
  const today = shanghaiToday();
  const statusDoc = (await r2GetJson(env, R2_CRON_STATUS_KEY, {})) || {};
  const alertMap = statusDoc.lastAlerts || {};
  const dedupeKey = `${job}:${today}:${String(summary || "").slice(0, 40)}`;
  if (alertMap[dedupeKey]) return "deduped_today";

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;max-width:560px;margin:0 auto;padding:20px;color:#171a18">
      <div style="background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;padding:10px 12px;border-radius:10px;font-weight:700;margin-bottom:14px">
        🚨 XHX Learn 定时流水线运维告警（${today}）
      </div>
      <p style="margin:0 0 8px"><b>任务名称：</b>${job}</p>
      <p style="margin:0 0 8px"><b>异常摘要：</b>${summary}</p>
      <pre style="background:#f5f6f2;border:1px solid #e4e7df;padding:10px;border-radius:8px;white-space:pre-wrap;word-break:break-word;font-size:12px">${String(detail || "").slice(0, 1200)}</pre>
      <p style="color:#6f7872;font-size:12px;margin-top:14px">
        提示：你可以登录 <a href="${env.SITE_URL}">${env.SITE_URL}</a> → 点击右上角账号弹窗 → 点击「🩺 一键系统体检」或「⚡ 手动触发今日自适应出题」排查恢复。
      </p>
    </div>`;
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: env.REMINDER_FROM || "XHX Learn Coach <coach@xiaohaixiong.com>",
        to: [env.REMINDER_TO_EMAIL],
        subject: `🚨 [XHX Learn 告警] ${job} 异常 (${today})`,
        html
      })
    });
    if (r.ok) {
      alertMap[dedupeKey] = new Date().toISOString();
      // 仅保留最近 20 条去重键
      const ks = Object.keys(alertMap).slice(-20);
      const trimmed = {};
      for (const k of ks) trimmed[k] = alertMap[k];
      statusDoc.lastAlerts = trimmed;
      await r2PutJson(env, R2_CRON_STATUS_KEY, statusDoc, "private, no-cache").catch(() => {});
      return "sent";
    }
    return `error_${r.status}`;
  } catch (e) {
    return `error:${e.message || e}`;
  }
}

async function recordCronStatus(env, jobName, entry) {
  try {
    const cur = (await r2GetJson(env, R2_CRON_STATUS_KEY, {})) || {};
    cur.jobs = cur.jobs || {};
    cur.jobs[jobName] = entry;
    const hist = Array.isArray(cur.history) ? cur.history : [];
    hist.unshift({ job: jobName, ...entry });
    cur.history = hist.slice(0, 20);
    cur.updatedAt = new Date().toISOString();
    await r2PutJson(env, R2_CRON_STATUS_KEY, cur, "private, no-cache");
  } catch {}
}

async function runGuardedCron(env, jobName, fn) {
  const t0 = Date.now();
  const today = shanghaiToday();
  try {
    const res = await fn();
    const warnings = Array.isArray(res?.warnings) ? res.warnings : [];
    const ok = res?.ok !== false;
    const entry = {
      today,
      ranAt: new Date().toISOString(),
      ok,
      skipped: !!res?.skipped,
      reason: res?.reason || (ok ? "ok" : "failed"),
      warnings,
      durationMs: Date.now() - t0
    };
    await recordCronStatus(env, jobName, entry);
    if (!ok || warnings.length > 0) {
      await sendOpsAlertEmail(env, {
        job: jobName,
        summary: !ok ? (res?.error || res?.reason || "任务返回失败") : `任务已完成主流程但存在降级警告 (${warnings.length})`,
        detail: JSON.stringify(res, null, 2)
      });
    }
    return res;
  } catch (e) {
    const errMsg = String(e?.message || e);
    const entry = {
      today,
      ranAt: new Date().toISOString(),
      ok: false,
      error: errMsg.slice(0, 400),
      durationMs: Date.now() - t0
    };
    await recordCronStatus(env, jobName, entry);
    await sendOpsAlertEmail(env, {
      job: jobName,
      summary: "定时任务抛出未捕获异常",
      detail: errMsg
    });
    return { ok: false, error: errMsg };
  }
}

async function recordServerCheckin(env, { activity, seconds = 60, score = null, mode = "quick_3min" }) {
  const today = shanghaiToday();
  try {
    const existing = await sbAdminGet(env, "daily_checkins", `checkin_date=eq.${today}&limit=1`);
    const cur = existing[0] || {
      checkin_date: today,
      mode,
      activities: [],
      total_seconds: 0,
      best_score: null
    };
    const acts = Array.isArray(cur.activities) ? [...cur.activities] : [];
    if (activity && !acts.includes(activity)) acts.push(activity);
    const totalSec = (cur.total_seconds || 0) + Math.max(20, Math.round(seconds || 60));
    const bestScore =
      score != null
        ? cur.best_score != null
          ? Math.max(cur.best_score, score)
          : score
        : cur.best_score;
    await sbAdminUpsert(
      env,
      "daily_checkins",
      {
        checkin_date: today,
        mode: totalSec >= 600 || cur.mode === "standard_15min" ? "standard_15min" : mode,
        activities: acts,
        total_seconds: totalSec,
        best_score: bestScore,
        updated_at: new Date().toISOString()
      },
      "checkin_date"
    );
  } catch {}
}

// ---------- 错题薄弱点归类（与前端 shared/config.js 同口径） ----------
const WK_ARTICLES = new Set(["a", "an", "the"]);
const WK_IRREG = new Set([
  "went", "saw", "took", "got", "made", "came", "gave", "found", "thought", "told",
  "said", "left", "felt", "knew", "heard", "began", "brought", "became", "ran", "sat",
  "stood", "wrote", "was", "were", "had", "did", "lost", "woke", "slept", "kept",
  "spent", "built", "sent", "paid", "met", "read", "grew", "drove", "spoke", "broke",
  "chose", "forgot", "understood", "won", "held", "bought", "caught", "taught", "fell"
]);
const WK_PREPS = new Set([
  "in", "on", "at", "to", "of", "for", "with", "from", "by", "about", "into", "over",
  "under", "after", "before", "between", "through", "during", "behind", "near", "up", "down", "off", "out"
]);

function wkClassify(word) {
  const w = String(word || "").toLowerCase().replace(/[^a-z']/g, "");
  if (!w) return null;
  if (WK_ARTICLES.has(w)) return "articles";
  if (WK_IRREG.has(w) || (w.length > 3 && w.endsWith("ed") && !/^(bed|red|fed|led|wed|shed|fled|need|seed|feed|speed|bleed|breed|hundred)$/.test(w))) {
    return "ed";
  }
  if (WK_PREPS.has(w)) return "prep";
  if (w.length > 3 && w.endsWith("s") && !/(ss|us|is|as|os|this|was|has|his|its|yes|thus|plus)$/.test(w)) {
    return "s";
  }
  return "content";
}

// ---------- 聚合真实学习画像 + 计算 Stage 1 毕业证据 + 自适应难度 ----------
async function collectLearnerProfile(env) {
  const today = shanghaiToday();
  const d7 = addDaysYmd(today, -6);
  const d14 = addDaysYmd(today, -13);

  const [
    drills,
    sdRows,
    readSess,
    readMarks,
    epSess,
    srsRows,
    checkins,
    grammarRows,
    speakRows,
    writeRows,
    ieltsRows,
    diaryRows,
    habitRows,
    currRows,
    eventRows,
    italkiRows,
    eudicSnap
  ] = await Promise.all([
    sbAdminGet(env, "drill_sessions", "select=drill_date,finished_at,total_seconds,modules&finished_at=not.is.null&order=finished_at.desc&limit=25"),
    sbAdminGet(env, "sentence_dictations", "select=drill_date,expected,actual,score,mistakes&order=drill_date.desc&limit=80"),
    sbAdminGet(env, "reading_sessions", "select=article_id,read_date,total_seconds,quiz_score,passed&order=created_at.desc&limit=25"),
    sbAdminGet(env, "reading_marks", "select=text,meaning,kind,marked,tap_count,read_date&marked=eq.true&order=created_at.desc&limit=25"),
    sbAdminGet(env, "englishpod_sessions", "select=chapter,study_date,error_types&error_types=not.is.null&order=created_at.desc&limit=10"),
    sbAdminGet(env, "vocab_srs", "select=term,due_date,lapses,reps,source&order=lapses.desc&limit=200"),
    sbAdminGet(env, "daily_checkins", `checkin_date=gte.${d14}&order=checkin_date.desc&limit=20`),
    sbAdminGet(env, "grammar_progress", "select=id,studied_page,reviewed_page,recent_results&limit=5"),
    sbAdminGet(env, "speaking_sessions", "select=speak_date,category,prompt_en,band_est,seconds&order=created_at.desc&limit=15"),
    sbAdminGet(env, "writing_drills", "select=write_date,target_words,score&order=created_at.desc&limit=15"),
    sbAdminGet(env, "ielts_attempts", "select=attempt_date,module,task_type,band_est&order=created_at.desc&limit=20"),
    sbAdminGet(env, "diary_entries", "select=entry_date,extracted_words,error_density,golden_sentence,shadow_score&order=created_at.desc&limit=15"),
    sbAdminGet(env, "daily_habit_logs", `log_date=gte.${d14}&order=log_date.desc&limit=20`),
    sbAdminGet(env, "curriculum_progress", "select=item_key,kind,status,accuracy&limit=150"),
    sbAdminGet(env, "study_events", `event_date=gte.${d14}&page=not.in.(ai_billing,ai_budget_cfg,eudic_snapshot)&order=created_at.desc&limit=300`),
    sbAdminGet(env, "italki_lessons", "select=id,lesson_date,lesson_time,teacher,status,prep_topic,prep_a2_num,teacher_summary&order=lesson_date.desc&limit=12"),
    r2GetJson(env, R2_EUDIC_SNAPSHOT_KEY, null)
  ]);

  const dictScores = drills
    .map((d) => Number(d?.modules?.dictation?.score))
    .filter((n) => Number.isFinite(n));
  const recent10 = dictScores.slice(0, 10);
  const recent7 = dictScores.slice(0, 7);
  const prev7 = dictScores.slice(7, 14);
  const avg10 = recent10.length ? Math.round((recent10.reduce((a, b) => a + b, 0) / recent10.length) * 10) / 10 : null;
  const avg7 = recent7.length ? Math.round((recent7.reduce((a, b) => a + b, 0) / recent7.length) * 10) / 10 : null;
  const avgPrev7 = prev7.length ? Math.round((prev7.reduce((a, b) => a + b, 0) / prev7.length) * 10) / 10 : null;

  const catCounts = { ed: 0, prep: 0, articles: 0, s: 0, content: 0 };
  let edErrors7d = 0;
  let totalMistakes7d = 0;
  const mistakeFreq = new Map();

  for (const r of sdRows) {
    const in7d = r.drill_date && r.drill_date >= d7;
    for (const m of r.mistakes || []) {
      const exp = String(m.expected || "").trim();
      if (!exp || exp.startsWith("(")) continue;
      const cat = wkClassify(exp) || "content";
      catCounts[cat] = (catCounts[cat] || 0) + 1;
      if (in7d) {
        totalMistakes7d++;
        if (cat === "ed") edErrors7d++;
      }
      if (exp.length > 2) {
        const k = exp.toLowerCase();
        mistakeFreq.set(k, (mistakeFreq.get(k) || 0) + 1);
      }
    }
  }

  // 合并听写错词 + EnglishPod B类词 + SRS 高遗忘词 + 阅读标星词
  const epBWords = [];
  for (const ep of epSess) {
    for (const w of ep?.error_types?.B?.words || []) {
      if (w) epBWords.push(String(w).trim());
    }
  }
  const srsDueCount = srsRows.filter((c) => c.due_date && c.due_date <= today).length;
  const srsHardWords = srsRows.filter((c) => (c.lapses || 0) > 0).slice(0, 8).map((c) => c.term);
  const topMistakeWords = [...mistakeFreq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([w]) => w);
  const starReadingWords = readMarks.filter((m) => m.kind !== "sentence").slice(0, 8).map((m) => m.text);
  const diaryWords = (diaryRows || []).flatMap((d) => (Array.isArray(d.extracted_words) ? d.extracted_words : [])).slice(0, 8);
  const eudicFreshWords = [
    ...(Array.isArray(eudicSnap?.new_words_7d) ? eudicSnap.new_words_7d.slice(0, 5) : []),
    ...(Array.isArray(eudicSnap?.recent_notes_words) ? eudicSnap.recent_notes_words.slice(0, 4) : [])
  ];
  const targetVocab = [...new Set([...eudicFreshWords, ...diaryWords.slice(0, 4), ...epBWords.slice(0, 4), ...topMistakeWords.slice(0, 6), ...srsHardWords.slice(0, 4), ...starReadingWords.slice(0, 4)])].slice(0, 14);

  const externalHabits14d = {
    eudic_days: (habitRows || []).filter((h) => h.eudic_done).length,
    listening_days: (habitRows || []).filter((h) => h.listening_done).length,
    listening_min_total: (habitRows || []).reduce((acc, h) => acc + (Number(h.listening_min) || (h.listening_done ? 20 : 0)), 0),
    italki_days: (habitRows || []).filter((h) => h.italki_done).length
  };
  const eudicSummary = eudicSnap
    ? {
        core_count: eudicSnap.core_count ?? null,
        delta_from_prev: eudicSnap.delta_from_prev ?? 0,
        new_words_7d: (eudicSnap.new_words_7d || []).slice(0, 8),
        recent_notes_words: (eudicSnap.recent_notes_words || []).slice(0, 6),
        synced_date: eudicSnap.synced_date || ""
      }
    : null;

  // 本周实战输出次数（口语 + 微写作 + 微日记 + 雅思专项写作/口语 + 真人外教）
  const speak7d = speakRows.filter((s) => s.speak_date && s.speak_date >= d7);
  const write7d = writeRows.filter((w) => w.write_date && w.write_date >= d7);
  const diary7d = (diaryRows || []).filter((d) => d.entry_date && d.entry_date >= d7);
  const italki7d = (habitRows || []).filter((h) => h.log_date && h.log_date >= d7 && h.italki_done);
  const ieltsOut7d = (ieltsRows || []).filter((a) => a.attempt_date && a.attempt_date >= d7 && (a.module === "writing" || a.module === "speaking"));
  const outputCount7d = speak7d.length + write7d.length + diary7d.length + italki7d.length + ieltsOut7d.length;
  const a2DoneCount = (currRows || []).filter((c) => c.kind === "a2_listening" && c.status === "done").length;
  const murphyDoneCount = (currRows || []).filter((c) => c.kind === "murphy_grammar" && c.status === "done").length;
  const murphyDebtDoneCount = (currRows || []).filter((c) => c.kind === "murphy_debt" && c.status === "done").length;
  const lowSleepDays7d = (habitRows || []).filter((h) => h.log_date && h.log_date >= d7 && Number(h.sleep_level) === 1).length;

  // v4.1 聚合近 14 天高信号学习行为轨迹（验证早间协议 B 是否落地）
  const firstHourByDate = new Map();
  const pageVisits = {};
  let startsCount = 0;
  let completesCount = 0;
  for (const evRow of eventRows || []) {
    const dt = evRow.event_date;
    const hr = Number(evRow.hour_cst);
    if (dt && Number.isFinite(hr)) {
      if (!firstHourByDate.has(dt) || hr < firstHourByDate.get(dt)) firstHourByDate.set(dt, hr);
    }
    if (evRow.page) pageVisits[evRow.page] = (pageVisits[evRow.page] || 0) + 1;
    if (evRow.event_type === "task_start") startsCount++;
    if (evRow.event_type === "task_complete") completesCount++;
  }
  const firstHours = [...firstHourByDate.values()];
  const earlyStartsBefore9 = firstHours.filter((h) => h >= 5 && h < 10).length;
  const lateStartsAfter20 = firstHours.filter((h) => h >= 20 || h < 5).length;
  const avgFirstHourCst = firstHours.length ? Math.round((firstHours.reduce((a, b) => a + b, 0) / firstHours.length) * 10) / 10 : null;
  const behavior = {
    trackedDays: firstHours.length,
    earlyStartsBefore9,
    lateStartsAfter20,
    avgFirstHourCst,
    pageVisits,
    startsCount,
    completesCount
  };
  const upcomingItalki = (italkiRows || []).find((r) => r.status === "scheduled" && r.lesson_date >= today) || null;
  const avgSpeakBand = speakRows.filter((s) => s.band_est != null).length
    ? Math.round((speakRows.filter((s) => s.band_est != null).slice(0, 6).reduce((a, b) => a + Number(b.band_est), 0) /
        Math.min(6, speakRows.filter((s) => s.band_est != null).length)) * 10) / 10
    : null;

  // 近 14 天活跃天数（仅统计核心有效学习，保温打卡单独衡量）
  const activeDates14d = new Set();
  for (const c of checkins) if (c.checkin_date) activeDates14d.add(c.checkin_date);
  for (const d of drills) if (d.drill_date && d.drill_date >= d14) activeDates14d.add(d.drill_date);
  for (const r of readSess) if (r.read_date && r.read_date >= d14) activeDates14d.add(r.read_date);
  for (const s of speakRows) if (s.speak_date && s.speak_date >= d14) activeDates14d.add(s.speak_date);
  for (const w of writeRows) if (w.write_date && w.write_date >= d14) activeDates14d.add(w.write_date);
  for (const d of diaryRows || []) if (d.entry_date && d.entry_date >= d14) activeDates14d.add(d.entry_date);
  for (const h of habitRows || []) if (h.log_date && h.log_date >= d14 && (h.italki_done || h.murphy_unit)) activeDates14d.add(h.log_date);
  for (const a of ieltsRows || []) if (a.attempt_date && a.attempt_date >= d14) activeDates14d.add(a.attempt_date);

  // 仅动态调节听写材料难度/语速，绝不再靠 6 次短听写自动宣称晋级 Stage 2 或捏造伪 IELTS 5.5！
  let targetLevel = "B1";
  let targetSpeed = 85;
  let shadowLevel = "A2";
  const stage = "Stage 1 (4.25→5.5 · 以 A2 12 课与独立盲测为准)";

  if (avg10 != null) {
    if (recent10.length >= 6 && avg10 >= 86 && edErrors7d <= 2) {
      targetLevel = "B2";
      targetSpeed = 95;
      shadowLevel = "B1";
    } else if (recent10.length >= 4 && avg10 >= 80) {
      targetLevel = "B1+";
      targetSpeed = 90;
      shadowLevel = "A2+";
    } else if (avg10 < 68) {
      targetLevel = "A2+";
      targetSpeed = 80;
      shadowLevel = "A2";
    }
  }

  const ieltsEst = null;

  const evidence = {
    stage,
    ielts_est: ieltsEst,
    dictation_avg_10: avg10,
    dictation_samples: recent10.length,
    dictation_target: 85,
    dictation_passed: avg10 != null && recent10.length >= 5 && avg10 >= 85,
    ed_errors_7d: edErrors7d,
    ed_errors_total: catCounts.ed,
    ed_passed: recent10.length >= 3 && edErrors7d === 0,
    recommended_level: targetLevel,
    recommended_speed: targetSpeed,
    shadow_level: shadowLevel,
    speed_target: 95,
    output_7d: outputCount7d,
    output_target_7d: 3,
    speaking_avg_band: avgSpeakBand,
    active_days_14d: activeDates14d.size,
    srs_due_count: srsDueCount,
    a2_done_count: a2DoneCount,
    murphy_done_count: murphyDoneCount,
    murphy_debt_done_count: murphyDebtDoneCount,
    diary_7d_count: diary7d.length,
    low_sleep_days_7d: lowSleepDays7d,
    behavior,
    upcoming_italki: upcomingItalki,
    external_habits_14d: externalHabits14d,
    eudic_summary: eudicSummary,
    category_counts: catCounts
  };

  return {
    today,
    evidence,
    avg7,
    avgPrev7,
    totalMistakes7d,
    targetVocab,
    recentDrillsCount: drills.length,
    recentReadCount: readSess.length,
    recentSpeakCount: speakRows.length,
    recentWriteCount: writeRows.length,
    grammarProgress: grammarRows[0] || null,
    recentSpeakingTopics: speakRows.slice(0, 6).map((s) => s.prompt_en)
  };
}

// ---------- 音频工具（真人级 Gemini TTS -> Deepgram Aura-2 -> Aura-1 + Whisper ASR） ----------
function base64ToUint8Array(b64) {
  const bin = atob(String(b64 || "").replace(/\s+/g, ""));
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}

function wrapPcm16ToWav(pcmBytes, sampleRate = 24000, channels = 1) {
  const dataLen = pcmBytes.byteLength;
  const buf = new ArrayBuffer(44 + dataLen);
  const v = new DataView(buf);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, "RIFF");
  v.setUint32(4, 36 + dataLen, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * channels * 2, true);
  v.setUint16(32, channels * 2, true);
  v.setUint16(34, 16, true);
  writeStr(36, "data");
  v.setUint32(40, dataLen, true);
  new Uint8Array(buf, 44).set(pcmBytes);
  return buf;
}

async function synthesizeGeminiHumanTts(env, text, voiceName = "Kore") {
  const apiKey = String(env.GEMINI_API_KEY || "").trim();
  if (!apiKey) throw new Error("no gemini key");
  const models = ["gemini-2.5-flash-preview-tts"];
  const body = {
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `Speak the following English aloud naturally like a warm, clear native English speaker and IELTS coach, with authentic rhythm and subtle pauses. Read ONLY the text verbatim:\n\n${text}`
          }
        ]
      }
    ],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName }
        }
      }
    }
  };

  let lastErr = "gemini tts failed";
  for (const model of models) {
    const eps = apiKey.startsWith("AQ.")
      ? [
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          `https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:generateContent`
        ]
      : [`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`];

    for (const url of eps) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 9000);
      try {
        const resp = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify(body),
          signal: ctrl.signal
        });
        clearTimeout(timer);
        if (!resp.ok) {
          lastErr = `${model} HTTP ${resp.status}`;
          continue;
        }
        const data = await resp.json();
        const parts = data?.candidates?.[0]?.content?.parts || [];
        const audioPart = parts.find((p) => p?.inlineData?.data);
        if (!audioPart) continue;
        const mime = String(audioPart.inlineData.mimeType || "audio/L16;codec=pcm;rate=24000");
        const raw = base64ToUint8Array(audioPart.inlineData.data);
        if (raw.byteLength < 1000) continue;

        if (/mpeg|mp3|wav|ogg/i.test(mime)) {
          return { bytes: raw.buffer, contentType: mime.split(";")[0], engine: `gemini/${model}` };
        }
        const mRate = mime.match(/rate=(\d+)/i);
        const rate = mRate ? Number(mRate[1]) : 24000;
        return {
          bytes: wrapPcm16ToWav(raw, rate, 1),
          contentType: "audio/wav",
          engine: `gemini/${model}`
        };
      } catch (e) {
        clearTimeout(timer);
        lastErr = String(e.message || e);
      }
    }
  }
  throw new Error(lastErr);
}

async function synthesizeOpenAiMp3(env, text, voice = "nova") {
  const apiKey = String(env.OPENAI_API_KEY || "").trim();
  if (!apiKey) throw new Error("no openai key");
  const base = String(env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
  const models = ["gpt-4o-mini-tts", "tts-1"];
  let lastErr = "openai tts failed";
  for (const model of models) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8500);
    try {
      const resp = await fetch(`${base}/audio/speech`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model,
          voice,
          input: text,
          response_format: "mp3"
        }),
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (!resp.ok) {
        const errTxt = await resp.text().catch(() => "");
        lastErr = `${model} HTTP ${resp.status} ${errTxt.slice(0, 80)}`;
        continue;
      }
      const bytes = await resp.arrayBuffer();
      if (bytes.byteLength < 1000) {
        lastErr = `${model} empty audio`;
        continue;
      }
      return { bytes, contentType: "audio/mpeg", engine: `openai/${model}` };
    } catch (e) {
      clearTimeout(timer);
      lastErr = `${model} ${String(e.message || e)}`;
    }
  }
  throw new Error(lastErr);
}

function splitTtsChunks(text, maxLen = 175) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return [clean];
  const sents = clean.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) || [clean];
  const chunks = [];
  let cur = "";
  for (const s of sents) {
    const part = s.trim();
    if (!part) continue;
    if (cur && (cur.length + 1 + part.length) > maxLen) {
      chunks.push(cur);
      cur = part;
    } else {
      cur = cur ? `${cur} ${part}` : part;
    }
  }
  if (cur) chunks.push(cur);
  while (chunks.length > 4) {
    const last = chunks.pop();
    chunks[chunks.length - 1] += " " + last;
  }
  return chunks;
}

function stripId3v2Header(u8) {
  if (u8.byteLength > 10 && u8[0] === 0x49 && u8[1] === 0x44 && u8[2] === 0x33) {
    const sz = ((u8[6] & 0x7f) << 21) | ((u8[7] & 0x7f) << 14) | ((u8[8] & 0x7f) << 7) | (u8[9] & 0x7f);
    const off = 10 + sz;
    if (off < u8.byteLength) return u8.subarray(off);
  }
  return u8;
}

function concatMp3Buffers(buffers) {
  const parts = buffers.map((b, i) => {
    const u8 = new Uint8Array(b);
    return i === 0 ? u8 : stripId3v2Header(u8);
  });
  const total = parts.reduce((acc, p) => acc + p.byteLength, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out.buffer;
}

async function extractWorkersAiAudio(audioResp) {
  let bytes;
  if (audioResp instanceof Response) {
    if (!audioResp.ok) throw new Error(`TTS HTTP ${audioResp.status}`);
    bytes = await audioResp.arrayBuffer();
  } else if (audioResp instanceof ReadableStream) {
    bytes = await new Response(audioResp).arrayBuffer();
  } else if (audioResp instanceof ArrayBuffer) {
    bytes = audioResp;
  } else if (ArrayBuffer.isView(audioResp)) {
    bytes = audioResp.buffer.slice(audioResp.byteOffset, audioResp.byteOffset + audioResp.byteLength);
  } else if (audioResp && typeof audioResp.audio === "string") {
    bytes = base64ToUint8Array(audioResp.audio).buffer;
  } else {
    throw new Error("unexpected TTS output format");
  }
  if (!bytes || bytes.byteLength < 1200) {
    throw new Error(`TTS audio too small (${bytes ? bytes.byteLength : 0} bytes)`);
  }
  return bytes;
}

async function runSingleWorkersTts(env, model, payload, timeoutMs = 5500) {
  const r = await withTimeout(
    env.AI.run(model, payload, { returnRawResponse: true }),
    timeoutMs,
    `${model}_timeout`
  );
  return extractWorkersAiAudio(r);
}

async function synthesizeWorkersMp3(env, text, speaker = "thalia") {
  // v5.8 长段自动按句拆分为 2-4 段并发合成再无缝拼接 MP3，380 字从 10s+ 降到 ~1.3s！
  const chunks = splitTtsChunks(text, 175);
  const spk2 = speaker === "asteria" ? "thalia" : speaker;
  try {
    const bufs = await Promise.all(
      chunks.map((ch) =>
        runSingleWorkersTts(env, "@cf/deepgram/aura-2-en", { text: ch, speaker: spk2, encoding: "mp3" }, 5500)
      )
    );
    return { bytes: concatMp3Buffers(bufs), contentType: "audio/mpeg", engine: "deepgram/aura-2-en" };
  } catch {
    const bufs = await Promise.all(
      chunks.map((ch) =>
        runSingleWorkersTts(env, "@cf/deepgram/aura-1", { text: ch, speaker: "asteria", encoding: "mp3" }, 5500)
      )
    );
    return { bytes: concatMp3Buffers(bufs), contentType: "audio/mpeg", engine: "deepgram/aura-1" };
  }
}

async function synthesizeHumanTts(env, text, { preferMp3 = false, voice = "Kore" } = {}) {
  if (!preferMp3 && env.GEMINI_API_KEY) {
    try {
      return await synthesizeGeminiHumanTts(env, text, voice);
    } catch {}
  }
  return synthesizeWorkersMp3(env, text, "thalia");
}

async function synthesizeToR2(env, text, key) {
  // R2 精听文件使用体积轻巧的 MP3（优先二代更自然的 Aura-2-en）
  const out = await synthesizeWorkersMp3(env, text, "thalia");
  await env.AUDIO_BUCKET.put(key, out.bytes, {
    httpMetadata: {
      contentType: "audio/mpeg",
      cacheControl: "public, max-age=31536000, immutable"
    }
  });
  return { url: `${env.R2_PUBLIC_BASE}/${key}`, bytes: out.bytes.byteLength, engine: out.engine };
}

function withTimeout(promise, ms, label = "timeout") {
  let timer = null;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(label)), ms);
    })
  ]).finally(() => { if (timer) clearTimeout(timer); });
}

async function handleAudioUpload(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  if (!env.AUDIO_BUCKET) return jsonResp(req, { ok: false, error: "R2 AUDIO_BUCKET not configured" }, 500);
  const ct = String(req.headers.get("Content-Type") || "");
  let buf = null;
  let mime = "audio/mp4";
  let rawName = `rec-${Date.now()}.m4a`;
  if (ct.includes("multipart/form-data")) {
    const form = await req.formData().catch(() => null);
    const file = form ? form.get("audio") : null;
    if (!file || typeof file.arrayBuffer !== "function") {
      return jsonResp(req, { ok: false, error: "missing audio file" }, 400);
    }
    buf = await file.arrayBuffer();
    mime = file.type || String(form.get("contentType") || "audio/mp4");
    rawName = String(form.get("filename") || file.name || rawName);
  } else {
    buf = await req.arrayBuffer().catch(() => null);
    mime = ct || "audio/mp4";
    rawName = String(new URL(req.url).searchParams.get("filename") || rawName);
  }
  if (!buf || buf.byteLength < 200 || buf.byteLength > 10 * 1024 * 1024) {
    return jsonResp(req, { ok: false, error: "invalid audio size" }, 400);
  }
  const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80);
  const key = `recordings/${shanghaiToday()}/${Date.now()}-${safeName}`;
  await env.AUDIO_BUCKET.put(key, buf, {
    httpMetadata: {
      contentType: mime.split(";")[0] || "audio/mp4",
      cacheControl: "public, max-age=31536000, immutable"
    }
  });
  return jsonResp(req, { ok: true, key, url: `${env.R2_PUBLIC_BASE}/${key}`, bytes: buf.byteLength }, 200);
}

function detectAudioFormat(buf, filename = "", mimeType = "") {
  const bytes = new Uint8Array(buf, 0, Math.min(buf.byteLength, 16));
  const cleanMime = String(mimeType || "").split(";")[0].trim().toLowerCase();
  // MP4 / M4A container ('ftyp' at byte 4)
  if (bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    return { mime: "audio/mp4", file: "rec.m4a" };
  }
  // WebM / Matroska (EBML header 1A 45 DF A3)
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return { mime: "audio/webm", file: "rec.webm" };
  }
  // Ogg ('OggS')
  if (bytes.length >= 4 && bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    return { mime: "audio/ogg", file: "rec.ogg" };
  }
  // WAV ('RIFF')
  if (bytes.length >= 4 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
    return { mime: "audio/wav", file: "rec.wav" };
  }
  if (cleanMime.includes("webm") || /\.webm$/i.test(filename)) return { mime: "audio/webm", file: "rec.webm" };
  if (cleanMime.includes("ogg") || /\.ogg$/i.test(filename)) return { mime: "audio/ogg", file: "rec.ogg" };
  if (cleanMime.includes("wav") || /\.wav$/i.test(filename)) return { mime: "audio/wav", file: "rec.wav" };
  if (cleanMime.includes("mpeg") || /\.mp3$/i.test(filename)) return { mime: "audio/mpeg", file: "rec.mp3" };
  return { mime: "audio/mp4", file: "rec.m4a" };
}

async function transcribeWithOpenAi(env, buf, filename, mimeType, expected = "") {
  const apiKey = String(env.OPENAI_API_KEY || "").trim();
  if (!apiKey) throw new Error("no openai key");
  const base = String(env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
  const fmt = detectAudioFormat(buf, filename, mimeType);
  const models = ["gpt-4o-mini-transcribe", "whisper-1"];
  let lastErr = "openai stt failed";
  const estMin = Math.max(0.15, Math.min(3, buf.byteLength / (64000 * 60 / 8)));
  for (const model of models) {
    const t0 = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 16000);
    try {
      const fd = new FormData();
      fd.append("file", new Blob([buf], { type: fmt.mime }), fmt.file);
      fd.append("model", model);
      fd.append("language", "en");
      if (expected) fd.append("prompt", String(expected).slice(0, 320));
      const resp = await fetch(`${base}/audio/transcriptions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: fd,
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (!resp.ok) {
        const errTxt = await resp.text().catch(() => "");
        lastErr = `${model} HTTP ${resp.status} ${errTxt.slice(0, 80)}`;
        continue;
      }
      const data = await resp.json().catch(() => null);
      const text = (data && data.text ? String(data.text) : "").trim();
      const ratePerMin = model === "whisper-1" ? 0.006 : 0.003;
      recordBillingEvent(env, {
        provider: "openai",
        model,
        endpoint: "transcribe",
        tier: "fast",
        status: "ok",
        costUsd: Math.round(estMin * ratePerMin * 1e6) / 1e6,
        estimated: true,
        latencyMs: Date.now() - t0
      }).catch(() => {});
      return { text, engine: `openai/${model}` };
    } catch (e) {
      clearTimeout(timer);
      lastErr = `${model} ${String(e?.message || e)}`;
    }
  }
  throw new Error(lastErr);
}

async function handleTranscribe(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized: please sign in first" }, 401);

  const form = await req.formData().catch(() => null);
  const file = form ? form.get("audio") : null;
  const expected = form ? String(form.get("expected") || "").trim().slice(0, 320) : "";
  if (!file || typeof file.arrayBuffer !== "function") {
    return jsonResp(req, { ok: false, error: "missing audio file" }, 400);
  }
  const buf = await file.arrayBuffer();
  if (buf.byteLength < 500 || buf.byteLength > 10 * 1024 * 1024) {
    return jsonResp(req, { ok: false, error: "invalid audio size" }, 400);
  }

  // v5.9 三层防丢高可用转写：Tier 1 OpenAI 原生 M4A 转写（~1.5s，60-90秒零 OOM）-> Tier 2 Workers AI v3-turbo -> Tier 3 小文件 whisper 兜底
  const tried = [];
  if (env.OPENAI_API_KEY) {
    try {
      const r = await transcribeWithOpenAi(env, buf, file.name || "rec.m4a", file.type || "audio/mp4", expected);
      if (r.text) return jsonResp(req, { ok: true, text: r.text, engine: r.engine });
      tried.push(`${r.engine}:empty`);
    } catch (e1) {
      tried.push(`openai:${String(e1?.message || e1).slice(0, 80)}`);
    }
  }

  try {
    const out = await withTimeout(
      env.AI.run("@cf/openai/whisper-large-v3-turbo", {
        audio: arrayBufferToBase64(buf),
        language: "en"
      }),
      14000,
      "whisper_turbo_timeout"
    );
    const text = (out && out.text ? String(out.text) : "").trim();
    if (text) return jsonResp(req, { ok: true, text, engine: "whisper-large-v3-turbo" });
    tried.push("turbo:empty");
  } catch (e2) {
    tried.push(`turbo:${String(e2?.message || e2).slice(0, 80)}`);
  }

  // 严禁把 >220KB 音频展开成几十万长度 JS 数组导致 Worker 内存/CPU 崩溃！
  if (buf.byteLength <= 220 * 1024) {
    try {
      const out2 = await withTimeout(
        env.AI.run("@cf/openai/whisper", {
          audio: [...new Uint8Array(buf)]
        }),
        12000,
        "whisper_fallback_timeout"
      );
      const text = (out2 && out2.text ? String(out2.text) : "").trim();
      if (text) return jsonResp(req, { ok: true, text, engine: "whisper" });
      tried.push("whisper:empty");
    } catch (e3) {
      tried.push(`whisper:${String(e3?.message || e3).slice(0, 80)}`);
    }
  }

  return jsonResp(req, { ok: false, error: `语音转写未成功（${tried.join(" | ") || "音频无清晰语音"}）`, tried }, 502);
}

async function handleTts(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => null);
  const text = String(body?.text || "").trim().slice(0, 1800);
  if (!text) return jsonResp(req, { ok: false, error: "missing text" }, 400);
  const voice = String(body?.voice || "Kore").slice(0, 32);
  const speaker = String(body?.speaker || "thalia").slice(0, 32);

  // 1. Cloudflare Edge 缓存命中（同句重复听 / 0.85x 慢听 / 重进页面 25ms 秒返回）
  let cacheKeyReq = null;
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${speaker}|${text}`));
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
    cacheKeyReq = new Request(`https://tts-cache.ailearn.internal/v58/${hex}.mp3`);
    const edgeHit = await caches.default.match(cacheKeyReq);
    if (edgeHit) {
      const hitBytes = await edgeHit.arrayBuffer();
      if (hitBytes.byteLength > 1000) {
        return new Response(hitBytes, {
          status: 200,
          headers: {
            "Content-Type": edgeHit.headers.get("Content-Type") || "audio/mpeg",
            "X-TTS-Engine": `${edgeHit.headers.get("X-TTS-Engine") || "edge"}-cache`,
            "Cache-Control": "private, max-age=3600",
            ...corsHeaders(req)
          }
        });
      }
    }
  } catch {}

  // 2. 三层极速高可用 MP3 链路：Tier 1 并行分句 Aura-2/Aura-1 (~1.2s免费) -> Tier 2 OpenAI TTS MP3 (~1.2s) -> Tier 3 Gemini 2.5 TTS
  const tried = [];
  let out = null;
  try {
    out = await withTimeout(synthesizeWorkersMp3(env, text, speaker), 8500, "workers_tts_timeout");
  } catch (e1) {
    tried.push(`workers:${String(e1?.message || e1).slice(0, 80)}`);
  }
  if (!out && env.OPENAI_API_KEY) {
    try {
      out = await synthesizeOpenAiMp3(env, text, "nova");
    } catch (e2) {
      tried.push(`openai:${String(e2?.message || e2).slice(0, 80)}`);
    }
  }
  if (!out && env.GEMINI_API_KEY) {
    try {
      out = await synthesizeGeminiHumanTts(env, text, voice);
    } catch (e3) {
      tried.push(`gemini:${String(e3?.message || e3).slice(0, 80)}`);
    }
  }
  if (!out) {
    return jsonResp(req, { ok: false, error: `语音合成失败（${tried.join(" | ") || "unknown"}）`, tried }, 502);
  }

  if (cacheKeyReq && out.bytes && out.bytes.byteLength > 1000) {
    try {
      await caches.default.put(
        cacheKeyReq,
        new Response(out.bytes.slice(0), {
          status: 200,
          headers: {
            "Content-Type": out.contentType || "audio/mpeg",
            "X-TTS-Engine": out.engine || "tts",
            "Cache-Control": "public, max-age=86400"
          }
        })
      );
    } catch {}
  }

  return new Response(out.bytes, {
    status: 200,
    headers: {
      "Content-Type": out.contentType,
      "X-TTS-Engine": out.engine,
      "Cache-Control": "private, max-age=3600",
      ...corsHeaders(req)
    }
  });
}

// ---------- AI 教练核心功能（第一期 + 第二期） ----------
async function runCoachDiagnosis(env, { preferredProvider = "", depth = "" } = {}) {
  const profile = await collectLearnerProfile(env);
  const ev = profile.evidence;

  const sys = `你是小海兄（xiaohai，在职 Java 后端工程师）的专属 AI 英语总教练。
系统核心使命：${SYSTEM_MISSION}
${SIGNAL_GATE_RULE}
小海兄 Murphy 蓝皮书 Units 1-43 真实高频语法坑：
${MURPHY_TOP_9_RULES}
你的风格：诚实、直接、数据驱动、反对空洞鸡汤；每次只给最关键的 1 个瓶颈和清晰可执行的小步骤（适配早间 20 分钟原子闭环与 iPhone 碎片时间）。
必须只输出严格合法的 JSON（不要 markdown 代码块）。`;

  const prompt = `以下是小海兄截至 ${profile.today} 的真实学习数据快照（严禁编造不存在的数字）：
- 当前阶段：${ev.stage}（历史官方基线：2026-07-12 听+读 4.25；真人对话听懂 ~80%；欧路 8,490 词已隔离出 01_核心高频与实战词）
- 粗估 IELTS：${ev.ielts_est}（目标 7.0 + 海外远程 Java 岗位）
- 外教 test-english A2 12 课进度：${ev.a2_done_count || 0} / 12；Murphy 旧债清仓：${ev.murphy_debt_done_count || 0}/12；蓝皮书 Unit 44+ 推进：${ev.murphy_done_count || 0} 单元；近 7 天微日记：${ev.diary_7d_count || 0} 篇；睡眠不足天数：${ev.low_sleep_days_7d || 0} 天
- 近 14 天学习行为轨迹：记录 ${ev.behavior?.trackedDays || 0} 天，早间 10 点前开练 ${ev.behavior?.earlyStartsBefore9 || 0} 天，晚 20 点后才开练 ${ev.behavior?.lateStartsAfter20 || 0} 天，平均首次打开 ${ev.behavior?.avgFirstHourCst != null ? ev.behavior.avgFirstHourCst + "点" : "暂无"}
- 近 10 次听写均分：${ev.dictation_avg_10 ?? "暂无足够样本"}（样本数 ${ev.dictation_samples}；阶段1出口要求 >=85）
- 近 7 次 vs 前 7 次均分：${profile.avg7 ?? "N/A"} vs ${profile.avgPrev7 ?? "N/A"}
- 近 7 天过去式 -ed 错次：${ev.ed_errors_7d}（累计 ${ev.ed_errors_total}；阶段1出口要求清零）
- 历史错因分布：${JSON.stringify(ev.category_counts)}
- 建议自适应难度/语速：听写 ${ev.recommended_level} / ${ev.recommended_speed}%，跟读 ${ev.shadow_level}
- 近 14 天活跃打卡天数：${ev.active_days_14d} / 14（站外保温：欧路 ${ev.external_habits_14d?.eudic_days || 0}/14 天，每日英语听力 ${ev.external_habits_14d?.listening_days || 0}/14 天约 ${ev.external_habits_14d?.listening_min_total || 0} 分钟）
- 欧路核心词本实时快照：${ev.eudic_summary ? `共 ${ev.eudic_summary.core_count} 词（较上次 ${ev.eudic_summary.delta_from_prev >= 0 ? "+" : ""}${ev.eudic_summary.delta_from_prev}），近期新词/笔记：${[...(ev.eudic_summary.new_words_7d || []), ...(ev.eudic_summary.recent_notes_words || [])].slice(0, 8).join(", ") || "暂无"}` : "待同步"}
- 错词本到期词数：${ev.srs_due_count}；高频靶向词：${profile.targetVocab.join(", ") || "暂无"}
- 近 7 天实战输出（微口语+微写作）：${ev.output_7d} 次（周目标 3 次；口语粗估均分：${ev.speaking_avg_band ?? "尚未开练"}）

请输出以下严格 JSON：
{
  "headline_cn": "1句话切中要害的教练总评（15-28字）",
  "summary_cn": "3句基于真实数据的诚实诊断：肯定进步 + 指出现阶段第一瓶颈 + 离下一关还差什么",
  "bottleneck": {
    "title": "当前最该攻克的 1 个瓶颈（8-16字）",
    "why_cn": "为什么它正在拖住总分（1-2句）",
    "fix_cn": "未来 7 天最省力的打法（1-2句具体动作）"
  },
  "today_prescription": {
    "priority_module": "listening 或 speaking 或 review 或 reading",
    "minutes_3": "今天很忙时的 3 分钟保底指令（具体到做什么）",
    "minutes_15": "今天有空时的 15 分钟黄金组合（按分钟拆分）"
  },
  "weekly_plan": [
    {"day_hint": "周一/三/五", "focus": "核心训练组合", "why": "一句原因"},
    {"day_hint": "周二/四", "focus": "核心训练组合", "why": "一句原因"},
    {"day_hint": "周末", "focus": "复盘/长篇输入/输出", "why": "一句原因"}
  ]
}`;

  const out = await callLlm(env, {
    endpoint: "coach-diagnose",
    tier: "max",
    depth,
    preferredProvider,
    system: sys,
    user: prompt,
    jsonMode: true,
    maxTokens: 1400,
    temperature: 0.5
  });

  const prescription = out.json || {};
  const modelUsed = `${out.provider}/${out.model}`;
  const report = {
    id: `latest-${profile.today}`,
    report_date: profile.today,
    stage: ev.stage,
    target_level: ev.recommended_level,
    target_speed: ev.recommended_speed,
    summary_cn: prescription.summary_cn || prescription.headline_cn || "",
    evidence: ev,
    prescription,
    model_used: modelUsed
  };

  await sbAdminUpsert(env, "coach_reports", report, "id").catch(() => {});
  return { ok: true, report, evidence: ev, provider: out.provider, model: out.model, latencyMs: out.latencyMs };
}

async function handleCoachAsk(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => null);
  const question = String(body?.question || "").trim().slice(0, 800);
  if (!question) return jsonResp(req, { ok: false, error: "missing question" }, 400);
  const deep = !!body?.deep;
  const preferredProvider = String(body?.provider || "").trim();

  const profile = await collectLearnerProfile(env);
  const ev = profile.evidence;
  const sys = `你是小海兄的专属 AI 英语总教练。
系统使命：${SYSTEM_MISSION}
${SIGNAL_GATE_RULE}
当前真实学习画像（${profile.today}）：
- 阶段：${ev.stage}，IELTS 粗估 ${ev.ielts_est}，外教 A2 进度 ${ev.a2_done_count || 0}/12，微日记近 7 天 ${ev.diary_7d_count || 0} 篇，近 10 次听写均分 ${ev.dictation_avg_10 ?? "样本不足"}
- 过去式 -ed 近 7 天错 ${ev.ed_errors_7d} 次，总错因分布 ${JSON.stringify(ev.category_counts)}
- 近 14 天核心活跃 ${ev.active_days_14d} 天（站外：欧路 ${ev.external_habits_14d?.eudic_days || 0}天 / 每日听力 ${ev.external_habits_14d?.listening_days || 0}天），睡眠不足 ${ev.low_sleep_days_7d || 0} 天，错词本到期 ${ev.srs_due_count} 词，欧路核心本 ${ev.eudic_summary?.core_count ?? "未拉取"} 词，高频靶向词：${profile.targetVocab.slice(0, 8).join(", ")}
- 近 7 天口语/微写作/微日记实战输出：${ev.output_7d} 次（口语均分 ${ev.speaking_avg_band ?? "未开练"}）

回答要求：
1. 用中文简洁实战回答（控制在 220 字以内，条理清晰）；
2. 必须结合上面的真实数据与信号闸门给出可执行建议，而不是泛泛鸡汤；
3. 严禁虚构不存在的成绩；
4. 只返回严格 JSON：{"answer_cn":"...","next_action":{"label":"站内下一步按钮文案(8-14字)","path":"listening/index.html 或 diary/index.html 或 speaking/index.html 或 reading/reading.html 或 review/index.html 或 grammar/index.html"}}`;

  const out = await callLlm(env, {
    endpoint: "coach-ask",
    tier: deep ? "deep" : "fast",
    depth: readDepth(body),
    preferredProvider,
    system: sys,
    user: question,
    jsonMode: true,
    maxTokens: 900,
    temperature: 0.55
  });

  return jsonResp(req, {
    ok: true,
    ...(out.json || { answer_cn: out.text }),
    provider: out.provider,
    model: out.model,
    latencyMs: out.latencyMs
  });
}

async function handleExplainMistake(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => null);
  const expected = String(body?.expected || "").trim().slice(0, 500);
  const actual = String(body?.actual || "").trim().slice(0, 500);
  const mode = body?.mode === "shadowing" ? "shadowing" : "dictation";
  if (!expected) return jsonResp(req, { ok: false, error: "missing expected sentence" }, 400);

  const mistakes = Array.isArray(body?.mistakes) ? body.mistakes.slice(0, 6) : [];
  const isPerfect = mistakes.length === 0 && actual && actual.toLowerCase().replace(/[^a-z0-9]/g, "") === expected.toLowerCase().replace(/[^a-z0-9]/g, "");

  const sys = `你是精通英语语音连读、实用语法与雅思听口的中国工程师英语教练。
系统使命：${SYSTEM_MISSION}
任务：针对学员刚练完的一句${mode === "shadowing" ? "跟读录音" : "听写"}（${isPerfect ? "本句全对，但学员希望深度吃透句型、地道表达和口语套用" : "存在错词或未听清"}），给出简明透彻、手机一屏看完的详细精讲。
只返回严格 JSON：
{
  "root_cause_tag": "4-8字标签（全对用如：整句精讲·完成时 / 地道表达拆解；错题用如：连读弱读 / -ed尾音听辨 / 冠词吞音）",
  "translation_cn": "准确自然的完整中文翻译（非逐字机翻）",
  "why_cn": "${isPerfect ? "1-2句点明这句最值得收入口语武器库的亮点（结构或地道表达）" : "2-3句具体分析错在哪个词、为什么会听错或读偏"}",
  "grammar_points_cn": "1-2句清晰点透句中关键时态/搭配/语法坑（如 has attended ... for / moving up / used to / tiring vs tired）",
  "linking_tip": "用斜杠标出关键连读/弱读/尾音拆解（如：moving up → /muːvɪŋ-ʌp/，for two years 中 for 弱读 /fə/）",
  "oral_imitation_en": "1句可直接用于日常或工作聊天的高频仿造英文句（Band 5.5–6.5 自然口语）",
  "drill_10s": "1条立刻能照做的 10 秒跟读模仿口诀",
  "key_phrases": ["1-3个最值得推入欧路核心本的实用词组或单词"]
}`;

  const userMsg = `原句：${expected}
学员${mode === "shadowing" ? "跟读转写" : "听写结果"}：${actual || "(未写/未识别)"}
错词明细：${JSON.stringify(mistakes)}`;

  const preferredProvider = String(body?.provider || "").trim();
  const out = await callLlm(env, {
    endpoint: "explain-mistake",
    tier: "fast",
    depth: readDepth(body),
    preferredProvider,
    system: sys,
    user: userMsg,
    jsonMode: true,
    maxTokens: 900,
    temperature: 0.4
  });

  const eudic = await autoSyncHighValueWordsToEudic(
    env,
    Array.isArray(out.json?.key_phrases) ? out.json.key_phrases : [],
    { source: "精听错因", defaultContext: expected, maxItems: 3, enabled: body?.sync_eudic !== false }
  );

  return jsonResp(req, {
    ok: true,
    ...(out.json || {}),
    eudic,
    provider: out.provider,
    model: out.model,
    latencyMs: out.latencyMs
  });
}

async function handleSpeakingPrompt(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const category = String(body?.category || "stage1_daily");
  const profile = await collectLearnerProfile(env);
  const eudicRes = await fetchEudicCoreWords(env, 12).catch(() => ({ words: [] }));
  const targetSample = [...new Set([...(eudicRes.words || []).slice(0, 4), ...profile.targetVocab.slice(0, 5)])].slice(0, 6);

  const catHint =
    category === "stage1_daily" || category === "auto"
      ? "Stage 1 (A2->B1) approachable everyday life, family, routine, weekend, or simple daily work standup question that can be answered clearly in 3-5 short sentences (NO intimidating C1 architecture jargon)"
      : category === "stage1_standup"
      ? "Simple daily work standup update in clear B1 English (what I did yesterday, what I am doing today, one small blocker)"
      : category === "java_remote"
      ? "Overseas remote Java backend engineering interview / incident postmortem / PR communication question"
      : category === "ielts_part1"
      ? "IELTS Speaking Part 1 natural everyday question (work, routine, tech, habits, city)"
      : "IELTS Speaking Part 2 mini 60-second cue-card story (a challenge solved, a habit you built, a person who helped you)";

  const sys = `你是 IELTS 7.0 与海外远程 Java 面试口语教练（当前学员为 Stage 1：听懂 80%、开口易卡词/怕时态错，需要 i+1 脚手架）。
系统使命：${SYSTEM_MISSION}
只返回严格 JSON（无 markdown）：
{
  "category": "${category}",
  "badge_cn": "简短中文场景标签（如：🌱 Stage 1 日常开口 / 💼 极简英文站会 / 🎓 IELTS Part 1）",
  "prompt_en": "Clear 1-2 sentence English speaking question approachable at A2-B1 level",
  "prompt_cn": "简短中文题意与回答重点（1句）",
  "target_words": ["word1", "word2", "word3"],
  "idea_cues_cn": ["第1句：直接说结论或背景（8-16字）", "第2-3句：给 1 个具体细节", "收尾句：感受或下一步"],
  "starter_en": "1句极好开口的破冰句型（如：Actually, yesterday I spent some time...）"
}`;

  const userMsg = `请出一道适合 30–60 秒开口回答的微口语题。
方向：${catHint}
尽量自然融入学员最近 1-2 个真实待激活核心词：${targetSample.join(", ") || "figure out, rely on, schedule"}
避免重复最近练过的题目：${profile.recentSpeakingTopics.join(" | ") || "无"}`;

  const preferredProvider = String(body?.provider || "").trim();
  const out = await callLlm(env, {
    endpoint: "speaking-prompt",
    tier: "fast",
    depth: readDepth(body),
    preferredProvider,
    system: sys,
    user: userMsg,
    jsonMode: true,
    maxTokens: 700,
    temperature: 0.8
  });

  return jsonResp(req, {
    ok: true,
    prompt: out.json || {},
    provider: out.provider,
    model: out.model
  });
}

async function handleSpeakingEval(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => null);
  const promptEn = String(body?.prompt_en || "").trim().slice(0, 600);
  const promptCn = String(body?.prompt_cn || "").trim().slice(0, 300);
  const transcript = String(body?.transcript || "").trim().slice(0, 2500);
  const category = String(body?.category || "stage1_daily").slice(0, 40);
  const targetWords = Array.isArray(body?.target_words) ? body.target_words.slice(0, 6) : [];
  const seconds = Math.max(0, Math.round(Number(body?.seconds) || 0));
  const audioUrl = body?.audio_url ? String(body.audio_url).slice(0, 500) : null;
  const capsuleMode = !!body?.capsule_mode;
  const dualModel = !!body?.dual_model;
  const referenceFacts = String(body?.reference_facts || "").trim().slice(0, 1200);
  const promptId = String(body?.prompt_id || "baseline_intro_v1").slice(0, 60);

  if (!promptEn || transcript.length < 6) {
    return jsonResp(req, { ok: false, error: "请先录完口语或输入你的英文回答" }, 400);
  }

  const spokenWords = transcript.split(/\s+/).filter(Boolean).length || 1;
  const refSection = referenceFacts
    ? `\n【原始听力/阅读材料真实要点（务必对照核验学员是否听懂/听混/漏细节！）】：\n${referenceFacts}\n`
    : "";
  const sys = `你是资深 IELTS 口语考官 + 最懂中国工程师的实战口语私教。
系统使命：${SYSTEM_MISSION}
学员真实背景：听懂 80%，当前 IELTS 约 4.25-5.0，核心痛点是 B(想不出词)+C(怕时态/三单错)+D(蹦词不顺)。
重点检查其 Murphy 蓝皮书 9 大高频语法坑：
${MURPHY_TOP_9_RULES}${refSection}

核心要求（极其重要，防 i+5 挫败）：
1. 批改诚实客观（不要乱给高分），统计实际语法错误条数 grammar_error_count；
2. ${referenceFacts ? "因为提供了原始听力材料真实要点，你必须在 comprehension_check_cn 中明确对照原对话指出：哪些关键事实复述准确、哪些听混或漏掉了！" : "若无原始材料则 comprehension_check_cn 留空字符串；"}
3. 必须输出【主改写】i_plus_1_rewrite（Band 5.5–6.0 清晰自然口语版，50–85 词，全用高频简短好说出口的句子，严格保留学员原意——这是学员现在踮脚就能背下来用出去的版本！）；
4. 同时输出【折叠进阶参考】band7_rewrite（Band 7.0 地道版，70–110 词，供参考对比）；
5. 只返回严格 JSON：
{
  "band_est": 5.0,
  "grammar_error_count": 3,
  "scores": {"fluency": 5.0, "lexical": 5.0, "grammar": 4.5, "coherence": 5.5},
  "comprehension_check_cn": "对照原听力/阅读材料的理解准确度核验（无原素材则留空）",
  "strengths_cn": "1-2句具体肯定本次说得清楚的地方",
  "fixes": [
    {"you_said": "学员原表达", "better": "立刻好用的正确自然说法", "rule_tag": "如：过去式/三单/冠词/搭配", "why_cn": "一句大白话原因"}
  ],
  "i_plus_1_rewrite": "Clear, short, natural Band 5.5-6.0 spoken English keeping the learner's exact idea...",
  "band7_rewrite": "Natural spoken Band 7.0 upgrade for reference...",
  "key_phrases": [
    {"phrase": "reusable spoken phrase from i_plus_1_rewrite", "meaning_cn": "中文意思与使用场景"}
  ],
  "next_tip_cn": "下一遍跟读主改写版时最该注意的 1 个重点"
}`;

  const userMsg = `题目类别：${category}
题目：${promptEn}
建议尝试词汇：${targetWords.join(", ") || "无"}
录音时长：${seconds} 秒（约 ${spokenWords} 词）
学员口语转写：
${transcript}`;

  const preferredProvider = String(body?.provider || "").trim();
  let out = null;
  let secondOpinion = null;
  if (dualModel) {
    const dual = await callDualLlm(env, {
      endpoint: "speaking-eval",
      tier: "deep",
      depth: readDepth(body),
      preferredProvider,
      system: sys,
      user: userMsg,
      jsonMode: true,
      maxTokens: 1700,
      temperature: 0.4
    });
    out = dual.primary;
    if (dual.secondary && dual.secondary.json) {
      const s = dual.secondary.json;
      secondOpinion = {
        provider: dual.secondary.provider,
        model: dual.secondary.model,
        band_est: Number.isFinite(Number(s.band_est)) ? Number(s.band_est) : null,
        verdict_cn: s.strengths_cn || s.next_tip_cn || "",
        top_fix_cn: Array.isArray(s.fixes) && s.fixes[0] ? `${s.fixes[0].you_said} → ${s.fixes[0].better}（${s.fixes[0].why_cn || ""}）` : ""
      };
    }
  } else {
    out = await callLlm(env, {
      endpoint: "speaking-eval",
      tier: "deep",
      depth: readDepth(body),
      preferredProvider,
      system: sys,
      user: userMsg,
      jsonMode: true,
      maxTokens: 1700,
      temperature: 0.4
    });
  }

  const fb = out.json || {};
  // 模型漏返 band_est 时诚实留 null（待重评），绝不硬塞默认 5.0 混过门禁！
  const rawBand = fb.band_est != null && fb.band_est !== "" ? Number(fb.band_est) : NaN;
  let bandEst = Number.isFinite(rawBand) ? Math.max(3.5, Math.min(9.0, rawBand)) : null;
  if (secondOpinion && secondOpinion.band_est != null && Number.isFinite(Number(secondOpinion.band_est))) {
    bandEst = bandEst != null
      ? Math.round(((bandEst + Number(secondOpinion.band_est)) / 2) * 2) / 2
      : Math.round(Number(secondOpinion.band_est) * 2) / 2;
    fb.band_est = bandEst;
    fb.second_opinion = secondOpinion;
  }
  const errCount = Number.isFinite(Number(fb.grammar_error_count)) ? Math.max(0, Number(fb.grammar_error_count)) : (Array.isArray(fb.fixes) ? fb.fixes.length : 0);
  const errorDensity = Math.round((errCount / Math.max(10, spokenWords)) * 1000) / 10; // 每百词错误数
  fb.error_density = errorDensity;
  if (!fb.i_plus_1_rewrite && fb.band7_rewrite) fb.i_plus_1_rewrite = fb.band7_rewrite;
  // v5.1 反馈必验收门禁：日常口语 / A2 复述必须完成第 3 步 i+1 跟读 ≥75 分才正式打卡；声音胶囊保持裸录基准即封存
  const needUptake = !capsuleMode && spokenWords >= 12 && bandEst != null && bandEst >= 4.0 && !!fb.i_plus_1_rewrite;
  fb.uptake_required = needUptake;
  fb.uptake_passed = !needUptake;
  fb.shadow_score = null;
  const modelUsed = `${out.provider}/${out.model}`;

  const insRes = await sbAdminInsert(env, "speaking_sessions", {
    speak_date: shanghaiToday(),
    category,
    prompt_en: promptEn,
    prompt_cn: promptCn || null,
    target_words: targetWords,
    transcript,
    audio_url: audioUrl,
    seconds,
    band_est: bandEst,
    feedback: fb,
    model_used: modelUsed
  }).catch(() => ({ ok: false, data: null }));
  const sessionId = Array.isArray(insRes?.data) && insRes.data[0]?.id ? insRes.data[0].id : null;

  let capsuleSaved = false;
  if (capsuleMode) {
    const capRes = await sbAdminInsert(env, "voice_capsules", {
      capsule_date: shanghaiToday(),
      prompt_id: promptId,
      prompt_en: promptEn,
      audio_url: audioUrl,
      transcript,
      seconds,
      band_est: bandEst,
      error_density: errorDensity,
      feedback_json: fb
    }).catch(() => ({ ok: false }));
    capsuleSaved = !!capRes?.ok;
  }

  // 严格门禁：仅声音胶囊（裸录基准）当场记打卡；日常口语与 A2 复述必须通过 /api/speaking/shadow 跟读 ≥75 分才写入打卡！
  if (capsuleMode && spokenWords >= 12 && bandEst != null && bandEst >= 4.0) {
    await recordServerCheckin(env, {
      activity: "voice_capsule",
      seconds: Math.max(60, seconds),
      score: Math.round(bandEst * 10)
    });
  }

  const speakContext = String(fb.i_plus_1_rewrite || promptEn || "").slice(0, 260);
  const eudic = await autoSyncHighValueWordsToEudic(
    env,
    Array.isArray(fb.key_phrases) ? fb.key_phrases.map((x) => ({ word: x?.phrase || x, context_line: speakContext, star: 3 })) : [],
    { source: "微口语", defaultContext: speakContext, maxItems: 4, enabled: body?.sync_eudic !== false }
  );

  return jsonResp(req, {
    ok: true,
    session_id: sessionId,
    uptake_required: needUptake,
    band_est: bandEst,
    error_density: errorDensity,
    capsule_saved: capsuleSaved,
    feedback: fb,
    eudic,
    provider: out.provider,
    model: out.model,
    latencyMs: out.latencyMs
  });
}

// ---------- v5.1 口语第 3 步真人跟读验收（必须 ≥75 分才正式解锁打卡与绿灯！） ----------
async function handleSpeakingShadow(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => null);
  const sessionId = body?.session_id ? Number(body.session_id) : null;
  const shadowScore = Math.max(0, Math.min(100, Math.round(Number(body?.shadow_score) || 0)));
  const shadowTranscript = String(body?.shadow_transcript || "").trim().slice(0, 2000);
  const shadowAudioUrl = body?.shadow_audio_url ? String(body.shadow_audio_url).slice(0, 500) : null;
  const passed = shadowScore >= 75;
  let updated = false;
  if (shadowScore <= 0) {
    return jsonResp(req, { ok: true, updated: false, ignored_zero: true, passed: false, shadow_score: 0 });
  }

  try {
    let row = null;
    if (sessionId && Number.isFinite(sessionId)) {
      const list = await sbAdminGet(env, "speaking_sessions", `id=eq.${sessionId}&select=id,feedback,seconds&limit=1`);
      row = Array.isArray(list) ? list[0] : null;
    } else {
      const list = await sbAdminGet(env, "speaking_sessions", `speak_date=eq.${shanghaiToday()}&select=id,feedback,seconds&order=created_at.desc&limit=1`);
      row = Array.isArray(list) ? list[0] : null;
    }
    if (row?.id) {
      const prevFb = row.feedback && typeof row.feedback === "object" ? row.feedback : {};
      const nextFb = {
        ...prevFb,
        shadow_score: shadowScore,
        shadow_transcript: shadowTranscript,
        shadow_audio_url: shadowAudioUrl || prevFb.shadow_audio_url || null,
        uptake_passed: passed || prevFb.uptake_passed === true
      };
      const r = await sbAdminPatch(env, "speaking_sessions", `id=eq.${row.id}`, { feedback: nextFb });
      updated = !!r.ok;
    }
  } catch {}

  if (passed) {
    await recordServerCheckin(env, { activity: "speaking_60s", seconds: 60, score: shadowScore });
  }
  return jsonResp(req, { ok: true, updated, passed, shadow_score: shadowScore });
}

// ---------- v4.0 欧路 OpenAPI 路由处理器 ----------
async function handleEudicPush(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const words = Array.isArray(body?.items)
    ? body.items
    : (Array.isArray(body?.words) ? body.words : (body?.word ? [body.word] : []));
  const categoryName = String(body?.category_name || EUDIC_CORE_BOOK_NAME).slice(0, 60);
  const defaultContext = String(body?.context_line || "").trim().slice(0, 260);
  const source = String(body?.source || "站内同步").slice(0, 32);
  const isManualSingle = words.length === 1 && /手动|查词|标星/.test(source);
  try {
    const res = await pushWordsToEudic(env, words, categoryName, defaultContext, { source, allowManualShort: isManualSingle });
    if (res.ok && res.pushed > 0) {
      await appendEudicAutoSyncLog(env, { source, pushed: res.pushed, words: res.words, categoryName: res.categoryName });
    }
    return jsonResp(req, res, 200);
  } catch (e) {
    return jsonResp(req, { ok: false, configured: !!env.EUDIC_API_TOKEN, error: e.message || String(e) }, 500);
  }
}

async function handleEudicSnapshot(req, env, { force = false } = {}) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const data = await getEudicDashboardData(env, { force });
  return jsonResp(req, data, 200);
}

// 支持 iOS 快捷指令 / 自动化零点击回传每日欧路复习词数与每日英语听力时长
async function handleHabitQuickSync(req, env) {
  const webhookSecret = String(env.HABIT_WEBHOOK_TOKEN || "").trim();
  const hdrToken = String(req.headers.get("X-Habit-Token") || "").trim();
  const authedByWebhook = !!(webhookSecret && hdrToken && hdrToken === webhookSecret);
  if (!authedByWebhook) {
    const user = await verifySupabaseJwt(req, env);
    if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  }
  const body = await req.json().catch(() => ({}));
  const today = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.date || "")) ? String(body.date) : shanghaiToday();
  const existingRows = await sbAdminGet(env, "daily_habit_logs", `log_date=eq.${today}&limit=1`);
  const prev = Array.isArray(existingRows) && existingRows[0] ? existingRows[0] : { log_date: today, day_mode: "iron", sleep_level: 2 };
  const patch = { ...prev, log_date: today, updated_at: new Date().toISOString() };
  if (body?.eudic_done != null) patch.eudic_done = !!body.eudic_done;
  if (Number.isFinite(Number(body?.eudic_words))) {
    patch.eudic_words = Math.max(0, Math.round(Number(body.eudic_words)));
    if (patch.eudic_words >= 20) patch.eudic_done = true;
  }
  if (body?.listening_done != null) patch.listening_done = !!body.listening_done;
  if (Number.isFinite(Number(body?.listening_min))) {
    patch.listening_min = Math.max(0, Math.round(Number(body.listening_min)));
    if (patch.listening_min >= 10) patch.listening_done = true;
  }
  if (body?.italki_done != null) patch.italki_done = !!body.italki_done;
  await sbAdminUpsert(env, "daily_habit_logs", patch, "log_date");
  return jsonResp(req, { ok: true, date: today, habit: patch }, 200);
}

async function handleEudicCoreWords(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const url = new URL(req.url);
  const limit = Math.min(80, Math.max(10, Number(url.searchParams.get("limit")) || 40));
  const res = await fetchEudicCoreWords(env, limit);
  return jsonResp(req, res, 200);
}

// ---------- v4.0 5 分钟真实英语微日记 & 今日金句（支持 [中文] 占位 + Murphy 9 坑红笔精批 + 自动推欧路） ----------
async function handleDiaryReview(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => null);
  const rawText = String(body?.raw_text || "").trim().slice(0, 2200);
  const goldenSource = String(body?.golden_source || "#微日记").trim().slice(0, 40) || "#微日记";
  const syncEudic = body?.sync_eudic !== false;
  const preferredProvider = String(body?.provider || "").trim();

  if (rawText.length < 6) {
    return jsonResp(req, { ok: false, error: "请至少写 1–3 句你的真实日记（卡壳词可直接写 [中文]）" }, 400);
  }

  const wordCount = rawText.replace(/\[[^\]]+\]/g, " word ").split(/\s+/).filter(Boolean).length || 1;
  const sys = `你是小海兄最信赖的英语私教，专门批改他的「5 分钟真实生活英语微日记」。
系统使命：${SYSTEM_MISSION}
学员痛点：写英文日记时经常词太简单、卡词、怕时态/三单语法错。
重点核查他 Murphy 蓝皮书 Units 1–43 总结的 9 条高频错点：
${MURPHY_TOP_9_RULES}

要求：
1. 原文里可能夹杂 [中文] 或中文短语（比如 [产检]、[加班烦躁]），务必先准确译成最自然的高频英文融入句子；
2. corrected_text：最小改动语法修正版（保留他的句式结构，修掉所有时态/三单/冠词错误并替换中文占位）；
3. i_plus_1_text（最重要！）：Band 5.5–6.0 自然地道口语版——像母语朋友聊天一样顺畅、短句为主、绝不堆砌装腔作势的 C1 书面大词，让他明天就能直接跟外教 Andrea 脱口而出；
4. band_7_text：折叠展示的 Band 7.0 进阶版供参考；
5. golden_sentence：从 i_plus_1_text 里挑出最实用、最值得背下来复用的 1 句作为「今日金句」；
6. extracted_words：提炼 2–5 个最值得推入欧路「01_核心高频与实战词」的实用单词或短语（优先来自他写 [中文] 卡壳的表达或刚修掉的搭配），严禁抽 a/the/is 等停用词；
7. 只返回严格合法 JSON：
{
  "grammar_error_count": 2,
  "corrected_text": "最小改动语法修正版...",
  "i_plus_1_text": "Band 5.5-6.0 自然地道口语升级版...",
  "band_7_text": "Band 7.0 进阶版...",
  "grammar_fixes": [
    {"original": "原文错处或[中文]", "fix": "正确自然改法", "rule_tag": "三单/过去式/中译地道词/冠词/介词", "why_cn": "一句大白话讲透原因"}
  ],
  "golden_sentence": "The single most reusable sentence from i_plus_1_text.",
  "golden_cn": "这句金句的自然中文意译",
  "extracted_words": [
    {"word": "prenatal checkup", "meaning_cn": "产检（高频生活表达）"}
  ],
  "coach_note_cn": "1-2句温暖、直接的点评：肯定真实表达 + 指出今天最值钱的 1 个语法/表达收获"
}`;

  const out = await callLlm(env, {
    endpoint: "diary-review",
    tier: "fast",
    depth: readDepth(body),
    preferredProvider,
    system: sys,
    user: `日期：${shanghaiToday()}\n学员今日真实英语微日记：\n${rawText}`,
    jsonMode: true,
    maxTokens: 1600,
    temperature: 0.45
  });

  const fb = out.json || {};
  const errCount = Number.isFinite(Number(fb.grammar_error_count)) ? Math.max(0, Number(fb.grammar_error_count)) : (Array.isArray(fb.grammar_fixes) ? fb.grammar_fixes.length : 0);
  const errorDensity = Math.round((errCount / Math.max(10, wordCount)) * 1000) / 10;
  const extractedList = Array.isArray(fb.extracted_words) ? fb.extracted_words.slice(0, 6) : [];
  const wordStrings = extractedList.map((x) => (typeof x === "string" ? x : x?.word)).filter(Boolean);

  let eudicResult = { ok: false, configured: !!env.EUDIC_API_TOKEN, pushed: 0 };
  const diaryContextLine = String(fb.golden_sentence || fb.i_plus_1_text || "").slice(0, 260);
  if (syncEudic && env.EUDIC_API_TOKEN && wordStrings.length) {
    try {
      const richItems = extractedList
        .map((x) => ({
          word: typeof x === "string" ? x : x?.word,
          context_line: (typeof x === "object" && x?.example_en) || diaryContextLine,
          star: 3
        }))
        .filter((x) => x.word);
      eudicResult = await autoSyncHighValueWordsToEudic(env, richItems, {
        source: "微日记",
        defaultContext: diaryContextLine,
        maxItems: 6,
        enabled: syncEudic
      });
    } catch (e) {
      eudicResult = { ok: false, configured: true, pushed: 0, error: e.message || String(e) };
    }
  }

  const rowPayload = {
    entry_date: shanghaiToday(),
    raw_text: rawText,
    corrected_text: fb.corrected_text || "",
    i_plus_1_text: fb.i_plus_1_text || fb.corrected_text || "",
    band_7_text: fb.band_7_text || "",
    grammar_fixes: Array.isArray(fb.grammar_fixes) ? fb.grammar_fixes : [],
    extracted_words: wordStrings,
    golden_sentence: fb.golden_sentence || "",
    golden_source: goldenSource,
    error_density: errorDensity,
    synced_eudic: !!(eudicResult.ok && eudicResult.pushed > 0),
    model_used: `${out.provider}/${out.model}`
  };

  // v5.3 当日同原稿去重：避免点「重新批改」或换设备重提生成两条一模一样的日记！
  let savedRow = null;
  try {
    const reqEntryId = body?.entry_id ? Number(body.entry_id) : null;
    const normRaw = rawText.toLowerCase().replace(/\s+/g, " ").trim();
    const todayRows = await sbAdminGet(env, "diary_entries", `entry_date=eq.${shanghaiToday()}&order=created_at.desc&limit=15`).catch(() => []);
    const matched = (Array.isArray(todayRows) ? todayRows : []).find((r) =>
      !isSentenceOnlyModel(r.model_used) && (
        (reqEntryId && Number(r.id) === reqEntryId) ||
        String(r.raw_text || "").toLowerCase().replace(/\s+/g, " ").trim() === normRaw
      )
    );
    if (matched?.id) {
      const patched = await sbAdminPatch(env, "diary_entries", `id=eq.${matched.id}`, rowPayload);
      if (patched.ok && Array.isArray(patched.data) && patched.data[0]) savedRow = patched.data[0];
    } else {
      const ins = await sbAdminInsert(env, "diary_entries", rowPayload);
      if (ins.ok && Array.isArray(ins.data) && ins.data[0]) savedRow = ins.data[0];
    }
  } catch {}

  // 严格门禁：第 2 步批改只存档草稿，绝不提前写入 daily_checkins！只有第 3 步真人跟读 ≥75 分才记打卡！

  return jsonResp(req, {
    ok: true,
    entry: savedRow || rowPayload,
    review: { ...fb, error_density: errorDensity, extracted_words: extractedList },
    eudic: eudicResult,
    provider: out.provider,
    model: out.model,
    latencyMs: out.latencyMs
  });
}

// ---------- v4.1 微日记真实跟读存档（强制录音打分 + 云端音频回听） ----------
async function handleDiaryShadow(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => null);
  const entryId = body?.entry_id ? Number(body.entry_id) : null;
  const shadowScore = Math.max(0, Math.min(100, Math.round(Number(body?.shadow_score) || 0)));
  const shadowAudioUrl = body?.shadow_audio_url ? String(body.shadow_audio_url).slice(0, 500) : null;
  const shadowTranscript = String(body?.shadow_transcript || "").trim().slice(0, 2000);
  const patch = {
    shadow_score: shadowScore,
    shadow_audio_url: shadowAudioUrl,
    shadow_transcript: shadowTranscript
  };
  let updated = false;
  // v5.3 严禁静音/误判 0 分写入数据库覆盖已有记录！
  if (shadowScore <= 0) {
    return jsonResp(req, { ok: true, updated: false, ignored_zero: true, passed: false, shadow_score: 0 });
  }
  try {
    let targetRow = null;
    if (entryId && Number.isFinite(entryId)) {
      const arr = await sbAdminGet(env, "diary_entries", `id=eq.${entryId}&select=id,shadow_score,model_used&limit=1`);
      targetRow = Array.isArray(arr) && !isSentenceOnlyModel(arr[0]?.model_used) ? arr[0] : null;
    } else {
      const latest = await sbAdminGet(env, "diary_entries", `entry_date=eq.${shanghaiToday()}&select=id,shadow_score,model_used&order=created_at.desc&limit=10`);
      targetRow = Array.isArray(latest) ? latest.find((r) => !isSentenceOnlyModel(r.model_used)) || null : null;
    }
    if (targetRow?.id) {
      // 保留历史最高分，不因一次重录发挥失常把已通关的高分降回低分
      const prevScore = Number(targetRow.shadow_score || 0);
      if (shadowScore < prevScore && prevScore >= 75) {
        patch.shadow_score = prevScore;
      }
      const r = await sbAdminPatch(env, "diary_entries", `id=eq.${targetRow.id}`, patch);
      updated = !!r.ok;
    }
  } catch {}
  if (shadowScore >= 75) {
    await recordServerCheckin(env, { activity: "diary_shadowing", seconds: 90, score: shadowScore });
  }
  return jsonResp(req, { ok: true, updated, passed: shadowScore >= 75, shadow_score: shadowScore, shadow_audio_url: shadowAudioUrl });
}

// ---------- v4.1 Andrea 外教课后总结 AI 一键拆解（提炼纠错句 + 带例句推欧路） ----------
async function handleItalkiParseReview(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => null);
  const rawSummary = String(body?.teacher_summary || "").trim().slice(0, 3500);
  const lessonUrl = String(body?.lesson_url || "").trim().slice(0, 400);
  const prepTopic = String(body?.prep_topic || "").trim().slice(0, 200);
  const syncEudic = body?.sync_eudic !== false;
  const preferredProvider = String(body?.provider || "").trim();
  if (rawSummary.length < 6) {
    return jsonResp(req, { ok: false, error: "请粘贴外教课总结、聊天框纠错或笔记内容" }, 400);
  }
  const sys = `你是小海兄的英语复盘教练，帮他把 italki 外教 Andrea 的课后记录/聊天框笔记拆成可复习的实战卡片。
只输出严格合法 JSON：
{
  "lesson_takeaway_cn": "1-2句总结本节课最有价值的收获",
  "corrections": [
    {"original": "学员原表达（如记录里没写则留空字符串）", "better": "老师给的地道正确句子", "rule_tag": "时态/介词/地道搭配/发音", "why_cn": "一句话要点"}
  ],
  "key_phrases": [
    {"phrase": "实用单词或短语", "meaning_cn": "中文释义", "example_en": "本节课对应的完整英文例句（用于写入欧路词典上下文）"}
  ],
  "next_class_prep_cn": "下节 Andrea 课最建议提前准备的 1 件事"
}`;
  const out = await callLlm(env, {
    endpoint: "italki-parse",
    tier: "fast",
    depth: readDepth(body),
    preferredProvider,
    system: sys,
    user: `${prepTopic ? `本课主题：${prepTopic}\n` : ""}${lessonUrl ? `课程素材链接：${lessonUrl}\n` : ""}课后原始记录：\n${rawSummary}`,
    jsonMode: true,
    maxTokens: 1500,
    temperature: 0.35
  });
  const parsed = out.json || {};
  const phrases = Array.isArray(parsed.key_phrases) ? parsed.key_phrases.slice(0, 10) : [];
  let eudic = { ok: false, configured: !!env.EUDIC_API_TOKEN, pushed: 0, contextAttached: 0 };
  if (syncEudic && env.EUDIC_API_TOKEN && phrases.length) {
    try {
      eudic = await autoSyncHighValueWordsToEudic(
        env,
        phrases.map((p) => ({ word: p.phrase, context_line: p.example_en || "", star: 3 })),
        { source: "外教复盘", defaultContext: "", maxItems: 8, enabled: syncEudic }
      );
    } catch (e) {
      eudic = { ok: false, configured: true, pushed: 0, error: e.message || String(e) };
    }
  }
  return jsonResp(req, {
    ok: true,
    parsed,
    eudic,
    provider: out.provider,
    model: out.model,
    latencyMs: out.latencyMs
  });
}

// ---------- v4.1 一键生成本周 AI 铁面周报（含行为轨迹诊断 + 可选双旗舰交叉严审） ----------
async function handleWeeklyReport(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const dualModel = !!body?.dual_model;
  const preferredProvider = String(body?.provider || "").trim();
  const weekMarkdown = String(body?.week_markdown || "").slice(0, 3000);
  const profile = await collectLearnerProfile(env);
  const ev = profile.evidence;
  const bh = ev.behavior || {};

  const sys = `你是小海兄的铁面 AI 英语总教练，正在做每周日晚的真实数据与行为习惯复盘。
系统现阶段唯一目标（90 天 Stage 1）：从 IELTS 4.25 实打实打到 5.5（清空 A2 12 课 · 激活 8,490 词每日输出 · 语法错密减半）。
${SIGNAL_GATE_RULE}
要求：
1. 必须直面他的「行为轨迹习惯」（比如几点开练、是不是早间协议 B 没守住拖到晚上、哪个模块点开了但没完成）；
2. 严禁讲空洞鸡汤，严禁在执行率偏低时让他加量或换路线；
3. 下周只给唯一 1 个最该死磕的杠杆动作。
只输出严格合法 JSON：
{
  "headline_cn": "一句话铁面定调（14-26字）",
  "signal_gate_verdict_cn": "按信号闸门判定本周状态：继续执行 / 减负保节奏 / 达标提档，并说明客观理由",
  "behavior_diagnosis_cn": "基于开练时段、完成率和分心规律的 2-3 句精准习惯诊断",
  "wins_cn": ["本周真实做到的进步点 1", "进步点 2"],
  "bottleneck_cn": "当前卡住 4.25→5.5 的头号瓶颈（1-2句）",
  "next_week_one_action_cn": "下周唯一最该调整的 1 个具体可执行动作（含时间节点和验收标准）"
}`;

  const userMsg = `日期：${profile.today}
系统汇总数据：
- A2 进度 ${ev.a2_done_count}/12 · Murphy 旧债清仓 ${ev.murphy_debt_done_count || 0}/12 · 蓝皮书新学 U44+ ${ev.murphy_done_count} 单元
- 近 7 天输出 ${ev.output_7d} 次（微日记 ${ev.diary_7d_count} 篇，口语均分 ${ev.speaking_avg_band ?? "暂无"}）
- 近 10 次听写均分 ${ev.dictation_avg_10 ?? "暂无"}，近 7 天 -ed 错 ${ev.ed_errors_7d} 次，睡眠不足 ${ev.low_sleep_days_7d} 天
- 近 14 天站内行为轨迹：记录 ${bh.trackedDays || 0} 天，早间 10 点前开练 ${bh.earlyStartsBefore9 || 0} 天，晚 20 点后才开练 ${bh.lateStartsAfter20 || 0} 天，平均首次开练 ${bh.avgFirstHourCst != null ? bh.avgFirstHourCst + "点" : "暂无"}，开始 ${bh.startsCount || 0} 次 / 完成 ${bh.completesCount || 0} 次，页面分布 ${JSON.stringify(bh.pageVisits || {})}
- 站外与欧路实时追踪（近 14 天）：欧路打卡 ${ev.external_habits_14d?.eudic_days || 0}/14 天 · 每日英语听力 ${ev.external_habits_14d?.listening_days || 0}/14 天（约 ${ev.external_habits_14d?.listening_min_total || 0} 分钟） · 欧路核心词本 ${ev.eudic_summary?.core_count ?? "未拉取"} 词（近期新增：${(ev.eudic_summary?.new_words_7d || []).slice(0, 6).join(", ") || "无"}）
${weekMarkdown ? `\n本周前端矩阵与逃避审计：\n${weekMarkdown}` : ""}`;

  let out = null;
  let secondOpinion = null;
  if (dualModel) {
    const dual = await callDualLlm(env, {
      endpoint: "weekly-report",
      tier: "deep",
      depth: readDepth(body),
      preferredProvider,
      system: sys,
      user: userMsg,
      jsonMode: true,
      maxTokens: 1500,
      temperature: 0.45
    });
    out = dual.primary;
    if (dual.secondary?.json) {
      const s = dual.secondary.json;
      secondOpinion = {
        provider: dual.secondary.provider,
        model: dual.secondary.model,
        headline_cn: s.headline_cn || "",
        next_week_one_action_cn: s.next_week_one_action_cn || "",
        behavior_diagnosis_cn: s.behavior_diagnosis_cn || ""
      };
    }
  } else {
    out = await callLlm(env, {
      endpoint: "weekly-report",
      tier: "deep",
      depth: readDepth(body),
      preferredProvider,
      system: sys,
      user: userMsg,
      jsonMode: true,
      maxTokens: 1500,
      temperature: 0.45
    });
  }

  const reportJson = out.json || {};
  if (secondOpinion) reportJson.second_opinion = secondOpinion;
  const saved = {
    id: `weekly-${profile.today}`,
    report_date: profile.today,
    stage: ev.stage,
    target_level: ev.recommended_level,
    target_speed: ev.recommended_speed,
    summary_cn: reportJson.headline_cn || "",
    evidence: ev,
    prescription: {
      headline_cn: reportJson.headline_cn || "",
      summary_cn: reportJson.behavior_diagnosis_cn || "",
      bottleneck: { title: "本周周报核心瓶颈", fix_cn: reportJson.next_week_one_action_cn || "" },
      weekly_report: reportJson
    },
    model_used: secondOpinion ? `${out.provider}/${out.model} + ${secondOpinion.provider}/${secondOpinion.model}` : `${out.provider}/${out.model}`
  };
  await sbAdminUpsert(env, "coach_reports", saved, "id").catch(() => {});

  return jsonResp(req, {
    ok: true,
    report: reportJson,
    behavior: bh,
    provider: out.provider,
    model: out.model,
    second_opinion: secondOpinion,
    latencyMs: out.latencyMs
  });
}

// ---------- v4.0 阅读 B+C 专项：长难句主干染色解剖 + 雅思同义替换理解题 ----------
async function handleReadingStructure(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => null);
  const mode = body?.mode === "paraphrase_quiz" ? "paraphrase_quiz" : "skeleton";
  const preferredProvider = String(body?.provider || "").trim();

  if (mode === "skeleton") {
    const sentence = String(body?.sentence || "").trim().slice(0, 900);
    const title = String(body?.article_title || "").trim().slice(0, 200);
    if (sentence.length < 8) return jsonResp(req, { ok: false, error: "句子太短" }, 400);

    const sys = `你是专治中国工程师「词都认识但长难句看不懂主干」的阅读教练。
任务：把一句英文长难句拆成一眼看穿的颜色层次，让学习者 3 秒看清【谁(主语) + 做了什么(谓语) + 对谁/结果(宾语/表语)】，其余修饰从句全部剥离降噪。
只输出严格合法 JSON：
{
  "subject": "主语核心短语",
  "verb": "主句谓语动词",
  "object_or_comp": "宾语或表语核心（可为空字符串）",
  "plain_core_en": "剥离全部修饰语后的极简主干英文（5-12词）",
  "plain_core_cn": "一句话大白话主干中文意思",
  "segments": [
    {"text": "按原句顺序切分的连续英文片段", "kind": "core_s 或 core_v 或 core_o 或 modifier 或 connector", "label_cn": "简短标签（如：主语/主句谓语/宾语/定语从句/原因状语/转折）"}
  ],
  "translation_cn": "完整流畅的中文意译",
  "reusable_pattern": {"template": "可复用句型骨架", "example_en": "1句日常/工程实用例句"},
  "key_phrases": ["1-3个本句最值得收入欧路核心本的高频词组或搭配"]
}`;
    const out = await callLlm(env, {
      endpoint: "reading-skeleton",
      tier: "fast",
      depth: readDepth(body),
      preferredProvider,
      system: sys,
      user: `${title ? `文章：${title}\n` : ""}长难句：\n${sentence}`,
      jsonMode: true,
      maxTokens: 1100,
      temperature: 0.3
    });
    const eudic = await autoSyncHighValueWordsToEudic(
      env,
      Array.isArray(out.json?.key_phrases) ? out.json.key_phrases : [],
      { source: "长难句拆解", defaultContext: sentence, maxItems: 3, enabled: body?.sync_eudic !== false }
    );
    return jsonResp(req, { ok: true, mode, analysis: out.json || {}, eudic, provider: out.provider, model: out.model, latencyMs: out.latencyMs });
  }

  // mode === "paraphrase_quiz"：直击痛点 C（读完不知道抓没抓住重点 + 缺乏雅思同义替换题感）
  const articleText = String(body?.article_text || "").trim().slice(0, 4500);
  const title = String(body?.article_title || "").trim().slice(0, 200);
  if (articleText.length < 120) return jsonResp(req, { ok: false, error: "文章正文不足，无法出题" }, 400);

  const sys = `你是 IELTS 阅读教练，专治「读完文章不知道抓没抓到重点 + 看不出雅思同义替换」的痛点。
任务：基于给定文章，出 4 道高质量理解题（必须包含：1 道主旨/段落大意题、2 道同义替换细节题、1 道 TRUE/FALSE/NOT GIVEN 判断题）。
铁律：每道题必须给出原文中一字不差出现的短定位句 evidence_quote_en（6-18词），以及 paraphrase_cn 明确指出「原文怎么说 -> 题干/正确选项怎么同义替换」。
只输出严格合法 JSON：
{
  "questions": [
    {
      "type": "main_idea 或 detail 或 tfng",
      "q": "清晰的英文题干（使用同义替换，不照抄原文词）",
      "options": ["选项A", "选项B", "选项C", "选项D"],
      "answer": 0,
      "evidence_quote_en": "Exact verbatim phrase copied from article",
      "paraphrase_cn": "同义替换对照（如：原文 'cut latency' -> 题干 'reduce response time'）",
      "explain_cn": "一句中文讲透为何选它"
    }
  ]
}
注意：当 type 为 tfng 时，options 固定为 ["TRUE（与原文一致）", "FALSE（与原文直接矛盾）", "NOT GIVEN（原文未提及）"]，answer 为 0/1/2。`;

  const out = await callLlm(env, {
    endpoint: "reading-quiz",
    tier: "fast",
    depth: readDepth(body),
    preferredProvider,
    system: sys,
    user: `文章标题：${title}\n正文：\n${articleText}`,
    jsonMode: true,
    maxTokens: 1900,
    temperature: 0.45
  });
  const questions = Array.isArray(out.json?.questions) ? out.json.questions : [];
  if (questions.length < 3) return jsonResp(req, { ok: false, error: "同义替换理解题生成不完整，请重试" }, 500);
  return jsonResp(req, { ok: true, mode, questions, provider: out.provider, model: out.model, latencyMs: out.latencyMs });
}

async function handleWritingEval(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => null);
  const userText = String(body?.user_text || "").trim().slice(0, 1500);
  const targetWords = Array.isArray(body?.target_words) ? body.target_words.map((x) => String(x)).slice(0, 6) : [];
  const promptCn = String(body?.prompt_cn || "").trim().slice(0, 300);

  if (userText.length < 8) {
    return jsonResp(req, { ok: false, error: "请至少写 1–2 句完整英文再提交" }, 400);
  }

  const wordCount = userText.split(/\s+/).filter(Boolean).length;
  const sys = `你是 IELTS 7.0 写作与海外工程沟通（PR/邮件/Slack）教练。
系统使命：${SYSTEM_MISSION}
任务：批改学员用指定错词写的 2 句微写作，指出语法/时态/中式搭配问题，给出最小改动版和 Band 7.0 升级版。
只返回严格 JSON：
{
  "score": 78,
  "corrected": "最小语法修正版（保留学员句式，仅修错误）",
  "band7_upgrade": "地道自然的 IELTS 7.0 / 职场母语升级版",
  "issues": [
    {"original": "原片段", "fix": "改法", "why_cn": "一句中文原因"}
  ],
  "word_usage": [
    {"word": "目标词", "used_well": true, "note_cn": "一句评价或更好搭配"}
  ],
  "key_phrases": ["1-3个升级版中最值得收入欧路的实用词组"],
  "coach_note_cn": "1-2句总结这次造句最值得记住的 1 个表达升级"
}`;

  const userMsg = `指定练习词：${targetWords.join(", ") || "自由造句"}
场景提示：${promptCn || "日常/后端研发沟通"}
学员英文：
${userText}`;

  const preferredProvider = String(body?.provider || "").trim();
  const out = await callLlm(env, {
    endpoint: "writing-eval",
    tier: wordCount > 55 ? "deep" : "fast",
    depth: readDepth(body),
    preferredProvider,
    system: sys,
    user: userMsg,
    jsonMode: true,
    maxTokens: 1100,
    temperature: 0.4
  });

  const fb = out.json || {};
  // 模型漏返分数时留 null（待重评），绝不硬塞 75 分自动过线！
  const rawScore = fb.score != null && fb.score !== "" ? Number(fb.score) : NaN;
  const score = Number.isFinite(rawScore) ? Math.max(0, Math.min(100, Math.round(rawScore))) : null;
  const modelUsed = `${out.provider}/${out.model}`;

  await sbAdminInsert(env, "writing_drills", {
    write_date: shanghaiToday(),
    target_words: targetWords,
    prompt_cn: promptCn || null,
    user_text: userText,
    score,
    feedback: fb,
    model_used: modelUsed
  }).catch(() => {});

  if (score != null && score >= 60) {
    await recordServerCheckin(env, {
      activity: "micro_writing",
      seconds: 120,
      score
    });
  }

  const wCtx = String(fb.band7_upgrade || fb.corrected || userText).slice(0, 260);
  const wCandidates = [
    ...(Array.isArray(fb.key_phrases) ? fb.key_phrases : []),
    ...targetWords.slice(0, 2)
  ];
  const eudic = await autoSyncHighValueWordsToEudic(env, wCandidates, {
    source: "微写作",
    defaultContext: wCtx,
    maxItems: 4,
    enabled: body?.sync_eudic !== false
  });

  return jsonResp(req, {
    ok: true,
    score,
    feedback: fb,
    eudic,
    provider: out.provider,
    model: out.model,
    latencyMs: out.latencyMs
  });
}

async function handleAnalyzeSentence(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => null);
  const sentence = String(body?.sentence || "").trim().slice(0, 800);
  const title = String(body?.article_title || "").trim().slice(0, 200);
  if (sentence.length < 8) {
    return jsonResp(req, { ok: false, error: "句子太短，无法拆解" }, 400);
  }

  const sys = `你是面向程序员的 IELTS 阅读长难句拆解教练。
系统使命：${SYSTEM_MISSION}
要求：一眼看懂主谓宾主干，不堆晦涩语法术语，提炼一个能直接复用到雅思写作或英文工作邮件里的句型模板。
只返回严格 JSON：
{
  "core_structure": "提取的英文极简主干（主+谓+宾/表）",
  "clauses": [
    {"text": "英文意群片段", "role_cn": "中文功能说明（如：主干 / 条件状语 / 修饰前面的名词）"}
  ],
  "translation_cn": "通顺自然的中文意译",
  "reusable_pattern": {
    "template": "可复用句型骨架（如：By doing X, teams can avoid Y without Z.）",
    "example_en": "结合后端开发或日常场景的 1 句高分例句",
    "note_cn": "一句使用场景提示"
  }
}`;

  const preferredProvider = String(body?.provider || "").trim();
  const out = await callLlm(env, {
    endpoint: "analyze-sentence",
    tier: "fast",
    depth: readDepth(body),
    preferredProvider,
    system: sys,
    user: `${title ? `文章标题：${title}\n` : ""}待拆解句子：\n${sentence}`,
    jsonMode: true,
    maxTokens: 900,
    temperature: 0.35
  });

  return jsonResp(req, {
    ok: true,
    analysis: out.json || {},
    provider: out.provider,
    model: out.model,
    latencyMs: out.latencyMs
  });
}

// ---------- 三时段主动未完成提醒（北京 13:00 午间 / 19:00 傍晚 / 21:00 睡前；全部闭环自动静默） ----------
async function runEveningReminder(env, { force = false, slot = "" } = {}) {
  const today = shanghaiToday();
  const shHour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Shanghai", hour: "2-digit", hour12: false }).format(new Date()));
  const stage = slot || (shHour < 16 ? "midday" : shHour < 20 ? "evening" : "bedtime");

  // 静默刷新欧路每日词本快照（超过 6 小时未同步才拉，零多余开销）
  await syncEudicDailySnapshot(env, { force: false }).catch(() => {});

  const [checkins, drills, reads, sds, speaks, writes, ielts, diaries, habits, currs] = await Promise.all([
    sbAdminGet(env, "daily_checkins", `checkin_date=eq.${today}&select=checkin_date,activities&limit=1`),
    sbAdminGet(env, "drill_sessions", `drill_date=eq.${today}&finished_at=not.is.null&select=id&limit=1`),
    sbAdminGet(env, "reading_sessions", `read_date=eq.${today}&passed=eq.true&select=id&limit=1`),
    sbAdminGet(env, "sentence_dictations", `drill_date=eq.${today}&select=id&limit=1`),
    sbAdminGet(env, "speaking_sessions", `speak_date=eq.${today}&select=id,band_est,feedback&limit=10`),
    sbAdminGet(env, "writing_drills", `write_date=eq.${today}&select=id,score&limit=10`),
    sbAdminGet(env, "ielts_attempts", `attempt_date=eq.${today}&select=id&limit=1`),
    sbAdminGet(env, "diary_entries", `entry_date=eq.${today}&select=id,shadow_score,model_used&limit=10`),
    sbAdminGet(env, "daily_habit_logs", `log_date=eq.${today}&select=eudic_done,listening_done,italki_done,murphy_unit,day_mode,note&limit=1`),
    sbAdminGet(env, "curriculum_progress", `select=kind,status,completed_at,updated_at&order=updated_at.desc&limit=20`)
  ]);

  const h = habits[0] || {};
  const lockMatch = String(h.note || "").match(/\[MODE_LOCK:(fallback|iron|deep)/);
  const mode = lockMatch ? lockMatch[1] : (h.day_mode || "iron");
  const modeLabel = mode === "fallback" ? "🛡️ 15m 保底档" : mode === "deep" ? "🚀 充裕精力加餐档" : "🎯 工作日铁面档";
  const todayActs = Array.isArray(checkins[0]?.activities) ? checkins[0].activities : [];

  // 严格排除历史假专注与未跟读草稿预打卡，并全部采用上海学习日（修补早 07:30 UTC 差一天 Bug！）
  const realActs = todayActs.filter((a) => !String(a).startsWith("focus_") && String(a) !== "micro_diary");
  const a2Today = (currs || []).some((c) => c.kind === "a2_listening" && shanghaiYMD(c.completed_at || c.updated_at) === today && c.status === "done");
  const murphyToday = !!h.murphy_unit || (currs || []).some((c) => (c.kind === "murphy_grammar" || c.kind === "murphy_debt") && shanghaiYMD(c.completed_at || c.updated_at) === today && c.status === "done");
  const listenDone = !!(a2Today || drills.length || realActs.some((a) => String(a).startsWith("listening_") || String(a).startsWith("englishpod")));
  const readDone = !!(reads.length || realActs.includes("reading"));
  const manualGoldenDone = diaries.some((d) => isSentenceOnlyModel(d.model_used));
  const realDiaries = diaries.filter((d) => !isSentenceOnlyModel(d.model_used));
  const diaryShadowed = realDiaries.some((d) => Number(d.shadow_score || 0) >= 75);
  const diaryAny = realDiaries.length > 0;
  const validSpeaks = (speaks || []).filter((s) => s.band_est != null && Number(s.band_est) >= 4.0 && (s.feedback?.uptake_required !== true || s.feedback?.uptake_passed === true));
  const speakPendingUptake = (speaks || []).some((s) => s.band_est != null && Number(s.band_est) >= 4.0 && s.feedback?.uptake_required === true && s.feedback?.uptake_passed !== true);
  const validWrites = (writes || []).filter((w) => w.score != null && Number(w.score) >= 60);
  const outputDone = !!(validSpeaks.length || validWrites.length || diaryShadowed || h.italki_done || realActs.includes("speaking") || realActs.includes("speaking_60s") || realActs.includes("micro_writing") || realActs.includes("diary_shadowing"));
  const anyCore = !!(listenDone || readDone || outputDone || murphyToday || ielts.length || realActs.length);

  // 保底日真正兑现承诺：一旦保底 1 盏核心灯点亮，今日即安心收官，不再追债欧路/听力/日记！
  if (!force && mode === "fallback" && anyCore) {
    return { ok: true, skipped: true, reason: `fallback_closed_${stage}`, today, mode };
  }

  const missing = [];
  if (!lockMatch && !anyCore) missing.push("🔒 尚未锁定今日档位（打开首页选定并锁定，当天不可更改）");
  if (mode === "fallback") {
    if (!anyCore) missing.push("🔥 今日保底核心任务（15m 保底 1 盏绿灯，完成即收官）");
  } else {
    if (!listenDone && !readDone) missing.push("🔥 今日核心灯 ①（外教 A2 / 陌生靶向听写 / 短阅读）");
    if (!outputDone && !murphyToday) {
      missing.push(speakPendingUptake
        ? "🎙️ 今日口语第 3 步待验收（大声跟读 AI 改写版拿 ≥75 分即正式亮灯）"
        : "🔥 今日核心灯 ②（60s 无稿口语 / 微日记跟读 / 语法旧债）");
    }
    if (!h.eudic_done) missing.push("🗂 欧路词典 40 词听音（历史累计 379+ 天，刷完回首页勾选）");
    if (stage !== "midday") {
      if (!h.listening_done) missing.push("🎧 每日英语听力 15–20m（历史累计 884+ 天，听完回首页勾选）");
      if (!manualGoldenDone && !diaryShadowed) {
        if (!diaryAny) missing.push("📝 今日每日金句 / 微日记（手动记 1 句或写微日记跟读）");
        else missing.push("🎙️ 今日微日记第 3 步：真人开口跟读拿 ≥75 分");
      }
    }
  }

  if (!force && missing.length === 0) {
    return { ok: true, skipped: true, reason: `all_closed_${stage}`, today, mode };
  }

  const stageTitle =
    stage === "midday"
      ? `☀️ ${today} 午间主动查漏：还有 ${missing.length} 项待推进`
      : stage === "evening"
      ? `🌙 ${today} 19:00 加班前收口提醒：还差 ${missing.length} 项未闭环`
      : `🚨 ${today} 21:00 睡前防断链核验：还差 ${missing.length} 项`;
  const stageLead =
    stage === "midday"
      ? `当前已定档「${modeLabel}」。抽烟/午休碎片正好把欧路或早间漏项清掉：`
      : stage === "evening"
      ? `当前已定档「${modeLabel}」。趁 19:00 加班前缓冲 15 分钟，把下面漏项一口气补齐勾选：`
      : `当前已定档「${modeLabel}」。睡前最后 10 分钟防断链总核验，补齐以下项目今晚彻底安心休息：`;

  const homeUrl = `${env.SITE_URL}/`;
  const quickUrl = `${env.SITE_URL}/?quick=1`;
  const diaryUrl = `${env.SITE_URL}/diary/index.html`;
  const results = { today, stage, mode, missing, email: "not_configured", telegram: "not_configured", bark: "not_configured" };
  const listHtml = (missing.length ? missing : ["今日全项测试提醒"]).map((m) => `<li style="margin:6px 0">${m}</li>`).join("");

  if (env.RESEND_API_KEY && env.REMINDER_TO_EMAIL) {
    const html = `
      <div style="font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;max-width:540px;margin:0 auto;padding:20px;color:#171a18">
        <div style="background:#e8f5ef;color:#0f4c3a;padding:8px 12px;border-radius:10px;font-size:12px;font-weight:700;margin-bottom:14px">🎯 目标：${SYSTEM_MISSION}</div>
        <h2 style="margin:0 0 8px;color:#16654e">${stageTitle}</h2>
        <p style="color:#4b534e;line-height:1.65;margin:0 0 10px">${stageLead}</p>
        <ul style="padding-left:20px;margin:0 0 16px;color:#171a18;line-height:1.65">${listHtml}</ul>
        <div style="margin:18px 0">
          <a href="${homeUrl}" style="display:inline-block;background:#16654e;color:#fff;text-decoration:none;padding:11px 16px;border-radius:10px;font-weight:700;margin:0 8px 8px 0">✅ 回首页勾选/补灯</a>
          <a href="${diaryUrl}" style="display:inline-block;background:#d97706;color:#fff;text-decoration:none;padding:11px 16px;border-radius:10px;font-weight:700;margin:0 8px 8px 0">📝 5m 微日记</a>
          <a href="${quickUrl}" style="display:inline-block;background:#f0f2ec;color:#171a18;text-decoration:none;padding:11px 16px;border-radius:10px;font-weight:600;margin:0 0 8px 0">⚡ 5m 靶向听写</a>
        </div>
        <p style="color:#6f7872;font-size:12px">XHX Learn 主动督学（13:00 / 19:00 / 21:00 自动核验，全部闭环即静默）</p>
      </div>`;
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: env.REMINDER_FROM || "XHX Learn Coach <coach@xiaohaixiong.com>",
        to: [env.REMINDER_TO_EMAIL],
        subject: stageTitle,
        html
      })
    });
    results.email = r.ok ? "sent" : `error_${r.status}_${(await r.text().catch(() => "")).slice(0, 120)}`;
  }

  if (env.BARK_KEY) {
    const bodyTxt = missing.map((m) => `• ${m}`).join("\n");
    const r = await fetch(`https://api.day.app/${encodeURIComponent(env.BARK_KEY)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: stageTitle, body: bodyTxt, url: homeUrl, group: "XHX Learn" })
    }).catch(() => null);
    results.bark = r && r.ok ? "sent" : "error";
  }

  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    const text = `${stageTitle}\n${missing.map((m) => `• ${m}`).join("\n")}\n回首页勾选：${homeUrl}`;
    const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, disable_web_page_preview: true })
    });
    results.telegram = r.ok ? "sent" : `error_${r.status}`;
  }

  return results;
}

// ---------- 晨间 05:00 动态自适应出题（旗舰多模型 + 听读联动 + 每日2句 + 14天双去重 + R2 TTS） ----------
async function ghApi(env, path, { method = "GET", body = null } = {}) {
  const resp = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.GITHUB_PAT}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "ailearn-api-worker",
      ...(body ? { "Content-Type": "application/json" } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`GitHub ${method} ${path} -> ${resp.status}: ${errText.slice(0, 180)}`);
  }
  return resp.json();
}

async function runMorningContentPipeline(env, { force = false, preferredProvider = "" } = {}) {
  const missing = [];
  if (!env.AUDIO_BUCKET) missing.push("AUDIO_BUCKET");
  if (!env.SUPABASE_SERVICE_ROLE_KEY) missing.push("SUPABASE_SERVICE_ROLE_KEY");
  if (missing.length) {
    return { ok: false, skipped: true, reason: "missing_bindings_or_secrets", missing };
  }

  const today = shanghaiToday();
  const repo = env.GITHUB_REPO || "daily-learn-sch/ailearn";
  const warnings = [];

  // 1. 独立检查「精听（R2主通道 / GitHub归档）」「今日阅读（Supabase）」「今日专属2句（R2）」各自状态，实现真幂等与断点补齐
  const [r2TodayDrill, r2IdxRaw, ghIdxSafe, todayReadings, profile, recentArticles, sentencesFeedRaw] = await Promise.all([
    r2GetJson(env, `drills/${today}.json`, null),
    r2GetJson(env, R2_DRILLS_INDEX_KEY, { updated: "", drills: [] }),
    env.GITHUB_PAT
      ? ghApi(env, `/repos/${repo}/contents/listening/data/index.json?ref=main`)
          .then((f) => JSON.parse(decodeBase64Utf8(f.content)))
          .catch((e) => { warnings.push(`github_read_skipped:${e.message}`); return null; })
      : Promise.resolve(null),
    sbAdminGet(env, "reading_articles", `read_date=eq.${today}&select=id,title&limit=1`),
    collectLearnerProfile(env),
    sbAdminGet(env, "reading_articles", "select=title,read_date&order=read_date.desc&limit=14"),
    r2GetJson(env, R2_DAILY_SENTENCES_KEY, { packs: {} })
  ]);

  const r2Idx = r2IdxRaw && Array.isArray(r2IdxRaw.drills) ? r2IdxRaw : { updated: "", drills: [] };
  const ghDrills = Array.isArray(ghIdxSafe?.drills) ? ghIdxSafe.drills : [];
  const hasDrillToday = !!r2TodayDrill || r2Idx.drills.some((d) => d.date === today) || ghDrills.some((d) => d.date === today);
  const hasReadingToday = Array.isArray(todayReadings) && todayReadings.length > 0;
  const hasSentencesToday = !!sentencesFeedRaw?.packs?.[today]?.items?.length;

  if (!force && hasDrillToday && hasReadingToday && hasSentencesToday) {
    return { ok: true, skipped: true, reason: "already_complete_today", today };
  }

  const ev = profile.evidence;
  const targetLevel = ev.recommended_level;
  const targetSpeed = ev.recommended_speed;
  const shadowLevel = ev.shadow_level;
  const topTargets = profile.targetVocab.slice(0, 10);

  // 合并 R2 + GitHub 近 14 期主题用于去重
  const recentDrillMap = new Map();
  for (const d of [...r2Idx.drills, ...ghDrills]) {
    if (d && d.date && !recentDrillMap.has(d.date)) recentDrillMap.set(d.date, d);
  }
  const recentDrillTopics = [...recentDrillMap.values()]
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, 14)
    .map((d) => d.topic)
    .filter(Boolean)
    .join("; ");
  const recentReadTitles = recentArticles.map((a) => a.title).filter(Boolean).join("; ");

  let drillJson = r2TodayDrill || null;
  let drillModel = drillJson?.ai_model || "reused_existing";
  let audioSizes = {};
  let githubStatus = "skipped";
  let commitSha = null;

  // 2. 阶段 A：先每日自动拉取欧路词本与笔记最新快照，把刚学/刚查的新词动态喂进今日「5 分钟靶向听写」与阅读！
  const eudicSnapRes = await syncEudicDailySnapshot(env, { force: true }).catch(() => ({ snapshot: null }));
  const eudicSnap = eudicSnapRes?.snapshot || null;
  const eudicFresh = [
    ...(Array.isArray(eudicSnap?.new_words_7d) ? eudicSnap.new_words_7d.slice(0, 4) : []),
    ...(Array.isArray(eudicSnap?.recent_notes_words) ? eudicSnap.recent_notes_words.slice(0, 3) : []),
    ...(Array.isArray(eudicSnap?.recent_words) ? eudicSnap.recent_words.slice(0, 4) : [])
  ];
  const eudicFeed = eudicFresh.length ? { words: eudicFresh } : await fetchEudicCoreWords(env, 15).catch(() => ({ words: [] }));
  const mergedTargets = [...new Set([...(eudicFeed.words || []).slice(0, 6), ...topTargets])].slice(0, 10);

  if (force || !hasDrillToday) {
    const drillPrompt = `You are xiaohai's personal English coach crafting a sharp, authentic 5-MINUTE TARGETED DICTATION DRILL (NOT a robotic essay).
Mission: ${SYSTEM_MISSION}
Today: ${today}
Calibrated level: ${targetLevel} (recommended speed ${targetSpeed}%), Shadowing ${shadowLevel}.
Learner's real weak points (Murphy Blue Book top errors):
${MURPHY_TOP_9_RULES}
Learner's active core words to reinforce (from Eudic '01_核心高频与实战词' + real mistakes): ${mergedTargets.join(", ") || "figure out, rely on, run a risk, deadline, checked"}.

STRICT QUALITY RULES (VIOLATION = FAIL):
1. Write a cohesive, natural, adult spoken monologue or micro-story (95-125 words, 2 short paragraphs) about ONE concrete everyday or workplace scenario (e.g. rescheduling an appointment, explaining a backend task update, talking to a neighbor, managing family errands, preparing for travel).
2. NEVER repeat recent topics: ${recentDrillTopics || "none"}.
3. NEVER invent fake English phrases (e.g. never write "check ahead" or nonsensical weather filler). Every collocation must be 100% idiomatic native English.
4. shadow_sentences MUST be 3 natural, practical adult spoken sentences DIRECTLY related to the passage (8-14 words each, useful in real conversation — NEVER childish sentences like "I like sunny weather" or "My daughter is very cute").
5. Every vocab entry MUST appear verbatim in the passage.

Return STRICT valid JSON only (no markdown fence):
{
  "topic": "Short Natural English Title",
  "topic_cn": "简短中文标题",
  "theme_tag": "3-5 words describing today's shared theme",
  "passage": "Cohesive natural spoken English passage (95-125 words, 2 short paragraphs separated by \\n\\n)",
  "sentences": [
    {"text": "Exact sentence copied verbatim from passage (11-20 words, targeting past tense / 3rd-person -s / phrasal verb)", "hint_cn": "8-16字中文内容提示，不剧透英文原词", "translation_cn": "准确自然的完整中文翻译（判分后展示）", "key_points_cn": "1句点透本句最核心的语法结构或地道短语（判分后展示）"}
  ],
  "shadow_sentences": [
    {"text": "Natural adult ${shadowLevel} spoken sentence tied to today's topic (8-14 words)"}
  ],
  "coach_rationale": "2句中文说明今天这 5 分钟靶向听写瞄准了哪几个欧路核心词和语法错点",
  "vocab": [
    {"word": "exact word or phrase verbatim in passage", "phonetic": "/.../", "note": "简短中文释义与连读/语法提示"}
  ]
}
Requirements: exactly 3 items in sentences, exactly 3 items in shadow_sentences, 6-9 items in vocab.`;

    const drillOut = await callLlm(env, {
      endpoint: "morning-drill",
      tier: "fast",
      preferredProvider,
      system: "You are a precise IELTS 7.0 listening coach. Output ONLY strict valid JSON matching the requested schema.",
      user: drillPrompt,
      jsonMode: true,
      maxTokens: 1900,
      temperature: 0.7
    });
    const gen = drillOut.json;
    drillModel = `${drillOut.provider}/${drillOut.model}`;

    // 7 条 MP3 并发合成直写 R2（相比串行提速 5 倍）
    const senRaw = (gen.sentences || []).slice(0, 3);
    const shRaw = (gen.shadow_sentences || []).slice(0, 3);
    const [mainRes, senResList, shResList] = await Promise.all([
      synthesizeToR2(env, gen.passage, `${today}.mp3`),
      Promise.all(senRaw.map((s, i) => synthesizeToR2(env, s.text, `${today}-s${i}.mp3`))),
      Promise.all(shRaw.map((s, i) => synthesizeToR2(env, s.text, `${today}-sh${i}.mp3`)))
    ]);

    audioSizes[`${today}.mp3`] = mainRes.bytes;
    const sentences = senRaw.map((s, i) => {
      audioSizes[`${today}-s${i}.mp3`] = senResList[i].bytes;
      return {
        text: s.text,
        hint_cn: s.hint_cn || "",
        translation_cn: s.translation_cn || "",
        key_points_cn: s.key_points_cn || "",
        audio: senResList[i].url
      };
    });
    const shadowSentences = shRaw.map((s, i) => {
      audioSizes[`${today}-sh${i}.mp3`] = shResList[i].bytes;
      return { text: s.text, audio: shResList[i].url };
    });

    drillJson = {
      date: today,
      topic: gen.topic,
      topic_cn: gen.topic_cn,
      theme_tag: gen.theme_tag || "",
      level: targetLevel,
      speed: targetSpeed,
      audio: mainRes.url,
      passage: gen.passage,
      sentences,
      shadow_sentences: shadowSentences,
      shadow_level: shadowLevel,
      coach_rationale: gen.coach_rationale || "",
      ai_model: drillModel,
      vocab: gen.vocab || []
    };

    const metaEntry = {
      date: today,
      topic: gen.topic,
      topic_cn: gen.topic_cn,
      level: targetLevel,
      speed: targetSpeed,
      audio: mainRes.url,
      data: `data/${today}.json`,
      source: "r2"
    };

    // 主发布通道：写入 R2（前端即时可见，零外部 Token 依赖）
    await r2PutJson(env, `drills/${today}.json`, drillJson, "public, max-age=300");
    const nextR2Idx = {
      updated: today,
      drills: [metaEntry, ...r2Idx.drills.filter((d) => d.date !== today)].slice(0, 120)
    };
    await r2PutJson(env, R2_DRILLS_INDEX_KEY, nextR2Idx, "public, max-age=60");

    // 辅助归档通道：GitHub 单 Commit 同步（完全隔离容错，失败绝不阻断阅读与前端可见性！）
    if (env.GITHUB_PAT && ghIdxSafe) {
      try {
        const ghNextIdx = {
          ...ghIdxSafe,
          updated: today,
          drills: [
            {
              date: today,
              topic: gen.topic,
              topic_cn: gen.topic_cn,
              level: targetLevel,
              speed: targetSpeed,
              audio: mainRes.url,
              data: `data/${today}.json`
            },
            ...(ghIdxSafe.drills || []).filter((d) => d.date !== today)
          ]
        };
        const ref = await ghApi(env, `/repos/${repo}/git/ref/heads/main`);
        const baseCommitSha = ref.object.sha;
        const baseCommit = await ghApi(env, `/repos/${repo}/git/commits/${baseCommitSha}`);
        const tree = await ghApi(env, `/repos/${repo}/git/trees`, {
          method: "POST",
          body: {
            base_tree: baseCommit.tree.sha,
            tree: [
              { path: `listening/data/${today}.json`, mode: "100644", type: "blob", content: JSON.stringify(drillJson, null, 2) + "\n" },
              { path: "listening/data/index.json", mode: "100644", type: "blob", content: JSON.stringify(ghNextIdx, null, 2) + "\n" }
            ]
          }
        });
        const newCommit = await ghApi(env, `/repos/${repo}/git/commits`, {
          method: "POST",
          body: {
            message: `chore(drill): 自适应精听更新 ${today} (${targetLevel}/${targetSpeed}% · R2)`,
            tree: tree.sha,
            parents: [baseCommitSha]
          }
        });
        await ghApi(env, `/repos/${repo}/git/refs/heads/main`, {
          method: "PATCH",
          body: { sha: newCommit.sha }
        });
        commitSha = newCommit.sha;
        githubStatus = `pushed:${commitSha.slice(0, 7)}`;
      } catch (e) {
        githubStatus = `backup_failed:${e.message}`;
        warnings.push(`github_backup_failed (主站已通过 R2 正常上线，不影响学习，请检查 GITHUB_PAT Contents 写权限): ${e.message}`);
      }
    } else if (!env.GITHUB_PAT) {
      githubStatus = "no_pat_r2_only";
    }
  }

  // 3. 阶段 B：同主题联动生成配套短阅读（彻底与 GitHub 解耦，必然执行）
  let readingStatus = hasReadingToday && !force ? "already_exists" : "skipped";
  let readingModel = "";
  if (force || !hasReadingToday) {
    try {
      const sharedVocab = (drillJson?.vocab || []).slice(0, 6).map((v) => v.word).join(", ");
      const readPrompt = `Write a clear, practical ${targetLevel} English technical/career or IELTS-aligned short article (340-420 words) for a Chinese Java backend developer preparing for IELTS 7.0 and overseas remote work.
Date: ${today}.
Thematic synergy: connect cleanly with today's listening theme ("${drillJson?.topic || "remote engineering"}" / ${drillJson?.theme_tag || "backend communication"}) so key ideas and expressions reinforce each other, and naturally recycle 2-3 of these expressions: ${sharedVocab || topTargets.slice(0, 4).join(", ")}.
NEVER repeat or closely duplicate these recent reading titles: ${recentReadTitles || "none"}.

Return STRICT valid JSON only (no markdown fence):
{
  "slug": "url-friendly-english-slug",
  "title": "Clear English Title",
  "level": "${targetLevel}",
  "reason_cn": "2句中文推荐理由，说明如何与今日精听联动并服务 IELTS 7.0 / 远程工作",
  "sections": [
    {"heading": "Section heading", "paragraphs": ["Paragraph 1...", "Paragraph 2..."]}
  ],
  "vocab": [
    {"word": "exact word or phrase from article", "pos": "词组 or n./v./adj.", "meaning": "中文释义（英文简释）"}
  ],
  "quiz": [
    {"q": "English comprehension question?", "options": ["Opt A", "Opt B", "Opt C", "Opt D"], "answer": 0, "explain": "一句中文解析"}
  ]
}
Requirements: 3-4 sections, 20-28 vocab entries (at least 7 multi-word phrases with pos="词组" appearing verbatim in sections), and exactly 4 quiz questions (answer is 0-3).`;

      const readOut = await callLlm(env, {
        endpoint: "morning-reading",
        tier: "fast",
        preferredProvider,
        system: "You are a precise IELTS & engineering English reading coach. Output ONLY strict valid JSON.",
        user: readPrompt,
        jsonMode: true,
        maxTokens: 2500,
        temperature: 0.7
      });
      readingModel = `${readOut.provider}/${readOut.model}`;
      const rg = readOut.json;
      const allText = (rg.sections || []).flatMap((s) => s.paragraphs || []).join(" ");
      const wordCount = allText.split(/\s+/).filter(Boolean).length;
      const artId = `${String(rg.slug || "daily-article").toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 48)}-${today}`;
      const up = await sbAdminUpsert(
        env,
        "reading_articles",
        {
          id: artId,
          read_date: today,
          title: rg.title,
          source: `AI Coach (${readOut.provider})`,
          url: null,
          level: rg.level || targetLevel,
          word_count: wordCount,
          est_minutes: Math.max(3, Math.ceil(wordCount / 95)),
          reason_cn: rg.reason_cn || "",
          sections: rg.sections || [],
          vocab: rg.vocab || [],
          quiz: rg.quiz || []
        },
        "id"
      );
      if (up.ok) {
        readingStatus = `saved:${artId}`;
      } else {
        readingStatus = `error_${up.status}:${up.text.slice(0, 120)}`;
        warnings.push(`reading_upsert_failed: ${readingStatus}`);
      }
    } catch (e) {
      readingStatus = `failed:${e.message}`;
      warnings.push(`reading_gen_failed: ${e.message}`);
    }
  }

  // 4. 阶段 C：自动投喂今日 2 句专属实战金句（1句激活欧路核心词 + 1句靶向病灶/素材，零手动输入！）
  let sentencesStatus = hasSentencesToday && !force ? "already_exists" : "skipped";
  if (force || !hasSentencesToday) {
    try {
      const sp = await ensureDailySentencesPack(env, { force, preferredProvider, eudicSnapOverride: eudicSnap });
      sentencesStatus = sp?.items?.length ? `ready:${sp.items.length}` : "empty";
    } catch (e) {
      sentencesStatus = `failed:${e.message}`;
      warnings.push(`daily_sentences_failed: ${e.message}`);
    }
  }

  return {
    ok: true,
    today,
    storage: "r2_primary",
    adaptive: { level: targetLevel, speed: targetSpeed, shadowLevel },
    topic: drillJson?.topic || "",
    topic_cn: drillJson?.topic_cn || "",
    commit: commitSha,
    githubStatus,
    drillModel,
    readingModel,
    audioSizes,
    readingStatus,
    sentencesStatus,
    warnings
  };
}

// ---------- v5.5 每日 2 句专属实战金句自动投喂 + 听读打卡 + 第 3/7 天防遗忘回炉 ----------
async function ensureDailySentencesPack(env, { force = false, preferredProvider = "", eudicSnapOverride = null } = {}) {
  const today = shanghaiToday();
  const feedRaw = await r2GetJson(env, R2_DAILY_SENTENCES_KEY, { updatedAt: "", packs: {} });
  const packs = feedRaw && typeof feedRaw.packs === "object" && feedRaw.packs ? { ...feedRaw.packs } : {};

  if (!force && packs[today] && Array.isArray(packs[today].items) && packs[today].items.length >= 2) {
    return { pack: packs[today], packs, fromCache: true };
  }

  // 拉取最新欧路核心词快照 + 近 5 天真实日记/口语素材 + 近期已投喂句（严格防重复）
  const [eudicSnapLoaded, recentDiaries, recentSpeaks, todayRead] = await Promise.all([
    eudicSnapOverride ? Promise.resolve(eudicSnapOverride) : r2GetJson(env, R2_EUDIC_SNAPSHOT_KEY, null),
    sbAdminGet(env, "diary_entries", "select=entry_date,golden_sentence,i_plus_1_text,model_used&order=created_at.desc&limit=10").catch(() => []),
    sbAdminGet(env, "speaking_sessions", "select=speak_date,prompt_en,feedback&order=created_at.desc&limit=6").catch(() => []),
    sbAdminGet(env, "reading_articles", `read_date=eq.${today}&select=title,vocab&limit=1`).catch(() => [])
  ]);

  let eudicSnap = eudicSnapLoaded;
  if (!eudicSnap || !Array.isArray(eudicSnap.recent_words) || !eudicSnap.recent_words.length) {
    const syncRes = await syncEudicDailySnapshot(env, { force: false }).catch(() => null);
    if (syncRes?.snapshot) eudicSnap = syncRes.snapshot;
  }

  const recentPackEntries = Object.values(packs)
    .sort((a, b) => String(b?.date || "").localeCompare(String(a?.date || "")))
    .slice(0, 12);
  const usedSentences = new Set();
  const usedFocus = new Set();
  for (const pk of recentPackEntries) {
    for (const it of pk?.items || []) {
      if (it?.en) usedSentences.add(String(it.en).trim().toLowerCase());
      if (it?.focus_chunk) usedFocus.add(String(it.focus_chunk).trim().toLowerCase());
    }
  }

  const eudicPool = [
    ...(Array.isArray(eudicSnap?.new_words_7d) ? eudicSnap.new_words_7d : []),
    ...(Array.isArray(eudicSnap?.recent_notes_words) ? eudicSnap.recent_notes_words : []),
    ...(Array.isArray(eudicSnap?.recent_words) ? eudicSnap.recent_words : []),
    ...(Array.isArray(todayRead?.[0]?.vocab) ? todayRead[0].vocab.slice(0, 6).map((v) => v?.word).filter(Boolean) : [])
  ]
    .map((w) => String(w || "").trim())
    .filter((w) => w && !usedFocus.has(w.toLowerCase()));
  const uniqueEudic = [...new Set(eudicPool)].slice(0, 10);

  const realDiarySeeds = (Array.isArray(recentDiaries) ? recentDiaries : [])
    .filter((d) => !isSentenceOnlyModel(d.model_used) && (d.golden_sentence || d.i_plus_1_text))
    .slice(0, 3)
    .map((d) => `${d.entry_date}: ${String(d.golden_sentence || d.i_plus_1_text).slice(0, 160)}`);
  const speakSeeds = (Array.isArray(recentSpeaks) ? recentSpeaks : [])
    .map((s) => String(s?.feedback?.natural_rewrite_en || s?.feedback?.i_plus_1_en || "").trim())
    .filter(Boolean)
    .slice(0, 2);

  const prompt = `You are xiaohai's personal English coach curating TODAY'S 2 PRACTICAL DAILY SENTENCES (${today}) so he can listen, understand, and memorize them effortlessly in 2 minutes (ZERO manual typing!).
Learner profile: Chinese senior Java backend engineer preparing for IELTS 7.0 & overseas remote interviews, currently Stage 1 (Band 4.25 -> 5.5).
Learner's top recurring grammar defects (Murphy Blue Book):
${MURPHY_TOP_9_RULES}

Available active words from his Eudic book '01_核心高频与实战词' (prefer picking 1-2 from here for Sentence #1):
${uniqueEudic.join(", ") || "handover, figure out, rely on, catch up, deadline, routine, realistic, take over"}

Recent personal diary/speaking expressions (optional inspiration for Sentence #2 if fresh):
${[...realDiarySeeds, ...speakSeeds].join(" | ") || "none"}

DO NOT repeat any of these recent sentences:
${[...usedSentences].slice(0, 14).join(" | ") || "none"}

STRICT QUALITY RULES:
1. Output EXACTLY 2 natural, spoken, adult English sentences (10-18 words each) — NO literary clichés, NO motivational poster quotes, NO childish lines.
2. Sentence #1 (kind="eudic_activate"): MUST naturally use 1-2 practical words/phrases from the Eudic list above in a real everyday life or overseas remote work context (e.g., team handover, family errands, hospital/travel/daily schedule, code review).
3. Sentence #2 (kind="defect_drill"): MUST be a crisp, reusable spoken sentence that explicitly trains ONE of his weak grammar patterns (past simple -ed, present perfect, avoiding 'be + base verb', concise workplace phrasing) OR upgrades a fresh thought from his recent diary/speaking.
4. Keep both sentences super easy to say aloud in 1 breath so he can actually memorize them by heart!

Return STRICT valid JSON only (no markdown fence):
{
  "items": [
    {
      "slot": 1,
      "kind": "eudic_activate",
      "badge": "🔗 欧路词实战",
      "en": "Natural 10-18 word English sentence",
      "cn": "准确自然的中文意译",
      "focus_chunk": "exact word or 2-4 word phrase appearing verbatim in en",
      "why_cn": "1句中文点透词块地道用法或适用场景（不超过38字）",
      "tag": "#每日两句·欧路词"
    },
    {
      "slot": 2,
      "kind": "defect_drill",
      "badge": "🎯 口语病灶句",
      "en": "Natural 10-18 word English sentence",
      "cn": "准确自然的中文意译",
      "focus_chunk": "exact key verb phrase or structure appearing verbatim in en",
      "why_cn": "1句中文点透它治哪个常见错点（如过去式/完成时/禁be+原形，不超过38字）",
      "tag": "#每日两句·实战"
    }
  ]
}`;

  let out = null;
  try {
    out = await callLlm(env, {
      endpoint: "daily-sentences",
      tier: "fast",
      preferredProvider,
      system: "You are a precise IELTS & spoken English coach. Output ONLY strict valid JSON.",
      user: prompt,
      jsonMode: true,
      maxTokens: 900,
      temperature: force ? 0.85 : 0.65
    });
  } catch (e) {
    // 若用户付费日上限已熔断，自动静默降级走免费 Workers AI，确保每天 2 句永不断供！
    if (e?.budgetExceeded || /上限|熔断|budget|429/i.test(String(e?.message || ""))) {
      out = await callLlm(env, {
        endpoint: "daily-sentences",
        tier: "fast",
        preferredProvider: "workersAi",
        system: "You are a precise IELTS & spoken English coach. Output ONLY strict valid JSON.",
        user: prompt,
        jsonMode: true,
        maxTokens: 900,
        temperature: 0.7
      });
    } else {
      throw e;
    }
  }

  const rawItems = Array.isArray(out?.json?.items) ? out.json.items.slice(0, 2) : [];
  if (rawItems.length < 2) {
    throw new Error("每日 2 句生成格式异常，请稍后重试");
  }

  const items = rawItems.map((it, idx) => ({
    slot: idx + 1,
    kind: idx === 0 ? "eudic_activate" : "defect_drill",
    badge: String(it.badge || (idx === 0 ? "🔗 欧路词实战" : "🎯 口语病灶句")).slice(0, 24),
    en: String(it.en || "").trim(),
    cn: String(it.cn || "").trim(),
    focus_chunk: String(it.focus_chunk || "").trim(),
    why_cn: String(it.why_cn || "").trim(),
    tag: String(it.tag || (idx === 0 ? "#每日两句·欧路词" : "#每日两句·实战")).slice(0, 28)
  }));

  const pack = {
    date: today,
    generated_at: new Date().toISOString(),
    provider: out.provider,
    model: out.model,
    eudic_seed_words: uniqueEudic.slice(0, 5),
    acked: false,
    acked_at: null,
    items
  };

  packs[today] = pack;
  // 仅保留最近 60 天，保持 R2 JSON 轻量秒读
  const keepKeys = Object.keys(packs).sort().slice(-60);
  const pruned = {};
  for (const k of keepKeys) pruned[k] = packs[k];

  await r2PutJson(env, R2_DAILY_SENTENCES_KEY, { updatedAt: new Date().toISOString(), packs: pruned }, "private, no-cache").catch(() => {});
  return { pack, packs: pruned, fromCache: false };
}

function collectSpacedRecallSentences(packs, today) {
  const targets = [
    { daysAgo: 3, label: "第 3 天回炉", date: addDaysYmd(today, -3) },
    { daysAgo: 7, label: "第 7 天巩固", date: addDaysYmd(today, -7) }
  ];
  const recall = [];
  const seenEn = new Set();
  for (const t of targets) {
    const pk = packs?.[t.date];
    if (pk && Array.isArray(pk.items)) {
      for (const it of pk.items) {
        const key = String(it?.en || "").trim().toLowerCase();
        if (key && !seenEn.has(key)) {
          seenEn.add(key);
          recall.push({ ...it, origin_date: t.date, recall_label: t.label, days_ago: t.daysAgo });
        }
      }
    }
  }
  // 若过去第 3/7 天尚无新自动投喂包，顺带兼容 1–2 天前的自动包用于次日复习
  if (!recall.length) {
    const olderDates = Object.keys(packs || {}).filter((d) => d < today).sort().reverse().slice(0, 2);
    for (const d of olderDates) {
      for (const it of packs[d]?.items || []) {
        const key = String(it?.en || "").trim().toLowerCase();
        if (key && !seenEn.has(key)) {
          seenEn.add(key);
          recall.push({ ...it, origin_date: d, recall_label: "近期回炉", days_ago: 1 });
        }
      }
    }
  }
  return recall.slice(0, 4);
}

async function handleDailySentencesGet(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const url = new URL(req.url);
  const force = url.searchParams.get("force") === "1";
  const preferredProvider = url.searchParams.get("provider") || "";
  const { pack, packs, fromCache } = await ensureDailySentencesPack(env, { force, preferredProvider });
  const today = shanghaiToday();
  const recall = collectSpacedRecallSentences(packs, today);
  return jsonResp(req, { ok: true, today, pack, recall, fromCache }, 200);
}

async function handleDailySentencesRefresh(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const preferredProvider = String(body?.provider || "");
  const { pack, packs } = await ensureDailySentencesPack(env, { force: true, preferredProvider });
  const today = shanghaiToday();
  const recall = collectSpacedRecallSentences(packs, today);
  return jsonResp(req, { ok: true, today, pack, recall, fromCache: false }, 200);
}

async function handleDailySentencesAck(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const today = shanghaiToday();
  const feedRaw = await r2GetJson(env, R2_DAILY_SENTENCES_KEY, { updatedAt: "", packs: {} });
  const packs = feedRaw && typeof feedRaw.packs === "object" && feedRaw.packs ? { ...feedRaw.packs } : {};
  const pack = packs[today];
  const items = Array.isArray(body?.items) && body.items.length
    ? body.items.slice(0, 2)
    : (Array.isArray(pack?.items) ? pack.items : []);
  if (!items.length) {
    return jsonResp(req, { ok: false, error: "今日尚未生成自动金句" }, 400);
  }

  // 幂等入库 diary_entries（model_used = 'auto_sentence'，不重复写同日同句，立即同步首页金句累计天数 & 历史档案）
  const existing = await sbAdminGet(env, "diary_entries", `entry_date=eq.${today}&model_used=eq.auto_sentence&select=id,golden_sentence&limit=10`).catch(() => []);
  const existingSet = new Set((Array.isArray(existing) ? existing : []).map((r) => String(r.golden_sentence || "").trim().toLowerCase()));
  const savedRows = [];
  for (const it of items) {
    const en = String(it?.en || "").trim();
    if (!en || existingSet.has(en.toLowerCase())) continue;
    const noteParts = [String(it?.cn || "").trim(), String(it?.why_cn || "").trim()].filter(Boolean);
    const ins = await sbAdminInsert(env, "diary_entries", {
      entry_date: today,
      raw_text: en,
      corrected_text: en,
      i_plus_1_text: noteParts.join(" · ") || en,
      golden_sentence: en,
      golden_source: String(it?.tag || "#每日两句").slice(0, 32),
      model_used: "auto_sentence"
    });
    if (ins.ok && Array.isArray(ins.data) && ins.data[0]) savedRows.push(ins.data[0]);
  }

  if (pack) {
    pack.acked = true;
    pack.acked_at = new Date().toISOString();
    pack.listen_counts = body?.listen_counts || pack.listen_counts || {};
    packs[today] = pack;
    await r2PutJson(env, R2_DAILY_SENTENCES_KEY, { updatedAt: new Date().toISOString(), packs }, "private, no-cache").catch(() => {});
  }

  return jsonResp(req, { ok: true, today, acked: true, saved_count: savedRows.length, saved_rows: savedRows, pack: packs[today] || pack }, 200);
}

// ---------- v3.8 系统自检（实测 GitHub 真实写权限、R2 读写、Supabase Admin 与近期 Cron 审计） ----------
async function handleOpsSelfCheck(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const repo = env.GITHUB_REPO || "daily-learn-sch/ailearn";
  const checks = {};

  // 1) R2 读写检查
  try {
    const marker = { checkedAt: new Date().toISOString() };
    await r2PutJson(env, "ops/self-check.json", marker, "private, no-cache");
    const back = await r2GetJson(env, "ops/self-check.json", null);
    checks.r2 = { ok: !!back?.checkedAt, bucket: "ailearn-audio" };
  } catch (e) {
    checks.r2 = { ok: false, error: e.message || String(e) };
  }

  // 2) Supabase Admin 读表健康检查
  try {
    const [arts, state, ielts] = await Promise.all([
      sbAdminGet(env, "reading_articles", "select=read_date&order=read_date.desc&limit=1"),
      sbAdminGet(env, "daily_study_state", "select=study_date&order=study_date.desc&limit=1"),
      sbAdminGet(env, "ielts_attempts", "select=attempt_date&order=attempt_date.desc&limit=1")
    ]);
    checks.supabaseAdmin = {
      ok: !!env.SUPABASE_SERVICE_ROLE_KEY,
      latestReadingDate: arts[0]?.read_date || null,
      latestSyncDate: state[0]?.study_date || null,
      latestIeltsDate: ielts[0]?.attempt_date || null
    };
  } catch (e) {
    checks.supabaseAdmin = { ok: false, error: e.message || String(e) };
  }

  // 3) GitHub PAT 真实写权限探测（Fine-grained PAT 的 GET /repos permissions.push 仅反映用户角色，需探测无副作用的 git/blobs 写权限）
  if (!env.GITHUB_PAT) {
    checks.githubBackup = { ok: false, canPush: false, note: "未配置 GITHUB_PAT（不影响 R2 主发布）" };
  } else {
    try {
      const probe = await ghApi(env, `/repos/${repo}/git/blobs`, {
        method: "POST",
        body: { content: "ailearn-health-probe\n", encoding: "utf-8" }
      });
      const canPush = !!probe?.sha;
      checks.githubBackup = {
        ok: canPush,
        canPush,
        repo,
        note: "GitHub PAT 实测具备 Contents: Read and write 真实写权限，双写归档正常"
      };
    } catch (e) {
      checks.githubBackup = {
        ok: false,
        canPush: false,
        repo,
        error: e.message || String(e),
        note: "⚠️ 当前 GITHUB_PAT 缺少 Contents: Read and write 写权限（主站已由 R2 接管，不影响每天自动更新；如需恢复 Git 归档，请检查 Fine-grained PAT 的 Resource owner=daily-learn-sch 与 Contents=Read and write）"
      };
    }
  }

  // 4) 近期 Cron 审计与 R2 实时精听目录状态
  const [cronDoc, r2Idx] = await Promise.all([
    r2GetJson(env, R2_CRON_STATUS_KEY, {}),
    r2GetJson(env, R2_DRILLS_INDEX_KEY, { drills: [] })
  ]);
  checks.r2Drills = {
    count: Array.isArray(r2Idx?.drills) ? r2Idx.drills.length : 0,
    latestDate: r2Idx?.drills?.[0]?.date || null
  };
  checks.cronStatus = cronDoc?.jobs || {};
  checks.resend = { configured: !!(env.RESEND_API_KEY && env.REMINDER_TO_EMAIL) };

  // 5) 欧路 OpenAPI 双向闭环检查
  if (!env.EUDIC_API_TOKEN) {
    checks.eudicBridge = { ok: false, configured: false, note: "未配置 EUDIC_API_TOKEN（本机终端运行 wrangler secret put EUDIC_API_TOKEN 即可自动打通 01_核心高频与实战词）" };
  } else {
    try {
      const meta = await resolveEudicCoreCategory(env, EUDIC_CORE_BOOK_NAME, { forceRefresh: true });
      checks.eudicBridge = { ok: true, configured: true, ...meta };
    } catch (e) {
      checks.eudicBridge = { ok: false, configured: true, error: e.message || String(e) };
    }
  }

  return jsonResp(req, { ok: true, today: shanghaiToday(), checks }, 200);
}

// ---------- v3.6 弹性时长排课（支持 3m–8h，站内刻意练习 + 站外视频复述闭环） ----------
const CURATED_EXT_FOR_LLM = [
  { id: "ext_bbc6", source: "BBC 6 Minute English", url: "https://www.bbc.co.uk/learningenglish/english/features/6-minute-english", level: "B1", desc: "6分钟英音对话，贴近雅思听力" },
  { id: "ext_bytebytego", source: "ByteByteGo (YouTube)", url: "https://www.youtube.com/@ByteByteGo/videos", level: "B1+", desc: "Java/系统设计动画短片，看图秒懂技术英文" },
  { id: "ext_ielts_adv", source: "IELTS Advantage (YouTube)", url: "https://www.youtube.com/@Ieltsadvantage/videos", level: "B1-B2", desc: "雅思口语与写作 Band 7+ 高分拆解" },
  { id: "ext_spring", source: "Spring Developer (YouTube)", url: "https://www.youtube.com/@SpringSourceDev/videos", level: "B2", desc: "真实海外 Java/Spring 工程英语" },
  { id: "ext_all_ears", source: "All Ears English Podcast", url: "https://www.allearsenglish.com/episodes/", level: "B1", desc: "地道美式连读与职场日常闲聊" },
  { id: "ext_mock_interview", source: "Exponent Mock Interview (YouTube)", url: "https://www.youtube.com/@tryexponent/videos", level: "B2", desc: "海外大厂真人系统设计与行为模拟面试" }
];

async function handleDayPlan(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const minutes = Math.max(3, Math.min(600, Math.round(Number(body?.minutes) || 60)));
  const preferredProvider = String(body?.provider || "").trim();
  const focusNote = String(body?.note || "").trim().slice(0, 200);
  const profile = await collectLearnerProfile(env);
  const ev = profile.evidence;

  const sys = `你是小海兄（在职 Java 后端工程师，目标 IELTS 7.0 + 海外远程面试）的专属 AI 英语总教练。
核心要求：
1. 根据学员今天实际能抽出的时长（${minutes} 分钟）以及真实数据短板，设计一套「反分心、防疲劳、听说读写交替」的可落地课表；
2. 如果时长 >= 60 分钟，绝对不能只把学员关在单一网站里枯燥刷题！必须将 30%–50% 的时间安排为「站外真实语料沉浸（从下面提供的可信外链里选）」+「看完回站 60 秒微口语复述验收」闭环；
3. 每个块控制在 15–50 分钟之间，块间自然交替输入与输出，防止遇难走神；
4. 只返回严格 JSON（无 markdown）：
{
  "minutes": ${minutes},
  "summary_cn": "1-2句总策略：今天为什么这样分配这 ${minutes} 分钟",
  "blocks": [
    {
      "id": "b1",
      "minutes": 20,
      "type": "listening 或 speaking 或 boss 或 reading 或 review 或 englishpod 或 grammar 或 external_video",
      "title_cn": "带图标的简短任务标题",
      "detail_cn": "具体怎么做（1-2句，结合学员真实弱项）",
      "action_label": "按钮文案（4-8字）",
      "action_href": "站内相对路径（listening/practice.html 或 speaking/index.html 或 speaking/index.html?boss=boss_intro 或 reading/reading.html 或 review/index.html 或 review/index.html?tab=write 或 listening/englishpod.html 或 grammar/index.html），如果是 external_video 填下方对应外链 URL",
      "external_url": "仅 external_video 填外链 URL，否则留空字符串",
      "source_name": "仅 external_video 填来源名，否则留空",
      "watch_questions_cn": ["仅 external_video 填 3 个带着看的问题，其他类型返回空数组 []"],
      "retell_prompt_en": "仅 external_video 填 1 句英文 60 秒复述题干，其他类型留空"
    }
  ]
}`;

  const userMsg = `今天日期：${profile.today}
今日可用总时长：${minutes} 分钟${focusNote ? `\n学员补充状态：${focusNote}` : ""}
学员真实画像：
- 近 10 次听写均分：${ev.dictation_avg_10 ?? "样本不足"}（自适应档位 ${ev.recommended_level}/${ev.recommended_speed}%）
- 过去式 -ed 近 7 天错 ${ev.ed_errors_7d} 次（累计 ${ev.ed_errors_total}），实词错漏累计 ${ev.category_counts.content}
- 近 7 天口语/微写作实战输出：${ev.output_7d} 次（口语均分：${ev.speaking_avg_band ?? "未开练"}）
- 错词本到期：${ev.srs_due_count} 词，重点靶向词：${profile.targetVocab.slice(0, 8).join(", ") || "暂无"}
- 可选站外可信链接池：${JSON.stringify(CURATED_EXT_FOR_LLM)}
请输出严格 JSON 课表（所有块的 minutes 之和接近 ${minutes} 分钟）。`;

  const out = await callLlm(env, {
    endpoint: "coach-diagnose",
    tier: "max",
    depth,
    preferredProvider,
    system: sys,
    user: userMsg,
    jsonMode: true,
    maxTokens: 1800,
    temperature: 0.55
  });

  return jsonResp(req, {
    ok: true,
    plan: out.json || {},
    provider: out.provider,
    model: out.model,
    latencyMs: out.latencyMs
  });
}

// ---------- v3.6 按需加餐 1 篇联动阅读（4h/8h 攻坚日无限续杯） ----------
async function handleExtraReading(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const preferredProvider = String(body?.provider || "").trim();
  const topicHint = String(body?.topic || "").trim().slice(0, 120);

  const [profile, recentArticles] = await Promise.all([
    collectLearnerProfile(env),
    sbAdminGet(env, "reading_articles", "select=title,read_date&order=read_date.desc&limit=20")
  ]);
  const ev = profile.evidence;
  const targetLevel = ev.recommended_level || "B1";
  const recentTitles = recentArticles.map((a) => a.title).filter(Boolean).join("; ");

  const prompt = `Write ONE fresh, engaging ${targetLevel} English article (340-430 words) for a Chinese Java backend developer preparing for IELTS 7.0 and overseas remote work.
${topicHint ? `Requested focus topic: ${topicHint}` : "Choose an engaging practical engineering, distributed systems, remote teamwork, or IELTS academic/social topic."}
Naturally include 3-4 of these learner target words/phrases: ${profile.targetVocab.slice(0, 8).join(", ") || "trade-off, reliable, bottleneck, figure out"}.
NEVER repeat these recent titles: ${recentTitles || "none"}.
Return STRICT valid JSON only:
{
  "slug": "url-friendly-slug",
  "title": "Clear English Title",
  "level": "${targetLevel}",
  "reason_cn": "2句中文推荐理由（结合 IELTS 7.0 与海外远程工程场景）",
  "sections": [{"heading": "Section heading", "paragraphs": ["Paragraph 1...", "Paragraph 2..."]}],
  "vocab": [{"word": "exact word or phrase", "pos": "词组 or n./v./adj.", "meaning": "中文释义"}],
  "quiz": [{"q": "English question?", "options": ["A", "B", "C", "D"], "answer": 0, "explain": "一句中文解析"}]
}
Requirements: 3-4 sections, 18-26 vocab entries (at least 6 multi-word phrases with pos="词组"), exactly 4 quiz questions.`;

  const out = await callLlm(env, {
    endpoint: "extra-reading",
    tier: "deep",
    depth: readDepth(body),
    preferredProvider,
    system: "You are an IELTS 7.0 & engineering English reading coach. Output ONLY strict valid JSON.",
    user: prompt,
    jsonMode: true,
    maxTokens: 2400,
    temperature: 0.75
  });
  const rg = out.json;
  const allText = (rg.sections || []).flatMap((s) => s.paragraphs || []).join(" ");
  const wordCount = allText.split(/\s+/).filter(Boolean).length;
  const suffix = String(Date.now()).slice(-4);
  const artId = `extra-${String(rg.slug || "read").toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 36)}-${profile.today}-${suffix}`;
  const articleRow = {
    id: artId,
    read_date: profile.today,
    title: rg.title,
    source: `AI 加餐 (${out.provider})`,
    url: null,
    level: rg.level || targetLevel,
    word_count: wordCount,
    est_minutes: Math.max(3, Math.ceil(wordCount / 95)),
    reason_cn: rg.reason_cn || "",
    sections: rg.sections || [],
    vocab: rg.vocab || [],
    quiz: rg.quiz || []
  };
  await sbAdminUpsert(env, "reading_articles", articleRow, "id").catch(() => {});

  return jsonResp(req, {
    ok: true,
    article: articleRow,
    provider: out.provider,
    model: out.model,
    latencyMs: out.latencyMs
  });
}

// ---------- v3.6 按需加餐 1 套新精听（R2 Aura-2 MP3 直出，0 秒等待 GitHub Pages） ----------
async function handleExtraDrill(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const preferredProvider = String(body?.provider || "").trim();
  const profile = await collectLearnerProfile(env);
  const ev = profile.evidence;
  const targetLevel = ev.recommended_level || "B1";
  const targetSpeed = ev.recommended_speed || 85;
  const shadowLevel = ev.shadow_level || "A2";
  const tag = `${profile.today}-x${String(Date.now()).slice(-4)}`;

  const prompt = `Generate ONE fresh, natural spoken English listening drill (155-185 words) at level ${targetLevel} for a Chinese Java backend engineer aiming for IELTS 7.0 and overseas remote interviews.
Pick a realistic scenario (remote standup, production postmortem, IELTS campus/city dialogue, or system trade-off discussion).
Naturally weave in past-tense -ed verbs, phrasal verbs, and 3-4 of these target words: ${profile.targetVocab.slice(0, 8).join(", ") || "picked up, figure out, bottleneck, reliable"}.
Return STRICT valid JSON only:
{
  "topic": "Short English Title",
  "topic_cn": "简短中文标题",
  "passage": "Full spoken passage (2-3 short paragraphs separated by \\n\\n)",
  "sentences": [{"text": "Exact verbatim sentence from passage (12-22 words)", "hint_cn": "8-18字中文提示", "translation_cn": "准确自然的完整中文翻译（判分后展示）", "key_points_cn": "1句点透本句最核心的语法结构或地道短语（判分后展示）"}],
  "shadow_sentences": [{"text": "Clear ${shadowLevel} spoken sentence (8-15 words)"}],
  "coach_rationale": "2句中文说明本套加餐精听瞄准的弱项",
  "vocab": [{"word": "word or phrase", "phonetic": "/.../", "note": "中文释义与连读提示"}]
}
Requirements: exactly 3 sentences, exactly 3 shadow_sentences, 6-10 vocab items.`;

  const out = await callLlm(env, {
    endpoint: "extra-drill",
    tier: "deep",
    depth: readDepth(body),
    preferredProvider,
    system: "You are a precise IELTS listening coach. Output ONLY strict valid JSON.",
    user: prompt,
    jsonMode: true,
    maxTokens: 1800,
    temperature: 0.75
  });
  const gen = out.json;

  // 并行合成 7 条 Aura-2 MP3 直写 R2 extra/ 目录（快速返回）
  const mainP = synthesizeToR2(env, gen.passage, `extra/${tag}.mp3`);
  const sentPs = (gen.sentences || []).slice(0, 3).map((s, i) =>
    synthesizeToR2(env, s.text, `extra/${tag}-s${i}.mp3`).then((r) => ({
      text: s.text,
      hint_cn: s.hint_cn || "",
      translation_cn: s.translation_cn || "",
      key_points_cn: s.key_points_cn || "",
      audio: r.url
    }))
  );
  const shPs = (gen.shadow_sentences || []).slice(0, 3).map((s, i) =>
    synthesizeToR2(env, s.text, `extra/${tag}-sh${i}.mp3`).then((r) => ({ text: s.text, audio: r.url }))
  );
  const [mainRes, sentences, shadowSentences] = await Promise.all([mainP, Promise.all(sentPs), Promise.all(shPs)]);

  const drill = {
    date: tag,
    is_extra: true,
    topic: gen.topic,
    topic_cn: `⚡ 加餐 · ${gen.topic_cn || gen.topic}`,
    level: targetLevel,
    speed: targetSpeed,
    audio: mainRes.url,
    passage: gen.passage,
    sentences,
    shadow_sentences: shadowSentences,
    shadow_level: shadowLevel,
    coach_rationale: gen.coach_rationale || "",
    ai_model: `${out.provider}/${out.model}`,
    vocab: gen.vocab || []
  };

  return jsonResp(req, {
    ok: true,
    drill,
    provider: out.provider,
    model: out.model,
    latencyMs: out.latencyMs
  });
}

// ---------- v3.6 多轮模拟面试追问（Boss 6 与实战口语深挖） ----------
async function handleSpeakingFollowup(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => null);
  const prevPrompt = String(body?.prompt_en || "").trim().slice(0, 500);
  const prevAnswer = String(body?.transcript || "").trim().slice(0, 2000);
  const category = String(body?.category || "boss_mock3").slice(0, 40);
  const round = Math.max(2, Math.min(4, Number(body?.round) || 2));
  const preferredProvider = String(body?.provider || "").trim();
  if (!prevPrompt || prevAnswer.length < 6) {
    return jsonResp(req, { ok: false, error: "缺少上一轮答题内容" }, 400);
  }

  const sys = `你是海外科技公司资深 Java Tech Lead 兼 IELTS 口语考官，正在进行第 ${round} 轮真实追问。
要求：基于候选人刚才的实际回答细节，顺着他的话提出 1 个自然、犀利、可落地的英文追问（例如追问架构权衡、失败兜底、具体指标或个人思考），控制在 1–2 句清晰英文。
只返回严格 JSON：
{
  "category": "${category}",
  "badge_cn": "🔥 第 ${round} 轮面试官追问",
  "prompt_en": "Follow-up question referencing what the candidate just said...",
  "prompt_cn": "中文拆解面试官这轮真正想考察的点（1句）",
  "target_words": ["word1", "word2", "word3"],
  "idea_cues_cn": ["拆解思路1", "拆解思路2", "收尾亮点"],
  "starter_en": "自然接住追问的破冰句（如：That's a great follow-up—specifically, we handled that by...）"
}`;

  const out = await callLlm(env, {
    endpoint: "speaking-followup",
    tier: "fast",
    depth: readDepth(body),
    preferredProvider,
    system: sys,
    user: `上一轮题目：${prevPrompt}\n候选人刚说的回答：${prevAnswer}`,
    jsonMode: true,
    maxTokens: 700,
    temperature: 0.65
  });

  return jsonResp(req, {
    ok: true,
    prompt: out.json || {},
    round,
    provider: out.provider,
    model: out.model,
    latencyMs: out.latencyMs
  });
}

// ---------- v3.7 AI 无限靶向语法出题（轻量 2 表快取 + 防超时优化） ----------
async function handleGrammarGen(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const focus = String(body?.focus || "auto").slice(0, 40);
  const preferredProvider = String(body?.provider || "").trim();

  // 性能优化：仅查轻量表 + 近 14 天重复犯错事件，把老毛病自动回炉塞进新题！
  const d14 = addDays(shanghaiToday(), -13);
  const [sdRows, srsRows, repeatRows] = await Promise.all([
    sbAdminGet(env, "sentence_dictations", "select=mistakes&order=drill_date.desc&limit=20").catch(() => []),
    sbAdminGet(env, "vocab_srs", "select=term&order=lapses.desc&limit=12").catch(() => []),
    sbAdminGet(env, "study_events", `event_date=gte.${d14}&event_type=eq.error_repeat&select=meta&order=created_at.desc&limit=40`).catch(() => [])
  ]);
  const clientRepeats = Array.isArray(body?.repeat_defects) ? body.repeat_defects.map((x) => String(x || "").slice(0, 90)).filter(Boolean) : [];
  const cloudCnt = new Map();
  for (const ev of Array.isArray(repeatRows) ? repeatRows : []) {
    for (const it of Array.isArray(ev?.meta?.items) ? ev.meta.items : []) {
      if (!it?.label) continue;
      const cur = cloudCnt.get(it.label) || { count: 0, sample: "" };
      cur.count += 1;
      if (!cur.sample && it.sample) cur.sample = String(it.sample).slice(0, 50);
      cloudCnt.set(it.label, cur);
    }
  }
  const serverRepeats = [...cloudCnt.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 3)
    .map(([lbl, v]) => `${lbl}（近14天 ${v.count} 次${v.sample ? ` · 例：${v.sample}` : ""}）`);
  const topRepeats = [...new Set([...clientRepeats, ...serverRepeats])].slice(0, 4);
  const repeatHint = topRepeats.length
    ? `\n【最高优先级·近14天重复犯错回炉】学员近期反复出错的顽固点：${topRepeats.join("；")}。请确保至少一半题目直击这些复发错误！`
    : "";
  const targetVocab = (Array.isArray(srsRows) ? srsRows : []).map((r) => r.term).filter(Boolean).slice(0, 8);
  const recentMistakes = (Array.isArray(sdRows) ? sdRows : [])
    .flatMap((r) => (Array.isArray(r.mistakes) ? r.mistakes : []))
    .slice(0, 10)
    .map((m) => `${m.expected || ""}(错:${m.actual || ""})`)
    .filter(Boolean);

  const focusMap = {
    auto: "重点靶向小海兄 Murphy 蓝皮书 Units 1–43 的真实 9 大错点（三单漏-s、have+过去分词、have done vs have been doing、不规则过去式、状态动词、since/for、虚拟语气）",
    murphy_9: "严格围绕小海兄 Murphy 蓝皮书 Units 1–43 真实高频 9 大错点出实战纠错题",
    past_ed: "过去式 -ed / 不规则动词 / 一般过去 vs 现在完成 vs 过去完成",
    phrasal: "短语动词、介词搭配与日常/远程技术团队高频表达",
    ielts_complex: "Murphy 蓝皮书 Unit 44–120 雅思高价值核心：被动语态、定语从句、-ing/to 不定式、冠词与连接词（although/unless/in case）",
    remote_work: "海外远程 Java 工程师真实工作场景（站会汇报、PR Review、排障复盘、异步沟通）"
  };

  const qCount = Math.max(4, Math.min(8, Number(body?.count) || (body?.debt_unit ? 6 : 8)));
  const unitHint = body?.debt_unit
    ? `\n【旧债销账快测】严格聚焦 Murphy 蓝皮书 Unit ${Number(body.debt_unit)} (${String(body?.debt_title || "").slice(0, 80)})！学员历史红笔错点：${String(body?.debt_mistakes || "").slice(0, 260)}。只出 ${qCount} 道高区分度坑题，用于检验是否真正掌握可销账！`
    : body?.unit
    ? `\n指定聚焦 Murphy 蓝皮书 Unit ${Number(body.unit)} (${String(body?.unit_title || "").slice(0, 80)}) 的核心规则与易混点！出 ${qCount} 题。`
    : "";
  const sys = `你是 IELTS 7.0 与海外软件工程英语语法教练。
学员 Murphy 蓝皮书真实错点基线：
${MURPHY_TOP_9_RULES}
请每次生成 ${qCount} 道高质量、场景真实的四选一语法题（附简明精准中文解析，每条 explain 控制在 25–45 字，确保极速返回）。
只输出严格合法 JSON：
{
  "trackName": "AI 靶向语法特训（简短标题）",
  "focusNoteCn": "1句话说明本套题重点针对你的哪个薄弱点",
  "items": [
    {
      "prompt": "中文情境或英文填空题干（清晰明确）",
      "choices": ["选项A", "选项B", "选项C", "选项D"],
      "answer": 1,
      "explain": "一针见血讲透为什么选它"
    }
  ]
}`;

  const out = await callLlm(env, {
    endpoint: "grammar-gen",
    tier: "fast",
    depth: readDepth(body),
    preferredProvider,
    system: sys,
    user: `近期错点样本：${recentMistakes.slice(0, 6).join("; ") || "常规"}；靶向词：${targetVocab.join(", ") || "常规"}。\n指定主题：${focusMap[focus] || focusMap.auto}${unitHint}${repeatHint}\n随机种子：${Date.now()}`,
    jsonMode: true,
    maxTokens: 2100,
    temperature: 0.65
  });

  const data = out.json || {};
  // 服务端随机打乱每题 4 个选项并重算 answer 索引，彻底消灭大模型偏爱选 B 的作弊倾向！
  const items = Array.isArray(data.items)
    ? data.items
        .filter((it) => it && it.prompt && Array.isArray(it.choices) && it.choices.length === 4)
        .map((it) => {
          const origAns = Math.max(0, Math.min(3, Number(it.answer) || 0));
          const tagged = it.choices.map((c, idx) => ({ text: String(c), isAns: idx === origAns }));
          for (let i = tagged.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [tagged[i], tagged[j]] = [tagged[j], tagged[i]];
          }
          return {
            prompt: String(it.prompt),
            choices: tagged.map((x) => x.text),
            answer: Math.max(0, tagged.findIndex((x) => x.isAns)),
            explain: String(it.explain || "")
          };
        })
    : [];
  if (items.length < qCount) {
    return jsonResp(req, { ok: false, error: `AI 仅返回 ${items.length}/${qCount} 道完整题目，为保证考评严谨已拦截，请重试` }, 500);
  }
  const exactItems = items.slice(0, qCount);

  return jsonResp(req, {
    ok: true,
    trackName: data.trackName || "AI 靶向语法特训",
    focusNoteCn: data.focusNoteCn || "",
    items: exactItems,
    provider: out.provider,
    model: out.model,
    latencyMs: out.latencyMs
  });
}

// ---------- v3.7 雅思听力 Section 1–4 真题风格冲刺生成 ----------
async function handleIeltsListeningGen(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const section = ["s1", "s2", "s3", "s4"].includes(String(body?.section)) ? String(body.section) : "s1";
  const preferredProvider = String(body?.provider || "").trim();

  const specMap = {
    s1: {
      name: "Section 1 · 生活填表与改口陷阱",
      desc: "日常咨询/预订/租房场景，必须包含至少 2 处经典雅思改口修正陷阱（如先报一个日期/价格再改口）和 1 处数字/拼写细节；5 道填空题，字数限制 NO MORE THAN TWO WORDS AND/OR A NUMBER。"
    },
    s2: {
      name: "Section 2 · 公共介绍独白（多选 + 笔记填空）",
      desc: "设施介绍/社区项目/科技园区导览独白，包含同义替换与排除干扰项；3 道三选一选择题（A/B/C）+ 2 道填空题（ONE WORD ONLY）。"
    },
    s3: {
      name: "Section 3 · 学术讨论与观点修正",
      desc: "两位学生或导师讨论研究/工程项目，必须体现「一人提出想法 → 另一人反驳或修正 → 最终达成一致」的经典考法；5 道三选一选择题（A/B/C）。"
    },
    s4: {
      name: "Section 4 · 学术讲座笔记填空（冲 7.0 关键）",
      desc: "一段约 190–220 词的学术讲座独白（科技/城市/环境/心理学，带清晰路标词 First / However / In contrast / Ultimately），5 道严格 ONE WORD ONLY 的笔记填空题，题干必须用同义替换（不能照抄原文邻近词）。"
    }
  };
  const spec = specMap[section];

  const sys = `你是拥有 15 年命题经验的 IELTS 听力官方风格命题专家。
任务：为目标 IELTS 7.0 的学习者生成 1 套高度仿真、短小精悍的 ${spec.name} 冲刺训练卷。
要求：
1. 听力脚本 script_en 控制在 160–225 词（适合 70–100 秒清晰朗读，不要写 "Speaker A:" 这种机器读出来很怪的标签，如果是对话请用自然连贯叙事或简短称呼如 "Hi Sarah, ..." 让单人语音朗读也完全自然顺耳）。
2. 每道题必须有真实的雅思同义替换或干扰项（trap_cn + paraphrase_cn）。
3. 填空题的 accepted_answers 列出所有可接受的严格拼写（例如 ["14", "fourteen"] 或 ["Thursday"]），选择题 type="mcq" 给 3 个选项 choices（["A. ...", "B. ...", "C. ..."]），answer_letter 为 "A"/"B"/"C"。
只输出严格合法 JSON：
{
  "section": "${section}",
  "section_name_cn": "${spec.name}",
  "title": "英文简短标题",
  "instruction_en": "Write NO MORE THAN TWO WORDS AND/OR A NUMBER for each answer. (or Choose the correct letter, A, B or C.)",
  "instruction_cn": "中文做题指令与避坑提醒",
  "strategy_tip_cn": "针对本 Section 冲 7.0 的 1 条实战考场技巧",
  "script_en": "完整自然英文听力原文（160-225词）",
  "questions": [
    {
      "num": 1,
      "type": "blank",
      "before_en": "Preferred start date: ",
      "after_en": " (afternoon session)",
      "choices": [],
      "accepted_answers": ["Wednesday", "wednesday"],
      "answer_display": "Wednesday",
      "trap_cn": "干扰项解析（例如先说了 Tuesday 后改成 Wednesday）",
      "paraphrase_cn": "题干与原文的同义替换对照"
    }
  ]
}`;

  const out = await callLlm(env, {
    endpoint: "ielts-listening",
    tier: "deep",
    depth: readDepth(body),
    preferredProvider,
    system: sys,
    user: `请生成 1 套全新话题的 ${spec.name} 冲刺卷。\n命题细则：${spec.desc}\n随机种子：${Date.now()}`,
    jsonMode: true,
    maxTokens: 3200,
    temperature: 0.72
  });

  const drill = out.json || {};
  if (!drill.script_en || !Array.isArray(drill.questions) || drill.questions.length < 3) {
    return jsonResp(req, { ok: false, error: "雅思听力冲刺卷生成不完整，请重试" }, 500);
  }
  return jsonResp(req, {
    ok: true,
    drill,
    provider: out.provider,
    model: out.model,
    latencyMs: out.latencyMs
  });
}

// ---------- v3.7 雅思写作 Task 1 / Task 2 官方四维考官批改 ----------
async function handleIeltsWritingEval(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => null);
  const taskType = body?.task_type === "task1" ? "task1" : "task2";
  const promptEn = String(body?.prompt_en || "").trim().slice(0, 1400);
  const essay = String(body?.essay || "").trim().slice(0, 6000);
  const durationSec = Math.max(0, Math.round(Number(body?.duration_sec) || 0));
  const preferredProvider = String(body?.provider || "").trim();
  const wordCount = essay.split(/\s+/).filter(Boolean).length;
  if (!promptEn || wordCount < 25) {
    return jsonResp(req, { ok: false, error: "请至少写满 25 个英文词再提交考官精批" }, 400);
  }

  const minWords = taskType === "task1" ? 150 : 250;
  const criterion1 = taskType === "task1" ? "Task Achievement (TA)" : "Task Response (TR)";
  const sys = `你是前 British Council / IDP 官方认证 IELTS 写作考官。
任务：严格按照雅思官方四项评分标准，对中国考生的 ${taskType.toUpperCase()} 作文进行诚实、严苛但极其有帮助的批改（绝不虚高打分！）。
字数规则：${taskType.toUpperCase()} 官方要求 >= ${minWords} 词；当前考生实际字数为 ${wordCount} 词（若不足 ${minWords} 词，TA/TR 项必须如实扣分并在反馈中明确指出）。
只输出严格合法 JSON：
{
  "overall_band": 6.0,
  "criteria": {
    "task": { "label": "${criterion1}", "band": 6.0, "comment_cn": "具体扣分原因与提分点" },
    "coherence": { "label": "Coherence & Cohesion (CC)", "band": 6.0, "comment_cn": "段落逻辑与衔接词点评" },
    "lexical": { "label": "Lexical Resource (LR)", "band": 5.5, "comment_cn": "词汇精准度、重复词与搭配点评" },
    "grammar": { "label": "Grammatical Range & Accuracy (GRA)", "band": 6.0, "comment_cn": "句式复杂度与语法错误点评" }
  },
  "verdict_cn": "2 句考官总评：先点明你最靠近 7.0 的优势，再一针见血指出卡住你上 7.0 的最大扣分项",
  "top_blockers_cn": ["冲 7.0 最大障碍 1", "冲 7.0 最大障碍 2", "冲 7.0 最大障碍 3"],
  "sentence_fixes": [
    { "original": "考生原文中有问题的句子", "improved": "Band 7.5 改写句", "why_cn": "为什么这样改更符合雅思评分标准" }
  ],
  "collocations": ["可直接背诵的 4-6 个本话题 7.0 高分搭配（含中文释义）"],
  "band75_model_en": "保留考生核心观点重写而成的完整 Band 7.5 范文（分自然段，符合字数要求）"
}`;

  const out = await callLlm(env, {
    endpoint: "ielts-writing",
    tier: "deep",
    depth: readDepth(body),
    preferredProvider,
    system: sys,
    user: `题型：IELTS Academic ${taskType.toUpperCase()}\n题目：${promptEn}\n实际字数：${wordCount} 词（用时 ${durationSec} 秒）\n\n考生作文：\n${essay}`,
    jsonMode: true,
    maxTokens: 3800,
    temperature: 0.35
  });

  const fb = out.json || {};
  const rawBand = Number(fb.overall_band);
  const overall = Number.isFinite(rawBand) ? Math.round(Math.min(9.0, Math.max(3.5, rawBand)) * 2) / 2 : 5.5;
  fb.overall_band = overall;
  fb.word_count = wordCount;
  fb.min_words = minWords;

  let saved = false;
  try {
    const ins = await sbAdminInsert(env, "ielts_attempts", {
      attempt_date: shanghaiToday(),
      module: "writing",
      task_type: taskType,
      topic: promptEn.slice(0, 120),
      prompt_json: { prompt_en: promptEn, task_type: taskType },
      user_response: { essay, word_count: wordCount },
      band_est: overall,
      scores_detail: fb.criteria || {},
      feedback_json: fb,
      duration_sec: durationSec,
      model_used: `${out.provider}/${out.model}`
    });
    saved = !!ins?.ok;
  } catch {}

  const ieltsCtx = String(fb.band75_model_en || promptEn).slice(0, 260);
  const eudic = await autoSyncHighValueWordsToEudic(
    env,
    Array.isArray(fb.collocations) ? fb.collocations : [],
    { source: "雅思作文", defaultContext: ieltsCtx, maxItems: 4, enabled: body?.sync_eudic !== false }
  );

  return jsonResp(req, {
    ok: true,
    saved,
    feedback: fb,
    eudic,
    provider: out.provider,
    model: out.model,
    latencyMs: out.latencyMs
  });
}

// ---------- v3.7 雅思阅读核心痛点题型（TRUE / FALSE / NOT GIVEN + 同义替换定位） ----------
async function handleIeltsReadingGen(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const mode = String(body?.mode || "tfng").slice(0, 24);
  const preferredProvider = String(body?.provider || "").trim();

  const sys = `你是 IELTS Academic Reading 命题专家，专治中国考生最头疼的 TRUE / FALSE / NOT GIVEN 与同义替换定位。
任务：生成 1 篇约 320–380 词、分为 4 段（A/B/C/D）的高仿真雅思学术短文（话题从科技史、城市规划、认知科学、生态环境、数字经济中任选），并配 5 道高质量考题：
- 前 4 题为 TRUE / FALSE / NOT GIVEN（必须确保至少包含 1 个 TRUE、1 个 FALSE、1 个 NOT GIVEN，且 FALSE 与 NOT GIVEN 区分绝对严谨无争议！）
- 第 5 题为 ONE WORD ONLY 原文细节填空题（考察精准定位与词性）。
只输出严格合法 JSON：
{
  "title": "英文标题",
  "topic_cn": "中文主题标签",
  "strategy_tip_cn": "1句话点破本篇 TFNG 定位技巧（区分 False=原文直接矛盾 vs Not Given=原文未比较/未提及）",
  "paragraphs": [
    { "label": "A", "text": "段落正文..." },
    { "label": "B", "text": "..." },
    { "label": "C", "text": "..." },
    { "label": "D", "text": "..." }
  ],
  "questions": [
    {
      "num": 1,
      "type": "tfng",
      "statement_en": "待判断陈述句（使用同义替换）",
      "answer": "NOT GIVEN",
      "paragraph_ref": "B",
      "evidence_quote_en": "原文对应关键句（若 NOT GIVEN 则引出最接近的锚点句）",
      "paraphrase_cn": "题干与原文的同义替换点",
      "explain_cn": "清晰解释为什么是 TRUE / FALSE / NOT GIVEN，尤其区分 False 与 Not Given"
    },
    {
      "num": 5,
      "type": "blank",
      "statement_en": "Researchers found that urban heat islands increased night-time cooling costs by using a specialized ______.",
      "answer": "sensor",
      "accepted_answers": ["sensor"],
      "paragraph_ref": "D",
      "evidence_quote_en": "原文关键句",
      "paraphrase_cn": "同义替换对照",
      "explain_cn": "定位与词性解析"
    }
  ]
}`;

  const out = await callLlm(env, {
    endpoint: "ielts-reading",
    tier: "deep",
    depth: readDepth(body),
    preferredProvider,
    system: sys,
    user: `模式：${mode}；目标：帮准备冲刺 IELTS 7.0 的工程师掌握 TFNG 严密逻辑与同义替换定位。随机种子：${Date.now()}`,
    jsonMode: true,
    maxTokens: 3400,
    temperature: 0.72
  });

  const passage = out.json || {};
  if (!Array.isArray(passage.paragraphs) || !Array.isArray(passage.questions) || passage.questions.length < 4) {
    return jsonResp(req, { ok: false, error: "雅思阅读冲刺卷生成不完整，请重试" }, 500);
  }
  return jsonResp(req, {
    ok: true,
    passage,
    provider: out.provider,
    model: out.model,
    latencyMs: out.latencyMs
  });
}

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(req) });
    }
    const url = new URL(req.url);

    if (url.pathname === "/api/health") {
      const pcfg = getProviderConfig(env);
      const [cronDoc, r2Idx] = await Promise.all([
        r2GetJson(env, R2_CRON_STATUS_KEY, {}),
        r2GetJson(env, R2_DRILLS_INDEX_KEY, { drills: [] })
      ]);
      return jsonResp(req, {
        ok: true,
        service: "ailearn-api",
        version: "v5.9",
        defaultProvider: env.DEFAULT_AI_PROVIDER || "gemini",
        focus: SYSTEM_MISSION,
        today: shanghaiToday(),
        configured: {
          authCheck: !!env.SUPABASE_ANON_KEY,
          supabaseAdmin: !!env.SUPABASE_SERVICE_ROLE_KEY,
          r2Drills: !!env.AUDIO_BUCKET,
          eudicBridge: !!env.EUDIC_API_TOKEN,
          resend: !!(env.RESEND_API_KEY && env.REMINDER_TO_EMAIL),
          telegram: !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID),
          githubPush: !!env.GITHUB_PAT,
          gemini: pcfg.gemini.enabled,
          openai: pcfg.openai.enabled,
          openrouter: pcfg.openrouter.enabled,
          workersAi: pcfg.workersAi.enabled
        },
        models: {
          gemini: `${pcfg.gemini.models[0]} (deep:${pcfg.gemini.thinkingLevel} / fast:${pcfg.gemini.fastThinkingLevel})`,
          openai: pcfg.openai.models[0],
          openrouter: pcfg.openrouter.models[0],
          workersAi: pcfg.workersAi.models[0]
        },
        r2DrillsLatest: r2Idx?.drills?.[0]?.date || null,
        cronStatus: cronDoc?.jobs || {}
      });
    }

    // 公开只读精听实时题库（与公开仓库同级内容，彻底消除 GitHub PAT 单点故障）
    if (url.pathname === "/api/drills" && req.method === "GET") {
      const idx = (await r2GetJson(env, R2_DRILLS_INDEX_KEY, { updated: "", drills: [] })) || { updated: "", drills: [] };
      return new Response(JSON.stringify({ ok: true, updated: idx.updated || "", drills: idx.drills || [] }), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "public, max-age=60",
          ...corsHeaders(req)
        }
      });
    }
    const drillDateMatch = url.pathname.match(/^\/api\/drills\/(\d{4}-\d{2}-\d{2})$/);
    if (drillDateMatch && req.method === "GET") {
      const d = await r2GetJson(env, `drills/${drillDateMatch[1]}.json`, null);
      if (!d) return jsonResp(req, { ok: false, error: "not_found" }, 404);
      return new Response(JSON.stringify(d), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "public, max-age=300",
          ...corsHeaders(req)
        }
      });
    }

    if (url.pathname === "/api/auth/refresh" && req.method === "POST") {
      const body = await req.json().catch(() => null);
      const rt = String(body?.refresh_token || "").trim();
      if (!rt || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
        return jsonResp(req, { error: "missing refresh_token" }, 400);
      }
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      try {
        const resp = await fetch(`${env.SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
          method: "POST",
          headers: { apikey: env.SUPABASE_ANON_KEY, "Content-Type": "application/json" },
          body: JSON.stringify({ refresh_token: rt }),
          signal: ctrl.signal
        });
        clearTimeout(timer);
        const data = await resp.json().catch(() => ({}));
        return jsonResp(req, data, resp.status);
      } catch (e) {
        clearTimeout(timer);
        return jsonResp(req, { error: String(e?.message || e) }, 502);
      }
    }

    if (url.pathname === "/api/transcribe" && req.method === "POST") {
      return handleTranscribe(req, env);
    }
    if (url.pathname === "/api/audio/upload" && req.method === "POST") {
      try { return await handleAudioUpload(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/tts" && req.method === "POST") {
      return handleTts(req, env);
    }

    if (url.pathname === "/api/coach/diagnose" && req.method === "POST") {
      const user = await verifySupabaseJwt(req, env);
      if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
      try {
        const body = await req.json().catch(() => ({}));
        const res = await runCoachDiagnosis(env, { preferredProvider: String(body?.provider || ""), depth: readDepth(body) });
        return jsonResp(req, res, 200);
      } catch (e) {
        return errResp(req, e);
      }
    }
    if (url.pathname === "/api/coach/ask" && req.method === "POST") {
      try { return await handleCoachAsk(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/coach/day-plan" && req.method === "POST") {
      try { return await handleDayPlan(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/coach/extra-reading" && req.method === "POST") {
      try { return await handleExtraReading(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/coach/extra-drill" && req.method === "POST") {
      try { return await handleExtraDrill(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/coach/speaking-followup" && req.method === "POST") {
      try { return await handleSpeakingFollowup(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/coach/explain-mistake" && req.method === "POST") {
      try { return await handleExplainMistake(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/coach/speaking-prompt" && req.method === "POST") {
      try { return await handleSpeakingPrompt(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/coach/speaking-eval" && req.method === "POST") {
      try { return await handleSpeakingEval(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/speaking/shadow" && req.method === "POST") {
      try { return await handleSpeakingShadow(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/coach/writing-eval" && req.method === "POST") {
      try { return await handleWritingEval(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/coach/analyze-sentence" && req.method === "POST") {
      try { return await handleAnalyzeSentence(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/coach/reading-structure" && req.method === "POST") {
      try { return await handleReadingStructure(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/diary/review" && req.method === "POST") {
      try { return await handleDiaryReview(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/diary/shadow" && req.method === "POST") {
      try { return await handleDiaryShadow(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/sentences/daily" && req.method === "GET") {
      try { return await handleDailySentencesGet(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/sentences/daily" && req.method === "POST") {
      try { return await handleDailySentencesRefresh(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/sentences/daily/ack" && req.method === "POST") {
      try { return await handleDailySentencesAck(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/italki/parse-review" && req.method === "POST") {
      try { return await handleItalkiParseReview(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/coach/weekly-report" && req.method === "POST") {
      try { return await handleWeeklyReport(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/eudic/push" && req.method === "POST") {
      try { return await handleEudicPush(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/eudic/core-words" && req.method === "GET") {
      try { return await handleEudicCoreWords(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/eudic/snapshot" && req.method === "GET") {
      try { return await handleEudicSnapshot(req, env, { force: false }); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/eudic/snapshot/refresh" && req.method === "POST") {
      try { return await handleEudicSnapshot(req, env, { force: true }); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/habit/quick-sync" && req.method === "POST") {
      try { return await handleHabitQuickSync(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/coach/grammar-gen" && req.method === "POST") {
      try { return await handleGrammarGen(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/ielts/listening-gen" && req.method === "POST") {
      try { return await handleIeltsListeningGen(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/ielts/writing-eval" && req.method === "POST") {
      try { return await handleIeltsWritingEval(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/ielts/reading-gen" && req.method === "POST") {
      try { return await handleIeltsReadingGen(req, env); } catch (e) { return errResp(req, e); }
    }
    if (url.pathname === "/api/ai/usage" && req.method === "GET") {
      const user = await verifySupabaseJwt(req, env);
      if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
      try {
        const ym = url.searchParams.get("month") || "";
        const summary = await getBillingSummary(env, ym);
        return jsonResp(req, summary, 200);
      } catch (e) {
        return errResp(req, e);
      }
    }
    if (url.pathname === "/api/ai/budget" && req.method === "POST") {
      const user = await verifySupabaseJwt(req, env);
      if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
      try {
        const body = await req.json().catch(() => ({}));
        const budgets = await saveBudgetConfig(env, body || {});
        return jsonResp(req, { ok: true, budgets }, 200);
      } catch (e) {
        return errResp(req, e);
      }
    }
    if (url.pathname === "/api/coach/test-providers" && req.method === "POST") {
      const user = await verifySupabaseJwt(req, env);
      if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
      const results = await probeAllProviders(env);
      return jsonResp(req, { ok: true, results }, 200);
    }

    if (url.pathname === "/api/ops/self-check" && req.method === "POST") {
      return handleOpsSelfCheck(req, env);
    }
    if (url.pathname === "/api/test-reminder" && req.method === "POST") {
      const user = await verifySupabaseJwt(req, env);
      if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
      const res = await runGuardedCron(env, "evening_reminder_manual", () => runEveningReminder(env, { force: true }));
      return jsonResp(req, { ok: true, result: res });
    }
    if (url.pathname === "/api/test-morning" && req.method === "POST") {
      const user = await verifySupabaseJwt(req, env);
      if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
      try {
        const body = await req.json().catch(() => ({}));
        const res = await runGuardedCron(env, "morning_content_manual", () =>
          runMorningContentPipeline(env, {
            force: body?.force === true,
            preferredProvider: String(body?.provider || "")
          })
        );
        return jsonResp(req, res, res.ok ? 200 : 500);
      } catch (e) {
        return jsonResp(req, { ok: false, error: e.message || String(e) }, 500);
      }
    }

    return jsonResp(req, { ok: false, error: "not_found" }, 404);
  },

  async scheduled(controller, env, ctx) {
    if (controller.cron === "0 5,11,13 * * *" || controller.cron === "0 13 * * *") {
      ctx.waitUntil(runGuardedCron(env, "active_reminder", () => runEveningReminder(env)));
    } else if (controller.cron === "0 21 * * *" || controller.cron === "30 21 * * *" || controller.cron === "10 23 * * *" || controller.cron === "40 23 * * *") {
      const label = (controller.cron === "0 21 * * *" || controller.cron === "10 23 * * *") ? "morning_content" : "morning_content_retry";
      ctx.waitUntil(runGuardedCron(env, label, () => runMorningContentPipeline(env)));
    } else if (controller.cron === "30 12 * * SUN") {
      ctx.waitUntil(runGuardedCron(env, "weekly_coach_diagnosis", () => runCoachDiagnosis(env)));
    }
  }
};
