// AI Learn v3.5 前端 AI 教练客户端（鉴权调用 Worker 多模型接口 + 工作室级 TTS 朗读）
import { getApiBase } from "./config.js";
import { getAccessToken, isSignedIn } from "./auth.js";
import { speakEnglish, pauseAllPageAudio } from "./audio-guard.js";

const ttsCache = new Map();
let activeCoachAudio = null;

export async function callCoachApi(path, body = {}, { timeoutMs = 45000 } = {}) {
  const apiBase = getApiBase();
  if (!apiBase) throw new Error("Worker API 未配置");
  if (!isSignedIn()) {
    window.dispatchEvent(new CustomEvent("ailearn:auth-required"));
    throw new Error("请先登录你的个人账号再使用 AI 教练");
  }
  const token = await getAccessToken();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(`${apiBase}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body || {}),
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
      throw new Error("AI 思考超时，请重试一次");
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export function formatModelBadge(provider, model) {
  if (!provider && !model) return "";
  const m = String(model || "").split("/").pop();
  const pMap = {
    openrouter: "OpenRouter",
    openai: "OpenAI",
    gemini: "Gemini",
    workersAi: "Workers AI"
  };
  const pName = pMap[provider] || provider || "AI";
  return m ? `${pName} · ${m}` : pName;
}

export async function playCoachTts(text, { rate = 1.0, onState } = {}) {
  const clean = String(text || "").trim();
  if (!clean) return false;
  pauseAllPageAudio(activeCoachAudio);

  const key = clean.slice(0, 400);
  let url = ttsCache.get(key);
  if (!url && isSignedIn() && getApiBase()) {
    try {
      onState?.("loading");
      const token = await getAccessToken();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 16000);
      const resp = await fetch(`${getApiBase()}/api/tts`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ text: clean.slice(0, 900) }),
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (resp.ok) {
        const blob = await resp.blob();
        if (blob.size > 1000) {
          url = URL.createObjectURL(blob);
          ttsCache.set(key, url);
        }
      }
    } catch {}
  }

  if (url) {
    try {
      const a = new Audio(url);
      a.playbackRate = rate;
      activeCoachAudio = a;
      onState?.("playing");
      a.onended = () => onState?.("idle");
      a.onerror = () => onState?.("idle");
      await a.play();
      return true;
    } catch {}
  }

  onState?.("playing");
  const ok = speakEnglish(clean, Math.min(1.1, Math.max(0.75, rate * 0.92)));
  setTimeout(() => onState?.("idle"), 1500);
  return ok;
}
