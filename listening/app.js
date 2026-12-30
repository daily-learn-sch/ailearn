import { esc, escAttr, fmtTime } from "../shared/config.js";
import { A2_LISTENING_LESSONS, loadCurriculumProgress, saveCurriculumItem } from "../shared/v4.js";
import { loadDrillsCatalog } from "../shared/drills.js";
import { sbGet } from "../shared/supabase.js";
import { mountShell, showToast } from "../shared/shell.js";

mountShell({ active: "listening", subtitle: "听力" });

const LS_KEY = "ailearn_listening_progress_v1";
let drills = [];
let cloudMap = {};
let localProg = {};
let currMap = {};
let activeFilter = "recent";
let showAllA2 = false;

function loadLocalProgress() {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || "{}"); } catch { return {}; }
}

async function fetchCloudSessions() {
  const map = {};
  try {
    const rows = await sbGet(
      "drill_sessions",
      "select=drill_date,finished_at,total_seconds,modules&finished_at=not.is.null&order=finished_at.desc&limit=200"
    );
    for (const row of rows || []) {
      if (row.finished_at && !map[row.drill_date]) map[row.drill_date] = row;
    }
  } catch {}
  return map;
}

function checkFactAnswer(q, rawInput) {
  const txt = String(rawInput || "").trim().toLowerCase();
  if (txt.length < 1) return false;
  return (q.keywords || []).some((kw) => txt.includes(String(kw).toLowerCase()));
}

function renderA2Row(l, { isNext = false, isDone = false } = {}) {
  const rec = currMap[l.key] || {};
  const st = rec.steps_json || {};
  const factQs = Array.isArray(l.fact_questions) ? l.fact_questions.slice(0, 2) : [];
  const hasFacts = factQs.length >= 2;
  const factPassed = !!st.fact_passed || (!hasFacts && isDone);
  const retellPassed = !!st.retell || (!hasFacts && isDone);
  const retellPayload = encodeURIComponent(JSON.stringify({
    a2_key: l.key,
    a2_num: l.num,
    source: `外教 A2 第 ${l.num} 课`,
    title: `${l.title} (${l.title_cn})`,
    prompt_en: l.retell_en,
    key_facts_en: l.key_facts_en || "",
    cues: ["先用 1 句话交代听力场景和人物", "讲 2 个听到的关键细节", "加 1 句你自己的真实观点或经历"]
  }));

  const statusTag = isDone
    ? (hasFacts ? "✅ 听懂 + 复述双通关" : "✅ 课堂已练")
    : (factPassed && !retellPassed ? "🎧 已听懂 · 待英语复述" : (!factPassed && retellPassed ? "🎙️ 已复述 · 待核事实" : (isNext ? "🎯 当前主攻 · 今日必做" : `第 ${l.num} 课`)));

  const factPanel = hasFacts ? `
    <details style="margin-top:9px;padding:9px 11px;border-radius:11px;background:${factPassed ? "#f0fdf4" : "#fffbeb"};border:1px solid ${factPassed ? "#86efac" : "#fde68a"}"${isNext && !factPassed ? " open" : ""}>
      <summary style="cursor:pointer;font-weight:700;font-size:.81rem;color:${factPassed ? "#166534" : "#92400e"}">
        ${factPassed ? `✅ 第 1 关·事实理解已验真（答对 ${st.fact_score || "2/2"}）· 点此查看答案 ▾` : "🔍 第 1 关·事实理解核验（听完答 2 题，允许中文，区分“没听懂 vs 说不出”）▾"}
      </summary>
      <div style="margin-top:8px;display:grid;gap:8px" data-fact-box="${l.key}">
        ${factQs.map((q, qi) => {
          const prevAns = (st.fact_first_answers && st.fact_first_answers[qi]) || "";
          return `
            <div style="font-size:.81rem">
              <div style="font-weight:650;color:var(--ink);margin-bottom:4px">${qi + 1}. ${esc(q.q_cn)}</div>
              <input class="input" type="text" data-fq="${l.key}:${qi}" value="${escAttr(prevAns)}" placeholder="用中文或英文写出听到的关键事实…" style="font-size:.82rem;padding:7px 10px">
              ${factPassed ? `<div class="muted" style="font-size:.74rem;margin-top:3px">核定事实：${esc(q.answer_cn)}</div>` : ""}
            </div>`;
        }).join("")}
        <div class="btn-row" style="gap:8px;align-items:center">
          <button type="button" class="btn sm${factPassed ? " secondary" : ""}" data-check-facts="${l.key}">${factPassed ? "🔄 重新核验事实" : "✅ 提交 2 道事实首答"}</button>
          <span class="muted" style="font-size:.74rem" data-fact-msg="${l.key}">${factPassed ? "已证明听懂内容！继续第 2 关英语复述即结课" : "提交先保存你的首答，再显示核定事实"}</span>
        </div>
      </div>
    </details>` : "";

  return `
    <div class="a2-row${isDone ? " done" : ""}${isNext ? " next" : ""}" id="a2-${l.num}">
      <div class="a2-row-top">
        <div style="min-width:0;flex:1">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span class="badge ${isDone ? "ok" : (factPassed || retellPassed ? "blue" : (isNext ? "amber" : "gray"))}">${statusTag}</span>
            <b style="font-size:.96rem">${l.num}. ${esc(l.title)}</b>
          </div>
          <div class="muted" style="font-size:.8rem;margin-top:3px">${esc(l.title_cn)}${rec.accuracy != null ? ` · 外站自报 ${rec.accuracy}%` : ""}${st.retell_band ? ` · 复述 Band ${st.retell_band}` : ""}</div>
        </div>
      </div>
      <div class="btn-row" style="gap:7px;margin-top:9px">
        <a class="btn sm${isNext ? "" : " secondary"}" href="${escAttr(l.url)}" target="_blank" rel="noopener" data-open-a2="${l.key}">① 打开原题盲听 ↗</a>
        <a class="btn sm ${isDone ? "secondary" : (factPassed ? "" : "ghost")}" href="../speaking/index.html?retell=${retellPayload}">${retellPassed ? "🔄 再练英语复述" : "② 60s 英语复述（第 2 关）→"}</a>
      </div>
      ${factPanel}
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:9px;padding-top:8px;border-top:1px dashed var(--line)">
        <div class="btn-row" style="gap:6px;font-size:.75rem">
          <span class="badge ${factPassed ? "ok" : "amber"}">${factPassed ? "✓ 听懂事实已核" : (hasFacts ? "○ 事实理解待核" : "✓ 课堂已练")}</span>
          <span class="badge ${retellPassed ? "ok" : "amber"}">${retellPassed ? `✓ 英语复述通过${st.retell_band ? ` (Band ${st.retell_band})` : ""}` : "🔒 英语复述待验真"}</span>
        </div>
        <label style="font-size:.78rem;color:var(--muted);display:inline-flex;align-items:center;gap:4px">
          外站自报正确率 <input class="acc-input" type="number" min="0" max="100" placeholder="如 80" value="${rec.accuracy ?? ""}" data-acc="${l.key}">%
        </label>
      </div>
    </div>`;
}

