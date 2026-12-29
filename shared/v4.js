// XHX Learn v4.0 核心铁面数据引擎：统一习惯总账、外教 A2 12 课、Murphy 蓝皮书、微日记/金句续算、欧路 OpenAPI 桥接、3 档生活节奏与周报生成
import { shanghaiToday, weekdayMon0, addDays, mondayOf, getApiBase } from "./config.js";
import { isSignedIn, getAccessToken } from "./auth.js";
import { sbGet, sbUpsert, sbPost, isMissingTableError } from "./supabase.js";

// ---------- 1. 历史连胜与客观基线（绝不断裂用户心理锚点） ----------
export const BASELINE_STREAKS = {
  baseDate: "2026-12-27", // 欧路 379 天 & 每日听力 884 天已包含 2026-12-27 当日
  goldenBaseDate: "2026-12-26", // 语雀 417 天截止于 12-26，12-27 起每写 1 篇微日记顺延第 418/419… 天
  eudicDays: 379,
  listeningTotalDays: 884,
  goldenSentenceDays: 417,
  officialBaselineDate: "2026-07-12",
  officialBaselineBand: 4.25
};

export const EUDIC_CORE_BOOK_NAME = "01_核心高频与实战词";

export const STAGE1_NORTH_STAR = {
  badge: "🎯 现阶段唯一目标（90 天 Stage 1）",
  text: "从 IELTS 4.25 → 5.5：清空外教 A2 12 课 · 每日微日记/开口激活 8,490 词 · 语法错密减半。凡不直接服务此目标的折腾，一律靠边。"
};

// ---------- 2. 外教 Andrea A2 听力 12 课真实进度清单（1–4 为 Andrea 课上已练，第 5 课为 9/7 待交作业，6–12 为后续通关） ----------
export const A2_LISTENING_LESSONS = [
  { key: "a2_01", num: 1, title: "What are your roommates like?", title_cn: "室友性格与相处（Andrea 8/7 课上已练）", url: "https://test-english.com/listening/a2/what-are-your-roommates-like-a2-english-listening-test/", retell_en: "Summarize how the speakers described their roommates, and describe one teammate or roommate you get along well with.", key_facts_en: "Andrea Lesson 2 (2026-08-07) material. Speakers talk about roommates' personalities (shy, tidy, hard-working, friendly). Check present simple for habits/facts ('get along well') and avoiding be + base verb." },
  { key: "a2_02", num: 2, title: "Checking into a hotel", title_cn: "酒店入住与问路（Andrea 8/14 课上已练）", url: "https://test-english.com/listening/a2/checking-into-a-hotel-a2-english-listening-test/", retell_en: "Summarize the hotel check-in conversation, and tell a short story about a hotel you stayed at recently.", key_facts_en: "Andrea Lesson 3 (2026-08-14) material. Receptionist & guest check-in, wake-up call, check-out time, nearby pharmacy ('There's one not far from here'). Strictly check 'stay at a hotel' (NOT 'live at a hotel')." },
  { key: "a2_03", num: 3, title: "Do your kids help with household chores?", title_cn: "家务分工（Andrea 8/22 课上已练）", url: "https://test-english.com/listening/a2/do-your-kids-help-with-household-chores-a2-english-listening-test/", retell_en: "Summarize what the parents said about kids doing household chores, and share how chores and daily routines work in your home.", key_facts_en: "Andrea Lesson 4 (2026-08-22) material. Household chores (washing the dishes, sweeping, mopping, making the bed, laundry). Strictly check present simple for daily routines (NOT 'will' for habits!)." },
  { key: "a2_04", num: 4, title: "What do you have to do at home?", title_cn: "家里必须做的事（Andrea 8/28 课上已练）", url: "https://test-english.com/listening/a2/what-do-you-have-to-do-at-home-a2-english-listening-test/", retell_en: "Summarize what the teenagers have to do at home, and mention 2 responsibilities you have every week or every other week.", key_facts_en: "Andrea Lesson 5 (2026-08-28) material. Teenagers discussing obligations at home ('have to'), frequency ('every other week'). Check 'have to', 'used to' for past habits, and avoiding 'will' for routines." },
  { key: "a2_05", num: 5, title: "Have you ever…? (Experiences) ⭐ Andrea 9/7 留的作业", title_cn: "人生经历（现在完成时 vs 过去时 · Andrea 待检查作业！）", url: "https://test-english.com/listening/a2/have-you-ever-experiences-a2-english-listening-test/", retell_en: "Give a short 60-second oral summary of the 'Have you ever...?' dialogue (Andrea's Sep 7 homework!), then share one memorable experience of your own using present perfect + past simple.", key_facts_en: "Andrea's exact Sep 7, 2026 pending homework! Dialogue focuses on life experiences using 'Have you ever + past participle' followed by past simple for specific details (when/where/what happened). Check present perfect vs past simple switch and 2-3 sentence fluency." },
  { key: "a2_06", num: 6, title: "Shopping for clothes", title_cn: "买衣服对话", url: "https://test-english.com/listening/a2/shopping-for-clothes-a2-english-listening-test/", retell_en: "Summarize what happened in the 'Shopping for clothes' listening lesson in 45-60 seconds, and mention how you usually shop for clothes.", key_facts_en: "Clothing store conversation between shop assistant and customer buying clothes/a jacket. Check past simple verb chain (wanted/gave/talked/decided/paid) AND check that learner also adds 2 sentences about their own shopping habits." },
  { key: "a2_07", num: 7, title: "New Year's resolutions (Be going to)", title_cn: "新年计划（be going to）", url: "https://test-english.com/listening/a2/new-years-resolutions-a2-english-listening-test/", retell_en: "Retell the New Year's resolutions mentioned in the audio, then share 2 real plans you are going to follow this year.", key_facts_en: "Speakers sharing New Year's resolutions using 'be going to' (health, study, habits). Check accurate 'be going to' form and 2 personal resolutions." },
  { key: "a2_08", num: 8, title: "Talking about films", title_cn: "聊电影与观后感", url: "https://test-english.com/listening/a2/talking-about-films-a2-english-listening-test/", retell_en: "Summarize the films discussed in the audio, and briefly describe one movie or show you watched recently.", key_facts_en: "Speakers comparing genres, plots, acting, and recommendations. Check past simple for describing a film watched recently and -ed/-ing adjectives (interested/interesting, bored/boring)." },
  { key: "a2_09", num: 9, title: "Future plans", title_cn: "未来打算与安排", url: "https://test-english.com/listening/a2/future-plans-a2-english-listening-test/", retell_en: "Retell the speakers' future plans from the lesson, and share your own plan for the next few months.", key_facts_en: "People describing upcoming travel, work, study, or personal arrangements using 'going to' and present continuous for fixed arrangements." },
  { key: "a2_10", num: 10, title: "If I were a millionaire (Second conditional)", title_cn: "如果我是百万富翁（虚拟条件）", url: "https://test-english.com/listening/a2/if-i-was-a-millionaire-second-conditional-a2-english-listening-test/", retell_en: "Summarize what the speakers would do if they were millionaires, and answer what you would do with two clear 'If I had..., I would...' sentences.", key_facts_en: "Hypothetical wishes if the speakers had a million dollars. Strictly verify second conditional: If + past simple, ... would + base verb." },
  { key: "a2_11", num: 11, title: "The city where I live", title_cn: "我居住的城市", url: "https://test-english.com/listening/a2/the-city-where-i-live-a2-english-listening-test/", retell_en: "Retell what the speaker said about their city, then describe one thing you like and one thing you dislike about your city (Hefei).", key_facts_en: "Pros and cons of living in a city (transport, parks, cost, traffic, things to do). Verify balanced contrast (one like + one dislike) and present simple for facts." },
  { key: "a2_12", num: 12, title: "What were you doing at the time of the murder?", title_cn: "案发时你在做什么（过去进行时）", url: "https://test-english.com/listening/a2/what-were-you-doing-at-the-time-of-the-murder-past-tenses-a2-english-listening-test/", retell_en: "Retell the mystery story using past simple and past continuous ('was doing... when...').", key_facts_en: "Detective questioning suspects about alibis at the time of a crime. Strictly check past continuous (was/were doing) for background actions vs past simple for sudden events." }
];

