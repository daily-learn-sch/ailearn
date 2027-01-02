// 统一站点外壳 v4.1.3：真正单层导航（电脑单顶栏 / 手机单底栏 + 原生更多抽屉）、显式专注舱胶囊、优雅体检卡片、PWA 下拉刷新、行为轨迹自动记点
import { SITE_VERSION, resolveRoot, esc, fmtClock, getApiBase } from "./config.js";
import { isSignedIn, getUserEmail, getAccessToken, signInWithPassword, signOut, onAuthChange } from "./auth.js";
import { flushOfflineRecs } from "./audio-guard.js";
import { getPreferredProvider, mountEngineSelect, formatAiSelection, fetchAiBilling } from "./coach.js";
import { mountFocusPodBar, getActiveFocus, startFocusBlock, stopFocusBlock, toggleFocusZen, shrinkToFiveMin } from "./focus.js";
import { trackStudyEvent, loadTodayPendingSummary } from "./v4.js";

let toastTimer = null;

export function showToast(msg, ms = 2600) {
  let el = document.getElementById("al-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "al-toast";
    el.className = "al-toast";
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), ms);
}

function renderAuthPill() {
  const btn = document.getElementById("alAuthPill");
  if (!btn) return;
  if (isSignedIn()) {
    const mail = getUserEmail();
    const short = mail ? mail.split("@")[0].slice(0, 10) : "已登录";
    btn.className = "al-auth-pill signed";
    btn.innerHTML = `<span>●</span><span>${esc(short)}</span>`;
    btn.title = `已登录 ${mail}，点击管理会话与体检`;
  } else {
    btn.className = "al-auth-pill";
    btn.innerHTML = `<span>🔒</span><span>登录</span>`;
    btn.title = "登录个人账号以启用云端安全写入";
  }
}

// 优雅可视化展示运维/体检/模型检测结果（彻底告别原始 JSON 倾倒！）
function renderToolResultHtml(path, status, data) {
  const row = (level, title, desc) => `
    <div class="health-row ${level}">
      <div style="min-width:0;flex:1">
        <b>${level === "ok" ? "✅" : level === "warn" ? "⚠️" : "❌"} ${esc(title)}</b>
        ${desc ? `<div class="muted" style="font-size:.76rem;margin-top:2px">${esc(desc)}</div>` : ""}
      </div>
    </div>`;

  let cards = "";
  if (path === "/api/ops/self-check" && data?.checks) {
    const c = data.checks;
    cards += row(c.r2?.ok ? "ok" : "bad", "Cloudflare R2 主通道", c.r2?.ok ? `正常 · 最新靶向听写 ${c.r2Drills?.latestDate || "已同步"}` : (c.r2?.error || "异常"));
    cards += row(c.supabaseAdmin?.ok ? "ok" : "bad", "Supabase 云端数据库", c.supabaseAdmin?.ok ? `正常 · 最新阅读 ${c.supabaseAdmin.latestReadingDate || "—"} · 同步 ${c.supabaseAdmin.latestSyncDate || "—"}` : "连接异常");
    cards += row(
      c.eudicBridge?.ok ? "ok" : (c.eudicBridge?.configured ? "warn" : "bad"),
      "欧路词典 OpenAPI 双向打通",
      c.eudicBridge?.ok
        ? `已连通「${c.eudicBridge.categoryName || "01_核心高频与实战词"}」（共 ${c.eudicBridge.totalCategories || 1} 个词本）`
        : (c.eudicBridge?.error || "未配置 EUDIC_API_TOKEN")
    );
    cards += row(c.resend?.configured ? "ok" : "warn", "21:00 保底邮件告警", c.resend?.configured ? "Resend 已就绪" : "未配置");
    cards += row(c.githubBackup?.ok ? "ok" : "warn", "GitHub 镜像备份（非阻塞）", c.githubBackup?.ok ? "双写正常" : "PAT 仅只读（不影响 R2 主通道每日正常更新）");
  } else if (path === "/api/coach/test-providers" && data?.results) {
    const names = { gemini: "Gemini 4 Neon", openai: "OpenAI GPT-6.3 Astra", openrouter: "OpenRouter Claude Fable 5.2", workersAi: "Workers AI (免费兜底)" };
    for (const [k, v] of Object.entries(data.results)) {
      cards += row(
        v.ok ? "ok" : (v.configured ? "bad" : "warn"),
        names[k] || k,
        v.ok ? `${v.model || ""} · 响应 ${((v.latencyMs || 0) / 1000).toFixed(1)}s` : (v.configured ? (v.error || "调用失败").slice(0, 100) : "未配置密钥")
      );
    }
  } else if (path === "/api/test-reminder") {
    cards += row(data?.ok ? "ok" : "bad", "21:00 保底邮件测试", data?.ok ? "已触发检查/发送，请查收邮箱" : (data?.error || `HTTP ${status}`));
  } else if (path === "/api/test-morning") {
    cards += row(data?.ok ? "ok" : "bad", "今日靶向听写 & 阅读补跑", data?.ok ? `完成 (${data?.result?.reason || "ok"})` : (data?.error || `HTTP ${status}`));
  } else {
    cards += row(status >= 200 && status < 300 && data?.ok !== false ? "ok" : "bad", `接口返回 HTTP ${status}`, data?.message || data?.error || "执行完成");
  }

  return `${cards}<details style="margin-top:6px"><summary style="cursor:pointer;font-size:.75rem;color:var(--muted)">查看原始技术 JSON ▾</summary><pre style="margin:6px 0 0;padding:8px;border-radius:8px;background:var(--surface-soft);font-size:.72rem;overflow-x:auto;white-space:pre-wrap;word-break:break-word">${esc(JSON.stringify(data, null, 2))}</pre></details>`;
}

