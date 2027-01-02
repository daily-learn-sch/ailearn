// iPhone Safari 0945 录音护栏体系 + IndexedDB 弱网离线重试 + Web Speech 离线发音 + 快速转写接口
import { getApiBase } from "./config.js";
import { getAccessToken } from "./auth.js";
import { sbUploadStorage, sbPost } from "./supabase.js";

export const REC_MIN_SEC = 0.8;
export const REC_SILENCE_RMS = 0.004;
export const REC_SILENCE_PEAK = 0.02;
export const REC_MIN_BYTES = 800;
export const REC_STOP_GUARD_MS = 500;
export const REC_ARM_MS = 1500;
export const REC_SETTLE_MS = 250;
export const REC_FLUSH_MS = 100;

export function isIOSDevice() {
  const ua = navigator.userAgent || "";
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  return navigator.platform === "MacIntel" && (navigator.maxTouchPoints || 0) > 1;
}

export function canRecordAudio() {
  return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
}

export function canLocalSpeechRecognition() {
  return !!(window.webkitSpeechRecognition || window.SpeechRecognition) && !isIOSDevice();
}

export function releaseOwnedStream(st, stream) {
  const target = stream || (st && st.stream);
  if (st && target && st.stream === target) st.stream = null;
  try {
    target && target.getTracks().forEach((t) => {
      try { t.stop(); } catch {}
    });
  } catch {}
}

export function pauseAllPageAudio(extraAudio = null) {
  try {
    document.querySelectorAll("audio").forEach((a) => {
      try { a.pause(); } catch {}
    });
  } catch {}
  try {
    if (extraAudio) extraAudio.pause();
  } catch {}
  try {
    if (window.speechSynthesis) window.speechSynthesis.cancel();
  } catch {}
}

export function waitForAudibleTrack(track) {
  return new Promise((resolve) => {
    if (!track || track.readyState === "ended") {
      resolve(false);
      return;
    }
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      try { track.removeEventListener("unmute", onUnmute); } catch {}
      try { track.removeEventListener("ended", onEnded); } catch {}
      clearTimeout(timer);
      resolve(ok);
    };
    const onUnmute = () => {
      if (track.readyState === "live" && !track.muted) finish(true);
    };
    const onEnded = () => finish(false);
    track.addEventListener("unmute", onUnmute);
    track.addEventListener("ended", onEnded);
    const timer = setTimeout(() => finish(track.readyState === "live"), REC_ARM_MS);
    if (track.readyState === "live" && !track.muted) finish(true);
  });
}

export function judgeRecSample(sample) {
  const wall = Number(sample.wallSec) || 0;
  const bytes = sample.byteSize || 0;
  if (!bytes) return { ok: false, reason: "empty", sec: wall, rms: null };
  const durOk = !!(sample.decoded && Number.isFinite(sample.duration) && sample.duration > 0);
  if (durOk) {
    const sec = sample.duration;
    if (sec < REC_MIN_SEC) return { ok: false, reason: "short", sec, rms: sample.rms ?? null };
    if (wall >= 2 && sec < wall * 0.5 && sec < 1) {
      return { ok: false, reason: "short", sec, rms: sample.rms ?? null };
    }
    if (sample.energyKnown !== false) {
      const rms = sample.rms || 0;
      const peak = sample.peak || 0;
      if (rms < REC_SILENCE_RMS && peak < REC_SILENCE_PEAK) {
        return { ok: false, reason: "silent", sec, rms };
      }
    }
    return { ok: true, reason: "", sec, rms: sample.rms ?? null };
  }
  if (wall < REC_MIN_SEC) return { ok: false, reason: "short", sec: wall, rms: null };
  if (bytes < REC_MIN_BYTES) return { ok: false, reason: "empty", sec: wall, rms: null };
  return { ok: true, reason: "", sec: wall, rms: null };
}

export function retryMsgText(info) {
  const sec = info && Number.isFinite(info.sec) ? info.sec.toFixed(1) : "";
  if (info && info.reason === "silent") return `几乎没检测到人声${sec ? `（${sec} 秒）` : ""}，请贴近麦克风重录`;
  if (info && info.reason === "short") return `录音太短${sec ? `（仅 ${sec} 秒）` : ""}，请读完整句再停录`;
  if (info && info.reason === "unready") return "麦克风尚未就绪，请再点一次录音";
  return "未采集到有效声音，请重录";
}

export function mp4DurationSeconds(buf) {
  try {
    const view = new DataView(buf);
    const bytes = new Uint8Array(buf);
    const scan = (start, end) => {
      let off = start;
      while (off + 8 <= end) {
        let size = view.getUint32(off);
        const type = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
        let header = 8;
        if (size === 1) {
          if (off + 16 > end) return null;
          size = view.getUint32(off + 8) * 4294967296 + view.getUint32(off + 12);
          header = 16;
        } else if (size === 0) {
          size = end - off;
        }
        if (size < header || off + size > end) return null;
        if (type === "moov" || type === "trak" || type === "mdia") {
          const found = scan(off + header, off + size);
          if (found) return found;
        } else if (type === "mvhd" || type === "mdhd") {
          const base = off + header;
          const ver = bytes[base];
          let timescale = 0;
          let duration = 0;
          if (ver === 1) {
            if (base + 32 > end) return null;
            timescale = view.getUint32(base + 20);
            duration = view.getUint32(base + 24) * 4294967296 + view.getUint32(base + 28);
          } else {
            if (base + 20 > end) return null;
            timescale = view.getUint32(base + 12);
            duration = view.getUint32(base + 16);
          }
          if (timescale > 0 && duration > 0) return duration / timescale;
        }
        off += size;
      }
      return null;
    };
    return scan(0, bytes.length);
  } catch {
    return null;
  }
}