let lastJustFinishedKey = "";

function renderA2List() {
  const doneList = A2_LISTENING_LESSONS.filter((l) => currMap[l.key]?.status === "done");
  const todoList = A2_LISTENING_LESSONS.filter((l) => currMap[l.key]?.status !== "done");
  document.getElementById("a2ProgressBadge").textContent = `${doneList.length} / ${A2_LISTENING_LESSONS.length} 课`;
  document.getElementById("a2ProgressBar").style.width = `${Math.round((doneList.length / A2_LISTENING_LESSONS.length) * 100)}%`;

  const currentLesson = todoList[0] || null;
  const upcomingList = todoList.slice(1);

  let html = "";
  if (lastJustFinishedKey) {
    const fin = A2_LISTENING_LESSONS.find((l) => l.key === lastJustFinishedKey);
    if (fin) html += renderA2Row(fin, { isDone: true, justFinished: true });
  }
  if (currentLesson) {
    html += renderA2Row(currentLesson, { isNext: true, isDone: false });
  } else {
    html += `<div class="a2-row done"><b>🏆 恭喜！外教 A2 全部 12 课已清空！</b><div class="muted" style="font-size:.82rem;margin-top:3px">可推进 Stage 2 B1 听力或回看下方已通关课复习。</div></div>`;
  }

  if (upcomingList.length) {
    html += `
      <details style="margin-top:10px;padding:10px 12px;border-radius:12px;background:var(--surface-soft);border:1px solid var(--line)">
        <summary style="cursor:pointer;font-weight:700;font-size:.85rem;color:var(--ink-2)">📋 后续待攻克（还有 ${upcomingList.length} 课 · 先专心打完上面这 1 课）▾</summary>
        <div style="margin-top:10px">${upcomingList.map((l) => renderA2Row(l, { isDone: false })).join("")}</div>
      </details>`;
  }

  if (doneList.length) {
    html += `
      <details style="margin-top:8px;padding:10px 12px;border-radius:12px;background:#f0fdf4;border:1px solid #bbf7d0">
        <summary style="cursor:pointer;font-weight:700;font-size:.85rem;color:#166534">✅ 已通关归档（${doneList.length} 课 · 已练过，点此随时展开复习）▾</summary>
        <div style="margin-top:10px">${doneList.map((l) => renderA2Row(l, { isDone: true })).join("")}</div>
      </details>`;
  }

  const box = document.getElementById("a2List");
  box.innerHTML = html;

  box.querySelectorAll("[data-open-a2]").forEach((a) => {
    a.addEventListener("click", async () => {
      const key = a.dataset.openA2;
      const lesson = A2_LISTENING_LESSONS.find((x) => x.key === key);
      const prev = currMap[key] || { steps_json: {} };
      const nextSteps = { ...(prev.steps_json || {}), opened: true };
      const isAlreadyDone = prev.status === "done";
      currMap[key] = await saveCurriculumItem({
        item_key: key,
        kind: "a2_listening",
        title: lesson ? lesson.title : key,
        accuracy: prev.accuracy ?? null,
        status: isAlreadyDone ? "done" : "in_progress",
        steps_json: nextSteps
      });
      renderA2List();
    });
  });

  box.querySelectorAll("[data-check-facts]").forEach((btn) => {
    btn.onclick = async () => {
      const key = btn.dataset.checkFacts;
      const lesson = A2_LISTENING_LESSONS.find((x) => x.key === key);
      const factQs = Array.isArray(lesson?.fact_questions) ? lesson.fact_questions.slice(0, 2) : [];
      if (!lesson || factQs.length < 2) return;
      const answers = factQs.map((_, qi) => (box.querySelector(`[data-fq="${key}:${qi}"]`)?.value || "").trim());
      if (answers.some((a) => !a)) {
        showToast("请先写完 2 道事实短答再提交（允许中文）");
        return;
      }
      const hits = factQs.map((q, qi) => checkFactAnswer(q, answers[qi]));
      const right = hits.filter(Boolean).length;
      const passedFacts = right >= 2;
      const prev = currMap[key] || { steps_json: {} };
      const prevSteps = prev.steps_json || {};
      // 保留首次独立作答，不被后续重做覆盖！
      const firstAnswers = Array.isArray(prevSteps.fact_first_answers) && prevSteps.fact_first_answers.length
        ? prevSteps.fact_first_answers
        : answers;
      const retellDone = !!prevSteps.retell;
      const bothDone = passedFacts && retellDone;
      const nextSteps = {
        ...prevSteps,
        opened: true,
        fact_first_answers: firstAnswers,
        fact_latest_answers: answers,
        fact_passed: passedFacts || !!prevSteps.fact_passed,
        fact_score: `${right}/${factQs.length}`
      };
      const finalDone = (nextSteps.fact_passed && retellDone) || prev.status === "done";
      currMap[key] = await saveCurriculumItem({
        item_key: key,
        kind: "a2_listening",
        title: lesson.title,
        accuracy: prev.accuracy ?? null,
        status: finalDone ? "done" : "in_progress",
        steps_json: nextSteps
      });
      if (bothDone) lastJustFinishedKey = key;
      renderA2List();
      if (passedFacts) {
        showToast(retellDone
          ? `🎉 事实核验 ${right}/${factQs.length} + 英语复述双通关！第 ${lesson.num} 课正式结课！`
          : `✅ 听懂事实核验通过 (${right}/${factQs.length})！再点「② 60s 英语复述」即可正式结课`, 4000);
      } else {
        const missIdx = hits.map((ok, i) => (ok ? null : i + 1)).filter(Boolean).join("、");
        showToast(`⚠️ 事实核验 ${right}/${factQs.length}（第 ${missIdx} 题未命中核心事实），请回听原音频再补答！`, 4200);
      }
    };
  });

  box.querySelectorAll("[data-acc]").forEach((inp) => {
    inp.onchange = async () => {
      const key = inp.dataset.acc;
      const lesson = A2_LISTENING_LESSONS.find((x) => x.key === key);
      const val = inp.value === "" ? null : Math.max(0, Math.min(100, Math.round(Number(inp.value))));
      const prev = currMap[key] || { steps_json: {} };
      const nextSteps = { ...(prev.steps_json || {}), opened: true, quiz: val != null };
      const isAlreadyDone = prev.status === "done";
      currMap[key] = await saveCurriculumItem({
        item_key: key,
        kind: "a2_listening",
        title: lesson ? lesson.title : key,
        accuracy: val,
        steps_json: nextSteps,
        status: isAlreadyDone ? "done" : "in_progress"
      });
      renderA2List();
      showToast(val != null ? `已记录第 ${lesson?.num} 课外站自报正确率 ${val}%` : "已清空正确率");
    };
  });
}