export function openFocusModal() {
  let backdrop = document.getElementById("alFocusModal");
  if (backdrop) backdrop.remove();
  backdrop = document.createElement("div");
  backdrop.id = "alFocusModal";
  backdrop.className = "al-modal-backdrop";

  const active = getActiveFocus();
  if (active) {
    const remain = Math.max(0, (active.targetSec || 1200) - (active.focusedSec || 0));
    const total = (active.focusedSec || 0) + (active.awaySec || 0);
    const rate = total > 0 ? Math.round(((active.focusedSec || 0) / total) * 100) : 100;
    const pct = Math.min(100, Math.round(((active.focusedSec || 0) / Math.max(1, active.targetSec || 1200)) * 100));
    backdrop.innerHTML = `
      <div class="al-modal">
        <div class="card-head">
          <h3>⏱️ 专注舱运行中</h3>
          <button class="btn sm secondary" id="alFmClose" type="button">关闭</button>
        </div>
        <div style="padding:12px 14px;border-radius:14px;background:linear-gradient(135deg,#0f3d30,#16654e);color:#fff;margin-bottom:12px">
          <div style="font-size:.76rem;opacity:.82">当前任务</div>
          <div style="font-weight:750;font-size:.95rem;margin:2px 0 8px">${esc(active.title)}</div>
          <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px">
            <span class="tabular" id="alFmLiveClock" style="font-size:1.55rem;font-weight:800">${fmtClock(remain)}</span>
            <span class="tabular" id="alFmLiveRate" style="font-size:.8rem;opacity:.9">专注率 ${rate}%${active.distractions ? ` · 分心 ${active.distractions} 次` : ""}</span>
          </div>
          <div style="height:5px;border-radius:999px;background:rgba(255,255,255,.22);margin-top:8px;overflow:hidden">
            <span id="alFmLiveProg" style="display:block;height:100%;width:${Math.max(2, pct)}%;background:#34d399;transition:width .35s"></span>
          </div>
        </div>
        <p class="muted" style="margin:0 0 12px;font-size:.8rem;line-height:1.55">
          提示：任一模块完成打卡时专注舱会自动收工；跨页切换绝不会重置倒计时。
        </p>
        <div class="grid-2" style="margin-bottom:8px">
          <button type="button" class="btn sm secondary full" id="alFmZenBtn">${active.zen ? "✨ 退出免打扰" : "🌙 开启免打扰"}</button>
          <button type="button" class="btn sm amber full" id="alFmShrink">🛟 降为 5 分钟</button>
        </div>
        <div class="grid-2">
          <button type="button" class="btn sm full" id="alFmDone">✅ 完成并记战绩</button>
          <button type="button" class="btn sm danger full" id="alFmStop">⏹ 退出不记完成</button>
        </div>
      </div>`;
    document.body.appendChild(backdrop);

    const onTick = (e) => {
      const d = e.detail;
      if (!d || !document.getElementById("alFocusModal")) return;
      const c = backdrop.querySelector("#alFmLiveClock");
      const r = backdrop.querySelector("#alFmLiveRate");
      const p = backdrop.querySelector("#alFmLiveProg");
      const tot = (d.focusedSec || 0) + (d.awaySec || 0);
      const rt = tot > 0 ? Math.round(((d.focusedSec || 0) / tot) * 100) : 100;
      if (c) c.textContent = fmtClock(d.remain);
      if (r) r.textContent = `专注率 ${rt}%${d.distractions ? ` · 分心 ${d.distractions} 次` : ""}`;
      if (p) p.style.width = `${Math.max(2, d.pct)}%`;
    };
    window.addEventListener("ailearn:focus-tick", onTick);
    const cleanup = () => { window.removeEventListener("ailearn:focus-tick", onTick); backdrop.remove(); };

    backdrop.querySelector("#alFmClose").onclick = cleanup;
    backdrop.onclick = (e) => { if (e.target === backdrop) cleanup(); };
    backdrop.querySelector("#alFmZenBtn").onclick = () => {
      const nowZen = toggleFocusZen();
      backdrop.querySelector("#alFmZenBtn").textContent = nowZen ? "✨ 退出免打扰" : "🌙 开启免打扰";
      showToast(nowZen ? "🌙 已开启免打扰柔化" : "已恢复正常显示");
    };
    backdrop.querySelector("#alFmShrink").onclick = () => {
      shrinkToFiveMin();
      cleanup();
      showToast("🛟 已降为 5 分钟极简启动，先迈出第一步！");
    };
    backdrop.querySelector("#alFmDone").onclick = () => {
      stopFocusBlock({ completed: true });
      cleanup();
      showToast("🎉 本轮专注已记入今日战绩！");
    };
    backdrop.querySelector("#alFmStop").onclick = () => {
      stopFocusBlock({ completed: false });
      cleanup();
      showToast("已结束当前专注舱");
    };
    return;
  }

  let selectedMin = 20;
  backdrop.innerHTML = `
    <div class="al-modal">
      <div class="card-head">
        <h3>🎯 开启反分心专注舱</h3>
        <button class="btn sm secondary" id="alFmClose" type="button">关闭</button>
      </div>
      <p class="muted" style="margin:4px 0 12px;font-size:.83rem;line-height:1.55">
        开启后顶栏右上角会直接变身<b>实时绿色倒计时</b>（不遮挡屏幕），切后台超过 5 秒自动暂停；完成打卡时自动收工。
      </p>
      <div class="al-focus-picker" style="margin-bottom:12px">
        <button type="button" class="al-focus-opt" data-fmin="15"><b>🛡️ 15m</b><span>保底红线</span></button>
        <button type="button" class="al-focus-opt active" data-fmin="20"><b>🎯 20m</b><span>原子精听</span></button>
        <button type="button" class="al-focus-opt" data-fmin="25"><b>🚀 25m</b><span>深潜加速</span></button>
      </div>
      <label class="al-check-row" style="margin-bottom:14px">
        <input type="checkbox" id="alFmZen">
        <span>同时开启免打扰柔化（仍保留顶栏与返回可点击）</span>
      </label>
      <button type="button" class="btn full" id="alFmStartBtn">▶ 立即开启 20 分钟专注</button>
    </div>`;
  document.body.appendChild(backdrop);
  backdrop.querySelector("#alFmClose").onclick = () => backdrop.remove();
  backdrop.onclick = (e) => { if (e.target === backdrop) backdrop.remove(); };
  backdrop.querySelectorAll("[data-fmin]").forEach((b) => {
    b.onclick = () => {
      selectedMin = Number(b.dataset.fmin) || 20;
      backdrop.querySelectorAll("[data-fmin]").forEach((x) => x.classList.toggle("active", x === b));
      backdrop.querySelector("#alFmStartBtn").textContent = `▶ 立即开启 ${selectedMin} 分钟专注`;
    };
  });
  backdrop.querySelector("#alFmStartBtn").onclick = () => {
    const zen = !!backdrop.querySelector("#alFmZen").checked;
    startFocusBlock({ id: `manual_${selectedMin}m`, title: `${selectedMin} 分钟专注训练`, minutes: selectedMin, zen, force: true });
    trackStudyEvent("focus_start", { minutes: selectedMin, zen });
    backdrop.remove();
    showToast(`🎯 已开启 ${selectedMin} 分钟专注！看右上角实时倒计时`, 3200);
  };
}

