// XHX Learn v4.1.4 反分心专注舱引擎（零遮屏顶栏实时倒计时 + 绝不重置已计时间 + 打卡自动收工 + 切后台防分心）
import { shanghaiToday, fmtClock, esc, resolveRoot } from "./config.js";
import { fetchCloudStudyState, pushCloudStudyState, mergeFocusStats } from "./sync.js";
import { trackStudyEvent } from "./v4.js";

const ACTIVE_FOCUS_KEY = "ailearn_active_focus_v1";
const FOCUS_STATS_KEY = "ailearn_focus_stats_v1";

function loadActive() {
  try {
    const raw = JSON.parse(localStorage.getItem(ACTIVE_FOCUS_KEY) || "null");
    if (!raw || !raw.title) return null;
    if (raw.date !== shanghaiToday()) return null;
    if (raw.startedAt && Date.now() - raw.startedAt > 4 * 3600 * 1000) {
      localStorage.removeItem(ACTIVE_FOCUS_KEY);
      return null;
    }
    if ((raw.focusedSec || 0) >= (raw.targetSec || 300) + 120) {
      localStorage.removeItem(ACTIVE_FOCUS_KEY);
      return null;
    }
    return raw;
  } catch {
    return null;
  }
}

export function getActiveFocus() {
  return loadActive();
}

function saveActive(st) {
  try {
    if (!st) localStorage.removeItem(ACTIVE_FOCUS_KEY);
    else localStorage.setItem(ACTIVE_FOCUS_KEY, JSON.stringify(st));
  } catch {}
}

export function getTodayFocusStats() {
  const today = shanghaiToday();
  try {
    const all = JSON.parse(localStorage.getItem(FOCUS_STATS_KEY) || "{}");
    const row = all[today] || { focusedSec: 0, awaySec: 0, distractions: 0, completedBlocks: 0, completedIds: [] };
    const total = row.focusedSec + row.awaySec;
    const rate = total > 0 ? Math.max(0, Math.min(100, Math.round((row.focusedSec / total) * 100))) : 100;
    return { ...row, focusRate: rate };
  } catch {
    return { focusedSec: 0, awaySec: 0, distractions: 0, completedBlocks: 0, completedIds: [], focusRate: 100 };
  }
}

function mutateTodayStats(fn, { syncCloud = true, replaceCompletedIds = false } = {}) {
  const today = shanghaiToday();
  try {
    const all = JSON.parse(localStorage.getItem(FOCUS_STATS_KEY) || "{}");
    const cur = all[today] || { focusedSec: 0, awaySec: 0, distractions: 0, completedBlocks: 0, completedIds: [] };
    fn(cur);
    all[today] = cur;
    const keys = Object.keys(all).sort();
    while (keys.length > 30) delete all[keys.shift()];
    localStorage.setItem(FOCUS_STATS_KEY, JSON.stringify(all));
    const latest = getTodayFocusStats();
    window.dispatchEvent(new CustomEvent("ailearn:focus-updated", { detail: latest }));
    if (syncCloud) {
      pushCloudStudyState(
        {
          focus_stats: cur,
          ...(replaceCompletedIds
            ? { replace_completed_block_ids: Array.isArray(cur.completedIds) ? cur.completedIds : [] }
            : { completed_block_ids: Array.isArray(cur.completedIds) ? cur.completedIds : [] })
        },
        today
      );
    }
  } catch {}
}

export function toggleBlockDone(blockId, minutes = 15) {
  let doneNow = false;
  mutateTodayStats((cur) => {
    cur.completedIds = Array.isArray(cur.completedIds) ? cur.completedIds : [];
    const idx = cur.completedIds.indexOf(blockId);
    if (idx >= 0) {
      cur.completedIds.splice(idx, 1);
      doneNow = false;
    } else {
      cur.completedIds.push(blockId);
      cur.completedBlocks = Math.max(cur.completedBlocks + 1, cur.completedIds.length);
      if (cur.focusedSec < cur.completedIds.length * 180) {
        cur.focusedSec += Math.min(minutes * 60, 600);
      }
      doneNow = true;
    }
  }, { syncCloud: true, replaceCompletedIds: true });
  return doneNow;
}

export async function hydrateFocusFromCloud(date = shanghaiToday()) {
  const cloud = await fetchCloudStudyState(date);
  if (!cloud) return null;
  const cloudFocus = cloud.focus_stats && typeof cloud.focus_stats === "object" ? cloud.focus_stats : {};
  const cloudIds = Array.isArray(cloud.completed_block_ids) ? cloud.completed_block_ids : [];
  mutateTodayStats((cur) => {
    const merged = mergeFocusStats(cur, {
      ...cloudFocus,
      completedIds: Array.from(new Set([...(cloudFocus.completedIds || []), ...cloudIds]))
    });
    Object.assign(cur, merged);
  }, { syncCloud: false });
  return cloud;
}

