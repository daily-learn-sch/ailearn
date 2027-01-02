// AI Learn v3.5.1 前端 AI 教练客户端（全局可切换引擎：默认 Gemini Neon XHIGH / OpenAI Astra 6.3 / OpenRouter Fable 5.2 / Workers AI）
import { getApiBase, resolveRoot } from "./config.js";
import { getAccessToken, isSignedIn } from "./auth.js";
import { speakEnglish, pauseAllPageAudio } from "./audio-guard.js";

const PROVIDER_LS_KEY = "ailearn_ai_provider_v1";
const DEPTH_LS_KEY = "ailearn_ai_depth_v1";
const AI_CACHE_LS_KEY = "ailearn_ai_cache_v1";
const AI_CACHE_MAX_ITEMS = 90;
const AI_CACHE_MAX_BYTES = 450000;
const ttsCache = new Map();
const inFlightTts = new Map();
let lastTtsErr = null;
let activeCoachAudio = null;
let activeTtsKey = "";
let activeTtsOnState = null;
let activeTtsPlaying = false;
let fallbackIdleTimer = null;
let playbackWatchdogTimer = null;
const IS_IOS = typeof navigator !== "undefined" && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
// 极短静音 WAV，用于在 iPhone Safari 点击瞬间同步解锁 Audio 播放权限（防止 await fetch 后被自动播放策略拦截）
const SILENT_WAV_URI = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

export function stopCoachTts() {
  clearTimeout(fallbackIdleTimer);
  fallbackIdleTimer = null;
  clearTimeout(playbackWatchdogTimer);
  playbackWatchdogTimer = null;
  if (activeCoachAudio) {
    try {
      activeCoachAudio.onended = null;
      activeCoachAudio.onerror = null;
      activeCoachAudio.pause();
    } catch {}
  }
  try {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  } catch {}
  const prevCb = activeTtsOnState;
  activeTtsKey = "";
  activeTtsOnState = null;
  activeTtsPlaying = false;
  if (prevCb) {
    try { prevCb("idle"); } catch {}
  }
}

function acquireUnlockedAudio() {
  if (!activeCoachAudio) {
    activeCoachAudio = new Audio();
    activeCoachAudio.setAttribute("playsinline", "");
    activeCoachAudio.playsInline = true;
  }
  try {
    activeCoachAudio.pause();
    activeCoachAudio.src = SILENT_WAV_URI;
    const p = activeCoachAudio.play();
    if (p && typeof p.catch === "function") p.catch(() => {});
  } catch {}
  return activeCoachAudio;
}

export const AI_ENGINES = [
  { id: "gemini", label: "✨ Gemini Neon" },
  { id: "openai", label: "🧠 OpenAI Astra" },
  { id: "openrouter", label: "🎭 OpenRouter" },
  { id: "workersAi", label: "⚡ Workers AI(免)" }
];

export const AI_DEPTHS = [
  { id: "light", label: "⚡ 轻度·快省" },
  { id: "medium", label: "⚖️ 中度·均衡" },
  { id: "deep", label: "🧠 深度·严审" }
];

export function getPreferredProvider() {
  try {
    const v = localStorage.getItem(PROVIDER_LS_KEY);
    if (v && AI_ENGINES.some((e) => e.id === v)) return v;
  } catch {}
  return "gemini";
}

export function setPreferredProvider(id) {
  const valid = AI_ENGINES.some((e) => e.id === id) ? id : "gemini";
  try {
    localStorage.setItem(PROVIDER_LS_KEY, valid);
  } catch {}
  window.dispatchEvent(new CustomEvent("ailearn:provider-changed", { detail: valid }));
  return valid;
}

export function getPreferredDepth() {
  try {
    const v = localStorage.getItem(DEPTH_LS_KEY);
    if (v && AI_DEPTHS.some((d) => d.id === v)) return v;
  } catch {}
  return "medium";
}