export function openAuthModal(reason = "") {
  let backdrop = document.getElementById("alAuthModal");
  if (backdrop) backdrop.remove();
  backdrop = document.createElement("div");
  backdrop.id = "alAuthModal";
  backdrop.className = "al-modal-backdrop";

  if (isSignedIn()) {
    backdrop.innerHTML = `
      <div class="al-modal">
        <div class="card-head">
          <h3>🔐 个人云端会话与体检</h3>
          <button class="btn sm secondary" id="alAuthClose" type="button">关闭</button>
        </div>
        <p class="muted" style="margin:6px 0 12px">当前已登录：<b>${esc(getUserEmail())}</b><br>会话自动续期，所有微日记、听写、阅读、口语与欧路词本均安全同步。</p>
        <div id="alModalBillingBox" style="margin-bottom:12px;padding:10px 12px;border-radius:12px;background:var(--surface-soft);border:1px solid var(--line);font-size:.81rem">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
            <b>💰 今日 AI 费用 &amp; 熔断额度</b>
            <a class="muted" href="${resolveRoot("english/index.html#ai-billing")}" style="font-size:.76rem;color:var(--brand);font-weight:700">月度汇总与限额 →</a>
          </div>
          <div id="alModalBillingBody" class="muted" style="margin-top:5px">读取今日实时费用中…</div>
        </div>
        <div style="border-top:1px solid var(--line);padding-top:12px;margin-bottom:12px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
            <span style="font-size:.84rem;font-weight:700">⚙️ 默认 AI 引擎与深度</span>
            <span id="alModalEngineSlot"></span>
          </div>
          <label style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:10px;background:var(--surface-soft);border:1px solid var(--line);margin-bottom:10px;font-size:.8rem;cursor:pointer">
            <span>🔁 <b>高价值词/短语自动同步欧路</b><br><small class="muted">口语/精听/阅读标星/日记/写作自动带原句推入核心本</small></span>
            <input type="checkbox" id="alAutoEudicChk" style="width:18px;height:18px;flex:none;accent-color:var(--brand)">
          </label>
          <div class="grid-2">
            <button class="btn sm ghost full" id="alTestProvidersBtn" type="button">🧪 检测 3 家模型</button>
            <button class="btn sm secondary full" id="alTestRemindBtn" type="button">📧 测试保底邮件</button>
          </div>
          <div class="grid-2" style="margin-top:8px">
            <button class="btn sm secondary full" id="alTestMorningBtn" type="button">⚡ 手动补跑今日靶向听写</button>
            <button class="btn sm ghost full" id="alSelfCheckBtn" type="button">🩺 系统与欧路体检</button>
          </div>
          <div id="alToolResult" style="margin-top:10px"></div>
          <div style="margin-top:10px;padding:9px 11px;border-radius:10px;background:var(--surface-soft);font-size:.78rem;color:var(--ink-2);line-height:1.55">
            📱 <b>iPhone 桌面 App</b>：Safari 打开本站 → 点 <b>分享</b> → <b>添加到主屏幕</b>，支持顶部下拉刷新且自动秒更。
          </div>
        </div>
        <div class="btn-row">
          <button class="btn danger full" id="alLogoutBtn" type="button">退出登录</button>
        </div>
      </div>`;
    document.body.appendChild(backdrop);
    backdrop.querySelector("#alAuthClose").onclick = () => backdrop.remove();
    backdrop.onclick = (e) => { if (e.target === backdrop) backdrop.remove(); };

    mountEngineSelect(backdrop.querySelector("#alModalEngineSlot"), {
      onChange: (p, d) => showToast(`已全局切换：${formatAiSelection(p, d)}`)
    });
    const eudicChk = backdrop.querySelector("#alAutoEudicChk");
    if (eudicChk) {
      let curOn = true;
      try { curOn = localStorage.getItem("ailearn_eudic_autosync_v1") !== "0"; } catch {}
      eudicChk.checked = curOn;
      eudicChk.onchange = () => {
        try { localStorage.setItem("ailearn_eudic_autosync_v1", eudicChk.checked ? "1" : "0"); } catch {}
        showToast(eudicChk.checked ? "✅ 已开启全站高价值词自动同步欧路" : "⏸ 已暂停自动同步欧路（仍可手动点推）");
      };
    }

    // 实时加载今日费用与月度汇总摘要
    fetchAiBilling()
      .then((b) => {
        const el = backdrop.querySelector("#alModalBillingBody");
        if (!el || !b) return;
        const t = b.today || {};
        const m = b.month || {};
        const cap = Number(b.budgets?.total_daily_usd || 0.8);
        const pct = cap > 0 ? Math.min(100, Math.round(((t.total_usd || 0) / cap) * 100)) : 0;
        el.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;color:var(--ink)">
            <span>今日 <b>$${Number(t.total_usd || 0).toFixed(4)}</b> <span class="muted">(≈¥${Number(t.total_cny || 0).toFixed(2)})</span> / $${cap.toFixed(2)}</span>
            <span class="badge ${pct >= 90 ? "danger" : (pct >= 60 ? "amber" : "ok")}">${pct}%</span>
          </div>
          <div class="progress-bar" style="height:6px;margin:5px 0"><span style="width:${Math.max(2, pct)}%;${pct >= 90 ? "background:#dc2626" : ""}"></span></div>
          <div class="muted" style="font-size:.75rem">本月 (${esc(m.ym || "")}) 累计 <b>$${Number(m.total_usd || 0).toFixed(4)}</b> (≈¥${Number(m.total_cny || 0).toFixed(2)}) · 共 ${m.calls || 0} 次${m.timeout_calls ? ` · 含超时计费 ${m.timeout_calls} 次` : ""}</div>`;
      })
      .catch(() => {
        const el = backdrop.querySelector("#alModalBillingBody");
        if (el) el.textContent = "费用账本暂时不可达，请下拉刷新重试";
      });

    async function callWorkerTool(path, btn, label, bodyObj = null) {
      const out = backdrop.querySelector("#alToolResult");
      btn.disabled = true;
      btn.textContent = "检测中…";
      out.innerHTML = `<div class="health-row">⏳ 正在执行 ${esc(label)}，请稍候…</div>`;
      try {
        const token = await getAccessToken();
        const resp = await fetch(`${getApiBase()}${path}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            ...(bodyObj ? { "Content-Type": "application/json" } : {})
          },
          body: bodyObj ? JSON.stringify(bodyObj) : undefined
        });
        const data = await resp.json().catch(() => ({}));
        out.innerHTML = renderToolResultHtml(path, resp.status, data);
        if (resp.ok && data.ok) showToast(`✅ ${label}完成`);
      } catch (e) {
        out.innerHTML = `<div class="health-row bad">❌ 调用失败：${esc(e.message || String(e))}</div>`;
      } finally {
        btn.disabled = false;
        btn.textContent = label;
      }
    }

    backdrop.querySelector("#alTestProvidersBtn").onclick = (e) =>
      callWorkerTool("/api/coach/test-providers", e.currentTarget, "🧪 检测 3 家模型");
    backdrop.querySelector("#alTestRemindBtn").onclick = (e) =>
      callWorkerTool("/api/test-reminder", e.currentTarget, "📧 测试保底邮件");
    backdrop.querySelector("#alTestMorningBtn").onclick = (e) =>
      callWorkerTool("/api/test-morning", e.currentTarget, "⚡ 手动补跑今日靶向听写", { provider: getPreferredProvider() });
    backdrop.querySelector("#alSelfCheckBtn").onclick = (e) =>
      callWorkerTool("/api/ops/self-check", e.currentTarget, "🩺 系统与欧路体检");
    backdrop.querySelector("#alLogoutBtn").onclick = async () => {
      await signOut();
      backdrop.remove();
      showToast("已退出登录");
      location.reload();
    };
    return;
  }

  backdrop.innerHTML = `
    <div class="al-modal">
      <div class="card-head">
        <h3>🔐 登录你的学习账号</h3>
        <button class="btn sm secondary" id="alAuthClose" type="button">稍后</button>
      </div>
      <p class="muted" style="margin:4px 0 14px">${
        reason
          ? esc(reason)
          : "登录一次后长期免登。开启 Supabase RLS 后，仅你本人账号可写入和同步学习记录。"
      }</p>
      <form id="alLoginForm" style="display:grid;gap:10px">
        <input class="input" id="alEmail" type="email" autocomplete="username" placeholder="Supabase 邮箱" required>
        <input class="input" id="alPass" type="password" autocomplete="current-password" placeholder="密码" required>
        <div id="alLoginErr" class="muted" style="color:var(--danger);min-height:18px"></div>
        <button class="btn full" id="alLoginSubmit" type="submit">登录并同步</button>
      </form>
    </div>`;
  document.body.appendChild(backdrop);
  backdrop.querySelector("#alAuthClose").onclick = () => backdrop.remove();
  backdrop.onclick = (e) => { if (e.target === backdrop) backdrop.remove(); };
  backdrop.querySelector("#alLoginForm").onsubmit = async (e) => {
    e.preventDefault();
    const btn = backdrop.querySelector("#alLoginSubmit");
    const errEl = backdrop.querySelector("#alLoginErr");
    errEl.textContent = "";
    btn.disabled = true;
    btn.textContent = "登录中…";
    try {
      await signInWithPassword(
        backdrop.querySelector("#alEmail").value,
        backdrop.querySelector("#alPass").value
      );
      backdrop.remove();
      showToast("✅ 登录成功，正在同步云端进度");
      setTimeout(() => location.reload(), 350);
    } catch (err) {
      errEl.textContent = err.message || "登录失败，请检查账号密码";
      btn.disabled = false;
      btn.textContent = "登录并同步";
    }
  };
}

