// 跨模块错词/弱句间隔重复（SRS）引擎 + 每日 3 分钟保底打卡记录
import { shanghaiToday, addDays, wkClassify } from "./config.js";
import { isSignedIn } from "./auth.js";
import { sbGet, sbUpsert, isMissingTableError } from "./supabase.js";

const SRS_LS_KEY = "ailearn_srs_cards_v1";
const CHECKIN_LS_KEY = "ailearn_daily_checkins_v1";
// 过滤极简功能词进入闪卡池（冠词/代词/连词放在智能挖空练，错词本聚焦真正值得记忆的实词、过去式动词与词组）
const FLASHCARD_STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "but", "so", "if", "as", "at", "by", "in", "of", "on", "to", "up",
  "i", "me", "my", "we", "us", "our", "you", "your", "he", "him", "his", "she", "her", "it", "its",
  "they", "them", "their", "this", "that", "these", "those", "is", "am", "are", "be", "was", "were",
  "do", "did", "does", "for", "from", "with", "not", "no", "yes", "now", "all", "one", "two"
]);

function loadLocalMap(key) {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function saveLocalMap(key, map) {
  try {
    localStorage.setItem(key, JSON.stringify(map));
  } catch {}
}

export function cleanTerm(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// SM-2 / FSRS 简化间隔算法：grade = 1(忘了) | 3(模糊) | 4(记住)
export function scheduleNext(card, grade, today = shanghaiToday()) {
  let ease = Number(card.ease || 2.5);
  let interval = Number(card.interval_days || 0);
  let reps = Number(card.reps || 0);
  let lapses = Number(card.lapses || 0);

  if (grade <= 1) {
    reps = 0;
    lapses += 1;
    interval = 1;
    ease = Math.max(1.3, ease - 0.2);
  } else if (grade === 3) {
    reps = Math.max(1, reps);
    interval = interval <= 1 ? 1 : Math.max(2, Math.round(interval * 1.2));
    ease = Math.max(1.5, ease - 0.08);
  } else {
    if (reps === 0) interval = 1;
    else if (reps === 1) interval = 3;
    else if (reps === 2) interval = 7;
    else interval = Math.min(60, Math.round(interval * ease));
    reps += 1;
    ease = Math.min(3.0, ease + 0.08);
  }

  return {
    ...card,
    ease: Math.round(ease * 100) / 100,
    interval_days: interval,
    reps,
    lapses,
    due_date: addDays(today, interval),
    last_reviewed_at: new Date().toISOString()
  };
}

// 聚合跨模块真实错题：听写错词(sentence_dictations) + 阅读生词/重点(reading_marks) + EnglishPod B/A 类词
export async function loadReviewDeck() {
  const today = shanghaiToday();
  const localStates = loadLocalMap(SRS_LS_KEY);

  const [sdRes, rmRes, epRes, srsRes] = await Promise.allSettled([
    sbGet("sentence_dictations", "select=drill_date,expected,actual,mistakes&order=drill_date.desc&limit=300"),
    sbGet("reading_marks", "select=article_id,read_date,kind,text,meaning,marked,tap_count&order=created_at.desc&limit=300"),
    sbGet("englishpod_sessions", "select=chapter,study_date,error_types&error_types=not.is.null&order=created_at.desc&limit=30"),
    sbGet("vocab_srs", "select=*&limit=500")
  ]);

  const cloudStates = {};
  if (srsRes.status === "fulfilled" && Array.isArray(srsRes.value)) {
    for (const row of srsRes.value) {
      cloudStates[row.term] = row;
    }
  }

  const cards = new Map();

  function upsertCandidate(termRaw, patch) {
    const term = cleanTerm(termRaw);
    if (!term || term.length < 3 || /^\(.+\)$/.test(term)) return;
    if (FLASHCARD_STOPWORDS.has(term) && patch.source !== "manual") return;
    const prev = cards.get(term) || {
      term,
      source: patch.source,
      category: wkClassify(term) || "content",
      meaning: "",
      context_en: "",
      wrong_as: "",
      priority: 0,
      hits: 0,
      starred: false,
      last_seen: ""
    };
    prev.hits += patch.hits || 1;
    prev.priority += patch.priority || 1;
    if (patch.meaning && !prev.meaning) prev.meaning = patch.meaning;
    if (patch.context_en && (!prev.context_en || patch.context_en.length < prev.context_en.length)) {
      prev.context_en = patch.context_en;
    }
    if (patch.wrong_as && !prev.wrong_as) prev.wrong_as = patch.wrong_as;
    if (patch.starred) prev.starred = true;
    if (patch.source === "listening_mistake" || patch.source === "englishpod_B") {
      prev.source = patch.source;
    }
    if (patch.last_seen && patch.last_seen > prev.last_seen) prev.last_seen = patch.last_seen;
    cards.set(term, prev);
  }

  // 1) 精听逐句听写错题（最高权重：真正听不出来的词！）
  if (sdRes.status === "fulfilled" && Array.isArray(sdRes.value)) {
    for (const row of sdRes.value) {
      for (const m of row.mistakes || []) {
        const exp = cleanTerm(m.expected);
        if (!exp || exp.startsWith("(")) continue;
        upsertCandidate(exp, {
          source: "listening_mistake",
          context_en: row.expected || "",
          wrong_as: m.actual || "",
          priority: 5,
          last_seen: row.drill_date || ""
        });
      }
    }
  }

  // 2) EnglishPod B 类（认识但听不出）与 A 类词
  if (epRes.status === "fulfilled" && Array.isArray(epRes.value)) {
    for (const row of epRes.value) {
      const et = row.error_types || {};
      for (const w of (et.B && et.B.words) || []) {
        upsertCandidate(w, { source: "englishpod_B", priority: 6, last_seen: row.study_date || "" });
      }
      for (const w of (et.A && et.A.words) || []) {
        upsertCandidate(w, { source: "englishpod_A", priority: 3, last_seen: row.study_date || "" });
      }
    }
  }

  // 3) 阅读标星与多次点查生词（reading_marks）
  if (rmRes.status === "fulfilled" && Array.isArray(rmRes.value)) {
    for (const row of rmRes.value) {
      if (row.kind === "sentence") continue;
      const term = cleanTerm(row.text);
      if (!term) continue;
      upsertCandidate(term, {
        source: row.marked ? "reading_star" : "reading_tap",
        meaning: row.meaning || "",
        starred: !!row.marked,
        hits: row.tap_count || 1,
        priority: row.marked ? 4 : 2,
        last_seen: row.read_date || ""
      });
    }
  }

  // 4) 合并手动加入 SRS 但不在上述来源的词
  for (const stateMap of [cloudStates, localStates]) {
    for (const [term, st] of Object.entries(stateMap)) {
      if (!cards.has(term) && term) {
        cards.set(term, {
          term,
          source: st.source || "manual",
          category: wkClassify(term) || "content",
          meaning: st.meaning || "",
          context_en: st.context_en || "",
          wrong_as: st.wrong_as || "",
          priority: 3,
          hits: 1,
          starred: true,
          last_seen: today
        });
      }
    }
  }

  // 合并云端 + 本地 SRS 状态（以 last_reviewed_at 较新者为准）
  const deck = [];
  for (const [term, card] of cards.entries()) {
    const cs = cloudStates[term];
    const ls = localStates[term];
    let st = cs || ls || null;
    if (cs && ls) {
      st = String(ls.last_reviewed_at || "") > String(cs.last_reviewed_at || "") ? ls : cs;
    }
    const merged = {
      ...card,
      meaning: card.meaning || (st && st.meaning) || "",
      context_en: card.context_en || (st && st.context_en) || "",
      ease: st ? Number(st.ease || 2.5) : 2.5,
      interval_days: st ? Number(st.interval_days || 0) : 0,
      reps: st ? Number(st.reps || 0) : 0,
      lapses: st ? Number(st.lapses || 0) : 0,
      due_date: (st && st.due_date) || today,
      last_reviewed_at: (st && st.last_reviewed_at) || null
    };
    merged.isDue = merged.due_date <= today;
    deck.push(merged);
  }

  // 排序：到期优先 → 优先级/错次高优先 → 复习次数少优先
  deck.sort((a, b) => {
    if (a.isDue !== b.isDue) return a.isDue ? -1 : 1;
    if (a.due_date !== b.due_date) return a.due_date.localeCompare(b.due_date);
    if (b.priority !== a.priority) return b.priority - a.priority;
    return a.reps - b.reps;
  });

  return deck;
}

export async function saveSrsCard(card) {
  const term = cleanTerm(card.term);
  if (!term) return card;
  const payload = {
    term,
    source: card.source || "manual",
    meaning: card.meaning || null,
    context_en: card.context_en || null,
    wrong_as: card.wrong_as || null,
    ease: Number(card.ease || 2.5),
    interval_days: Number(card.interval_days || 1),
    reps: Number(card.reps || 0),
    lapses: Number(card.lapses || 0),
    due_date: card.due_date || shanghaiToday(),
    last_reviewed_at: card.last_reviewed_at || new Date().toISOString()
  };

  const localMap = loadLocalMap(SRS_LS_KEY);
  localMap[term] = payload;
  saveLocalMap(SRS_LS_KEY, localMap);

  if (!isSignedIn()) return { ...payload, synced: false, localOnly: true };
  try {
    await sbUpsert("vocab_srs", payload, "term");
    return { ...payload, synced: true };
  } catch (err) {
    if (isMissingTableError(err)) return { ...payload, synced: false, localOnly: true };
    return { ...payload, synced: false };
  }
}

export async function addWordToSrs({ term, meaning = "", context_en = "", source = "reading_star" }) {
  const clean = cleanTerm(term);
  if (!clean) return null;
  return saveSrsCard({
    term: clean,
    source,
    meaning,
    context_en,
    ease: 2.5,
    interval_days: 0,
    reps: 0,
    lapses: 0,
    due_date: shanghaiToday()
  });
}

// ---------- 每日双档打卡（3 分钟保底 / 15 分钟标准） ----------
export async function recordDailyCheckin({
  mode = "quick_3min",
  activity = "cloze",
  seconds = 180,
  score = null,
  date = shanghaiToday()
} = {}) {
  const localMap = loadLocalMap(CHECKIN_LS_KEY);
  const prev = localMap[date] || {};
  const merged = {
    checkin_date: date,
    mode: prev.mode === "standard_15min" ? "standard_15min" : mode,
    activities: Array.from(new Set([...(prev.activities || []), activity])),
    total_seconds: Number(prev.total_seconds || 0) + Math.max(0, Math.round(seconds)),
    best_score: score != null ? Math.max(Number(prev.best_score || 0), Number(score)) : (prev.best_score ?? null),
    updated_at: new Date().toISOString()
  };
  localMap[date] = merged;
  saveLocalMap(CHECKIN_LS_KEY, localMap);
  try {
    if (typeof window !== "undefined" && !String(activity || "").startsWith("focus_")) {
      window.dispatchEvent(new CustomEvent("ailearn:task-completed", { detail: { activity, date, mode } }));
    }
  } catch {}

  if (!isSignedIn()) return { ...merged, synced: false, localOnly: true };
  try {
    await sbUpsert("daily_checkins", merged, "checkin_date");
    return { ...merged, synced: true };
  } catch {
    return { ...merged, synced: false };
  }
}

export async function loadDailyCheckins() {
  const localMap = loadLocalMap(CHECKIN_LS_KEY);
  const merged = { ...localMap };
  if (!isSignedIn()) return merged;
  try {
    const rows = await sbGet("daily_checkins", "select=*&order=checkin_date.desc&limit=180");
    if (Array.isArray(rows)) {
      for (const r of rows) {
        const prev = merged[r.checkin_date];
        if (!prev || String(r.updated_at || "") >= String(prev.updated_at || "")) {
          merged[r.checkin_date] = r;
        }
      }
      saveLocalMap(CHECKIN_LS_KEY, merged);
    }
  } catch {}
  return merged;
}
