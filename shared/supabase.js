// 统一 Supabase REST + Storage 客户端（自动携带 Auth JWT、401 刷新重试与 RLS 友好提示）
import { SUPABASE_URL, SUPABASE_KEY, getApiBase } from "./config.js";
import { getAccessToken, isSignedIn } from "./auth.js";

export class SupabaseError extends Error {
  constructor(message, status, body) {
    super(message);
    this.name = "SupabaseError";
    this.status = status;
    this.body = body;
  }
}

export function isAuthError(err) {
  if (!err) return false;
  if (err.status === 401 || err.status === 403) return true;
  const msg = String(err.message || err.body || "");
  return /row-level security|jwt|unauthorized|permission denied/i.test(msg);
}

export function isMissingTableError(err) {
  if (!err) return false;
  if (err.status === 404) return true;
  const msg = String(err.message || err.body || "");
  return /PGRST205|relation .* does not exist|Could not find the table/i.test(msg);
}

async function buildHeaders(extra = {}, { forceRefresh = false, json = true } = {}) {
  const token = await getAccessToken({ forceRefresh });
  const h = { apikey: SUPABASE_KEY };
  if (token) h.Authorization = `Bearer ${token}`;
  if (json) h["Content-Type"] = "application/json";
  return Object.assign(h, extra);
}

async function request(path, { method = "GET", headers = {}, body = undefined, json = true, timeoutMs = 15000 } = {}, retried = false) {
  const reqHeaders = await buildHeaders(headers, { forceRefresh: retried, json });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let resp;
  try {
    resp = await fetch(`${SUPABASE_URL}${path}`, {
      method,
      headers: reqHeaders,
      body,
      signal: ctrl.signal
    });
  } finally {
    clearTimeout(timer);
  }
  if (resp.status === 401 && !retried && isSignedIn()) {
    return request(path, { method, headers, body, json, timeoutMs }, true);
  }
  if (!resp.ok) {
    const text = await resp.text().catch(() => "");
    const err = new SupabaseError(`${method} ${path} -> ${resp.status}`, resp.status, text);
    if (isAuthError(err)) {
      window.dispatchEvent(new CustomEvent("ailearn:auth-required", { detail: { err } }));
    }
    throw err;
  }
  return resp;
}

export async function sbGet(table, query = "") {
  const q = query ? `?${query}` : "";
  const resp = await request(`/rest/v1/${table}${q}`, { method: "GET" });
  return resp.json();
}

export async function sbPost(table, payload, { prefer = "return=minimal", query = "" } = {}) {
  const q = query ? `?${query}` : "";
  const resp = await request(`/rest/v1/${table}${q}`, {
    method: "POST",
    headers: { Prefer: prefer },
    body: JSON.stringify(payload)
  });
  if (prefer.includes("return=representation")) return resp.json();
  return resp;
}

export async function sbUpsert(table, payload, onConflict, { returnRows = false } = {}) {
  const prefer = `resolution=merge-duplicates,${returnRows ? "return=representation" : "return=minimal"}`;
  const q = onConflict ? `?on_conflict=${encodeURIComponent(onConflict)}` : "";
  const resp = await request(`/rest/v1/${table}${q}`, {
    method: "POST",
    headers: { Prefer: prefer },
    body: JSON.stringify(payload)
  });
  return returnRows ? resp.json() : resp;
}

export async function sbPatch(table, query, payload, { returnRows = false } = {}) {
  const prefer = returnRows ? "return=representation" : "return=minimal";
  const resp = await request(`/rest/v1/${table}?${query}`, {
    method: "PATCH",
    headers: { Prefer: prefer },
    body: JSON.stringify(payload)
  });
  return returnRows ? resp.json() : resp;
}

export async function sbDelete(table, query) {
  return request(`/rest/v1/${table}?${query}`, {
    method: "DELETE",
    headers: { Prefer: "return=minimal" }
  });
}

export async function sbUploadStorage(bucket, filename, blob, contentType) {
  const safeType = contentType || blob.type || "audio/mp4";
  // v5.7 优先走国内直连 Cloudflare Worker -> R2 上传（0.5s 完成且 iPhone 4G/5G 播放零卡死）
  const apiBase = getApiBase();
  if (apiBase && isSignedIn()) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const token = await getAccessToken();
      const fd = new FormData();
      fd.append("audio", blob, filename);
      fd.append("filename", filename);
      fd.append("contentType", safeType);
      const r = await fetch(`${apiBase}/api/audio/upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (r.ok) {
        const d = await r.json().catch(() => null);
        if (d && d.url) return d.url;
      }
    } catch {
      clearTimeout(timer);
    }
  }
  // 仅当 Worker 不可用时短超时回退 Supabase Storage（绝不无限挂起！）
  await request(`/storage/v1/object/${bucket}/${filename}`, {
    method: "POST",
    headers: { "Content-Type": safeType, "x-upsert": "true" },
    body: blob,
    json: false,
    timeoutMs: 10000
  });
  return `${SUPABASE_URL}/storage/v1/object/public/${bucket}/${filename}`;
}
