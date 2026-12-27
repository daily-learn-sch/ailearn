// AI Learn v3.7 反分心专注舱引擎（跨页倒计时 + 切后台失焦监控 + 真实专注率 + Mac↔iPhone 云端同步）
import { shanghaiToday, fmtClock, esc, resolveRoot } from "./config.js";
import { recordDailyCheckin } from "./srs.js";
import { fetchCloudStudyState, pushCloudStudyState, mergeFocusStats } from "./sync.js";

const ACTIVE_FOCUS_KEY = "ailearn_active_focus_v1";
const FOCUS_STATS_KEY = "ailearn_focus_stats_v1";

function loadActive() {
  try {
    const raw = JSON.parse(localStorage.getItem(ACTIVE_FOCUS_KEY) || "null");
    if (!raw || !raw.title) return null;
    if (raw.date !== shanghaiToday()) return null;
    // 自动清理超时/过期已达 00:00 且滞留超过 3 分钟的僵尸专注舱，绝不长期遮挡或锁定顶栏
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
    // 只保留最近 30 天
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

export function startFocusBlock({ id = "", title = "专注训练", minutes = 15, zen = false } = {}) {
  const targetSec = Math.max(180, Math.round(Number(minutes) * 60));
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

export function stopFocusBlock({ completed = false } = {}) {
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
    }
    // 严格口径：只有真正点「✅ 完成」才记入云端每日打卡，点「✕」退出绝不虚记打卡
    if (completed) {
      recordDailyCheckin({
        mode: (st.focusedSec || 0) >= 600 ? "standard_15min" : "quick_3min",
        activity: `focus_${st.id || "block"}`,
        seconds: Math.max(60, st.focusedSec || 180)
      }).catch(() => {});
    }
  }
  saveActive(null);
  document.body.classList.remove("al-focus-mode", "al-focus-active");
  document.body.style.paddingTop = "";
  const tb = document.querySelector(".al-topbar");
  if (tb) tb.style.top = "";
  renderBar();
}

export function shrinkToFiveMin() {
  const st = loadActive();
  if (st) {
    st.targetSec = Math.max(st.focusedSec + 300, 300);
    st.title = `🛟 5 分钟启动阀 · ${st.title.replace(/^🛟 5 分钟启动阀 · /, "")}`;
    saveActive(st);
    renderBar();
  } else {
    startFocusBlock({ id: "rescue_5m", title: "🛟 5 分钟极简启动", minutes: 5, zen: false });
    if (!location.pathname.includes("practice.html")) {
      location.href = resolveRoot("listening/practice.html?mode=quick");
    }
  }
}

let barEl = null;
let driftBanner = null;
let tickTimer = null;
let hiddenSince = null;

function showDriftPullback(awaySec, st) {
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
      <div style="font-size:.82rem;opacity:.9;margin-top:2px">遇难分心很正常——深呼吸，只需把眼前这一小步做完就点亮进度！如果状态很差，可以点「🛟 切 5 分钟」。</div>
    </div>
    <button type="button" class="btn sm amber" id="alDriftOk">继续专注</button>`;
  driftBanner.classList.remove("hidden");
  driftBanner.querySelector("#alDriftOk").onclick = () => driftBanner.classList.add("hidden");
  setTimeout(() => driftBanner?.classList.add("hidden"), 9000);
}

function syncTopbarOffset() {
  if (!barEl || barEl.classList.contains("hidden")) {
    document.body.style.paddingTop = "";
    const tb = document.querySelector(".al-topbar");
    if (tb) tb.style.top = "";
    return;
  }
  const h = Math.ceil(barEl.getBoundingClientRect().height || 74);
  document.body.style.paddingTop = `${h}px`;
  const tb = document.querySelector(".al-topbar");
  if (tb) tb.style.top = `${h}px`;
}

let barKey = "";
function renderBar(forceRebuild = false) {
  const st = loadActive();
  if (!st) {
    if (barEl) barEl.classList.add("hidden");
    document.body.classList.remove("al-focus-mode", "al-focus-active");
    syncTopbarOffset();
    barKey = "";
    return;
  }

  document.body.classList.add("al-focus-active");
  const remain = Math.max(0, st.targetSec - (st.focusedSec || 0));
  if (remain === 0 && st.zen) {
    st.zen = false;
    saveActive(st);
  }
  document.body.classList.toggle("al-focus-mode", !!st.zen && remain > 0);

  if (!barEl) {
    barEl = document.createElement("div");
    barEl.id = "alFocusBar";
    barEl.className = "al-focus-bar";
    document.body.appendChild(barEl);
  }
  barEl.classList.remove("hidden");

  const total = (st.focusedSec || 0) + (st.awaySec || 0);
  const rate = total > 0 ? Math.round(((st.focusedSec || 0) / total) * 100) : 100;
  const pct = Math.min(100, Math.round(((st.focusedSec || 0) / st.targetSec) * 100));
  const nextKey = `${st.id}|${st.title}|${st.zen ? 1 : 0}`;

  if (forceRebuild || barKey !== nextKey || !barEl.querySelector("#alFocusRemain")) {
    barKey = nextKey;
    barEl.innerHTML = `
      <div class="al-focus-inner">
        <div style="min-width:0;flex:1">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span class="mission-tag">🎯 专注舱</span>
            <b style="font-size:.86rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(st.title)}</b>
          </div>
          <div style="display:flex;align-items:center;gap:10px;margin-top:4px;font-size:.76rem;color:rgba(255,255,255,.82)">
            <span class="tabular" id="alFocusRemain">⏱️ 剩 <b>${fmtClock(remain)}</b></span>
            <span class="tabular" id="alFocusRate">专注率 <b>${rate}%</b>${st.distractions ? ` · 分心 ${st.distractions} 次` : ""}</span>
          </div>
          <div style="height:4px;border-radius:999px;background:rgba(255,255,255,.18);margin-top:5px;overflow:hidden">
            <span id="alFocusProg" style="display:block;height:100%;width:${pct}%;background:#34d399;transition:width .4s"></span>
          </div>
        </div>
        <div style="display:flex;gap:5px;flex:none;flex-wrap:nowrap;align-items:center">
          <button type="button" class="btn sm secondary" id="alFocusZen" title="开关零干扰禅模式" style="min-height:32px;padding:4px 8px;font-size:.75rem">${st.zen ? "退出免打扰" : "免打扰"}</button>
          <button type="button" class="btn sm amber" id="alFocusShrink" title="状态不好？先降成 5 分钟启动" style="min-height:32px;padding:4px 8px;font-size:.75rem">🛟 5m</button>
          <button type="button" class="btn sm" id="alFocusDone" title="完成并记入今日战绩" style="min-height:32px;padding:4px 9px;font-size:.75rem;background:#10b981;color:#052e16">✅ 完成</button>
          <button type="button" class="btn sm ghost" id="alFocusCancel" title="关闭专注舱（不标记完成）" aria-label="退出专注舱" style="min-height:32px;padding:4px 7px;font-size:.78rem;color:rgba(255,255,255,.8);border-color:rgba(255,255,255,.22)">✕</button>
        </div>
      </div>`;

    barEl.querySelector("#alFocusZen").onclick = () => {
      const cur = loadActive();
      if (!cur) return;
      cur.zen = !cur.zen;
      saveActive(cur);
      renderBar(true);
    };
    barEl.querySelector("#alFocusShrink").onclick = () => shrinkToFiveMin();
    barEl.querySelector("#alFocusDone").onclick = () => {
      stopFocusBlock({ completed: true });
      if (window.dispatchEvent) window.dispatchEvent(new CustomEvent("ailearn:focus-completed"));
    };
    barEl.querySelector("#alFocusCancel").onclick = () => {
      stopFocusBlock({ completed: false });
      if (window.dispatchEvent) window.dispatchEvent(new CustomEvent("ailearn:focus-updated", { detail: getTodayFocusStats() }));
    };
  } else {
    const rEl = barEl.querySelector("#alFocusRemain");
    const rateEl = barEl.querySelector("#alFocusRate");
    const pEl = barEl.querySelector("#alFocusProg");
    if (rEl) rEl.innerHTML = `⏱️ 剩 <b>${fmtClock(remain)}</b>`;
    if (rateEl) rateEl.innerHTML = `专注率 <b>${rate}%</b>${st.distractions ? ` · 分心 ${st.distractions} 次` : ""}`;
    if (pEl) pEl.style.width = `${pct}%`;
  }
  syncTopbarOffset();
}

let mounted = false;
export function mountFocusPodBar() {
  if (mounted) return;
  mounted = true;
  renderBar();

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
        showDriftPullback(awaySec, st);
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
      showDriftPullback(0, st);
      if (driftBanner) {
        driftBanner.innerHTML = `
          <div>
            <b>🎉 本轮专注块时间到！你稳稳扛住了诱惑！</b>
            <div style="font-size:.82rem;opacity:.9;margin-top:2px">点右侧「✅ 完成」记入今日专注战绩，休息 5 分钟再开下一块。</div>
          </div>
          <button type="button" class="btn sm" id="alDriftFin" style="background:#10b981;color:#052e16">✅ 打卡休息</button>`;
        driftBanner.querySelector("#alDriftFin").onclick = () => {
          driftBanner.classList.add("hidden");
          stopFocusBlock({ completed: true });
        };
      }
    }
  }, 1000);
}
