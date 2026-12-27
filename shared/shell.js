// 统一站点外壳：顶栏、移动端底栏、Supabase 单用户登录弹窗、t.js 兜底、版本自检与 PWA 注册
import { SITE_VERSION, resolveRoot, esc, getApiBase } from "./config.js";
import { isSignedIn, getUserEmail, getAccessToken, signInWithPassword, signOut, onAuthChange } from "./auth.js";
import { flushOfflineRecs } from "./audio-guard.js";
import { getPreferredProvider, mountEngineSelect } from "./coach.js";
import { mountFocusPodBar } from "./focus.js";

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
    btn.title = `已登录 ${mail}，点击管理会话`;
  } else {
    btn.className = "al-auth-pill";
    btn.innerHTML = `<span>🔒</span><span>登录</span>`;
    btn.title = "登录个人账号以启用云端安全写入";
  }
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
          <h3>🔐 个人云端会话</h3>
          <button class="btn sm secondary" id="alAuthClose" type="button">关闭</button>
        </div>
        <p class="muted" style="margin:6px 0 12px">当前已登录：<b>${esc(getUserEmail())}</b><br>会话自动续期，所有听写、阅读、跟读和错词进度均通过 RLS 安全同步。</p>
        <div style="border-top:1px solid var(--line);padding-top:12px;margin-bottom:12px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
            <span style="font-size:.84rem;font-weight:700">⚙️ AI 教练引擎与工具箱</span>
            <span id="alModalEngineSlot"></span>
          </div>
          <div class="grid-2">
            <button class="btn sm ghost full" id="alTestProvidersBtn" type="button">🧪 检测 3 家模型</button>
            <button class="btn sm secondary full" id="alTestRemindBtn" type="button">📧 测试保底邮件</button>
          </div>
          <div class="grid-2" style="margin-top:8px">
            <button class="btn sm secondary full" id="alTestMorningBtn" type="button">⚡ 手动补跑今日靶向听写</button>
            <button class="btn sm ghost full" id="alSelfCheckBtn" type="button">🩺 系统与欧路体检</button>
          </div>
          <div id="alToolResult" class="muted" style="margin-top:8px;font-size:.8rem;line-height:1.55;word-break:break-word"></div>
          <div style="margin-top:10px;padding:9px 11px;border-radius:10px;background:var(--surface-soft);font-size:.78rem;color:var(--ink-2);line-height:1.55">
            🔗 <b>欧路 OpenAPI 双向打通</b>：如体检提示未配 Token，在自己 Mac 终端跑 <code>wrangler secret put EUDIC_API_TOKEN</code> 贴入个人授权即可。<br>
            📱 <b>装成 iPhone 桌面 App</b>：Safari 打开本站 → 点 <b>分享</b> → <b>添加到主屏幕</b>，全屏独立运行且自动秒更。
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
      onChange: (p) => showToast(`已切换默认 AI 引擎：${p}`)
    });

    async function callWorkerTool(path, btn, label, bodyObj = null) {
      const out = backdrop.querySelector("#alToolResult");
      btn.disabled = true;
      btn.textContent = "执行中…";
      out.textContent = `正在调用 ${path}，请稍候…`;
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
        out.textContent = `HTTP ${resp.status}: ${JSON.stringify(data)}`;
        if (resp.ok && data.ok) showToast(`✅ ${label}完成`);
      } catch (e) {
        out.textContent = `调用失败：${e.message || e}`;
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
          location.reload();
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
    m.content = "AI Learn";
    document.head.appendChild(m);
  }
}

function registerPwa() {
  ensureIosAppMeta();
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "127.0.0.1" || location.hostname === "localhost")) {
    navigator.serviceWorker.register(resolveRoot("sw.js")).catch(() => {});
  }
}

export function mountShell({ active = "today", subtitle = "" } = {}) {
  const navItems = [
    { key: "today", icon: "🎯", label: "今日", href: resolveRoot("") },
    { key: "listening", icon: "🎧", label: "听力", href: resolveRoot("listening/index.html") },
    { key: "diary", icon: "📝", label: "日记", href: resolveRoot("diary/index.html") },
    { key: "speaking", icon: "🎙️", label: "口语", href: resolveRoot("speaking/index.html") },
    { key: "reading", icon: "📖", label: "阅读", href: resolveRoot("reading/reading.html") }
  ];

  const topbar = document.createElement("header");
  topbar.className = "al-topbar";
  topbar.innerHTML = `
    <div class="al-topbar-inner">
      <a class="al-brand" href="${resolveRoot("")}" title="返回今日铁面主控台">
        <span class="al-brand-dot">✦</span>
        <span>AI Learn${subtitle ? `<span class="al-brand-sub"> · ${esc(subtitle)}</span>` : ""}</span>
      </a>
      <div class="al-top-right">
        <a class="al-top-link hide-xs${active === "today" ? " active" : ""}" href="${resolveRoot("")}">今日</a>
        <a class="al-top-link${active === "review" ? " active" : ""}" href="${resolveRoot("review/index.html")}">错词</a>
        <a class="al-top-link${active === "grammar" ? " active" : ""}" href="${resolveRoot("grammar/index.html")}">语法</a>
        <a class="al-top-link${active === "stats" ? " active" : ""}" href="${resolveRoot("english/index.html")}">战报</a>
        <button class="al-auth-pill" id="alAuthPill" type="button">🔒 登录</button>
      </div>
    </div>`;
  document.body.prepend(topbar);

  const bottom = document.createElement("nav");
  bottom.className = "al-bottom-nav";
  bottom.setAttribute("aria-label", "主导航");
  bottom.innerHTML = `
    <div class="al-bottom-nav-inner">
      ${navItems
        .map(
          (it) => `<a class="al-tab${active === it.key ? " active" : ""}" href="${it.href}">
            <span class="ico" aria-hidden="true">${it.icon}</span>
            <span>${it.label}</span>
          </a>`
        )
        .join("")}
    </div>`;
  document.body.appendChild(bottom);

  renderAuthPill();
  onAuthChange(renderAuthPill);
  document.getElementById("alAuthPill").onclick = () => openAuthModal();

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

  // 切回前台时顺手补传断网暂存的录音
  flushOfflineRecs().then((n) => {
    if (n > 0) showToast(`☁️ 已自动补传 ${n} 条离线跟读录音`);
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) flushOfflineRecs();
  });
}