async function decodeRecBuffer(copy) {
  let ctx;
  try {
    ctx = new OfflineAudioContext(1, 1, 16000);
  } catch (e) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) throw e;
    ctx = new Ctx();
  }
  try {
    return await Promise.race([
      ctx.decodeAudioData(copy),
      new Promise((_, rej) => setTimeout(() => rej(new Error("decode_timeout")), 4000))
    ]);
  } finally {
    if (ctx && ctx.close) {
      try { await ctx.close(); } catch {}
    }
  }
}

function elementDuration(blob) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("audio");
    a.preload = "metadata";
    a.muted = true;
    a.volume = 0;
    let done = false;
    const finish = (sec) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { URL.revokeObjectURL(url); } catch {}
      try { a.removeAttribute("src"); a.load(); } catch {}
      resolve(sec);
    };
    const timer = setTimeout(() => finish(NaN), 1500);
    a.onerror = () => finish(NaN);
    a.onloadedmetadata = () => {
      if (Number.isFinite(a.duration) && a.duration > 0) {
        finish(a.duration);
        return;
      }
      const onTime = () => {
        a.removeEventListener("timeupdate", onTime);
        finish(Number.isFinite(a.duration) ? a.duration : NaN);
      };
      a.addEventListener("timeupdate", onTime);
      try { a.currentTime = 1e101; } catch { finish(NaN); }
    };
    a.src = url;
  });
}

export async function inspectRecBlob(blob, wallSec) {
  const wall = wallSec || 0;
  const byteSize = blob && blob.size ? blob.size : 0;
  if (!byteSize) return judgeRecSample({ decoded: false, wallSec: wall, byteSize: 0 });
  let raw = null;
  try {
    raw = await blob.arrayBuffer();
  } catch {
    raw = null;
  }
  if (raw) {
    try {
      const audioBuf = await decodeRecBuffer(raw.slice(0));
      const ch = audioBuf.getChannelData(0);
      const step = Math.max(1, Math.floor(ch.length / 8000));
      let sum = 0;
      let n = 0;
      let peak = 0;
      for (let p = 0; p < ch.length; p += step) {
        const v = ch[p];
        const mag = v < 0 ? -v : v;
        if (mag > peak) peak = mag;
        sum += v * v;
        n++;
      }
      return judgeRecSample({
        decoded: true,
        duration: audioBuf.duration,
        rms: n ? Math.sqrt(sum / n) : 0,
        peak,
        wallSec: wall,
        byteSize,
        energyKnown: true
      });
    } catch {}
    const mp4 = mp4DurationSeconds(raw);
    if (Number.isFinite(mp4) && mp4 > 0) {
      return judgeRecSample({ decoded: true, duration: mp4, wallSec: wall, byteSize, energyKnown: false });
    }
  }
  let sec = NaN;
  try {
    sec = await elementDuration(blob);
  } catch {}
  if (Number.isFinite(sec) && sec > 0) {
    return judgeRecSample({ decoded: true, duration: sec, wallSec: wall, byteSize, energyKnown: false });
  }
  return judgeRecSample({ decoded: false, wallSec: wall, byteSize });
}

// ---------- IndexedDB 录音断网暂存队列（防 iPhone 切后台/弱网丢录音） ----------
const IDB_NAME = "ailearn_offline_recs_v1";
const IDB_STORE = "queue";