function ensureTracker() {
  if (document.querySelector('script[src*="monitor.xiaohaixiong.com/t.js"]')) return;
  const s = document.createElement("script");
  s.defer = true;
  s.src = "https://monitor.xiaohaixiong.com/t.js";
  s.setAttribute("data-site", "listening");
  document.head.appendChild(s);
}

function isPageBusyOrDirty() {
  if (window.__alActiveRecording) return true;
  try {
    const tas = document.querySelectorAll("textarea");
    for (const ta of tas) {
      if (ta && String(ta.value || "").trim().length > 0) return true;
    }
  } catch {}
  return false;
}

function checkVersion() {
  const url = resolveRoot("shared/config.js");
  fetch(url, { cache: "no-store" })
    .then((r) => (r.ok ? r.text() : ""))
    .then((text) => {
      const m = text.match(/SITE_VERSION\s*=\s*"([^"]+)"/);
      if (m && m[1] !== SITE_VERSION) {
        const key = "al_reloaded_" + m[1];
        if (!sessionStorage.getItem(key)) {
          sessionStorage.setItem(key, "1");
          // 严禁在录音中、有未提交输入、或用户已停留在页面交互超过 3.5 秒后强行刷新丢数据！
          if (isPageBusyOrDirty() || (typeof performance !== "undefined" && performance.now() > 3500)) {
            showToast("✨ 系统已更新，完成当前练习后下拉刷新即可升级", 4200);
          } else {
            location.reload();
          }
        }
      }
    })
    .catch(() => {});
}

