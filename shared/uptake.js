// v5.1 全站统一「反馈必验收 + 重复错误红牌 + 错题回炉」引擎
// 零 SQL 迁移：复用现有 study_events (event_type="error_repeat") + speaking_sessions.feedback JSON + localStorage 即时缓存
import { esc, shanghaiToday, addDays, wkClassify } from "./config.js";
import { PERSONAL_DEFECT_RADAR, matchDefectFix } from "./murphy-cards.js";
import { trackStudyEvent, loadStudyEvents } from "./v4.js";

const LS_REPEAT_KEY = "ailearn_repeat_errors_v1";

/**
 * 统一口语通关判定（前后端同口径）：
 * - 老数据（无 uptake_required）保持向后兼容，只要 band_est >= 4.0 即通过；
 * - v5.1+ 日常口语/A2 复述带有 uptake_required: true，必须完成第 3 步 i+1 跟读验收（uptake_passed === true）才算真正通关！
 * - 30 天声音胶囊是裸录基线，uptake_required: false，裸录即封存。
 */
export function isSpeakingSessionPassed(row) {
  if (!row) return false;
  if (row.band_est == null || !Number.isFinite(Number(row.band_est)) || Number(row.band_est) < 4.0) return false;
  const fb = row.feedback || row.feedback_json || {};
  if (fb.uptake_required === true && fb.uptake_passed !== true) return false;
  return true;
}

export function isSpeakingPendingUptake(row) {
  if (!row) return false;
  const fb = row.feedback || row.feedback_json || {};
  return row.band_est != null && Number(row.band_est) >= 4.0 && fb.uptake_required === true && fb.uptake_passed !== true;
}