// ---------- 2.5 Murphy 蓝皮书 Units 1–43 旧债重灾 12 单元快测销账清单（来自真实红笔扫描记录） ----------
export const MURPHY_DEBT_12_UNITS = [
  { unit: 3, redCount: 12, group: "时态重灾", title: "Present continuous vs present simple 1", mistakes: "进行时(暂时/此刻) vs 一般现在时(习惯/永久) 混用；三单漏 -s (phones / starts / stays)" },
  { unit: 5, redCount: 14, group: "时态重灾", title: "Past simple (一般过去时)", mistakes: "不规则过去式 took/slept/fell/threw/caught/spent/flew；did 疑问句后忘还原动词原形" },
  { unit: 10, redCount: 11, group: "完成时重灾", title: "have been doing vs have done", mistakes: "10/17 测验 5 题错 4 题：多久用 been doing，多少/结果用 done；状态动词只用 have done" },
  { unit: 13, redCount: 9, group: "待复习旧债", title: "Present perfect and past 1", mistakes: "有明确过去时间(yesterday/ago/when)必须用过去式，不能用 have done" },
  { unit: 14, redCount: 10, group: "待复习旧债", title: "Present perfect and past 2", mistakes: "unfinished time(today/this week) vs finished time(last week/in 2020) 判断" },
  { unit: 17, redCount: 10, group: "待复习旧债", title: "have and have got", mistakes: "否定与疑问结构混淆（don't have vs haven't got；have breakfast 不能用 have got）" },
  { unit: 19, redCount: 10, group: "待复习旧债", title: "Present tenses for the future", mistakes: "已排定日程用进行时(I'm meeting...)，时刻表/日程表用一般现在时(The train leaves...)" },
  { unit: 24, redCount: 8, group: "待复习旧债", title: "will be doing and will have done", mistakes: "将来某时刻正在做 vs 将来某时刻前已完成（雅思写作与工作排期常用）" },
  { unit: 31, redCount: 8, group: "待复习旧债", title: "have to and must", mistakes: "don't have to(不必) vs mustn't(禁止) 极易混淆；过去时只能用 had to" },
  { unit: 39, redCount: 10, group: "虚拟重灾", title: "if I knew... I wish I knew...", mistakes: "与现在事实相反虚拟，if 从句与 wish 后都要退回一般过去时" },
  { unit: 40, redCount: 10, group: "虚拟重灾", title: "if I had known... I wish I had known...", mistakes: "与过去事实相反虚拟，退回 had + 过去分词；主句 would have done" },
  { unit: 43, redCount: 12, group: "被动重灾", title: "Passive 2 (be done / been done / being done)", mistakes: "被动语态各时态助动词漏掉或过去分词写错（is being built / has been cleaned）" }
];

// ---------- 3. Murphy 蓝皮书（English Grammar in Use）Units 1-43 已完，Unit 44+ 雅思高价值顺序 ----------
export const MURPHY_TOP_9_RULES = [
  { id: 1, title: "第三人称单数漏 -s / has / does", sample: "he phones / the river flows / does it take" },
  { id: 2, title: "have done vs have been doing 分不清", sample: "强调结果用 have done，强调持续用 have been doing" },
  { id: 3, title: "have/has 后接过去分词", sample: "have known / written / seen（绝不用 have knew/wrote）" },
  { id: 4, title: "高频不规则过去式", sample: "took, slept, fell, threw, caught, spent, flew, made, felt" },
  { id: 5, title: "状态动词不用进行时", sample: "know, consist, believe, understand" },
  { id: 6, title: "It's ... since + 过去时 / for + 时间段", sample: "It's a year since they got married" },
  { id: 7, title: "高频过去分词易错", sample: "forgotten, known, worn, woken, stolen, chosen" },
  { id: 8, title: "虚拟语气与 wish 时态回退", sample: "if I knew / if I had known / I wish I knew" },
  { id: 9, title: "冠词与完整句书写纪律", sample: "a/an/the 别吞掉，句首大写、完整主谓" },
  { id: 10, title: "【Andrea实测】严禁 be + 动词原形", sample: "绝不说 I'm feel / I am work → I feel / We get along well" },
  { id: 11, title: "【Andrea实测】日常习惯绝不用 will", sample: "I work 13 hours every day（日常）/ I used to rent a car（过去习惯），will 只表将来" },
  { id: 12, title: "【Andrea实测】高频直译词对与 -ed/-ing", sample: "stay at vs live at a hotel · rent vs lease · tired(人累) vs tiring(事累 Work is tiring)" }
];

