// AI Learn v4.0 核心铁面数据引擎：统一习惯总账、外教 A2 12 课、Murphy 蓝皮书、微日记/金句续算、欧路 OpenAPI 桥接、3 档生活节奏与周报生成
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

// ---------- 2. 外教 Andrea A2 听力 12 课官方直达清单（test-english.com） ----------
export const A2_LISTENING_LESSONS = [
  { key: "a2_01", num: 1, title: "Shopping for clothes", title_cn: "买衣服对话", url: "https://test-english.com/listening/a2/shopping-for-clothes-a2-english-listening-test/", retell_en: "Summarize what happened in the 'Shopping for clothes' listening lesson in 45-60 seconds, and mention how you usually shop for clothes." },
  { key: "a2_02", num: 2, title: "New Year's resolutions (Be going to)", title_cn: "新年计划（be going to）", url: "https://test-english.com/listening/a2/new-years-resolutions-a2-english-listening-test/", retell_en: "Retell the New Year's resolutions mentioned in the audio, then share 2 real plans you are going to follow this year." },
  { key: "a2_03", num: 3, title: "Talking about films", title_cn: "聊电影与观后感", url: "https://test-english.com/listening/a2/talking-about-films-a2-english-listening-test/", retell_en: "Summarize the films discussed in the audio, and briefly describe one movie or show you watched recently." },
  { key: "a2_04", num: 4, title: "Future plans", title_cn: "未来打算与安排", url: "https://test-english.com/listening/a2/future-plans-a2-english-listening-test/", retell_en: "Retell the speakers' future plans from the lesson, and share your own plan for the next few months." },
  { key: "a2_05", num: 5, title: "If I were a millionaire (Second conditional)", title_cn: "如果我是百万富翁（虚拟条件）", url: "https://test-english.com/listening/a2/if-i-was-a-millionaire-second-conditional-a2-english-listening-test/", retell_en: "Summarize what the speakers would do if they were millionaires, and answer what you would do with two clear 'If I had..., I would...' sentences." },
  { key: "a2_06", num: 6, title: "The city where I live", title_cn: "我居住的城市", url: "https://test-english.com/listening/a2/the-city-where-i-live-a2-english-listening-test/", retell_en: "Retell what the speaker said about their city, then describe one thing you like and one thing you dislike about your city." },
  { key: "a2_07", num: 7, title: "My friends", title_cn: "描述朋友性格与相处", url: "https://test-english.com/listening/a2/my-friends-a2-english-listening-test/", retell_en: "Summarize how the speaker described their friends, and describe one close friend or teammate of yours." },
  { key: "a2_08", num: 8, title: "What were you doing at the time of the murder?", title_cn: "案发时你在做什么（过去进行时）", url: "https://test-english.com/listening/a2/what-were-you-doing-at-the-time-of-the-murder-past-tenses-a2-english-listening-test/", retell_en: "Retell the mystery story using past simple and past continuous ('was doing... when...')." },
  { key: "a2_09", num: 9, title: "Summer job interview", title_cn: "暑期工作面试对话", url: "https://test-english.com/listening/a2/summer-job-interview-a2-english-listening-test/", retell_en: "Summarize the job interview questions and answers from the lesson, and add one strength you bring to your work." },
  { key: "a2_10", num: 10, title: "Life changes", title_cn: "人生转折与变化", url: "https://test-english.com/listening/a2/life-changes-a2-english-listening-test/", retell_en: "Retell the life changes mentioned in the audio, then share one big change happening in your life right now." },
  { key: "a2_11", num: 11, title: "My studies", title_cn: "谈论学习与成长", url: "https://test-english.com/listening/a2/my-studies-a2-english-listening-test/", retell_en: "Summarize the speaker's study experience, and explain in 3-4 clear sentences how you are studying English now." },
  { key: "a2_12", num: 12, title: "Learning a new job", title_cn: "入职适应新工作", url: "https://test-english.com/listening/a2/learning-a-new-job-a2-english-listening-test/", retell_en: "Retell the challenges of learning a new job from the lesson, and mention one skill you want to improve for remote work." }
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
  { id: 9, title: "冠词与完整句书写纪律", sample: "a/an/the 别吞掉，句首大写、完整主谓" }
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
}