function getStatus(date) {
  const c = cloudMap[date];
  if (c) {
    const score = c.modules?.dictation?.score ?? null;
    return {
      done: true,
      score,
      label: `✅ 已完成${score != null ? ` · ${score}分` : ""}${c.total_seconds ? ` · ${fmtTime(c.total_seconds)}` : ""}`
    };
  }
  const p = localProg[date];
  if (p && p.finished) {
    return { done: true, score: p.score ?? null, label: `✅ 已完成${p.score != null ? ` · ${p.score}分` : ""}` };
  }
  return { done: false, score: null, label: "待补刀" };
}

function renderToday() {
  const box = document.getElementById("today-card");
  if (!box) return;
  if (!drills.length) {
    box.innerHTML = `<div class="muted">暂无靶向听写数据。</div>`;
    return;
  }
  const today = drills[0];
  const st = getStatus(today.date);
  box.innerHTML = `
    <div class="card-head">
      <div>
        <span class="badge amber">⚡ 辅助补刀 · 5 分钟靶向听写（欧路核心词 + 9 大语法坑）</span>
        <h2 style="font-size:1.08rem;margin:6px 0 2px">${esc(today.topic_cn || today.topic)}</h2>
      </div>
      <span class="badge ${st.done ? "ok" : "gray"}">${esc(st.label)}</span>
    </div>
    <p class="muted" style="margin:0 0 12px;font-size:.84rem">${esc(today.date)} · ${esc(today.topic)}（适合晚间 15m 兜底或香港出行 5 分钟保底）</p>
    <div class="grid-2">
      <a class="btn amber full" href="practice.html?date=${esc(today.date)}&mode=quick">⚡ 5 分钟智能挖空</a>
      <a class="btn secondary full" href="practice.html?date=${esc(today.date)}">${st.done ? "完整重练" : "进入听写+跟读闭环 →"}</a>
    </div>`;
}

