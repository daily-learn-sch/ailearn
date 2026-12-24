// AI Learn v3.5.1 前端 AI 教练客户端（全局可切换引擎：默认 Gemini Neon XHIGH / OpenAI Astra 6.3 / OpenRouter Fable 5.2 / Workers AI）
import { getApiBase } from "./config.js";
import { getAccessToken, isSignedIn } from "./auth.js";
import { speakEnglish, pauseAllPageAudio } from "./audio-guard.js";

const PROVIDER_LS_KEY = "ailearn_ai_provider_v1";
const ttsCache = new Map();
let activeCoachAudio = null;
// 极短静音 WAV，用于在 iPhone Safari 点击瞬间同步解锁 Audio 播放权限（防止 await fetch 后被自动播放策略拦截）
const SILENT_WAV_URI = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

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
  { id: "gemini", label: "✨ Gemini Neon (XHIGH · 默认)" },
  { id: "openai", label: "🧠 OpenAI Astra 6.3" },
  { id: "openrouter", label: "🎭 OpenRouter Fable 5.2" },
  { id: "workersAi", label: "⚡ Workers AI (免费)" }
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

export function mountEngineSelect(container, { onChange, compact = false } = {}) {
  if (!container) return null;
  const sel = document.createElement("select");
  sel.className = `ai-engine-select${compact ? " compact" : ""}`;
  sel.setAttribute("aria-label", "选择 AI 引擎");
  sel.innerHTML = AI_ENGINES.map(
    (e) => `<option value="${e.id}">${e.label}</option>`
  ).join("");
  sel.value = getPreferredProvider();

  sel.onchange = () => {
    const v = setPreferredProvider(sel.value);
    onChange?.(v);
  };
  const sync = (ev) => {
    const v = ev?.detail || getPreferredProvider();
    if (sel.value !== v) sel.value = v;
  };
  window.addEventListener("ailearn:provider-changed", sync);

  container.innerHTML = "";
  container.appendChild(sel);
  return sel;
}

export async function callCoachApi(path, body = {}, { timeoutMs = 95000 } = {}) {
  const apiBase = getApiBase();
  if (!apiBase) throw new Error("Worker API 未配置");
  if (!isSignedIn()) {
    window.dispatchEvent(new CustomEvent("ailearn:auth-required"));
    throw new Error("请先登录你的个人账号再使用 AI 教练");
  }
  const token = await getAccessToken();
  const payload = { provider: getPreferredProvider(), ...(body || {}) };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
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
    if (!resp.ok || data.ok === false) {
      throw new Error(data.error || `AI 请求失败 (HTTP ${resp.status})`);
    }
    return data;
  } catch (e) {
    if (e && e.name === "AbortError") {
      throw new Error("AI 深度思考超时，请重试或临时切换另一引擎");
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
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
  pauseAllPageAudio(activeCoachAudio);

  // 关键：必须在进入任何 await 之前同步在用户点击手势内解锁 Audio，解决 iPhone Safari 异步播放静默问题
  const player = acquireUnlockedAudio();

  const key = `${mode}|${clean.slice(0, 420)}`;
  let url = ttsCache.get(key);
  const signed = isSignedIn();
  if (!url && signed && getApiBase()) {
    onState?.("loading");
    url = await prefetchCoachTts(clean, { mode, voice });
  }

  if (url) {
    try {
      player.pause();
      player.src = url;
      player.playbackRate = rate;
      player.currentTime = 0;
      onState?.("playing");
      player.onended = () => onState?.("idle");
      player.onerror = () => onState?.("idle");
      await player.play();
      return true;
    } catch {}
  }

  onFallback?.(signed ? "offline" : "unauthenticated");
  onState?.("playing");
  const ok = speakEnglish(clean, Math.min(1.1, Math.max(0.75, rate * 0.92)));
  setTimeout(() => onState?.("idle"), 1500);
  return ok;
}

// 单词 / 短句 / 例句极速自然人声（走免费极速 Aura-2-en ~0.4s，未登录或断网才静默回退浏览器朗读）
export function speakNatural(text, { rate = 0.95, mode = "fast", onState } = {}) {
  return playCoachTts(text, { rate, mode, onState });
}