export function setPreferredDepth(id) {
  const valid = AI_DEPTHS.some((d) => d.id === id) ? id : "medium";
  try {
    localStorage.setItem(DEPTH_LS_KEY, valid);
  } catch {}
  window.dispatchEvent(new CustomEvent("ailearn:depth-changed", { detail: valid }));
  return valid;
}

export function formatAiSelection(provider = getPreferredProvider(), depth = getPreferredDepth()) {
  const p = AI_ENGINES.find((e) => e.id === provider)?.label || provider;
  const d = AI_DEPTHS.find((x) => x.id === depth)?.label || depth;
  return `${p} · ${d}`;
}

function shortAiPillText(provider = getPreferredProvider(), depth = getPreferredDepth()) {
  const pShort = { gemini: "Gemini", openai: "Astra", openrouter: "OpenRouter", workersAi: "免费兜底" }[provider] || provider;
  const dShort = { light: "轻度", medium: "中度", deep: "深度" }[depth] || depth;
  return `⚙️ ${pShort} · ${dShort} ▾`;
}

export function openEnginePopover(onChange) {
  const old = document.getElementById("alEnginePopover");
  if (old) old.remove();
  const bd = document.createElement("div");
  bd.id = "alEnginePopover";
  bd.className = "al-modal-backdrop";

  const draw = () => {
    const curP = getPreferredProvider();
    const curD = getPreferredDepth();
    bd.innerHTML = `
      <div class="al-modal" style="max-width:380px">
        <div class="card-head" style="margin-bottom:10px">
          <h3 style="margin:0;font-size:.98rem">⚙️ 切换 AI 引擎与深度</h3>
          <button type="button" class="btn sm secondary" id="alEngClose">关闭</button>
        </div>
        <div style="font-size:.78rem;font-weight:700;color:var(--muted);margin-bottom:6px">底层模型（全局同步）</div>
        <div class="ai-popover-grid cols-2" style="margin-bottom:12px">
          ${AI_ENGINES.map((e) => `
            <button type="button" class="ai-pop-opt${curP === e.id ? " active" : ""}" data-pick-eng="${e.id}">${e.label}</button>
          `).join("")}
        </div>
        <div style="font-size:.78rem;font-weight:700;color:var(--muted);margin-bottom:6px">思考深度</div>
        <div class="ai-popover-grid cols-3" style="margin-bottom:10px">
          ${AI_DEPTHS.map((d) => `
            <button type="button" class="ai-pop-opt depth${curD === d.id ? " active" : ""}" data-pick-depth="${d.id}">${d.label}</button>
          `).join("")}
        </div>
        <div class="muted" style="font-size:.75rem;line-height:1.5">平时收成 1 枚轻胶囊不抢视线，遇到某家慢或想严审时随时 1 秒切换。</div>
      </div>`;
    bd.querySelector("#alEngClose").onclick = () => bd.remove();
    bd.querySelectorAll("[data-pick-eng]").forEach((b) => {
      b.onclick = () => {
        const v = setPreferredProvider(b.dataset.pickEng);
        onChange?.(v, getPreferredDepth(), "provider");
        draw();
      };
    });
    bd.querySelectorAll("[data-pick-depth]").forEach((b) => {
      b.onclick = () => {
        const d = setPreferredDepth(b.dataset.pickDepth);
        onChange?.(getPreferredProvider(), d, "depth");
        draw();
      };
    });
  };
  bd.onclick = (e) => {
    e.stopPropagation();
    if (e.target === bd) bd.remove();
  };
  draw();
  document.body.appendChild(bd);
}

export function mountEngineSelect(container, { onChange, compact = false } = {}) {
  if (!container) return null;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `ai-engine-pill${compact ? " compact" : ""}`;
  btn.setAttribute("aria-label", "切换 AI 引擎与深度");
  btn.title = "点击切换 AI 引擎与思考深度";
  const syncLabel = () => {
    btn.textContent = shortAiPillText();
  };
  syncLabel();
  btn.onclick = () => openEnginePopover(onChange);

  window.addEventListener("ailearn:provider-changed", syncLabel);
  window.addEventListener("ailearn:depth-changed", syncLabel);

  container.innerHTML = "";
  container.appendChild(btn);
  return btn;
}