function renderHistory() {
  let rows = drills;
  if (activeFilter === "recent") rows = drills.slice(0, 12);
  else if (activeFilter === "done") rows = drills.filter((d) => getStatus(d.date).done);
  else if (activeFilter === "todo") rows = drills.filter((d) => !getStatus(d.date).done);

  const doneTotal = drills.filter((d) => getStatus(d.date).done).length;
  document.getElementById("histCount").textContent = `已完成 ${doneTotal} / ${drills.length} 期 ▾`;

  const el = document.getElementById("history-list");
  if (!rows.length) {
    el.innerHTML = `<div class="muted" style="padding:12px 0">该筛选下暂无记录。</div>`;
    return;
  }
  el.innerHTML = rows
    .map((d) => {
      const st = getStatus(d.date);
      return `
        <a class="hist-row" href="practice.html?date=${esc(d.date)}">
          <div style="min-width:0">
            <div style="font-weight:700;font-size:.92rem">${esc(d.date)} · ${esc(d.topic_cn || d.topic)}</div>
            <div class="muted" style="font-size:.79rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(d.topic)}</div>
          </div>
          <span class="badge ${st.done ? "ok" : "gray"}" style="white-space:nowrap">${
            st.done ? (st.score != null ? `✅ ${st.score}分` : "✅ 已完成") : "未练"
          }</span>
        </a>`;
    })
    .join("");
}

document.getElementById("histFilters").querySelectorAll("button").forEach((b) => {
  b.onclick = () => {
    activeFilter = b.dataset.f;
    document.getElementById("histFilters").querySelectorAll("button").forEach((x) => {
      x.className = `btn sm${x === b ? "" : " secondary"}`;
    });
    renderHistory();
  };
});

async function init() {
  // 0ms 首帧直出：立刻用本地缓存画出当前主攻 A2 课，云端返回后静默刷新！
  try {
    currMap = JSON.parse(localStorage.getItem("ailearn_v4_curriculum_v1") || "{}");
    renderA2List();
  } catch {}
  localProg = loadLocalProgress();

  const [currRes, catalogRes, cloudRes] = await Promise.allSettled([
    loadCurriculumProgress(),
    loadDrillsCatalog(),
    fetchCloudSessions()
  ]);
  currMap = currRes.status === "fulfilled" ? currRes.value : currMap;
  drills = catalogRes.status === "fulfilled" ? catalogRes.value : [];
  cloudMap = cloudRes.status === "fulfilled" ? cloudRes.value : {};

  renderA2List();
  renderToday();
  renderHistory();
}

init();
