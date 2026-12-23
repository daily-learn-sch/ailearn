import { esc, fmtTime } from "../shared/config.js";
import { sbGet } from "../shared/supabase.js";
import { mountShell } from "../shared/shell.js";

mountShell({ active: "listening", subtitle: "听力" });

const LS_KEY = "ailearn_listening_progress_v1";
let drills = [];
let cloudMap = {};
let localProg = {};
let activeFilter = "recent";

function loadLocalProgress() {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || "{}");
  } catch {
    return {};
  }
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
    return {
      done: true,
      score: p.score ?? null,
      label: `✅ 已完成${p.score != null ? ` · ${p.score}分` : ""}`
    };
  }
  return { done: false, score: null, label: "待训练" };
}

function renderToday() {
  const box = document.getElementById("today-card");
  if (!drills.length) {
    box.innerHTML = `<div class="muted">暂无精听数据。</div>`;
    return;
  }
  const today = drills[0];
  const st = getStatus(today.date);
  box.innerHTML = `
    <div class="card-head">
      <span class="badge">${esc(today.date)} · 听写 ${esc(today.level || "B1")}</span>
      <span class="badge ${st.done ? "ok" : "gray"}">${esc(st.label)}</span>
    </div>
    <h2 style="font-size:1.18rem;margin:4px 0">${esc(today.topic_cn || today.topic)}</h2>
    <p class="muted" style="margin:0 0 14px">${esc(today.topic)}</p>
    <div class="grid-2">
      <a class="btn amber full" href="practice.html?date=${esc(today.date)}&mode=quick">⚡ 3 分钟智能挖空</a>
      <a class="btn full" href="practice.html?date=${esc(today.date)}">${st.done ? "完整重练" : "进入完整三步闭环 →"}</a>
    </div>`;
}

function renderRecommend() {
  const cards = [];
  const todayDate = drills[0]?.date;

  // 1) 历史最低分重练（最提分）
  let worst = null;
  let worstScore = Infinity;
  for (const d of drills) {
    if (d.date === todayDate) continue;
    const st = getStatus(d.date);
    if (st.score != null && st.score < worstScore) {
      worstScore = st.score;
      worst = d;
    }
  }
  if (worst && worstScore < 95) {
    cards.push({
      badge: `低分攻克 · ${worstScore}分`,
      title: `${worst.date} · ${worst.topic_cn}`,
      sub: "把上次丢分的连读和过去式重新刷到 90+ 分",
      href: `practice.html?date=${worst.date}`
    });
  }

  // 2) 最近一期未练
  const recentTodo = drills.find((d) => d.date !== todayDate && !getStatus(d.date).done);
  if (recentTodo) {
    cards.push({
      badge: "顺手补练",
      title: `${recentTodo.date} · ${recentTodo.topic_cn}`,
      sub: "用 3 分钟智能挖空模式快速过一遍关键句",
      href: `practice.html?date=${recentTodo.date}&mode=quick`
    });
  }

  if (!cards.length) return;
  const wrap = document.getElementById("rec-card");
  wrap.style.display = "block";
  document.getElementById("rec-list").innerHTML = cards
    .map(
      (c) => `
      <a class="hist-row" href="${esc(c.href)}">
        <div>
          <span class="badge amber" style="margin-bottom:4px">${esc(c.badge)}</span>
          <div style="font-weight:700">${esc(c.title)}</div>
          <div class="muted" style="font-size:.82rem">${esc(c.sub)}</div>
        </div>
        <span class="btn sm secondary">去练 →</span>
      </a>`
    )
    .join("");
}

function renderHistory() {
  let rows = drills;
  if (activeFilter === "recent") rows = drills.slice(0, 12);
  else if (activeFilter === "done") rows = drills.filter((d) => getStatus(d.date).done);
  else if (activeFilter === "todo") rows = drills.filter((d) => !getStatus(d.date).done);

  const doneTotal = drills.filter((d) => getStatus(d.date).done).length;
  document.getElementById("histCount").textContent = `已完成 ${doneTotal} / ${drills.length} 期`;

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
            <div style="font-weight:700;font-size:.94rem">${esc(d.date)} · ${esc(d.topic_cn || d.topic)}</div>
            <div class="muted" style="font-size:.8rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(d.topic)}</div>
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
  try {
    const idx = await fetch("data/index.json").then((r) => r.json());
    drills = (idx.drills || []).slice().sort((a, b) => b.date.localeCompare(a.date));
  } catch {
    document.getElementById("today-card").innerHTML = `<div class="muted">加载失败，请刷新重试。</div>`;
    return;
  }
  localProg = loadLocalProgress();
  cloudMap = await fetchCloudSessions();
  renderToday();
  renderRecommend();
  renderHistory();
}

init();
