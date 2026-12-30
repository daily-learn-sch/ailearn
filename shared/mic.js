// AI Learn v3.7 共享防静音麦克风工具（自动避开 macOS iPhone 连续互通麦 + 实时音量监测 + 跨页记住设备）
import { esc } from "./config.js";
import { isIOSDevice } from "./audio-guard.js";

const MIC_LS_KEY = "ailearn_mic_device_id";

export function getSavedMicId() {
  try { return localStorage.getItem(MIC_LS_KEY) || ""; } catch { return ""; }
}

export function setSavedMicId(id) {
  try { localStorage.setItem(MIC_LS_KEY, id || ""); } catch {}
}

export function isSuspiciousContinuityMic(label) {
  return /iphone|ipad|continuity|virtual|blackhole|loom|teams/i.test(String(label || ""));
}

export function isBuiltinMacMic(label) {
  return /macbook|built-in|internal|内置|airpods|earpods|headset|usb/i.test(String(label || "")) && !isSuspiciousContinuityMic(label);
}

export async function populateMicSelect(selectEl, { preferredId = "", onChange } = {}) {
  if (!selectEl || !navigator.mediaDevices?.enumerateDevices) return "";
  try {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput");
    if (!devs.length) return "";
    const saved = preferredId || getSavedMicId();
    const builtin = devs.find((d) => isBuiltinMacMic(d.label));
    const safeAny = devs.find((d) => d.deviceId && d.deviceId !== "default" && !isSuspiciousContinuityMic(d.label));

    selectEl.innerHTML = `<option value="">系统默认麦克风</option>` + devs
      .map((d, idx) => {
        const raw = d.label || `麦克风 ${idx + 1}`;
        const warn = isSuspiciousContinuityMic(raw) ? " ⚠️ 手机连续麦(易静音)" : "";
        return `<option value="${esc(d.deviceId)}">${esc(raw)}${warn}</option>`;
      })
      .join("");

    let picked = "";
    if (saved && devs.some((d) => d.deviceId === saved)) {
      picked = saved;
    } else if (builtin && builtin.deviceId) {
      picked = builtin.deviceId;
      setSavedMicId(picked);
    } else if (safeAny && safeAny.deviceId) {
      picked = safeAny.deviceId;
    }
    selectEl.value = picked;
    selectEl.onchange = () => {
      setSavedMicId(selectEl.value || "");
      onChange?.(selectEl.value || "");
    };
    return picked;
  } catch {
    return "";
  }
}

export function buildAudioConstraints(deviceId = "") {
  const id = deviceId || getSavedMicId();
  const base = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  if (id && id !== "default") base.deviceId = { ideal: id };
  return base;
}

export async function openGuardedMicStream(deviceId = "") {
  const constraints = buildAudioConstraints(deviceId);
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: constraints });
  } catch {
    return navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });
  }
}

// 优先选用带完整时长头的 audio/mp4（Chrome 121+ macOS 与 iPhone Safari 均原生支持，消灭 0:00/0:00 顽疾）
export function pickPreferredRecMime() {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return "";
  const candidates = ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm;codecs=opus", "audio/webm"];
  for (const c of candidates) {
    try { if (MediaRecorder.isTypeSupported(c)) return c; } catch {}
  }
  return "";
}

export function createPreferredRecorder(stream) {
  const mime = pickPreferredRecMime();
  if (mime) {
    try { return new MediaRecorder(stream, { mimeType: mime }); } catch {}
  }
  return new MediaRecorder(stream);
}

// Whisper 静音常见幻觉拦截（防止静音录成 "Thank you." / "you" 算出 0 分污染数据库！）
const WHISPER_HALLUCINATION_RE = /^(thank you(\.|!)?|thanks( for watching)?(\.|!)?|you(\.|!)?|bye(\.|!)?|subtitle.*|mbc.*|amara\.org.*|\.+|\s*)$/i;
export function isLikelySilentHallucination(transcript, score = 0) {
  const clean = String(transcript || "").trim();
  if (!clean) return true;
  if (WHISPER_HALLUCINATION_RE.test(clean) && score < 25) return true;
  const words = clean.split(/\s+/).filter(Boolean);
  if (score < 12 && words.length <= 3) return true;
  return false;
}

// 实时音量条 + 3.5 秒零声音红字告警（自动返回 stop() 释放 AudioContext；iOS 遵守 0945 零额外 AudioContext 护栏）
export function startMicLevelMonitor(stream, { barEl = null, labelEl = null, onSilent = null, silentMs = 3800 } = {}) {
  if (isIOSDevice()) return { stop: () => {}, getPeak: () => 0 };
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC || !stream) return { stop: () => {}, getPeak: () => 0 };
  let ctx = null;
  let rafId = 0;
  let peak = 0;
  let startedAt = Date.now();
  let warned = false;
  try {
    ctx = new AC();
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    src.connect(analyser);
    const buf = new Uint8Array(analyser.fftSize);
    const loop = () => {
      if (!ctx) return;
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / buf.length);
      if (rms > peak) peak = rms;
      const pct = Math.min(100, Math.round(rms * 420));
      if (barEl) {
        barEl.style.width = `${Math.max(4, pct)}%`;
        barEl.style.background = pct > 10 ? "#10b981" : "#f59e0b";
      }
      if (!warned && Date.now() - startedAt >= silentMs && peak < 0.008) {
        warned = true;
        if (labelEl) {
          labelEl.innerHTML = `<span style="color:#dc2626;font-weight:700">⚠️ 还没听到声音！可能误选了 iPhone 连续互通麦，请在上方切回 MacBook 内置麦克风。</span>`;
        }
        onSilent?.();
      } else if (peak >= 0.015 && labelEl && warned) {
        warned = false;
        labelEl.textContent = "🎙️ 已收到清晰人声，继续说！";
      }
      rafId = requestAnimationFrame(loop);
    };
    loop();
  } catch {}
  return {
    getPeak: () => peak,
    stop: () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      if (ctx) {
        try { ctx.close(); } catch {}
        ctx = null;
      }
      if (barEl) barEl.style.width = "0%";
    }
  };
}