export const MURPHY_HIGH_VALUE_UNITS = [
  { unit: 44, group: "被动语态", title: "Passive 3 (was born / I was given / get done)", ielts: "✍️" },
  { unit: 45, group: "被动语态", title: "It is said that / He is said to / supposed to", ielts: "✍️" },
  { unit: 46, group: "被动语态", title: "Have something done", ielts: "🗣✍️" },
  { unit: 47, group: "间接引语", title: "Reported speech 1 (He said that...)", ielts: "🗣" },
  { unit: 48, group: "间接引语", title: "Reported speech 2 (tell/ask sb to do)", ielts: "🗣" },
  { unit: 49, group: "疑问句", title: "Questions 1 (语序与助动词)", ielts: "🗣" },
  { unit: 50, group: "疑问句", title: "Questions 2 (Do you know where...? 宾语从句语序)", ielts: "🗣✍️" },
  { unit: 53, group: "-ing / to 不定式", title: "Verb + -ing (enjoy / avoid / mind / suggest)", ielts: "🗣✍️" },
  { unit: 54, group: "-ing / to 不定式", title: "Verb + to... (decide / hope / manage / fail)", ielts: "🗣✍️" },
  { unit: 55, group: "-ing / to 不定式", title: "Verb (+ object) + to... (want / expect / allow)", ielts: "✍️" },
  { unit: 56, group: "-ing / to 不定式", title: "remember / regret / go on + -ing vs to", ielts: "✍️" },
  { unit: 57, group: "-ing / to 不定式", title: "try / need / help + -ing vs to", ielts: "🗣✍️" },
  { unit: 60, group: "-ing / to 不定式", title: "Preposition + -ing (in/for/about/without doing)", ielts: "✍️" },
  { unit: 61, group: "-ing / to 不定式", title: "be/get used to doing（区分 used to do）", ielts: "🗣✍️" },
  { unit: 69, group: "冠词与名词", title: "Countable and uncountable 1", ielts: "✍️" },
  { unit: 70, group: "冠词与名词", title: "Countable and uncountable 2", ielts: "✍️" },
  { unit: 72, group: "冠词与名词", title: "a/an and the", ielts: "🗣✍️" },
  { unit: 73, group: "冠词与名词", title: "the 1（特指与泛指）", ielts: "✍️" },
  { unit: 75, group: "冠词与名词", title: "the 3（泛指复数不加 the）", ielts: "✍️" },
  { unit: 92, group: "定语从句", title: "Relative clauses 1: who / that / which", ielts: "✍️" },
  { unit: 93, group: "定语从句", title: "Relative clauses 2: 省略关系代词", ielts: "🗣✍️" },
  { unit: 94, group: "定语从句", title: "Relative clauses 3: whose / whom / where", ielts: "✍️" },
  { unit: 95, group: "定语从句", title: "Relative clauses 4: 非限定定语从句（逗号 + which）", ielts: "✍️" },
  { unit: 113, group: "高分连接词", title: "although / though / even though / in spite of / despite", ielts: "✍️" },
  { unit: 114, group: "高分连接词", title: "in case", ielts: "🗣✍️" },
  { unit: 115, group: "高分连接词", title: "unless / as long as / provided", ielts: "✍️" },
  { unit: 116, group: "高分连接词", title: "as (as I walked / as I was tired)", ielts: "✍️" },
  { unit: 119, group: "高分连接词", title: "for / during / while", ielts: "🗣✍️" }
];

// ---------- 4. 30 天声音时间胶囊固定基准题 ----------
export const VOICE_CAPSULE_PROMPT = {
  prompt_id: "baseline_intro_v1",
  badge_cn: "⏳ 30 天声音时间胶囊 · 固定基准题",
  prompt_en: "In about 60 seconds, tell me a little about yourself, what you have been working on lately, and how your English study is going.",
  prompt_cn: "每 30 天用同一道题裸录 60 秒（别背稿！），系统自动存档并让你同屏 A/B 对比播放「上个月的自己 vs 今天的自己」。",
  target_words: ["lately", "focus on", "improve"],
  idea_cues_cn: ["1 句话介绍自己和最近生活状态", "最近工作或家庭里一件具体的事", "最近英语哪方面感觉变顺了、哪方面还卡"],
  starter_en: "Hi, I'm a backend developer, and lately I've been focusing on..."
};

export const DISTRACTION_TAGS = ["无（按计划完成）", "加班耗空", "带娃/家庭突发", "投资系统", "海外卡/香港", "Claude/GCP折腾", "简历/求职", "刷短视频", "睡眠不足<6h"];

// ---------- 5. 本地 + Supabase 优雅双写层（建表前后均零报错） ----------
const LS_HABITS = "ailearn_v4_habits_v1";
const LS_CURR = "ailearn_v4_curriculum_v1";
const LS_DIARY = "ailearn_v4_diary_v1";
const LS_CAPSULES = "ailearn_v4_capsules_v1";
const LS_BENCH = "ailearn_v4_benchmarks_v1";
const LS_ITALKI = "ailearn_v41_italki_v1";
const LS_EVENTS = "ailearn_v41_events_v1";
const LS_PENDING = "ailearn_today_pending_v1";

// ---------- 5.0 每日模式锁死协议（存在 daily_habit_logs.note 中，零改表跨端云同步） ----------
export function parseModeLock(habit) {
  const note = String(habit?.note || "");
  const m = note.match(/\[MODE_LOCK:(fallback|iron|deep)(?:@([0-9:]+))?\]/);
  if (!m) return { locked: false, mode: habit?.day_mode || "iron", lockedAt: "" };
  return { locked: true, mode: m[1], lockedAt: m[2] || "" };
}

export function setModeLockNote(note, mode) {
  const clean = String(note || "").replace(/\s*\[MODE_LOCK:[^\]]*\]/g, "").trim();
  const hhmm = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(new Date());
  const tag = `[MODE_LOCK:${mode}@${hhmm}]`;
  return clean ? `${clean} ${tag}` : tag;
}

export function clearModeLockNote(note) {
  return String(note || "").replace(/\s*\[MODE_LOCK:[^\]]*\]/g, "").trim();
}

export function saveTodayPendingSummary(items = [], { locked = false, mode = "iron" } = {}) {
  const payload = {
    date: shanghaiToday(),
    count: Array.isArray(items) ? items.length : 0,
    labels: (items || []).slice(0, 6).map((x) => x.short || x.title || ""),
    locked: !!locked,
    mode
  };
  writeLs(LS_PENDING, payload);
  try {
    window.dispatchEvent(new CustomEvent("ailearn:pending-updated", { detail: payload }));
  } catch {}
  return payload;
}

export function loadTodayPendingSummary() {
  const raw = readLs(LS_PENDING, null);
  if (!raw || raw.date !== shanghaiToday()) return null;
  return raw;
}

const missingTables = new Set();

function readLs(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "null");
    return v != null ? v : fallback;
  } catch {
    return fallback;
  }
}
function writeLs(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
}

export async function loadHabitLogs(days = 28) {
  const local = readLs(LS_HABITS, {});
  const since = addDays(shanghaiToday(), -(days - 1));
  if (isSignedIn() && !missingTables.has("daily_habit_logs")) {
    try {
      const rows = await sbGet("daily_habit_logs", `log_date=gte.${since}&order=log_date.desc&limit=${days + 5}`);
      if (Array.isArray(rows)) {
        for (const r of rows) {
          const prev = local[r.log_date];
          if (!prev || String(r.updated_at || "") >= String(prev.updated_at || "")) {
            local[r.log_date] = r;
          }
        }
        writeLs(LS_HABITS, local);
      }
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("daily_habit_logs");
    }
  }
  return local;
}

export async function saveHabitLog(patch = {}, date = shanghaiToday()) {
  const all = readLs(LS_HABITS, {});
  const prev = all[date] || {
    log_date: date,
    day_mode: "iron",
    eudic_done: false,
    eudic_words: 0,
    listening_done: false,
    listening_min: 0,
    italki_done: false,
    italki_teacher: "Andrea",
    italki_notes: "",
    murphy_unit: null,
    sleep_level: 2,
    distraction_tag: "",
    note: ""
  };
  const next = { ...prev, ...patch, log_date: date, updated_at: new Date().toISOString() };
  all[date] = next;
  writeLs(LS_HABITS, all);

  if (isSignedIn() && !missingTables.has("daily_habit_logs")) {
    try {
      await sbUpsert("daily_habit_logs", next, "log_date");
      return { ...next, synced: true };
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("daily_habit_logs");
    }
  }
  return { ...next, synced: false };
}