// 关键修复：若已有正在运行的专注舱且非手动 force 重开，绝不清零已累计的 focusedSec！
export function startFocusBlock({ id = "", title = "专注训练", minutes = 20, zen = false, force = false } = {}) {
  const targetSec = Math.max(180, Math.round(Number(minutes) * 60));
  const existing = loadActive();
  if (!force && existing && (existing.focusedSec || 0) < (existing.targetSec || 300)) {
    // 无缝保留已专注时长，不重复归零！仅在切换到新任务时平滑更新标题
    if (title && existing.title !== title) existing.title = title;
    if (id && !existing.id) existing.id = id;
    if (zen) existing.zen = true;
    saveActive(existing);
    renderBar();
    return existing;
  }
  const st = {
    id: id || `f_${Date.now()}`,
    date: shanghaiToday(),
    title,
    targetSec,
    focusedSec: 0,
    awaySec: 0,
    distractions: 0,
    zen: !!zen,
    startedAt: Date.now()
  };
  saveActive(st);
  renderBar();
  return st;
}

export function stopFocusBlock({ completed = false, skipCheckin = false } = {}) {
  const st = loadActive();
  if (st) {
    if (completed || (st.focusedSec || 0) >= 60) {
      mutateTodayStats((cur) => {
        cur.focusedSec += st.focusedSec || 0;
        cur.awaySec += st.awaySec || 0;
        cur.distractions += st.distractions || 0;
        if (completed) {
          cur.completedBlocks += 1;
          cur.completedIds = Array.isArray(cur.completedIds) ? cur.completedIds : [];
          if (st.id && !cur.completedIds.includes(st.id)) cur.completedIds.push(st.id);
        }
      });
      if ((st.focusedSec || 0) >= 60) {
        trackStudyEvent("focus_complete", {
          page: "focus",
          duration_sec: Math.round(st.focusedSec || 0),
          title: String(st.title || "").slice(0, 60),
          completed: !!completed
        }).catch(() => {});
      }
    }
    // 严格铁律：专注舱只记真实专注时长，绝不写入伪造的 focus_* 打卡以防混充今日核心达标！
  }
  saveActive(null);
  document.body.classList.remove("al-focus-mode", "al-focus-active");
  if (driftBanner) driftBanner.classList.add("hidden");
  renderBar();
}

export function toggleFocusZen() {
  const st = loadActive();
  if (!st) return false;
  st.zen = !st.zen;
  saveActive(st);
  renderBar();
  return st.zen;
}

export function shrinkToFiveMin() {
  const st = loadActive();
  if (st) {
    st.targetSec = Math.max((st.focusedSec || 0) + 300, 300);
    st.title = `🛟 5 分钟启动阀 · ${st.title.replace(/^🛟 5 分钟启动阀 · /, "")}`;
    saveActive(st);
    renderBar();
  } else {
    startFocusBlock({ id: "rescue_5m", title: "🛟 5 分钟极简启动", minutes: 5, zen: false, force: true });
    if (!location.pathname.includes("practice.html")) {
      location.href = resolveRoot("listening/practice.html?mode=quick");
    }
  }
}

let driftBanner = null;
let tickTimer = null;
let hiddenSince = null;

function showDriftPullback(awaySec) {
  if (!driftBanner) {
    driftBanner = document.createElement("div");
    driftBanner.className = "al-drift-banner";
    document.body.appendChild(driftBanner);
  }
  const m = Math.floor(awaySec / 60);
  const s = awaySec % 60;
  const dur = m > 0 ? `${m} 分 ${s} 秒` : `${s} 秒`;
  driftBanner.innerHTML = `
    <div>
      <b>👀 欢迎回来！刚离开 ${esc(dur)}（已自动暂停计时，绝不虚记时长）</b>
      <div style="font-size:.82rem;opacity:.9;margin-top:2px">深呼吸继续完成眼前这一步；若已经练完，点顶栏绿色倒计时即可直接收工。</div>
    </div>
    <button type="button" class="btn sm amber" id="alDriftOk">继续</button>`;
  driftBanner.classList.remove("hidden");
  driftBanner.querySelector("#alDriftOk").onclick = () => driftBanner.classList.add("hidden");
  setTimeout(() => driftBanner?.classList.add("hidden"), 7500);
}