async function probeApiGatewayReachable(apiBase) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 3500);
  try {
    const r = await fetch(`${apiBase}/api/health`, { method: "GET", cache: "no-store", signal: ctrl.signal });
    return r.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(t);
  }
}

export async function callCoachApi(path, body = {}, { timeoutMs = 80000 } = {}) {
  const apiBase = getApiBase();
  if (!apiBase) throw new Error("Worker API 未配置");
  if (!isSignedIn()) {
    window.dispatchEvent(new CustomEvent("ailearn:auth-required"));
    throw new Error("请先登录你的个人账号再使用 AI 教练");
  }
  const token = await getAccessToken();
  const depth = body?.depth || getPreferredDepth();
  let autoSyncEudic = true;
  try { autoSyncEudic = localStorage.getItem("ailearn_eudic_autosync_v1") !== "0"; } catch {}
  const payload = { provider: getPreferredProvider(), depth, sync_eudic: autoSyncEudic, ...(body || {}) };
  const effectiveTimeout = depth === "deep" ? Math.max(timeoutMs, 95000) : timeoutMs;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), effectiveTimeout);
  try {
    const resp = await fetch(`${apiBase}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload),
      signal: ctrl.signal
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.status === 401) {
      window.dispatchEvent(new CustomEvent("ailearn:auth-required"));
      throw new Error("登录会话已过期，请重新登录");
    }
    if (resp.status === 429 || data.budgetExceeded) {
      throw new Error(data.error || "⛔ 今日 AI 费用已达上限，请切换免费 Workers AI 或在战报页调高日上限");
    }
    if (!resp.ok || data.ok === false) {
      throw new Error(data.error || `AI 请求失败 (HTTP ${resp.status})`);
    }
    return data;
  } catch (e) {
    const isAbort = e && e.name === "AbortError";
    const isNet = e instanceof TypeError;
    if (isAbort || isNet) {
      const reachable = await probeApiGatewayReachable(apiBase);
      if (!reachable) {
        throw new Error("🌐 连不上 AI 网关（ailearn-api.xiaohaixiong.com），请检查当前网络连通性后重试");
      }
      throw new Error("⏱️ AI 模型响应超时（本次已记入费用账本），请重试或切换免费 Workers AI");
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchAiBilling(monthYm = "") {
  const apiBase = getApiBase();
  if (!apiBase || !isSignedIn()) return null;
  const token = await getAccessToken();
  const qs = monthYm ? `?month=${encodeURIComponent(monthYm)}` : "";
  const resp = await fetch(`${apiBase}/api/ai/usage${qs}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store"
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data.ok === false) throw new Error(data.error || `HTTP ${resp.status}`);
  return data;
}

export async function updateAiBudget(patch = {}) {
  const apiBase = getApiBase();
  if (!apiBase || !isSignedIn()) throw new Error("请先登录");
  const token = await getAccessToken();
  const resp = await fetch(`${apiBase}/api/ai/budget`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(patch)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data.ok === false) throw new Error(data.error || `HTTP ${resp.status}`);
  return data;
}

export function formatModelBadge(provider, model, latencyMs = 0, fromCache = false) {
  if (!provider && !model) return fromCache ? "⚡ 已缓存 · 0费用" : "";
  const m = String(model || "").split("/").pop();
  const pMap = {
    gemini: "Gemini",
    openai: "OpenAI",
    openrouter: "OpenRouter",
    workersAi: "Workers AI"
  };
  const pName = pMap[provider] || provider || "AI";
  const base = m ? `${pName} · ${m}` : pName;
  if (fromCache) return `⚡ 已缓存 · ${base} · 0费用`;
  return latencyMs > 0 ? `${base} · ${(latencyMs / 1000).toFixed(1)}s` : base;
}

