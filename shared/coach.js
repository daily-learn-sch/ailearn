// AI Learn v3.5.1 前端 AI 教练客户端（全局可切换引擎：默认 Gemini Neon XHIGH / OpenAI Astra 6.3 / OpenRouter Fable 5.2 / Workers AI）
import { getApiBase } from "./config.js";
import { getAccessToken, isSignedIn } from "./auth.js";
import { speakEnglish, pauseAllPageAudio } from "./audio-guard.js";

const PROVIDER_LS_KEY = "ailearn_ai_provider_v1";
const DEPTH_LS_KEY = "ailearn_ai_depth_v1";
const ttsCache = new Map();
let activeCoachAudio = null;
let activeTtsKey = "";
let activeTtsOnState = null;
let activeTtsPlaying = false;
let fallbackIdleTimer = null;
// 极短静音 WAV，用于在 iPhone Safari 点击瞬间同步解锁 Audio 播放权限（防止 await fetch 后被自动播放策略拦截）
const SILENT_WAV_URI = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

export function stopCoachTts() {
  clearTimeout(fallbackIdleTimer);
  fallbackIdleTimer = null;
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

export function mountEngineSelect(container, { onChange, compact = false } = {}) {
  if (!container) return null;
  const wrap = document.createElement("span");
  wrap.className = `ai-engine-wrap${compact ? " compact" : ""}`;

  const sel = document.createElement("select");
  sel.className = `ai-engine-select${compact ? " compact" : ""}`;
  sel.setAttribute("aria-label", "选择 AI 引擎");
  sel.innerHTML = AI_ENGINES.map((e) => `<option value="${e.id}">${e.label}</option>`).join("");
  sel.value = getPreferredProvider();

  const depthSel = document.createElement("select");
  depthSel.className = `ai-engine-select ai-depth-select${compact ? " compact" : ""}`;
  depthSel.setAttribute("aria-label", "选择思考深度");
  depthSel.innerHTML = AI_DEPTHS.map((d) => `<option value="${d.id}">${d.label}</option>`).join("");
  depthSel.value = getPreferredDepth();

  sel.onchange = () => {
    const v = setPreferredProvider(sel.value);
    onChange?.(v, getPreferredDepth(), "provider");
  };
  depthSel.onchange = () => {
    const d = setPreferredDepth(depthSel.value);
    onChange?.(getPreferredProvider(), d, "depth");
  };

  window.addEventListener("ailearn:provider-changed", (ev) => {
    const v = ev?.detail || getPreferredProvider();
    if (sel.value !== v) sel.value = v;
  });
  window.addEventListener("ailearn:depth-changed", (ev) => {
    const d = ev?.detail || getPreferredDepth();
    if (depthSel.value !== d) depthSel.value = d;
  });

  wrap.appendChild(sel);
  wrap.appendChild(depthSel);
  container.innerHTML = "";
  container.appendChild(wrap);
  return sel;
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

export function formatModelBadge(provider, model, latencyMs = 0) {
  if (!provider && !model) return "";
  const m = String(model || "").split("/").pop();
  const pMap = {
    gemini: "Gemini",
    openai: "OpenAI",
    openrouter: "OpenRouter",
    workersAi: "Workers AI"
  };
  const pName = pMap[provider] || provider || "AI";
  const base = m ? `${pName} · ${m}` : pName;
  return latencyMs > 0 ? `${base} · ${(latencyMs / 1000).toFixed(1)}s` : base;
}

export async function prefetchCoachTts(text, { mode = "auto", voice = "Kore" } = {}) {
  const clean = String(text || "").trim();
  if (!clean || !isSignedIn() || !getApiBase()) return null;
  const key = `${mode}|${clean.slice(0, 420)}`;
  if (ttsCache.has(key)) return ttsCache.get(key);
  try {
    const token = await getAccessToken();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 28000);
    const resp = await fetch(`${getApiBase()}/api/tts`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ text: clean.slice(0, 1750), mode, voice }),
      signal: ctrl.signal
    });
    clearTimeout(timer);
    if (resp.ok) {
      const blob = await resp.blob();
      if (blob.size > 1000) {
        const url = URL.createObjectURL(blob);
        ttsCache.set(key, url);
        return url;
      }
    }
  } catch {}
  return null;
}

export async function playCoachTts(text, { rate = 1.0, mode = "auto", voice = "Kore", onState, onFallback } = {}) {
  const clean = String(text || "").trim();
  if (!clean) return false;
  const key = `${mode}|${clean.slice(0, 420)}`;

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
  if (!url && signed && getApiBase()) {
    activeTtsPlaying = true;
    onState?.("loading");
    url = await prefetchCoachTts(clean, { mode, voice });
    // 若加载期间用户点停或切走了，立刻中止
    if (activeTtsKey !== key) return false;
  }

  if (url) {
    try {
      player.pause();
      player.src = url;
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
      return true;
    } catch {
      if (activeTtsKey === key) stopCoachTts();
    }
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