// 零占屏设计：不再在页面顶部塞入 92px 巨型深绿条！
// 直接让顶栏的专注胶囊变身实心翡翠绿实时倒计时「⏱ 19:42」，并在顶栏底部绘制 3px 细腻进度条。
function renderBar() {
  const st = loadActive();
  const pill = document.getElementById("alFocusTrigger");
  const topbar = document.querySelector(".al-topbar");
  let edge = document.getElementById("alFocusEdge");

  // 清除旧版可能残留的 body paddingTop/top
  document.body.style.paddingTop = "";
  if (topbar) topbar.style.top = "";

  if (!st) {
    document.body.classList.remove("al-focus-mode", "al-focus-active");
    if (pill) {
      pill.classList.remove("running");
      pill.innerHTML = `🎯<span class="al-focus-txt">专注</span>`;
      pill.title = "一键开启反分心专注舱";
    }
    if (edge) edge.classList.add("hidden");
    window.dispatchEvent(new CustomEvent("ailearn:focus-tick", { detail: null }));
    return;
  }

  const remain = Math.max(0, st.targetSec - (st.focusedSec || 0));
  if (remain === 0 && st.zen) {
    st.zen = false;
    saveActive(st);
  }
  document.body.classList.add("al-focus-active");
  document.body.classList.toggle("al-focus-mode", !!st.zen && remain > 0);

  const pct = Math.min(100, Math.round(((st.focusedSec || 0) / Math.max(1, st.targetSec)) * 100));
  if (pill) {
    pill.classList.add("running");
    pill.innerHTML = `<span>⏱</span><span class="tabular">${fmtClock(remain)}</span>`;
    pill.title = `${st.title}（点击展开控制 / 提前完成）`;
  }
  if (topbar) {
    if (!edge) {
      edge = document.createElement("div");
      edge.id = "alFocusEdge";
      edge.className = "al-focus-edge";
      edge.innerHTML = `<span></span>`;
      topbar.appendChild(edge);
    }
    edge.classList.remove("hidden");
    const inner = edge.firstElementChild;
    if (inner) inner.style.width = `${Math.max(2, pct)}%`;
  }
  window.dispatchEvent(new CustomEvent("ailearn:focus-tick", { detail: { ...st, remain, pct } }));
}

let mounted = false;
export function mountFocusPodBar() {
  if (mounted) return;
  mounted = true;
  renderBar();

  // 全站统一收工总线：任意页面完成真实打卡后，自动结算并安静关闭专注舱！绝不在打完卡后还抓“分心”！
  window.addEventListener("ailearn:task-completed", (e) => {
    const act = String(e?.detail?.activity || "");
    if (act.startsWith("focus_")) return;
    const st = loadActive();
    if (!st) return;
    stopFocusBlock({ completed: true, skipCheckin: true });
    window.dispatchEvent(new CustomEvent("ailearn:focus-auto-settled", { detail: { title: st.title, sec: st.focusedSec || 0 } }));
  });

  document.addEventListener("visibilitychange", () => {
    const st = loadActive();
    if (!st) return;
    if (document.hidden) {
      hiddenSince = Date.now();
    } else if (hiddenSince) {
      const awaySec = Math.round((Date.now() - hiddenSince) / 1000);
      hiddenSince = null;
      if (awaySec >= 5) {
        st.awaySec = (st.awaySec || 0) + awaySec;
        st.distractions = (st.distractions || 0) + 1;
        saveActive(st);
        renderBar();
        showDriftPullback(awaySec);
      }
    }
  });

  tickTimer = setInterval(() => {
    if (document.hidden) return;
    const st = loadActive();
    if (!st) return;
    st.focusedSec = (st.focusedSec || 0) + 1;
    saveActive(st);
    renderBar();
    if (st.focusedSec === st.targetSec) {
      showDriftPullback(0);
      if (driftBanner) {
        driftBanner.innerHTML = `
          <div>
            <b>🎉 本轮专注时间到！稳稳扛住了诱惑！</b>
            <div style="font-size:.82rem;opacity:.9;margin-top:2px">点右侧「✅ 收工」记入今日专注战绩，起身活动 5 分钟。</div>
          </div>
          <button type="button" class="btn sm" id="alDriftFin" style="background:#10b981;color:#052e16">✅ 收工</button>`;
        driftBanner.querySelector("#alDriftFin").onclick = () => {
          driftBanner.classList.add("hidden");
          stopFocusBlock({ completed: true });
        };
      }
    }
  }, 1000);
}