function ensureIosAppMeta() {
  if (!document.querySelector('link[rel="apple-touch-icon"]')) {
    const l = document.createElement("link");
    l.rel = "apple-touch-icon";
    l.sizes = "180x180";
    l.href = resolveRoot("icons/apple-touch-icon.png");
    document.head.appendChild(l);
  }
  if (!document.querySelector('meta[name="apple-mobile-web-app-title"]')) {
    const m = document.createElement("meta");
    m.name = "apple-mobile-web-app-title";
    m.content = "XHX Learn";
    document.head.appendChild(m);
  }
}

function registerPwa() {
  ensureIosAppMeta();
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "127.0.0.1" || location.hostname === "localhost")) {
    navigator.serviceWorker.register(resolveRoot("sw.js"), { updateViaCache: "none" })
      .then((reg) => { try { reg.update(); } catch {} })
      .catch(() => {});
  }
}

// iPhone / PWA 原生手感下拉刷新（standalone 模式无 Safari 地址栏时尤为好用）
function mountPullToRefresh() {
  if (!("ontouchstart" in window)) return;
  const bar = document.createElement("div");
  bar.className = "al-ptr-bar";
  bar.textContent = "↓ 下拉刷新云端数据";
  document.body.appendChild(bar);

  let startY = 0;
  let pulling = false;
  let ready = false;

  window.addEventListener("touchstart", (e) => {
    if (window.__alActiveRecording) return;
    if (window.scrollY > 4) return;
    if (e.target && e.target.closest && e.target.closest("textarea, input, select, .al-modal-backdrop")) return;
    if (e.touches.length !== 1) return;
    startY = e.touches[0].clientY;
    pulling = true;
    ready = false;
  }, { passive: true });

  window.addEventListener("touchmove", (e) => {
    if (!pulling || window.__alActiveRecording) return;
    const dy = e.touches[0].clientY - startY;
    if (dy <= 10 || window.scrollY > 4) {
      bar.classList.remove("visible");
      bar.style.transform = "translate(-50%, -100%)";
      ready = false;
      return;
    }
    const capped = Math.min(82, dy * 0.65);
    bar.classList.add("visible");
    bar.style.transform = `translate(-50%, ${Math.round(capped - 22)}px)`;
    ready = dy >= 72;
    bar.textContent = ready ? "↑ 松手立即刷新最新数据" : "↓ 下拉刷新云端数据";
  }, { passive: true });

  window.addEventListener("touchend", () => {
    if (!pulling) return;
    pulling = false;
    if (ready) {
      bar.textContent = "🔄 正在同步最新版本与云端数据…";
      setTimeout(async () => {
        try {
          if ("serviceWorker" in navigator) {
            const reg = await navigator.serviceWorker.getRegistration();
            if (reg) await reg.update();
          }
        } catch {}
        location.reload();
      }, 180);
    } else {
      bar.classList.remove("visible");
      bar.style.transform = "translate(-50%, -100%)";
    }
    ready = false;
  }, { passive: true });
}

