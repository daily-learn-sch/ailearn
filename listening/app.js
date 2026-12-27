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

function renderA2List() {
  const doneCnt = A2_LISTENING_LESSONS.filter((l) => currMap[l.key]?.status === "done").length;
  document.getElementById("a2ProgressBadge").textContent = `${doneCnt} / ${A2_LISTENING_LESSONS.length} 课`;
  document.getElementById("a2ProgressBar").style.width = `${Math.round((doneCnt / A2_LISTENING_LESSONS.length) * 100)}%`;

  const nextLesson = A2_LISTENING_LESSONS.find((l) => currMap[l.key]?.status !== "done") || A2_LISTENING_LESSONS[0];
  const visible = showAllA2
    ? A2_LISTENING_LESSONS
    : A2_LISTENING_LESSONS.filter((l) => l.num <= Math.max(4, nextLesson.num + 2) || currMap[l.key]?.status === "done");

  const html = visible.map((l) => {
    const rec = currMap[l.key] || {};
    const st = rec.steps_json || {};
    const isDone = rec.status === "done";
    const isNext = l.key === nextLesson.key && !isDone;
    const retellPayload = encodeURIComponent(JSON.stringify({
      source: `外教 A2 第 ${l.num} 课`,
      title: `${l.title} (${l.title_cn})`,
      prompt_en: l.retell_en,
      cues: ["先用 1 句话交代听力场景和人物", "讲 2 个听到的关键细节", "加 1 句你自己的真实观点或经历"]
    }));
    return `
      <div class="a2-row${isDone ? " done" : ""}${isNext ? " next" : ""}" id="a2-${l.num}">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap">
          <div style="min-width:0;flex:1">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              <span class="badge ${isDone ? "ok" : (isNext ? "amber" : "gray")}">${isDone ? "✅ 已通关" : (isNext ? "🎯 当前主攻" : `第 ${l.num} 课`)}</span>
              <b style="font-size:.94rem">${l.num}. ${esc(l.title)}</b>
            </div>
            <div class="muted" style="font-size:.79rem;margin-top:2px">${esc(l.title_cn)}${rec.accuracy != null ? ` · 正确率 ${rec.accuracy}%` : ""}</div>
          </div>
          <div class="btn-row" style="gap:6px">
            <a class="btn sm secondary" href="${escAttr(l.url)}" target="_blank" rel="noopener">打开原题 ↗</a>
            <a class="btn sm" href="../speaking/index.html?retell=${retellPayload}">🎙️ 60s 复述</a>
          </div>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:9px;padding-top:8px;border-top:1px dashed var(--line)">
          <div class="btn-row" style="gap:6px">
            <button type="button" class="a2-step-chip${st.quiz ? " on" : ""}" data-key="${l.key}" data-step="quiz">${st.quiz ? "✓" : "○"} 1.盲听做题</button>
            <button type="button" class="a2-step-chip${st.transcript ? " on" : ""}" data-key="${l.key}" data-step="transcript">${st.transcript ? "✓" : "○"} 2.看原文重听</button>
            <button type="button" class="a2-step-chip${st.retell ? " on" : ""}" data-key="${l.key}" data-step="retell">${st.retell ? "✓" : "○"} 3.复述/外教已聊</button>
          </div>
          <label style="font-size:.78rem;color:var(--muted);display:inline-flex;align-items:center;gap:4px">
            正确率 <input class="acc-input" type="number" min="0" max="100" placeholder="%" value="${rec.accuracy ?? ""}" data-acc="${l.key}">%
          </label>
        </div>
      </div>`;
  }).join("");

  const toggleHtml = A2_LISTENING_LESSONS.length > visible.length || showAllA2
    ? `<button type="button" class="btn sm secondary full" id="btnToggleA2" style="margin-top:6px">${showAllA2 ? "收起后续课程 ▴" : `展开全部 12 课（还有 ${A2_LISTENING_LESSONS.length - visible.length} 课） ▾`}</button>`
    : "";

  const box = document.getElementById("a2List");
  box.innerHTML = html + toggleHtml;

  box.querySelectorAll("[data-step]").forEach((btn) => {
    btn.onclick = async () => {
      const key = btn.dataset.key;
      const step = btn.dataset.step;
      const lesson = A2_LISTENING_LESSONS.find((x) => x.key === key);
      const prev = currMap[key] || { steps_json: {} };
      const nextSteps = { ...(prev.steps_json || {}), [step]: !prev.steps_json?.[step] };
      const done = !!(nextSteps.quiz && nextSteps.transcript);
      currMap[key] = await saveCurriculumItem({
        item_key: key,
        kind: "a2_listening",
        title: lesson ? lesson.title : key,
        status: done ? "done" : (nextSteps.quiz || nextSteps.transcript || nextSteps.retell ? "in_progress" : "todo"),
        steps_json: nextSteps
      });
      renderA2List();
      showToast(done ? `🎉 外教 A2 第 ${lesson?.num} 课已点亮通关！` : "已同步本课进度");
    };
  });

  box.querySelectorAll("[data-acc]").forEach((inp) => {
    inp.onchange = async () => {
      const key = inp.dataset.acc;
      const lesson = A2_LISTENING_LESSONS.find((x) => x.key === key);
      const val = inp.value === "" ? null : Math.max(0, Math.min(100, Math.round(Number(inp.value))));
      const prev = currMap[key] || { steps_json: {} };
      const nextSteps = { ...(prev.steps_json || {}), quiz: val != null ? true : prev.steps_json?.quiz };
      const done = !!(nextSteps.quiz && nextSteps.transcript);
      currMap[key] = await saveCurriculumItem({
        item_key: key,
        kind: "a2_listening",
        title: lesson ? lesson.title : key,
        accuracy: val,
        steps_json: nextSteps,
        status: done ? "done" : "in_progress"
      });
      renderA2List();
      showToast(val != null ? `已记录第 ${lesson?.num} 课正确率 ${val}%` : "已清空正确率");
    };
  });

  const tb = document.getElementById("btnToggleA2");
  if (tb) tb.onclick = () => { showAllA2 = !showAllA2; renderA2List(); };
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
  const [currRes, catalogRes, cloudRes] = await Promise.allSettled([
    loadCurriculumProgress(),
    loadDrillsCatalog(),
    fetchCloudSessions()
  ]);
  currMap = currRes.status === "fulfilled" ? currRes.value : {};
  drills = catalogRes.status === "fulfilled" ? catalogRes.value : [];
  cloudMap = cloudRes.status === "fulfilled" ? cloudRes.value : {};
  localProg = loadLocalProgress();

  renderA2List();
  renderToday();
  renderHistory();
}

init();