export function computeGoldenSentenceDay(entries = []) {
  const uniqueDates = new Set(
    (entries || [])
      .filter((e) => e && e.entry_date && e.entry_date > BASELINE_STREAKS.goldenBaseDate)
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

// ---------- 6. 欧路 OpenAPI 前端安全客户端 ----------
export async function pushToEudic(words, categoryName = EUDIC_CORE_BOOK_NAME) {
  const list = Array.isArray(words) ? words : [words];
  const clean = list.map((w) => String(w || "").trim()).filter(Boolean);
  if (!clean.length) return { ok: false, message: "没有可推送的词汇" };
  if (!isSignedIn()) {
    window.dispatchEvent(new CustomEvent("ailearn:auth-required"));
    return { ok: false, message: "请先登录个人账号" };
  }
  const token = await getAccessToken();
  const resp = await fetch(`${getApiBase()}/api/eudic/push`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ words: clean, category_name: categoryName })
  });
  return resp.json().catch(() => ({ ok: false, message: `HTTP ${resp.status}` }));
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
  status = {} // { a2DoneToday, epDoneToday, drillDoneToday, readDoneToday, speakDoneToday, diaryDoneToday, murphyDoneToday, italkiDoneToday, reviewDoneToday }
} = {}) {
  const wd = weekdayMon0(today); // 0=Mon ... 6=Sun
  const nextA2 = getNextTodoA2(currMap);
  const nextMurphy = getNextTodoMurphy(currMap);
  const a2RetellPayload = encodeURIComponent(JSON.stringify({
    source: `外教 A2 第 ${nextA2.num} 课`,
    title: `${nextA2.title} (${nextA2.title_cn})`,
    prompt_en: nextA2.retell_en,
    cues: ["先用 1 句话交代听力场景和人物", "讲 2 个你听到的具体细节", "加 1 句你自己的真实观点或经历"]
  }));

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

  // 工作日铁面固定 2 项硬任务（按周一到周日排死，彻底消灭选择困难症！）
  const byWeekday = [
    // Mon (0)
    [
      {
        id: "mon_a2",
        slot: "硬任务 ① · 起床第一件事（20m）",
        title: `🎧 外教 A2 第 ${nextA2.num} 课：${nextA2.title}`,
        desc: `听真人录音做题 + 对原文重听 1 遍并标出听不清的连读点（${nextA2.title_cn}）。`,
        passRule: "通关线：在听力中心录入本课正确率并勾选「做题 + 看原文重听」",
        minutes: 20,
        href: `listening/index.html#a2-${nextA2.num}`,
        cta: "去攻克本课 A2 →",
        passed: !!status.a2DoneToday
      },
      {
        id: "mon_retell",
        slot: "硬任务 ② · 输出激活（15m）",
        title: `🎙️ A2 第 ${nextA2.num} 课 · 60 秒 AI 复述预演`,
        desc: "合上原文把刚听的 A2 课用 45–60 秒讲给 AI 听，拿 i+1（Band 5.5–6.0）纠错并跟读 1 遍。",
        passRule: "通关线：完成 1 轮口语录音 + AI 实时纠错 + 跟读示范句",
        minutes: 15,
        href: `speaking/index.html?retell=${a2RetellPayload}`,
        cta: "开麦复述 A2 →",
        passed: !!status.speakDoneToday
      }
    ],
    // Tue (1)
    [
      {
        id: "tue_ep",
        slot: "硬任务 ① · 起床第一件事（20m）",
        title: "📻 EnglishPod365 · 20 分钟原子精听",
        desc: "只啃核心 4–5 句真人对话（废除 1 小时重仪式！），标出 B 类“认识但听不出”词并跟读 3 句。",
        passRule: "通关线：完成盲听 + 精听核心句标错（或完成 5 分钟靶向听写 ≥75 分）",
        minutes: 20,
        href: "listening/englishpod.html",
        altHref: "listening/practice.html",
        altLabel: "5m 靶向补刀",
        cta: "进入 20m 原子精听 →",
        passed: !!(status.epDoneToday || status.drillDoneToday)
      },
      {
        id: "tue_murphy",
        slot: "硬任务 ② · 桌旁地基（20m）",
        title: `📘 Murphy 蓝皮书 Unit ${nextMurphy.unit} + 5m 微日记`,
        desc: `纸书 15 分钟做完 Unit ${nextMurphy.unit}（${nextMurphy.group}：${nextMurphy.title}）→ 语法页勾选 + 写 3 句微日记练手。`,
        passRule: "通关线：语法页勾选今日 Unit 或完成 1 篇微日记语法精批",
        minutes: 20,
        href: `grammar/index.html#unit-${nextMurphy.unit}`,
        altHref: "diary/index.html",
        altLabel: "写 3 句微日记",
        cta: "打卡 Unit 并练题 →",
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
        slot: "硬任务 ② · 真人/实战开口（25–45m）",
        title: "👩‍🏫 Andrea 真人 1v1 课（或 AI 2 轮实战口语）",
        desc: "香港回来后固定周三上 Andrea 课并录入 3 条老师纠错句；复课前先用站内 Stage 1 口语练 2 轮保持手感。",
        passRule: "通关线：记录今日外教课 3 句沉淀，或完成 1 轮 AI 实时口语批改",
        minutes: 25,
        href: "speaking/index.html#andrea-capture",
        cta: "外教沉淀 / 去开口 →",
        passed: !!(status.italkiDoneToday || status.speakDoneToday)
      }
    ],
    // Thu (3)
    [
      {
        id: "thu_a2",
        slot: "硬任务 ① · 起床第一件事（20m）",
        title: `🎧 外教 A2 第 ${nextA2.num} 课：${nextA2.title}`,
        desc: `继续推进 A2 12 课主线（${nextA2.title_cn}），做完题立刻对原文听 1 遍抓连读。`,
        passRule: "通关线：听力中心录入本课正确率并勾选「做题 + 看原文」",
        minutes: 20,
        href: `listening/index.html#a2-${nextA2.num}`,
        cta: "去攻克本课 A2 →",
        passed: !!status.a2DoneToday
      },
      {
        id: "thu_murphy",
        slot: "硬任务 ② · 桌旁地基（20m）",
        title: `📘 Murphy 蓝皮书 Unit ${nextMurphy.unit} + 靶向 8 题`,
        desc: `啃下 Unit ${nextMurphy.unit}（${nextMurphy.group}），顺手做 1 组 AI 靶向语法巩固 9 大错点。`,
        passRule: "通关线：语法页勾选本单元完成，或提交 1 次靶向语法测验",
        minutes: 20,
        href: `grammar/index.html#unit-${nextMurphy.unit}`,
        cta: "去推进蓝皮书 →",
        passed: !!status.murphyDoneToday
      }
    ],
    // Fri (4)
    [
      {
        id: "fri_ep",
        slot: "硬任务 ① · 起床第一件事（20m）",
        title: "📻 EnglishPod365 精听（或 5 分钟靶向听写）",
        desc: "攻克本周积累的欧路核心词与 B 类连读点，听写后必看至少 1 条 AI 错因拆解 + 跟读 3 句。",
        passRule: "通关线：听写 ≥75 分 + 3 句跟读拿 Whisper 实时分（或 EP 精听打卡）",
        minutes: 20,
        href: "listening/practice.html",
        altHref: "listening/englishpod.html",
        altLabel: "刷 EnglishPod",
        cta: "进入精听闭环 →",
        passed: !!(status.drillDoneToday || status.epDoneToday)
      },
      {
        id: "fri_speak",
        slot: "硬任务 ② · 输出激活（15m）",
        title: "🎙️ Stage 1 日常 + 极简站会口语",
        desc: "用 3–5 句简单准确的英文讲清昨天做了啥/今天干啥，拿到 i+1 纠错并跟读 1 遍真人示范。",
        passRule: "通关线：完成录音 + AI 纠错 + 跟读示范句",
        minutes: 15,
        href: "speaking/index.html",
        cta: "开麦练口语 →",
        passed: !!status.speakDoneToday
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
        passRule: "通关线：提交微日记拿到红笔纠错 + 跟读 i+1 版本",
        minutes: 15,
        href: "diary/index.html",
        cta: "写今日微日记 →",
        passed: !!status.diaryDoneToday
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
        slot: "硬任务 ② · 校准与周报（20–45m）",
        title: "👩‍🏫 Andrea 1v1 课 + 一键复制周报复盘",
        desc: "复课后周日上 Andrea 课并沉淀 3 句纠错；顺手进「战报页」完成周日杂事审计并复制周报发给我复盘。",
        passRule: "通关线：完成外教/口语输出，并查看本周铁面执行矩阵",
        minutes: 25,
        href: "english/index.html#weekly-matrix",
        altHref: "speaking/index.html",
        altLabel: "练 1 轮口语",
        cta: "看本周铁面战报 →",
        passed: !!(status.italkiDoneToday || status.speakDoneToday)
      }
    ]
  ];

  const coreTasks = byWeekday[wd] || byWeekday[0];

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
    `# AI Learn 每周铁面战报（${mon} ~ ${sun}）`,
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