export function mountShell({ active = "today", subtitle = "" } = {}) {
  const mobilePrimaryItems = [
    { key: "today", icon: "🎯", label: "今日", href: resolveRoot("") },
    { key: "listening", icon: "🎧", label: "听力", href: resolveRoot("listening/index.html") },
    { key: "diary", icon: "📝", label: "日记", href: resolveRoot("diary/index.html") },
    { key: "speaking", icon: "🎙️", label: "口语", href: resolveRoot("speaking/index.html") }
  ];

  const mobileMoreItems = [
    { key: "reading", icon: "📖", label: "精读解剖", short: "阅读", desc: "长难句染色 · 雅思同义替换", href: resolveRoot("reading/reading.html") },
    { key: "grammar", icon: "📘", label: "蓝皮书语法", short: "语法", desc: "U1–43 旧债 · U44–120 推进", href: resolveRoot("grammar/index.html") },
    { key: "review", icon: "🧠", label: "错词清仓", short: "错词", desc: "跨模块 SRS 听音复习", href: resolveRoot("review/index.html") },
    { key: "stats", icon: "📊", label: "铁面战报", short: "战报", desc: "周执行矩阵 · AI 铁面周报", href: resolveRoot("english/index.html") }
  ];

  const activeMoreItem = mobileMoreItems.find((it) => it.key === active) || null;

  const desktopAllItems = [
    { key: "today", label: "今日", href: resolveRoot("") },
    { key: "listening", label: "听力", href: resolveRoot("listening/index.html") },
    { key: "diary", label: "日记", href: resolveRoot("diary/index.html") },
    { key: "speaking", label: "口语", href: resolveRoot("speaking/index.html") },
    { key: "reading", label: "阅读", href: resolveRoot("reading/reading.html") },
    { key: "grammar", label: "语法", href: resolveRoot("grammar/index.html") },
    { key: "review", label: "错词", href: resolveRoot("review/index.html") },
    { key: "stats", label: "战报", href: resolveRoot("english/index.html") }
  ];

  const topbar = document.createElement("header");
  topbar.className = "al-topbar";
  topbar.innerHTML = `
    <div class="al-topbar-inner">
      <a class="al-brand" href="${resolveRoot("")}" title="返回今日铁面主控台">
        <span class="al-brand-dot">✦</span>
        <span class="al-brand-text">XHX Learn${subtitle ? `<span class="al-brand-sub"> · ${esc(subtitle)}</span>` : ""}</span>
      </a>
      <nav class="al-desktop-nav" aria-label="桌面主导航">
        ${desktopAllItems
          .map((it) => `<a class="al-top-link${active === it.key ? " active" : ""}" href="${it.href}">${it.label}</a>`)
          .join("")}
      </nav>
      <div class="al-top-right">
        <button class="al-focus-pill" id="alFocusTrigger" type="button" title="一键开启反分心专注舱">🎯<span class="al-focus-txt">专注</span></button>
        <button class="al-auth-pill" id="alAuthPill" type="button">🔒 登录</button>
      </div>
    </div>`;
  document.body.prepend(topbar);

  const bottom = document.createElement("nav");
  bottom.className = "al-bottom-nav";
  bottom.setAttribute("aria-label", "移动端主导航");
  bottom.innerHTML = `
    <div class="al-bottom-nav-inner">
      ${mobilePrimaryItems
        .map(
          (it) => `<a class="al-tab${active === it.key ? " active" : ""}" href="${it.href}">
            <span class="ico" aria-hidden="true">${it.icon}</span>
            <span>${it.label}</span>
          </a>`
        )
        .join("")}
      <button type="button" class="al-tab${activeMoreItem ? " active" : ""}" id="alMoreTab" aria-expanded="false" aria-controls="alMoreSheet">
        <span class="ico" aria-hidden="true">${activeMoreItem ? activeMoreItem.icon : "📚"}</span>
        <span>${activeMoreItem ? `${activeMoreItem.short}▾` : "更多"}</span>
      </button>
    </div>`;
  document.body.appendChild(bottom);

  function closeMoreSheet() {
    const bd = document.getElementById("alMoreBackdrop");
    if (bd) bd.remove();
    const tab = document.getElementById("alMoreTab");
    if (tab) tab.setAttribute("aria-expanded", "false");
  }

  function toggleMoreSheet() {
    if (document.getElementById("alMoreBackdrop")) {
      closeMoreSheet();
      return;
    }
    const bd = document.createElement("div");
    bd.id = "alMoreBackdrop";
    bd.className = "al-more-backdrop";
    bd.innerHTML = `
      <div class="al-more-sheet" id="alMoreSheet" role="dialog" aria-label="专项工具与战报">
        <div class="al-more-head">
          <span>📚 专项训练与铁面战报</span>
          <button type="button" class="btn sm secondary" id="alMoreClose">关闭</button>
        </div>
        <div class="al-more-grid">
          ${mobileMoreItems
            .map(
              (it) => `<a class="al-more-card${active === it.key ? " active" : ""}" href="${it.href}">
                <span class="ico" aria-hidden="true">${it.icon}</span>
                <div>
                  <b>${it.label}</b>
                  <span>${it.desc}</span>
                </div>
              </a>`
            )
            .join("")}
        </div>
      </div>`;
    document.body.appendChild(bd);
    document.getElementById("alMoreTab")?.setAttribute("aria-expanded", "true");
    bd.querySelector("#alMoreClose").onclick = closeMoreSheet;
    bd.onclick = (e) => { if (e.target === bd) closeMoreSheet(); };
  }

  document.getElementById("alMoreTab").onclick = toggleMoreSheet;

  renderAuthPill();
  onAuthChange(renderAuthPill);
  document.getElementById("alAuthPill").onclick = () => { closeMoreSheet(); openAuthModal(); };
  document.getElementById("alFocusTrigger").onclick = () => { closeMoreSheet(); openFocusModal(); };

  // 全站跨页主动提醒角标：与首页「今日还差 N 项未闭环」严格 1:1 一致（不再私自 +1 导致跳号！）
  function paintPendingBadge(summary) {
    const info = summary || loadTodayPendingSummary();
    const cnt = info ? Math.max(0, Number(info.count) || 0) : 0;
    const mobToday = bottom.querySelector('a.al-tab[href]');
    const deskToday = topbar.querySelector('.al-desktop-nav a.al-top-link');
    [mobToday, deskToday].forEach((el, idx) => {
      if (!el) return;
      let b = el.querySelector(".al-pending-badge");
      if (cnt > 0) {
        if (!b) {
          b = document.createElement("span");
          b.className = idx === 0 ? "al-pending-badge mob" : "al-pending-badge desk";
          el.appendChild(b);
        }
        b.textContent = String(Math.min(9, cnt));
        b.title = info?.labels?.length ? `今日未闭环：${info.labels.join(" · ")}` : "今日还有待办未收口";
      } else if (b) {
        b.remove();
      }
    });
  }
  paintPendingBadge();
  window.addEventListener("ailearn:pending-updated", (e) => paintPendingBadge(e.detail));
  window.addEventListener("storage", (e) => {
    if (e.key === "ailearn_v4_pending_v1") paintPendingBadge();
  });

  let prompted = false;
  window.addEventListener("ailearn:auth-required", () => {
    if (prompted || isSignedIn()) return;
    prompted = true;
    openAuthModal("当前数据库已开启安全保护（RLS），请先登录你的个人账号。");
  });

  ensureTracker();
  checkVersion();
  registerPwa();
  mountFocusPodBar();
  mountPullToRefresh();
  window.addEventListener("ailearn:focus-auto-settled", () => {
    showToast("✅ 打卡完成，专注舱已自动收工！", 3200);
  });
  window.addEventListener("ailearn:toast", (e) => {
    if (e?.detail) showToast(String(e.detail), 3200);
  });

  // 轻量记录高信号页面进入（仅登录且每页每次打开记 1 次，用于周报分析早晚开练时段习惯）
  trackStudyEvent("page_view", { page: active });

  flushOfflineRecs().then((n) => {
    if (n > 0) showToast(`☁️ 已自动补传 ${n} 条离线跟读录音`);
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) flushOfflineRecs();
  });
}