// ---------- v5.2 全站统一 AI 解析缓存层（LRU + 容量护栏 + TTL + 手动强制刷新） ----------
function hashCacheString(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const s = String(str || "");
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + (i & 255);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(36)}_${h2.toString(36)}_${s.length.toString(36)}`;
}

export function makeAiCacheKey(scope, ...parts) {
  const norm = parts
    .map((p) => (typeof p === "string" ? p : JSON.stringify(p ?? "")))
    .map((s) => s.trim().replace(/\s+/g, " ").toLowerCase())
    .join("|");
  return `${String(scope || "ai")}:${hashCacheString(norm)}`;
}

function readAiCacheStore() {
  try {
    const obj = JSON.parse(localStorage.getItem(AI_CACHE_LS_KEY) || "{}");
    return obj && typeof obj === "object" ? obj : {};
  } catch {
    return {};
  }
}

function persistAiCacheStore(store) {
  try {
    const now = Date.now();
    // 清理过期条目
    for (const [k, v] of Object.entries(store)) {
      if (!v || !v.at || (v.ttlMs && now - v.at > v.ttlMs)) delete store[k];
    }
    const keysByLru = () =>
      Object.entries(store).sort((a, b) => (a[1]?.lastRead || a[1]?.at || 0) - (b[1]?.lastRead || b[1]?.at || 0));

    let entries = keysByLru();
    while (entries.length > AI_CACHE_MAX_ITEMS) {
      delete store[entries.shift()[0]];
    }
    let raw = JSON.stringify(store);
    while (raw.length > AI_CACHE_MAX_BYTES && entries.length > 1) {
      delete store[entries.shift()[0]];
      raw = JSON.stringify(store);
    }
    try {
      localStorage.setItem(AI_CACHE_LS_KEY, raw);
    } catch {
      // Safari 极端配额压力下淘汰最旧一半再写
      const half = Math.max(1, Math.floor(entries.length / 2));
      for (let i = 0; i < half; i++) delete store[entries[i][0]];
      try { localStorage.setItem(AI_CACHE_LS_KEY, JSON.stringify(store)); } catch {}
    }
  } catch {}
}

export function peekCoachCache(cacheKey, { ttlMs = 30 * 86400 * 1000 } = {}) {
  if (!cacheKey) return null;
  const store = readAiCacheStore();
  const entry = store[cacheKey];
  if (!entry || !entry.data || !entry.at) return null;
  const effectiveTtl = ttlMs || entry.ttlMs || 30 * 86400 * 1000;
  if (Date.now() - entry.at > effectiveTtl) {
    delete store[cacheKey];
    persistAiCacheStore(store);
    return null;
  }
  entry.lastRead = Date.now();
  persistAiCacheStore(store);
  return { ...entry.data, _fromCache: true, _cachedAt: entry.at };
}

export function writeCoachCache(cacheKey, data, { ttlMs = 30 * 86400 * 1000 } = {}) {
  if (!cacheKey || !data) return;
  const store = readAiCacheStore();
  const clean = { ...data };
  delete clean._fromCache;
  delete clean._cachedAt;
  store[cacheKey] = {
    at: Date.now(),
    lastRead: Date.now(),
    ttlMs,
    data: clean
  };
  persistAiCacheStore(store);
}

export function clearCoachCache(cacheKey = "") {
  if (!cacheKey) {
    try { localStorage.removeItem(AI_CACHE_LS_KEY); } catch {}
    return;
  }
  const store = readAiCacheStore();
  if (store[cacheKey]) {
    delete store[cacheKey];
    persistAiCacheStore(store);
  }
}

export async function callCoachApiCached(
  path,
  body = {},
  { cacheKey = "", ttlMs = 30 * 86400 * 1000, forceRefresh = false, timeoutMs = 80000 } = {}
) {
  if (!forceRefresh && cacheKey) {
    const hit = peekCoachCache(cacheKey, { ttlMs });
    if (hit) return hit;
  }
  const fresh = await callCoachApi(path, body, { timeoutMs });
  if (cacheKey && fresh && fresh.ok !== false) {
    writeCoachCache(cacheKey, fresh, { ttlMs });
  }
  return { ...fresh, _fromCache: false, _cachedAt: Date.now() };
}

// 统一加载中 / 失败卡片模板：无论卡慢切引擎还是超时失败，卡片内永远保留「🔄 重刷/重试」按钮
function escMini(s) {
  return String(s ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
}

export function renderAiPendingBox(message, retryId, retryLabel = "🔄 切引擎重刷") {
  return `<div class="ai-panel muted" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
    <span>${escMini(message)}</span>
    <button type="button" class="btn sm ghost" id="${escMini(retryId)}" style="min-height:28px;padding:2px 9px;font-size:.76rem;flex:none">${escMini(retryLabel)}</button>
  </div>`;
}

export function isBudgetLimitMessage(msg) {
  return /上限|熔断|budget|429/i.test(String(msg || ""));
}

export function renderAiErrorBox(message, retryId, retryLabel = "🔄 立即重试") {
  const isCap = isBudgetLimitMessage(message);
  const capBtn = isCap
    ? `<a class="btn sm amber" href="${escMini(resolveRoot("english/index.html#ai-billing"))}" style="min-height:28px;padding:2px 9px;font-size:.76rem;flex:none">💰 调高日上限 →</a>`
    : "";
  const capNote = isCap
    ? `<div style="width:100%;font-size:.75rem;color:#991b1b;opacity:.92;margin-top:2px">💡 这是本系统内置的每日钱包保护线（非模型官网限额），点右侧「💰 调高日上限」即可随时修改，或切上方引擎为「⚡ Workers AI(免)」。</div>`
    : "";
  return `<div class="ai-panel" style="border-color:#fca5a5;background:#fef2f2;color:#b91c1c;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
    <span style="flex:1;min-width:180px">⚠️ ${escMini(message || "AI 请求失败，请重试或切换引擎")}</span>
    <div style="display:flex;gap:6px;flex-wrap:wrap;flex:none">
      ${capBtn}
      <button type="button" class="btn sm secondary" id="${escMini(retryId)}" style="min-height:28px;padding:2px 9px;font-size:.76rem;flex:none">${escMini(retryLabel)}</button>
    </div>
    ${capNote}
  </div>`;
}