export async function loadCurriculumProgress() {
  const local = readLs(LS_CURR, {});
  if (isSignedIn() && !missingTables.has("curriculum_progress")) {
    try {
      const rows = await sbGet("curriculum_progress", "select=*&limit=200");
      if (Array.isArray(rows)) {
        for (const r of rows) {
          const prev = local[r.item_key];
          if (!prev || String(r.updated_at || "") >= String(prev.updated_at || "")) {
            local[r.item_key] = r;
          }
        }
        writeLs(LS_CURR, local);
      }
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("curriculum_progress");
    }
  }
  return local;
}

export async function saveCurriculumItem(item) {
  if (!item || !item.item_key) return null;
  const all = readLs(LS_CURR, {});
  const prev = all[item.item_key] || {};
  const next = {
    item_key: item.item_key,
    kind: item.kind || prev.kind || "a2_listening",
    title: item.title || prev.title || item.item_key,
    status: item.status || prev.status || "todo",
    accuracy: item.accuracy !== undefined ? item.accuracy : (prev.accuracy ?? null),
    steps_json: item.steps_json !== undefined ? item.steps_json : (prev.steps_json || {}),
    notes: item.notes !== undefined ? item.notes : (prev.notes || ""),
    completed_at:
      (item.status || prev.status) === "done"
        ? prev.completed_at || new Date().toISOString()
        : null,
    updated_at: new Date().toISOString()
  };
  all[next.item_key] = next;
  writeLs(LS_CURR, all);
  if (next.status === "done") {
    try {
      window.dispatchEvent(new CustomEvent("ailearn:task-completed", { detail: { activity: next.kind, itemKey: next.item_key } }));
    } catch {}
  }

  if (isSignedIn() && !missingTables.has("curriculum_progress")) {
    try {
      await sbUpsert("curriculum_progress", next, "item_key");
      return { ...next, synced: true };
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("curriculum_progress");
    }
  }
  return { ...next, synced: false };
}

export async function loadDiaryEntries(limit = 40) {
  const local = readLs(LS_DIARY, []);
  if (isSignedIn() && !missingTables.has("diary_entries")) {
    try {
      const rows = await sbGet("diary_entries", `select=*&order=created_at.desc&limit=${limit}`);
      if (Array.isArray(rows) && rows.length) {
        writeLs(LS_DIARY, rows);
        return rows;
      }
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("diary_entries");
    }
  }
  return Array.isArray(local) ? local : [];
}

export function cacheLocalDiaryEntry(entry) {
  if (!entry) return;
  const list = readLs(LS_DIARY, []);
  const next = [entry, ...list.filter((x) => !(entry.id && x.id === entry.id))].slice(0, 60);
  writeLs(LS_DIARY, next);
  if (Number(entry.shadow_score || 0) >= 75 || entry.shadowed === true) {
    try {
      window.dispatchEvent(new CustomEvent("ailearn:task-completed", { detail: { activity: "micro_diary" } }));
    } catch {}
  }
}

export function computeGoldenSentenceDay(entries = []) {
  const uniqueDates = new Set(
    (entries || [])
      .filter((e) => {
        if (!e || !e.entry_date || e.entry_date <= BASELINE_STREAKS.goldenBaseDate) return false;
        if (e.shadow_score == null && e.shadowed == null) return true;
        return Number(e.shadow_score || 0) >= 75 || e.shadowed === true;
      })
      .map((e) => e.entry_date)
  );
  const today = shanghaiToday();
  const doneToday = uniqueDates.has(today);
  const totalDays = BASELINE_STREAKS.goldenSentenceDays + uniqueDates.size;
  return {
    totalDays,
    nextDayNum: totalDays + 1,
    doneToday
  };
}

export async function loadVoiceCapsules(limit = 20) {
  const local = readLs(LS_CAPSULES, []);
  if (isSignedIn() && !missingTables.has("voice_capsules")) {
    try {
      const rows = await sbGet("voice_capsules", `select=*&order=created_at.desc&limit=${limit}`);
      if (Array.isArray(rows)) {
        writeLs(LS_CAPSULES, rows);
        return rows;
      }
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("voice_capsules");
    }
  }
  return Array.isArray(local) ? local : [];
}

export async function loadExternalBenchmarks(limit = 20) {
  const baseline = {
    id: "seed-425",
    test_date: BASELINE_STREAKS.officialBaselineDate,
    kind: "ielts_blind",
    source: "IELTS 官方机考熟悉测试 (Listening + Reading)",
    overall_band: BASELINE_STREAKS.officialBaselineBand,
    notes: "历史起点基线：高输入零输出时期实测"
  };
  let list = readLs(LS_BENCH, [baseline]);
  if (isSignedIn() && !missingTables.has("external_benchmarks")) {
    try {
      const rows = await sbGet("external_benchmarks", `select=*&order=test_date.desc,created_at.desc&limit=${limit}`);
      if (Array.isArray(rows) && rows.length) {
        list = rows;
        writeLs(LS_BENCH, rows);
      }
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("external_benchmarks");
    }
  }
  if (!list.some((r) => r.test_date === baseline.test_date && r.kind === "ielts_blind")) {
    list = [...list, baseline];
  }
  return list.sort((a, b) => String(b.test_date || "").localeCompare(String(a.test_date || "")));
}

export async function saveExternalBenchmark(row) {
  const payload = {
    test_date: row.test_date || shanghaiToday(),
    kind: row.kind || "ielts_blind",
    source: String(row.source || "").trim() || "外部限时盲测",
    listening_score: row.listening_score != null && row.listening_score !== "" ? Number(row.listening_score) : null,
    reading_score: row.reading_score != null && row.reading_score !== "" ? Number(row.reading_score) : null,
    writing_score: row.writing_score != null && row.writing_score !== "" ? Number(row.writing_score) : null,
    speaking_score: row.speaking_score != null && row.speaking_score !== "" ? Number(row.speaking_score) : null,
    overall_band: row.overall_band != null && row.overall_band !== "" ? Number(row.overall_band) : null,
    notes: String(row.notes || "").trim()
  };
  const list = readLs(LS_BENCH, []);
  writeLs(LS_BENCH, [{ id: `local-${Date.now()}`, ...payload }, ...list]);

  if (isSignedIn() && !missingTables.has("external_benchmarks")) {
    try {
      await sbPost("external_benchmarks", payload);
      return { ok: true, synced: true };
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("external_benchmarks");
    }
  }
  return { ok: true, synced: false };
}

// ---------- 5.5 Andrea 外教约课计划与课后复盘 CRUD ----------
export async function loadItalkiLessons(limit = 25) {
  const local = readLs(LS_ITALKI, []);
  if (isSignedIn() && !missingTables.has("italki_lessons")) {
    try {
      const rows = await sbGet("italki_lessons", `select=*&order=lesson_date.desc,created_at.desc&limit=${limit}`);
      if (Array.isArray(rows)) {
        writeLs(LS_ITALKI, rows);
        return rows;
      }
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("italki_lessons");
    }
  }
  return Array.isArray(local) ? local : [];
}