function readLocalEvents() {
  try {
    const arr = JSON.parse(localStorage.getItem(LS_REPEAT_KEY) || "[]");
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function writeLocalEvents(arr) {
  try {
    localStorage.setItem(LS_REPEAT_KEY, JSON.stringify((arr || []).slice(0, 300)));
  } catch {}
}

function normWord(w) {
  return String(w || "").toLowerCase().replace(/[^a-z'-]/g, "").trim();
}

/**
 * 把任意模块的错题/AI 纠错/听写错词归一到统一错误条目
 */
export function classifyErrorItems({ source = "general", fixes = [], wrongQuestions = [], wrongWords = [] } = {}) {
  const out = [];
  const seen = new Set();
  const pushUnique = (item) => {
    if (!item || !item.key || seen.has(item.key)) return;
    seen.add(item.key);
    out.push(item);
  };

  // 1. AI 批改红笔（微日记 grammar_fixes / 微口语 fixes）
  for (const f of fixes || []) {
    const ruleTag = String(f.rule_tag || "").trim();
    const orig = String(f.original || f.you_said || "").trim();
    const fix = String(f.fix || f.better || "").trim();
    const sample = orig && fix ? `${orig} → ${fix}` : (fix || orig);
    let matchedAny = false;
    for (const def of PERSONAL_DEFECT_RADAR) {
      if (matchDefectFix(def, { ruleTag, orig, fix })) {
        matchedAny = true;
        pushUnique({
          key: `defect:${def.id}`,
          kind: "defect",
          id: def.id,
          label: def.name,
          sample: sample.slice(0, 120),
          href: def.href,
          source
        });
      }
    }
    if (!matchedAny && ruleTag && ruleTag.length >= 2) {
      const cleanTag = ruleTag.replace(/\s+/g, "").slice(0, 24);
      pushUnique({
        key: `rule:${cleanTag}`,
        kind: "rule",
        id: cleanTag,
        label: `语法/表达：${ruleTag.slice(0, 24)}`,
        sample: sample.slice(0, 120),
        href: "grammar/index.html",
        source
      });
    }
  }

  // 2. 选择题错题（语法 / 阅读）
  for (const q of wrongQuestions || []) {
    const textBlob = `${q.prompt || ""} ${q.explain || ""} ${q.correct || ""}`;
    let matchedAny = false;
    for (const def of PERSONAL_DEFECT_RADAR) {
      // 优先以该题本身的中文解析（q.explain）归类，避免整个题库名把不同语法题全部混为一类
      if (matchDefectFix(def, { ruleTag: q.explain || q.tag || "", orig: q.picked || "", fix: q.correct || "" })) {
        matchedAny = true;
        pushUnique({
          key: `defect:${def.id}`,
          kind: "defect",
          id: def.id,
          label: def.name,
          sample: `${q.picked ? `误选「${String(q.picked).slice(0, 42)}」→ ` : ""}正解「${String(q.correct || "").slice(0, 50)}」`,
          href: def.href,
          source
        });
      }
    }
    if (!matchedAny && q.tag) {
      const tagClean = String(q.tag).trim().slice(0, 24);
      pushUnique({
        key: `rule:${tagClean}`,
        kind: "rule",
        id: tagClean,
        label: `${source === "reading" ? "阅读失分" : "语法易错"}：${tagClean}`,
        sample: String(q.prompt || textBlob).slice(0, 100),
        href: source === "reading" ? "reading/reading.html" : "grammar/index.html",
        source
      });
    }
  }

  // 3. 听写漏词/错词
  const STOP = new Set(["the", "a", "an", "to", "of", "in", "on", "at", "is", "are", "was", "were", "and", "or", "but", "for", "it", "he", "she", "we", "they", "you", "my", "our", "his", "her"]);
  for (const m of wrongWords || []) {
    const rawW = typeof m === "string" ? m : (m.expected || m.word || "");
    const actual = typeof m === "string" ? "" : (m.actual || "");
    const w = normWord(rawW);
    if (!w || w.length <= 2) continue;
    const wk = wkClassify(w);
    for (const def of PERSONAL_DEFECT_RADAR) {
      if (def.wkKey && def.wkKey === wk) {
        pushUnique({
          key: `defect:${def.id}`,
          kind: "defect",
          id: def.id,
          label: def.name,
          sample: actual ? `漏听「${w}」（写成 ${actual}）` : `漏听「${w}」`,
          href: def.href,
          source
        });
      }
    }
    if (!STOP.has(w)) {
      pushUnique({
        key: `word:${w}`,
        kind: "word",
        id: w,
        label: `高频漏听/拼错词「${w}」`,
        sample: actual ? `应为 ${w}，误作 ${actual}` : `漏听词 ${w}`,
        href: "review/index.html",
        source
      });
    }
  }

  return out;
}

/**
 * 同步云端 study_events 中近 N 天的 error_repeat 记录到本地合并缓存（Mac ↔ iPhone 跨端一致）
 */
export async function hydrateRepeatErrorsFromCloud(days = 14) {
  const since = addDays(shanghaiToday(), -(days - 1));
  const local = readLocalEvents().filter((x) => x && x.date >= since);
  try {
    const rows = await loadStudyEvents(days);
    const cloudEntries = [];
    for (const ev of rows || []) {
      if (ev.event_type !== "error_repeat") continue;
      const items = Array.isArray(ev.meta?.items) ? ev.meta.items : [];
      const dt = ev.event_date || shanghaiToday();
      const stamp = ev.created_at || ev.at || `${dt}T12:00:00Z`;
      for (const it of items) {
        if (!it?.key) continue;
        cloudEntries.push({
          uid: `${dt}|${it.source || ev.page || ""}|${it.key}|${String(stamp).slice(0, 16)}`,
          date: dt,
          at: stamp,
          source: it.source || ev.page || "general",
          key: it.key,
          kind: it.kind || "defect",
          id: it.id || it.key,
          label: it.label || it.key,
          sample: it.sample || "",
          href: it.href || "grammar/index.html"
        });
      }
    }
    if (cloudEntries.length) {
      const mergedMap = new Map();
      for (const e of [...cloudEntries, ...local]) {
        const uid = e.uid || `${e.date}|${e.source}|${e.key}|${String(e.at || "").slice(0, 16)}`;
        if (!mergedMap.has(uid)) mergedMap.set(uid, { ...e, uid });
      }
      const merged = [...mergedMap.values()]
        .filter((x) => x.date >= since)
        .sort((a, b) => String(b.at || b.date).localeCompare(String(a.at || a.date)));
      writeLocalEvents(merged);
      return merged;
    }
  } catch {}
  return local;
}

/**
 * 记录本次提交暴露的错误，并立即计算近 14 天重复犯错警报（0ms 本地计算 + 异步云同步）
 */
export async function recordRepeatErrors({ source = "general", fixes = [], wrongQuestions = [], wrongWords = [] } = {}) {
  const items = classifyErrorItems({ source, fixes, wrongQuestions, wrongWords });
  if (!items.length) return { items: [], alerts: [] };

  const today = shanghaiToday();
  const since = addDays(today, -13);
  const nowIso = new Date().toISOString();
  const existing = readLocalEvents().filter((x) => x && x.date >= since);

  // 统计本次之前的 14 天历史命中数与上次样本
  const prevByKey = new Map();
  for (const e of existing) {
    const cur = prevByKey.get(e.key) || { count: 0, lastDate: "", lastSample: "" };
    cur.count += 1;
    if (!cur.lastDate || e.date > cur.lastDate) {
      cur.lastDate = e.date;
      cur.lastSample = e.sample || cur.lastSample;
    }
    prevByKey.set(e.key, cur);
  }

  const newRecords = items.map((it) => ({
    uid: `${today}|${source}|${it.key}|${nowIso.slice(0, 16)}`,
    date: today,
    at: nowIso,
    source,
    key: it.key,
    kind: it.kind,
    id: it.id,
    label: it.label,
    sample: it.sample,
    href: it.href
  }));

  const merged = [...newRecords, ...existing].slice(0, 300);
  writeLocalEvents(merged);

  // 异步写云端 study_events，确保跨端（Mac ↔ iPhone）完全共享复发记录
  trackStudyEvent("error_repeat", {
    page: source,
    count: items.length,
    items: items.slice(0, 10).map((x) => ({
      key: x.key,
      kind: x.kind,
      id: x.id,
      label: x.label,
      sample: x.sample,
      href: x.href,
      source
    }))
  }).catch(() => {});

  const alerts = items
    .map((it) => {
      const prev = prevByKey.get(it.key) || { count: 0, lastDate: "", lastSample: "" };
      return {
        ...it,
        prevHits: prev.count,
        totalHits14d: prev.count + 1,
        lastDate: prev.lastDate,
        lastSample: prev.lastSample
      };
    })
    .filter((x) => x.totalHits14d >= 2)
    .sort((a, b) => b.totalHits14d - a.totalHits14d);

  return { items, alerts };
}

/**
 * 汇总近 14 天重复犯错排行榜（供战报页展示 + AI 靶向出题自动回炉）
 */
export function getRepeatErrorLeaderboard(days = 14) {
  const since = addDays(shanghaiToday(), -(days - 1));
  const list = readLocalEvents().filter((x) => x && x.date >= since);
  const map = new Map();
  for (const e of list) {
    const cur = map.get(e.key) || {
      key: e.key,
      kind: e.kind,
      id: e.id,
      label: e.label,
      hits: 0,
      sources: new Set(),
      lastDate: "",
      lastSample: "",
      href: e.href || "grammar/index.html"
    };
    cur.hits += 1;
    if (e.source) cur.sources.add(e.source);
    if (!cur.lastDate || e.date >= cur.lastDate) {
      cur.lastDate = e.date;
      if (e.sample) cur.lastSample = e.sample;
    }
    map.set(e.key, cur);
  }
  return [...map.values()]
    .map((x) => ({ ...x, sources: [...x.sources] }))
    .sort((a, b) => b.hits - a.hits || String(b.lastDate).localeCompare(String(a.lastDate)));
}

export function getTopRecurringDefectLabels(limit = 3) {
  return getRepeatErrorLeaderboard(14)
    .filter((x) => x.hits >= 2 || x.kind === "defect")
    .slice(0, limit)
    .map((x) => `${x.label}（近14天 ${x.hits} 次${x.lastSample ? ` · 例：${x.lastSample.slice(0, 48)}` : ""}）`);
}

/**
 * 渲染当场「🔴 重复犯错警报」红牌横幅（零复发时不占任何空间）
 */
export function renderRepeatAlertHtml(report) {
  const alerts = report?.alerts || [];
  if (!alerts.length) return "";
  return `
    <div class="repeat-alert-card" data-repeat-alert="1">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px">
        <b style="color:#991b1b;font-size:.9rem">🚨 重复犯错红牌（近 14 天再次触发！）</b>
        <span class="badge danger">共 ${alerts.length} 项老毛病复发</span>
      </div>
      <div style="display:grid;gap:6px">
        ${alerts.slice(0, 4).map((a) => `
          <div class="repeat-alert-row">
            <div>
              <span class="badge danger" style="margin-right:5px">第 ${a.totalHits14d} 次</span>
              <b>${esc(a.label)}</b>
            </div>
            <div style="font-size:.77rem;color:#7f1d1d;margin-top:2px">
              本次：${esc(a.sample || "同类错")}${a.lastSample && a.lastSample !== a.sample ? ` · 上次 (${esc(a.lastDate.slice(5))})：${esc(a.lastSample)}` : ""}
            </div>
          </div>`).join("")}
      </div>
      <div style="font-size:.75rem;color:#991b1b;margin-top:6px">💡 已自动记入你的高频复发档案，并会优先注入下一轮 AI 靶向出题回炉巩固。</div>
    </div>`;
}

/**
 * 洗牌选项并映射新的正确答案索引（防止盲记“刚才选 C”，逼大脑真正看懂解析）
 */
function shuffleChoicesWithAnswer(choices, answerIdx) {
  const pairs = (choices || []).map((text, idx) => ({ text, isRight: idx === answerIdx }));
  for (let i = pairs.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
  }
  return {
    choices: pairs.map((p) => p.text),
    answer: pairs.findIndex((p) => p.isRight)
  };
}

/**
 * 30 秒选择题错题订正验收闸门（语法 / 阅读共用）：
 * - 零错题直接放行；
 * - 有错题时先锁住打卡绿灯，必须把刚才错的那几道（选项重洗）重新选对，才解锁并触发 onCleared！
 */
export function mountChoiceRetakeGate(containerEl, {
  wrongItems = [],
  unlockTitle = "先订正刚才的错题，再解锁今日打卡绿灯",
  onCleared
} = {}) {
  if (!containerEl) return;
  if (!wrongItems.length) {
    onCleared?.();
    return;
  }

  const prepared = wrongItems.map((item, idx) => {
    const sh = shuffleChoicesWithAnswer(item.choices || [], item.answer);
    return {
      idx,
      prompt: item.prompt || "",
      choices: sh.choices,
      answer: sh.answer,
      explain: item.explain || "",
      cleared: false
    };
  });

  const render = () => {
    const doneCnt = prepared.filter((x) => x.cleared).length;
    const allDone = doneCnt === prepared.length;
    containerEl.innerHTML = `
      <div class="uptake-gate-card${allDone ? " cleared" : ""}" data-uptake-gate="choice">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
          <b style="color:${allDone ? "#14532d" : "#92400e"};font-size:.92rem">
            ${allDone ? "✅ 反馈已验收通关！错题全部订正，今日绿灯已正式点亮" : `🔒 反馈验收闸门 · ${esc(unlockTitle)}`}
          </b>
          <span class="badge ${allDone ? "ok" : "amber"} tabular">${doneCnt} / ${prepared.length} 已订正</span>
        </div>
        ${allDone ? `<div style="font-size:.82rem;color:#166534">首次独立成绩已如实记录（不虚高），所有错题已当场消化闭环！</div>` : `
          <div class="muted" style="font-size:.79rem;margin-bottom:10px">看完上方错因解析后，把刚才做错的 <b>${prepared.length}</b> 题重新选对（选项顺序已打乱，防死记字母），全部订正立即自动打卡！</div>
          <div style="display:grid;gap:10px">
            ${prepared.map((it, pi) => `
              <div class="uptake-item${it.cleared ? " ok" : ""}" data-ug-idx="${pi}">
                <div style="font-weight:700;font-size:.86rem;margin-bottom:6px">${it.cleared ? "✅" : `📌 错题订正 ${pi + 1}.`} ${esc(it.prompt)}</div>
                ${it.cleared ? `<div style="font-size:.8rem;color:#15803d;font-weight:650">已订正：${esc(it.choices[it.answer])}</div>` : `
                  <div style="display:grid;gap:5px">
                    ${it.choices.map((c, ci) => `<button type="button" class="uptake-opt" data-ug-pick="${pi}:${ci}">${["A", "B", "C", "D"][ci] || ci + 1}. ${esc(c)}</button>`).join("")}
                  </div>
                  <div class="muted" style="font-size:.76rem;margin-top:5px" data-ug-msg="${pi}"></div>
                `}
              </div>`).join("")}
          </div>`}
      </div>`;

    if (allDone) return;
    containerEl.querySelectorAll("[data-ug-pick]").forEach((btn) => {
      btn.onclick = () => {
        const [piStr, ciStr] = btn.dataset.ugPick.split(":");
        const pi = Number(piStr);
        const ci = Number(ciStr);
        const it = prepared[pi];
        if (!it || it.cleared) return;
        if (ci === it.answer) {
          it.cleared = true;
          render();
          if (prepared.every((x) => x.cleared)) {
            trackStudyEvent("uptake_verified", { page: "choice_retake", count: prepared.length }).catch(() => {});
            onCleared?.();
          }
        } else {
          btn.classList.add("wrong");
          const msg = containerEl.querySelector(`[data-ug-msg="${pi}"]`);
          if (msg) msg.innerHTML = `<span style="color:#b91c1c">❌ 还没选对，再看一眼上方解析：${esc(it.explain || "核对正确逻辑后重选")}</span>`;
        }
      };
    });
  };

  render();
}

/**
 * 30 秒听写漏词拼写订正闸门（5m 靶向听写共用）：
 * - 零漏词直接放行；
 * - 有漏词时只验收 Top 4 个漏听实词（可点🔊重听 + 拼出正确词形），全对解锁打卡！
 */
export function mountWordRetakeGate(containerEl, {
  wrongWords = [],
  onPlayWord,
  onCleared
} = {}) {
  if (!containerEl) return;
  const dedup = [];
  const seen = new Set();
  for (const w of wrongWords || []) {
    const expected = normWord(typeof w === "string" ? w : w.expected);
    if (!expected || expected.length <= 2 || seen.has(expected)) continue;
    seen.add(expected);
    dedup.push({
      expected,
      actual: typeof w === "string" ? "" : String(w.actual || ""),
      cleared: false
    });
    if (dedup.length >= 4) break;
  }
  if (!dedup.length) {
    onCleared?.();
    return;
  }

  const maskHint = (w) => (w.length <= 3 ? `${w[0]}${"_".repeat(w.length - 1)}` : `${w[0]} ${"_ ".repeat(w.length - 2)}${w[w.length - 1]} (${w.length}字母)`);

  const render = () => {
    const doneCnt = dedup.filter((x) => x.cleared).length;
    const allDone = doneCnt === dedup.length;
    containerEl.innerHTML = `
      <div class="uptake-gate-card${allDone ? " cleared" : ""}" data-uptake-gate="word">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
          <b style="color:${allDone ? "#14532d" : "#92400e"};font-size:.92rem">
            ${allDone ? "✅ 漏词订正验收通关！今日听写绿灯已正式点亮" : `🔒 漏词听拼验收（把刚才漏掉的 ${dedup.length} 个词拼对 1 遍即通关）`}
          </b>
          <span class="badge ${allDone ? "ok" : "amber"} tabular">${doneCnt} / ${dedup.length} 已订正</span>
        </div>
        ${allDone ? `<div style="font-size:.82rem;color:#166534">所有漏听词已听清并拼对，记忆痕迹已二次加固！</div>` : `
          <div style="display:grid;gap:8px">
            ${dedup.map((it, idx) => `
              <div class="uptake-item${it.cleared ? " ok" : ""}">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
                  <div style="font-size:.84rem">
                    ${it.cleared ? `✅ <b>${esc(it.expected)}</b>` : `<b>词 ${idx + 1}：</b><code>${esc(maskHint(it.expected))}</code>${it.actual ? ` <span class="muted">（刚才误作：${esc(it.actual)}）</span>` : ""}`}
                  </div>
                  ${it.cleared ? "" : `<button type="button" class="btn sm secondary" data-uw-play="${idx}" style="min-height:28px;padding:2px 9px;font-size:.76rem">🔊 听这个词</button>`}
                </div>
                ${it.cleared ? "" : `
                  <div style="display:flex;gap:6px;margin-top:6px">
                    <input type="text" class="input" data-uw-inp="${idx}" placeholder="输入听到的正确英文词…" autocomplete="off" autocapitalize="none" spellcheck="false" style="padding:6px 10px;font-size:.85rem">
                    <button type="button" class="btn sm" data-uw-chk="${idx}">核对</button>
                  </div>
                  <div class="muted" style="font-size:.74rem;margin-top:4px" data-uw-msg="${idx}"></div>
                `}
              </div>`).join("")}
          </div>`}
      </div>`;

    if (allDone) return;
    containerEl.querySelectorAll("[data-uw-play]").forEach((b) => {
      b.onclick = () => {
        const it = dedup[Number(b.dataset.uwPlay)];
        if (it && onPlayWord) onPlayWord(it.expected);
      };
    });
    const checkOne = (idx) => {
      const it = dedup[idx];
      const inp = containerEl.querySelector(`[data-uw-inp="${idx}"]`);
      const msg = containerEl.querySelector(`[data-uw-msg="${idx}"]`);
      if (!it || !inp) return;
      const val = normWord(inp.value);
      if (val === it.expected) {
        it.cleared = true;
        render();
        if (dedup.every((x) => x.cleared)) {
          trackStudyEvent("uptake_verified", { page: "word_retake", count: dedup.length }).catch(() => {});
          onCleared?.();
        }
      } else {
        if (msg) msg.innerHTML = `<span style="color:#b91c1c">❌ 拼写还不完全一致（正确提示：<b>${esc(it.expected)}</b>），请自己亲手再打一遍确认！</span>`;
      }
    };
    containerEl.querySelectorAll("[data-uw-chk]").forEach((b) => {
      b.onclick = () => checkOne(Number(b.dataset.uwChk));
    });
    containerEl.querySelectorAll("[data-uw-inp]").forEach((inp) => {
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          checkOne(Number(inp.dataset.uwInp));
        }
      });
    });
  };

  render();
}
