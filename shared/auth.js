// Supabase GoTrue 单用户会话管理（支持自动续期与 RLS 无缝衔接）
import { SUPABASE_URL, SUPABASE_KEY, getApiBase } from "./config.js";

const SESSION_KEY = "ailearn_sb_session_v1";
const listeners = new Set();
let refreshPromise = null;

function readStored() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    return obj && obj.access_token ? obj : null;
  } catch {
    return null;
  }
}

function writeStored(session) {
  try {
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(SESSION_KEY);
  } catch {}
  listeners.forEach((fn) => {
    try { fn(session); } catch {}
  });
}

export function getSession() {
  return readStored();
}

export function isSignedIn() {
  return !!readStored();
}

export function getUserEmail() {
  const s = readStored();
  return s && s.user && s.user.email ? s.user.email : "";
}

export function onAuthChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function signInWithPassword(email, password) {
  const resp = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_KEY,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ email: String(email || "").trim(), password: String(password || "") })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.access_token) {
    const msg = data.error_description || data.msg || data.message || `登录失败 (${resp.status})`;
    if (/invalid login credentials/i.test(msg)) throw new Error("邮箱或密码不正确");
    if (/email not confirmed/i.test(msg)) throw new Error("该账号邮箱尚未确认，请在 Supabase Users 中勾选 Auto Confirm");
    throw new Error(msg);
  }
  const expiresAt = data.expires_at
    ? Number(data.expires_at) * 1000
    : Date.now() + Number(data.expires_in || 3600) * 1000;
  const session = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: expiresAt,
    user: data.user || { email }
  };
  writeStored(session);
  return session;
}

export async function refreshSession() {
  if (refreshPromise) return refreshPromise;
  const cur = readStored();
  if (!cur || !cur.refresh_token) return null;
  refreshPromise = (async () => {
    const apiBase = getApiBase();
    const endpoints = [];
    if (apiBase) {
      endpoints.push({
        url: `${apiBase}/api/auth/refresh`,
        headers: { "Content-Type": "application/json" },
        timeoutMs: 5500
      });
    }
    endpoints.push({
      url: `${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`,
      headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json" },
      timeoutMs: 6500
    });

    try {
      for (const ep of endpoints) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), ep.timeoutMs);
        try {
          const resp = await fetch(ep.url, {
            method: "POST",
            headers: ep.headers,
            body: JSON.stringify({ refresh_token: cur.refresh_token }),
            signal: ctrl.signal
          });
          clearTimeout(timer);
          const data = await resp.json().catch(() => ({}));
          if (resp.ok && data.access_token) {
            const expiresAt = data.expires_at
              ? Number(data.expires_at) * 1000
              : Date.now() + Number(data.expires_in || 3600) * 1000;
            const next = {
              access_token: data.access_token,
              refresh_token: data.refresh_token || cur.refresh_token,
              expires_at: expiresAt,
              user: data.user || cur.user
            };
            writeStored(next);
            return next;
          }
          // 真正的无效 refresh_token（400/401 且含 Supabase 错误码）才清空会话；若是代理 404/5xx 则继续试直连
          if ((resp.status === 400 || resp.status === 401) && (data.error || data.error_code || data.msg)) {
            writeStored(null);
            return null;
          }
        } catch {
          clearTimeout(timer);
        }
      }
      return cur;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export async function getAccessToken({ forceRefresh = false } = {}) {
  const cur = readStored();
  if (!cur) return null;
  const soon = !cur.expires_at || Date.now() > cur.expires_at - 120 * 1000;
  if (forceRefresh || soon) {
    const refreshed = await refreshSession();
    return refreshed ? refreshed.access_token : null;
  }
  return cur.access_token;
}

export async function signOut() {
  const cur = readStored();
  writeStored(null);
  if (cur && cur.access_token) {
    try {
      await fetch(`${SUPABASE_URL}/auth/v1/logout`, {
        method: "POST",
        headers: {
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${cur.access_token}`
        }
      });
    } catch {}
  }
}