export async function prefetchCoachTts(text, { mode = "fast", voice = "Kore" } = {}) {
  const clean = String(text || "").trim();
  if (!clean || !isSignedIn() || !getApiBase()) return null;
  const key = clean.slice(0, 420);
  if (ttsCache.has(key)) return ttsCache.get(key);
  if (inFlightTts.has(key)) return inFlightTts.get(key);

  const p = (async () => {
    lastTtsErr = null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 22000);
    try {
      const token = await getAccessToken();
      if (!token) {
        lastTtsErr = { status: 401, reason: "登录已过期，请重新登录" };
        return null;
      }
      const resp = await fetch(`${getApiBase()}/api/tts`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ text: clean.slice(0, 1750), mode: "fast", voice }),
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (resp.status === 401) {
        lastTtsErr = { status: 401, reason: "登录已过期，请重新登录" };
        window.dispatchEvent(new CustomEvent("ailearn:auth-required"));
        return null;
      }
      if (!resp.ok) {
        const errObj = await resp.json().catch(() => null);
        lastTtsErr = { status: resp.status, reason: errObj?.error || `语音服务返回 HTTP ${resp.status}` };
        return null;
      }
      const blob = await resp.blob();
      if (blob.size > 1000) {
        const url = URL.createObjectURL(blob);
        ttsCache.set(key, url);
        return url;
      }
      lastTtsErr = { status: 502, reason: "音频体积异常为空" };
      return null;
    } catch (e) {
      clearTimeout(timer);
      lastTtsErr = { status: 0, reason: e?.name === "AbortError" ? "网络响应超过 22 秒" : (e?.message || "网络连接失败") };
      return null;
    } finally {
      inFlightTts.delete(key);
    }
  })();

  inFlightTts.set(key, p);
  return p;
}