export async function saveItalkiLesson(row) {
  const payload = {
    lesson_date: row.lesson_date || shanghaiToday(),
    lesson_time: String(row.lesson_time || "20:00").trim(),
    teacher: String(row.teacher || "Andrea").trim(),
    status: row.status || "scheduled",
    prep_topic: String(row.prep_topic || "").trim(),
    prep_a2_num: row.prep_a2_num ? Number(row.prep_a2_num) : null,
    lesson_url: String(row.lesson_url || "").trim(),
    teacher_summary: String(row.teacher_summary || "").trim(),
    corrections_json: Array.isArray(row.corrections_json) ? row.corrections_json : [],
    extracted_words: Array.isArray(row.extracted_words) ? row.extracted_words : [],
    my_notes: String(row.my_notes || "").trim(),
    updated_at: new Date().toISOString()
  };
  const list = readLs(LS_ITALKI, []);
  const localItem = { id: row.id || `local-${Date.now()}`, ...payload };
  const nextList = [localItem, ...list.filter((x) => x.id !== localItem.id)].sort((a, b) =>
    String(b.lesson_date || "").localeCompare(String(a.lesson_date || ""))
  );
  writeLs(LS_ITALKI, nextList);

  if (isSignedIn() && !missingTables.has("italki_lessons")) {
    try {
      if (row.id && Number.isFinite(Number(row.id))) {
        const { sbPatch } = await import("./supabase.js");
        const r = await sbPatch("italki_lessons", `id=eq.${Number(row.id)}`, payload, { returnRows: true });
        return { ok: true, synced: true, row: (Array.isArray(r) && r[0]) || localItem };
      } else {
        const r = await sbPost("italki_lessons", payload, { prefer: "return=representation" });
        const saved = (Array.isArray(r) && r[0]) || localItem;
        writeLs(LS_ITALKI, [saved, ...list.filter((x) => x.id !== localItem.id && x.id !== saved.id)]);
        return { ok: true, synced: true, row: saved };
      }
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("italki_lessons");
    }
  }
  return { ok: true, synced: false, row: localItem };
}

// ---------- 5.6 轻量高信号学习行为轨迹记录（只记开练时段、开始/完成，供周报习惯建议） ----------
export function shanghaiHourNow() {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Shanghai", hour: "2-digit", hour12: false }).format(new Date())) || 0;
}

export async function trackStudyEvent(eventType, meta = {}, durationSec = 0) {
  const today = shanghaiToday();
  const hour = shanghaiHourNow();
  const page = meta?.page || location.pathname.replace(/^\/|\/$/g, "") || "today";
  const ev = {
    event_date: today,
    hour_cst: hour,
    page: String(page).slice(0, 40),
    event_type: String(eventType || "page_view").slice(0, 40),
    duration_sec: Math.max(0, Math.round(Number(durationSec) || 0)),
    meta: meta || {}
  };
  try {
    const list = readLs(LS_EVENTS, []);
    list.unshift({ ...ev, at: new Date().toISOString() });
    writeLs(LS_EVENTS, list.slice(0, 200));
  } catch {}
  if (!isSignedIn() || missingTables.has("study_events")) return;
  try {
    await sbPost("study_events", ev);
  } catch (err) {
    if (isMissingTableError(err)) missingTables.add("study_events");
  }
}

export async function loadStudyEvents(days = 14) {
  const local = readLs(LS_EVENTS, []);
  const since = addDays(shanghaiToday(), -(days - 1));
  if (isSignedIn() && !missingTables.has("study_events")) {
    try {
      const rows = await sbGet("study_events", `event_date=gte.${since}&page=not.in.(ai_billing,ai_budget_cfg,eudic_snapshot)&order=created_at.desc&limit=300`);
      if (Array.isArray(rows)) {
        writeLs(LS_EVENTS, rows);
        return rows;
      }
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("study_events");
    }
  }
  return Array.isArray(local)
    ? local.filter((e) => (!e.event_date || e.event_date >= since) && e.page !== "ai_billing" && e.page !== "ai_budget_cfg" && e.page !== "eudic_snapshot")
    : [];
}

const LS_EUDIC_AUTOSYNC = "ailearn_eudic_autosync_v1";

export function isAutoSyncEudicEnabled() {
  try {
    const v = localStorage.getItem(LS_EUDIC_AUTOSYNC);
    return v === null ? true : v !== "0";
  } catch {
    return true;
  }
}

export function setAutoSyncEudicEnabled(on) {
  try {
    localStorage.setItem(LS_EUDIC_AUTOSYNC, on ? "1" : "0");
  } catch {}
  return !!on;
}

// ---------- 6. 欧路 OpenAPI 前端安全客户端（v4.3 支持每日快照拉取 + 全站自动同步带原句与来源日志） ----------
export async function pushToEudic(words, categoryName = EUDIC_CORE_BOOK_NAME, contextLine = "", source = "站内同步") {
  const arr = Array.isArray(words) ? words : [words];
  const items = arr
    .map((w) => {
      if (typeof w === "object" && w && w.word) {
        return { word: String(w.word).trim(), context_line: String(w.context_line || contextLine || "").trim(), star: w.star || 3 };
      }
      return { word: String(w || "").trim(), context_line: String(contextLine || "").trim(), star: 3 };
    })
    .filter((x) => x.word);
  if (!items.length) return { ok: false, message: "没有可推送的词汇" };
  if (!isSignedIn()) {
    window.dispatchEvent(new CustomEvent("ailearn:auth-required"));
    return { ok: false, message: "请先登录个人账号" };
  }
  const token = await getAccessToken();
  const resp = await fetch(`${getApiBase()}/api/eudic/push`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      items,
      words: items.map((x) => x.word),
      context_line: String(contextLine || "").trim(),
      category_name: categoryName,
      source
    })
  });
  return resp.json().catch(() => ({ ok: false, message: `HTTP ${resp.status}` }));
}

export async function fetchEudicSnapshot(forceRefresh = false) {
  if (!isSignedIn()) return null;
  try {
    const token = await getAccessToken();
    const resp = await fetch(
      `${getApiBase()}${forceRefresh ? "/api/eudic/snapshot/refresh" : "/api/eudic/snapshot"}`,
      {
        method: forceRefresh ? "POST" : "GET",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store"
      }
    );
    return await resp.json();
  } catch (e) {
    return { ok: false, error: e.message || "网络异常" };
  }
}