function openRecDb() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error("no indexedDB"));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function enqueueOfflineRec(item) {
  try {
    const db = await openRecDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put({
        id: item.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        createdAt: Date.now(),
        ...item
      });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {}
}

export async function flushOfflineRecs() {
  try {
    const db = await openRecDb();
    const items = await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    let flushed = 0;
    for (const item of items) {
      try {
        const audioUrl = await sbUploadStorage("shadowing-recordings", item.filename, item.blob, item.mimeType);
        await sbPost("shadowing_submissions", {
          drill_date: item.drill_date,
          sentence_idx: item.sentence_idx,
          expected: item.expected,
          transcribed: item.transcribed || "",
          score: item.score ?? null,
          audio_url: audioUrl
        });
        await new Promise((resolve) => {
          const tx = db.transaction(IDB_STORE, "readwrite");
          tx.objectStore(IDB_STORE).delete(item.id);
          tx.oncomplete = resolve;
          tx.onerror = resolve;
        });
        flushed++;
      } catch {
        // 仍离线或未登录：保留在队列中等待下次切回前台重试
      }
    }
    db.close();
    return flushed;
  } catch {
    return 0;
  }
}

// ---------- v5.9 录音防丢保险箱（IndexedDB 持久化：防切后台、误刷新、转写失败丢录音！） ----------
const DRAFT_DB_NAME = "ailearn_rec_drafts_v1";
const DRAFT_STORE = "drafts";

function openDraftDb() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) { reject(new Error("no indexedDB")); return; }
    const req = indexedDB.open(DRAFT_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DRAFT_STORE)) {
        db.createObjectStore(DRAFT_STORE, { keyPath: "slot" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveRecDraft(slot, data = {}) {
  if (!slot || !data.blob) return false;
  try {
    const db = await openDraftDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(DRAFT_STORE, "readwrite");
      tx.objectStore(DRAFT_STORE).put({
        slot: String(slot),
        savedAt: Date.now(),
        blob: data.blob,
        mimeType: data.mimeType || data.blob.type || "audio/mp4",
        seconds: Number(data.seconds) || 0,
        transcript: String(data.transcript || ""),
        meta: data.meta || null
      });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch {
    return false;
  }
}

export async function loadRecDraft(slot, { maxAgeMs = 24 * 3600 * 1000 } = {}) {
  if (!slot) return null;
  try {
    const db = await openDraftDb();
    const rec = await new Promise((resolve, reject) => {
      const tx = db.transaction(DRAFT_STORE, "readonly");
      const req = tx.objectStore(DRAFT_STORE).get(String(slot));
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!rec || !rec.blob) return null;
    if (maxAgeMs && rec.savedAt && Date.now() - rec.savedAt > maxAgeMs) return null;
    return rec;
  } catch {
    return null;
  }
}

export async function clearRecDraft(slot) {
  if (!slot) return;
  try {
    const db = await openDraftDb();
    await new Promise((resolve) => {
      const tx = db.transaction(DRAFT_STORE, "readwrite");
      tx.objectStore(DRAFT_STORE).delete(String(slot));
      tx.oncomplete = resolve;
      tx.onerror = resolve;
    });
    db.close();
  } catch {}
}

// ---------- Cloudflare Worker 高可用 Whisper 转写（带详细错误透传，绝不静默吞错） ----------
export async function transcribeViaWorkerDetailed(blob, expected = "") {
  const apiBase = getApiBase();
  if (!apiBase) return { ok: false, text: "", status: 0, error: "API 未配置" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 32000);
  try {
    const token = await getAccessToken();
    if (!token) {
      window.dispatchEvent(new CustomEvent("ailearn:auth-required"));
      return { ok: false, text: "", status: 401, error: "登录会话已过期，请先重新登录（录音已保留，登录后直接点「重新转写」）" };
    }
    const fd = new FormData();
    const ext = (blob.type || "").includes("mp4") ? "m4a" : "webm";
    fd.append("audio", blob, `rec.${ext}`);
    if (expected) fd.append("expected", expected);
    const resp = await fetch(`${apiBase}/api/transcribe`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: fd,
      signal: ctrl.signal
    });
    clearTimeout(timer);
    if (resp.status === 401) {
      window.dispatchEvent(new CustomEvent("ailearn:auth-required"));
      return { ok: false, text: "", status: 401, error: "登录会话已过期，请重新登录后点「重新转写」（录音不会丢）" };
    }
    const data = await resp.json().catch(() => null);
    if (!resp.ok || data?.ok === false) {
      return { ok: false, text: "", status: resp.status, error: data?.error || `转写服务返回 HTTP ${resp.status}` };
    }
    const text = data && typeof data.text === "string" ? data.text.trim() : "";
    if (!text) return { ok: false, text: "", status: 200, error: "未检测到清晰英文语音（可先回放确认录音是否清晰）" };
    return { ok: true, text, engine: data.engine || "whisper", status: 200, error: "" };
  } catch (e) {
    clearTimeout(timer);
    const isAbort = e && e.name === "AbortError";
    return { ok: false, text: "", status: 0, error: isAbort ? "转写响应超时（32s），你的录音已安全保留，直接点「重新转写」即可" : (e?.message || "网络波动导致转写中断") };
  }
}

export async function transcribeViaWorker(blob, expected = "") {
  const r = await transcribeViaWorkerDetailed(blob, expected);
  return r.ok && r.text ? r.text : null;
}

// ---------- 离线 Web Speech 朗读发音（查词弹窗 & 错词卡片直接点播，不依赖外网 API） ----------
export function speakEnglish(text, rate = 0.9) {
  const clean = String(text || "").trim();
  if (!clean || !("speechSynthesis" in window)) return false;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = "en-US";
    u.rate = rate;
    const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
    const preferred =
      voices.find((v) => /en[-_]US/i.test(v.lang) && /Samantha|Alex|Google|Daniel|Karen/i.test(v.name)) ||
      voices.find((v) => /^en[-_]/i.test(v.lang));
    if (preferred) u.voice = preferred;
    window.speechSynthesis.speak(u);
    return true;
  } catch {
    return false;
  }
}