export async function playCoachTts(text, { rate = 1.0, mode = "fast", voice = "Kore", onState, onFallback } = {}) {
  const clean = String(text || "").trim();
  if (!clean) return false;
  const key = clean.slice(0, 420);

  // 播放中再次点击同一条音频：立刻停止并恢复按钮状态（全站统一可暂停！）
  if (activeTtsPlaying && activeTtsKey === key) {
    stopCoachTts();
    return false;
  }

  // 切换播另一条音频前，先干净归位上一条按钮
  if (activeTtsPlaying || activeTtsOnState) {
    stopCoachTts();
  }
  pauseAllPageAudio(activeCoachAudio);

  // 关键：必须在进入任何 await 之前同步在用户点击手势内解锁 Audio，解决 iPhone Safari 异步播放静默问题
  const player = acquireUnlockedAudio();
  activeTtsKey = key;
  activeTtsOnState = onState || null;

  let url = ttsCache.get(key);
  const signed = isSignedIn();
  let didAwait = false;
  if (!url && signed && getApiBase()) {
    didAwait = true;
    activeTtsPlaying = true;
    onState?.("loading");
    url = await prefetchCoachTts(clean, { mode: "fast", voice });
    // 若加载期间用户点停或切走了，立刻中止
    if (activeTtsKey !== key) return false;
  }

  if (url) {
    try {
      player.pause();
      player.src = url;
      player.defaultPlaybackRate = rate;
      player.playbackRate = rate;
      player.currentTime = 0;
      activeTtsPlaying = true;
      onState?.("playing");
      player.onended = () => {
        if (activeTtsKey === key) stopCoachTts();
      };
      player.onerror = () => {
        if (activeTtsKey === key) stopCoachTts();
      };
      await player.play();
      // iOS 看门狗：若 2.5s 后播放进度仍停在 0，说明 Safari 解码卡住/未出声，立刻恢复按钮（音频已缓存，再轻点 1 下秒播）
      clearTimeout(playbackWatchdogTimer);
      playbackWatchdogTimer = setTimeout(() => {
        if (activeTtsKey === key && activeTtsPlaying && player.currentTime < 0.05) {
          stopCoachTts();
          try { window.dispatchEvent(new CustomEvent("ailearn:toast", { detail: "✅ 音频已就绪，请再轻点 1 下播放" })); } catch {}
        }
      }, 2600);
      return true;
    } catch {
      if (activeTtsKey === key) {
        stopCoachTts();
        if (IS_IOS) {
          // url 已保存在 ttsCache 中，再轻点 1 下即 0ms 同步手势内秒出声！
          try { window.dispatchEvent(new CustomEvent("ailearn:toast", { detail: "✅ 真人音频已就绪，请再点 1 下立刻播放" })); } catch {}
          return false;
        }
      }
    }
  }

  // iOS Safari 经过异步 await 后调用 speechSynthesis 会被系统静默丢弃——绝不假装「⏹ 停止」静音卡 18 秒，并如实展示真实原因！
  if (IS_IOS && didAwait) {
    stopCoachTts();
    onFallback?.("ios_failed");
    const msg = lastTtsErr?.status === 401
      ? "🔒 登录会话已过期，请重新登录后再播"
      : (lastTtsErr?.reason ? `⚠️ ${lastTtsErr.reason}，请再点一次重试` : "⚠️ 语音合成失败，请再点一次重试");
    try { window.dispatchEvent(new CustomEvent("ailearn:toast", { detail: msg })); } catch {}
    return false;
  }

  onFallback?.(signed ? "offline" : "unauthenticated");
  activeTtsPlaying = true;
  onState?.("playing");
  const ok = speakEnglish(clean, Math.min(1.1, Math.max(0.75, rate * 0.92)));
  const estMs = Math.min(18000, Math.max(1800, clean.length * 75));
  fallbackIdleTimer = setTimeout(() => {
    if (activeTtsKey === key) stopCoachTts();
  }, estMs);
  return ok;
}

// 单词 / 短句 / 例句极速自然人声（走免费极速 Aura-2-en ~0.4s，未登录或断网才静默回退浏览器朗读）
export function speakNatural(text, { rate = 0.95, mode = "fast", onState } = {}) {
  return playCoachTts(text, { rate, mode, onState });
}