export async function fetchEudicCoreWords(limit = 30) {
  if (!isSignedIn()) return { ok: false, configured: false, words: [] };
  try {
    const token = await getAccessToken();
    const resp = await fetch(`${getApiBase()}/api/eudic/core-words?limit=${limit}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    return await resp.json();
  } catch {
    return { ok: false, configured: false, words: [] };
  }
}

// ---------- 7. 铁面单指令排课引擎（支持 3 档真实生活状态：保底 15m / 工作日铁面 / 陪产假周末充裕深潜） ----------
export function getNextTodoA2(currMap = {}) {
  return A2_LISTENING_LESSONS.find((l) => currMap[l.key]?.status !== "done") || A2_LISTENING_LESSONS[0];
}

export function getNextTodoMurphy(currMap = {}) {
  return MURPHY_HIGH_VALUE_UNITS.find((u) => currMap[`murphy_${u.unit}`]?.status !== "done") || MURPHY_HIGH_VALUE_UNITS[0];
}

export function buildTodayIronSchedule({
  today = shanghaiToday(),
  mode = "iron", // 'fallback' | 'iron' | 'deep'
  currMap = {},
  status = {}, // { a2DoneToday, epDoneToday, drillDoneToday, readDoneToday, speakDoneToday, diaryDoneToday, murphyDoneToday, italkiDoneToday, reviewDoneToday }
  upcomingItalki = null
} = {}) {
  const wd = weekdayMon0(today); // 0=Mon ... 6=Sun
  const nextA2 = getNextTodoA2(currMap);
  const nextMurphy = getNextTodoMurphy(currMap);
  const a2RetellPayload = encodeURIComponent(JSON.stringify({
    a2_key: nextA2.key,
    a2_num: nextA2.num,
    source: `外教 A2 第 ${nextA2.num} 课`,
    title: `${nextA2.title} (${nextA2.title_cn})`,
    prompt_en: nextA2.retell_en,
    key_facts_en: nextA2.key_facts_en || "",
    cues: ["先用 1 句话交代听力场景和人物", "讲 2 个你听到的具体细节", "加 1 句你自己的真实观点或经历"]
  }));
  const hasItalkiToday = !!(upcomingItalki && upcomingItalki.status === "scheduled" && upcomingItalki.lesson_date === today);

  if (mode === "fallback") {
    return {
      mode: "fallback",
      modeLabel: "🛡️ 15 分钟保底红线（香港出行 / 宝宝突发 / 睡眠<6h）",
      headline: "今天只守 1 条最小输出底线，做完立刻安心休息，绝不内疚",
      coreTasks: [
        {
          id: "fb_diary_or_drill",
          slot: "今日唯一红线（二选一 · 5–10m）",
          title: "📝 写 3 句真实英语微日记（或 5 分钟靶向听写）",
          desc: "记录今天哪怕 3 句真实感受（卡词写 [中文]），让 AI 3 秒红笔改错并跟读 1 遍；不方便打字就点右侧进 5 分钟听写补刀。",
          passRule: "通关线：提交 1 篇微日记拿到 i+1 改写，或完成 1 次靶向听写即亮绿灯",
          minutes: 10,
          href: "diary/index.html",
          altHref: "listening/practice.html?mode=quick",
          altLabel: "改做 5m 听写",
          cta: "去写 3 句微日记 →",
          passed: !!(status.diaryDoneToday || status.drillDoneToday || status.speakDoneToday)
        }
      ],
      deepTasks: []
    };
  }

  // 工作日铁面固定 2 项硬任务（按周一到周日排死，且同类真实完成实时点亮绿灯，绝不割裂惩罚真实学习！）
  const anyListenToday = !!(status.a2DoneToday || status.drillDoneToday || status.epDoneToday);
  const anyOutputToday = !!(status.speakDoneToday || status.diaryDoneToday || status.italkiDoneToday);
  const listenAltPassNote = !status.a2DoneToday && (status.drillDoneToday || status.epDoneToday)
    ? `✅ 今日听力绿灯已由「${status.drillDoneToday ? "5m 靶向听写" : "EP 精听"}」点亮！如精力够可顺手攻克外教 A2 第 ${nextA2.num} 课`
    : "";

  const byWeekday = [
    // Mon (0)
    [
      {
        id: "mon_a2",
        slot: "硬任务 ① · 起床第一件事（20m）",
        title: `🎧 外教 A2 第 ${nextA2.num} 课：${nextA2.title}`,
        desc: `听真人录音做题 + 对原文重听 1 遍并标出听不清的连读点（${nextA2.title_cn}）。`,
        passRule: listenAltPassNote || "通关线：打开原题盲听并完成 60s 复述验真自动打绿勾（或完成 ≥60 分 5m 靶向听写 / EP 3 句听写）",
        minutes: 20,
        href: `listening/index.html#a2-${nextA2.num}`,
        altHref: "listening/practice.html?mode=quick",
        altLabel: "⚡ 5m 靶向听写",
        cta: "去攻克本课 A2 →",
        passed: anyListenToday
      },
      {
        id: "mon_retell",
        slot: "硬任务 ② · 输出激活（15m）",
        title: `🎙️ A2 第 ${nextA2.num} 课 · 60 秒 AI 复述预演`,
        desc: "合上原文把刚听的 A2 课用 45–60 秒讲给 AI 听，拿 i+1（Band 5.5–6.0）纠错并跟读 1 遍。",
        passRule: status.diaryDoneToday && !status.speakDoneToday
          ? "✅ 今日输出绿灯已由「微日记」点亮！也可顺手开麦复述 60 秒"
          : "通关线：完成 1 轮口语录音拿 AI 纠错（或不方便说话时写 1 篇微日记即可点亮）",
        minutes: 15,
        href: `speaking/index.html?retell=${a2RetellPayload}`,
        altHref: "diary/index.html",
        altLabel: "📝 改写微日记",
        cta: "开麦复述 A2 →",
        passed: anyOutputToday
      }
    ],
    // Tue (1)
    [
      {
        id: "tue_ep",
        slot: "硬任务 ① · 起床第一件事（20m）",
        title: "📻 EnglishPod365 · 20 分钟原子精听",
        desc: "只啃核心 4–5 句真人对话（废除 1 小时重仪式！），标出 B 类“认识但听不出”词并跟读 3 句。",
        passRule: "通关线：完成盲听 + 精听核心句标错（或完成 5 分钟靶向听写 / 外教 A2）",
        minutes: 20,
        href: "listening/englishpod.html",
        altHref: "listening/practice.html?mode=quick",
        altLabel: "⚡ 5m 靶向补刀",
        cta: "进入 20m 原子精听 →",
        passed: anyListenToday
      },
      {
        id: "tue_murphy",
        slot: "硬任务 ② · 桌旁地基（20m）",
        title: `📘 Murphy 蓝皮书 Unit ${nextMurphy.unit} + 5m 微日记`,
        desc: `看 1 分钟内置蓝皮书左页精讲（Unit ${nextMurphy.unit}：${nextMurphy.title}）→ 8 题真考 ≥75% 自动通关（或先 6 题快测 ≥83% 销账 1 个旧债）+ 写微日记。`,
        passRule: "通关线：语法页真考销账 1 个旧债(≥83%) / 通关新 Unit(≥75%)，或完成微日记跟读 ≥75 分",
        minutes: 20,
        href: `grammar/index.html#unit-${nextMurphy.unit}`,
        altHref: "diary/index.html",
        altLabel: "📝 写 3 句微日记",
        cta: "去蓝皮书销账/打卡 →",
        passed: !!(status.murphyDoneToday || status.diaryDoneToday)
      }
    ],
    // Wed (2)
    [
      {
        id: "wed_read",
        slot: "硬任务 ① · 起床第一件事（20m）",
        title: "📖 主动短阅读 · 主干拆解 + 同义替换题",
        desc: "专治你的阅读 B+C 痛点：读完 1 篇短文，点 1 句长难句主干染色拆解 + 做完雅思同义替换理解题。",
        passRule: "通关线：阅读理解测验 ≥70 分 + 拆解至少 1 句长难句主干",
        minutes: 20,
        href: "reading/reading.html",
        cta: "开始 15m 精读 →",
        passed: !!status.readDoneToday
      },
      {
        id: "wed_andrea",
        slot: "硬任务 ② · 真人/实战开口（20–30m）",
        title: hasItalkiToday
          ? `👩‍🏫 今日已约 Andrea 课 (${upcomingItalki.lesson_time || ""})：${upcomingItalki.prep_topic || "课前预演与复盘"}`
          : "🎙️ Stage 1 实战口语 1 轮（含 A2 复述 / 外教排期）",
        desc: hasItalkiToday
          ? "上完 Andrea 课立刻花 3 分钟贴入老师总结/纠错，AI 自动拆解并带例句推送欧路核心本。"
          : "当前未预约今日外教课：先用站内 Stage 1 口语练 1 轮保持开口手感，随时可点右侧去排下次 Andrea 课。",
        passRule: "通关线：完成 1 轮 AI 实时口语批改 / 微日记，或保存今日 Andrea 课后复盘",
        minutes: 20,
        href: hasItalkiToday ? "speaking/index.html#andrea-capture" : "speaking/index.html",
        altHref: "speaking/index.html#andrea-capture",
        altLabel: "📅 约课 / 复盘",
        cta: hasItalkiToday ? "进入 Andrea 复盘 →" : "开麦练 1 轮 →",
        passed: anyOutputToday
      }
    ],
    // Thu (3)
    [
      {
        id: "thu_a2",
        slot: "硬任务 ① · 起床第一件事（20m）",
        title: `🎧 外教 A2 第 ${nextA2.num} 课：${nextA2.title}`,
        desc: `继续推进 A2 12 课主线（${nextA2.title_cn}），做完题立刻对原文听 1 遍抓连读。`,
        passRule: listenAltPassNote || "通关线：听完本课并完成 60s 复述验真自动通关（或完成 ≥60 分 5m 靶向听写）",
        minutes: 20,
        href: `listening/index.html#a2-${nextA2.num}`,
        altHref: "listening/practice.html?mode=quick",
        altLabel: "⚡ 5m 靶向听写",
        cta: "去攻克本课 A2 →",
        passed: anyListenToday
      },
      {
        id: "thu_murphy",
        slot: "硬任务 ② · 桌旁地基（20m）",
        title: `📘 Murphy 蓝皮书 Unit ${nextMurphy.unit} + 靶向销账`,
        desc: `内置 1 分钟精讲卡啃下 Unit ${nextMurphy.unit}（${nextMurphy.group}）并 8 题真考 ≥75%，或 6 题快测 ≥83% 销账 1 个旧债重灾单元。`,
        passRule: "通关线：语法页真考过线自动通关，或完成 1 篇微日记跟读 ≥75 分",
        minutes: 20,
        href: `grammar/index.html#unit-${nextMurphy.unit}`,
        altHref: "diary/index.html",
        altLabel: "📝 写微日记",
        cta: "去推进蓝皮书 →",
        passed: !!(status.murphyDoneToday || status.diaryDoneToday)
      }
    ],
    // Fri (4)
    [
      {
        id: "fri_ep",
        slot: "硬任务 ① · 起床第一件事（20m）",
        title: "📻 EnglishPod365 精听（或 5 分钟靶向听写）",
        desc: "攻克本周积累的欧路核心词与 B 类连读点，听写后必看至少 1 条 AI 错因拆解 + 跟读 3 句。",
        passRule: "通关线：听写 ≥75 分 + 3 句跟读拿 Whisper 实时分（或 EP / A2 打卡）",
        minutes: 20,
        href: "listening/practice.html",
        altHref: "listening/englishpod.html",
        altLabel: "刷 EnglishPod",
        cta: "进入精听闭环 →",
        passed: anyListenToday
      },
      {
        id: "fri_speak",
        slot: "硬任务 ② · 输出激活（15m）",
        title: "🎙️ Stage 1 日常 + 极简站会口语",
        desc: "用 3–5 句简单准确的英文讲清昨天做了啥/今天干啥，拿到 i+1 纠错并跟读 1 遍真人示范。",
        passRule: "通关线：完成录音 + AI 纠错 + 跟读示范句（或写 1 篇微日记）",
        minutes: 15,
        href: "speaking/index.html",
        altHref: "diary/index.html",
        altLabel: "📝 写微日记",
        cta: "开麦练口语 →",
        passed: anyOutputToday
      }
    ],
    // Sat (5)
    [
      {
        id: "sat_read",
        slot: "硬任务 ① · 起床第一件事（20m）",
        title: "📖 主动短阅读 · 主干拆解 + 同义替换题",
        desc: "攻克长难句主干抓不住的痛点，练出雅思同义替换眼力，标星词自动推送欧路核心本。",
        passRule: "通关线：阅读测试 ≥70 分 + 拆解 1 句长难句",
        minutes: 20,
        href: "reading/reading.html",
        cta: "去练长难句阅读 →",
        passed: !!status.readDoneToday
      },
      {
        id: "sat_diary",
        slot: "硬任务 ② · 真实输出（15m）",
        title: "📝 5 分钟真实英语微日记 + 今日金句",
        desc: "用英语写 4–6 句这周真实发生的事（允许 [中文] 占位），AI 红笔治时态错并跟读自己的真故事。",
        passRule: "通关线：提交微日记拿到红笔纠错 + 跟读 i+1 版本（或完成 1 轮口语）",
        minutes: 15,
        href: "diary/index.html",
        altHref: "speaking/index.html",
        altLabel: "🎙️ 练口语",
        cta: "写今日微日记 →",
        passed: anyOutputToday
      }
    ],
    // Sun (6)
    [
      {
        id: "sun_review",
        slot: "硬任务 ① · 清零消化（20m，不加新量！）",
        title: "🧠 本周错词 / 微日记 / 外教纠错句清零",
        desc: "把这周攒下的错词听音清仓 + 循环跟读本周微日记金句，绝不让错题沉底。",
        passRule: "通关线：完成一轮错词 SRS 复习，或完成 1 篇周复盘微日记",
        minutes: 20,
        href: "review/index.html",
        altHref: "diary/index.html",
        altLabel: "听本周金句",
        cta: "开始周日清仓 →",
        passed: !!(status.reviewDoneToday || status.diaryDoneToday)
      },
      {
        id: "sun_andrea_report",
        slot: "硬任务 ② · 周报复盘与校准（15–30m）",
        title: hasItalkiToday
          ? `👩‍🏫 今日 Andrea 课 (${upcomingItalki.lesson_time || ""}) + AI 铁面周报`
          : "📊 生成本周 AI 铁面周报 + 1 轮口语校准",
        desc: hasItalkiToday
          ? "上完 Andrea 课沉淀老师纠错并推欧路；顺手进「战报页」一键生成本周行为与进步周报。"
          : "进「战报页」让 AI 结合本周行为轨迹生成铁面周报（支持双旗舰严审），再练 1 轮口语收尾；随时可安排下周 Andrea 约课。",
        passRule: "通关线：完成 1 轮口语/外教复盘或微日记，并查看本周铁面执行矩阵",
        minutes: 20,
        href: "english/index.html#weekly-matrix",
        altHref: "speaking/index.html#andrea-capture",
        altLabel: hasItalkiToday ? "Andrea 复盘" : "约课 / 练口语",
        cta: "生成本周 AI 战报 →",
        passed: anyOutputToday
      }
    ]
  ];

  const coreTasks = (byWeekday[wd] || byWeekday[0]).map((t) => ({ ...t }));
  // 如果今天（非周三/周日）也约了 Andrea 课，自动把第 2 盏主灯切换为今日外教课闭环！
  if (hasItalkiToday && wd !== 2 && wd !== 6 && coreTasks.length >= 2) {
    coreTasks[1] = {
      id: "today_italki_booked",
      slot: `硬任务 ② · 今日已约外教课 (${upcomingItalki.lesson_time || ""})`,
      title: `👩‍🏫 Andrea 1v1 课：${upcomingItalki.prep_topic || "课前预演与课后复盘"}`,
      desc: "系统已识别你今天的约课排期：课前可做 60s 复述热身，下课花 3 分钟贴入老师总结一键入欧路！",
      passRule: "通关线：保存今日 Andrea 课后复盘或勾选外教完成",
      minutes: 30,
      href: "speaking/index.html#andrea-capture",
      altHref: `speaking/index.html?retell=${a2RetellPayload}`,
      altLabel: "课前 60s 预演",
      cta: "进入 Andrea 复盘 →",
      passed: !!status.italkiDoneToday
    };
  }

  // 🚀 充裕深潜档（陪产假 / 周末大块时间专属：2–3 小时科学分块，绝不透支睡眠！）
  const nextA2Second = A2_LISTENING_LESSONS.find((l) => l.key !== nextA2.key && currMap[l.key]?.status !== "done") || nextA2;
  const deepTasks = mode === "deep"
    ? [
        {
          id: "deep_a2_sprint",
          slot: "🚀 充裕深潜块 ①（25m · 做完强制休息 5m）",
          title: `🎧 加速清 A2：再拿 1 课（第 ${nextA2Second.num} 课 ${nextA2Second.title}）`,
          desc: "陪产假/周末黄金窗口：趁整块精力多拿下 1 课外教 A2 并做 60 秒复述，加速清空 12 课。",
          passRule: "深潜目标：录入正确率 + 完成 60s 复述预演",
          minutes: 25,
          href: `listening/index.html#a2-${nextA2Second.num}`,
          cta: "再冲 1 课 A2 →",
          passed: false
        },
        {
          id: "deep_read_grammar",
          slot: "🚀 充裕深潜块 ②（30m · 切换模态防疲劳）",
          title: "📖 加餐精读 1 篇 + 拆解 3 句长难句 + Murphy 靶向 8 题",
          desc: "在阅读页点「➕ 加餐再来 1 篇」练同义替换题感，再回语法页刷 1 组 9 大错点 AI 靶向题。",
          passRule: "深潜目标：阅读测验 ≥70 分 + 语法 8 题复盘",
          minutes: 30,
          href: "reading/reading.html",
          altHref: "grammar/index.html",
          altLabel: "去刷语法 8 题",
          cta: "开始深潜阅读 →",
          passed: false
        },
        {
          id: "deep_capsule_or_ep",
          slot: "🚀 充裕深潜块 ③（25m · 输出/声音胶囊）",
          title: "⏳ 录 1 条「30 天声音时间胶囊」或深度啃 1 集 EnglishPod",
          desc: "趁安静整块时间录下本月 60 秒基准口语存进时间胶囊（下月同屏 A/B 对比听进步），或完整吃透 1 集 EnglishPod。",
          passRule: "深潜目标：存档 1 条声音胶囊，或完成 1 集 EP 精听",
          minutes: 25,
          href: "speaking/index.html?capsule=1",
          altHref: "listening/englishpod.html",
          altLabel: "深度啃 1 集 EP",
          cta: "录声音时间胶囊 →",
          passed: false
        }
      ]
    : [];

  return {
    mode,
    modeLabel: mode === "deep"
      ? "🚀 充裕深潜档（陪产假 / 周末 · 2–3 小时科学分块）"
      : "🎯 工作日铁面档（起床第一件事 2 盏灯 · 35–45 分钟）",
    headline: mode === "deep"
      ? "整块充裕时间：先拿完早上 2 盏主灯，再按 25m/块节奏解锁深潜加速（块间务必站起休息 5 分钟）"
      : "起床后碰任何杂事（Claude/海外卡/投资系统/工作群）前，先点亮下面 2 盏绿灯",
    coreTasks,
    deepTasks
  };
}

// ---------- 8. 一键生成周日铁面复盘 Markdown（彻底替代 Obsidian 手工表，直接发给教练复盘） ----------
export function buildWeeklyCoachReportMarkdown({
  today = shanghaiToday(),
  weekDays = [],
  coreCount = 0,
  eudicCount = 0,
  listenCount = 0,
  italkiCount = 0,
  a2Done = 0,
  murphyDone = 0,
  diaryCount = 0,
  avgErrorDensity = null,
  distractions = [],
  latestBench = null
} = {}) {
  const mon = mondayOf(today);
  const sun = addDays(mon, 6);
  const hdr = `| 项目 | 一 | 二 | 三 | 四 | 五 | 六 | 日 |`;
  const sep = `| --- | :-: | :-: | :-: | :-: | :-: | :-: | :-: |`;
  const row = (name, fn) => `| ${name} | ${weekDays.map((d) => (fn(d) ? "✅" : (d.date > today ? "·" : "❌"))).join(" | ")} |`;

  return [
    `# XHX Learn 每周铁面战报（${mon} ~ ${sun}）`,
    "",
    `> 核心提分达标：**${coreCount} / 7 天** ｜ 外教 1v1：**${italkiCount} 节** ｜ 微日记：**${diaryCount} 篇** ｜ 欧路保温：**${eudicCount}/7** ｜ 每日听力保温：**${listenCount}/7**`,
    `> 里程碑进度：外教 A2 **${a2Done}/12 课** ｜ Murphy 蓝皮书 Unit 44+ **${murphyDone} 单元** ｜ 近 7 天语法错误密度：**${avgErrorDensity != null ? `${avgErrorDensity} 次/百词` : "待积累"}** ｜ 外部盲测基线：**${latestBench ? `${latestBench.overall_band} (${latestBench.test_date})` : "4.25 (2026-07-12)"}**`,
    "",
    hdr,
    sep,
    row("🎧 精听 / A2 听力", (d) => d.listening),
    row("🎙️ 开口 / 外教 1v1", (d) => d.speaking || d.italki),
    row("📝 5m 英语微日记", (d) => d.diary),
    row("📖 主动阅读", (d) => d.reading),
    row("📘 Murphy 蓝皮书", (d) => d.murphy),
    row("🛡️ 保温：欧路 40 词", (d) => d.eudic),
    row("🛡️ 保温：每日听力", (d) => d.extListen),
    "",
    `**本周逃避 / 分心审计（未亮灯原因）**：${distractions.length ? distractions.join("；") : "暂无记录"}`,
    "",
    `请根据以上真实数据，按《学习路线校验机制》信号闸门帮我复盘本周，并给出下周唯一最该调整的 1 个动作。`
  ].join("\n");
}
