// XHX Learn AI 费用账本与每日硬熔断引擎（含超时计费 + 单模型日上限 + 总日上限 + 月度汇总）
// 所有账目通过 Supabase `study_events` (page = 'ai_billing' / 'ai_budget_cfg') 存储，受单用户 RLS 保护，零额外迁移表。

export const FX_USD_CNY = 7.25;

export const DEFAULT_BUDGETS = {
  total_daily_usd: 0.8,
  gemini_daily_usd: 0.4,
  openai_daily_usd: 0.3,
  openrouter_daily_usd: 0.3
};

// 保守定价表（USD per 1M tokens；绝不低估，思考 token 按输出单价计）
const RATE_TABLE = [
  { match: /workersai|@cf\//i, inPer1M: 0, outPer1M: 0 },
  { match: /claude-fable|claude-3\.7|claude-sonnet|claude-4|anthropic\//i, inPer1M: 3.0, outPer1M: 15.0 },
  { match: /claude-opus/i, inPer1M: 15.0, outPer1M: 75.0 },
  { match: /claude-haiku/i, inPer1M: 0.8, outPer1M: 4.0 },
  { match: /gemini-4-neon|gemini-2\.5-pro|gemini-3/i, inPer1M: 2.5, outPer1M: 12.0 },
  { match: /gemini-4-carbon|gemini-4-hydrogen|gemini-flash|gemini-2\.0-flash/i, inPer1M: 0.35, outPer1M: 1.5 },
  { match: /gpt-6\.3|gpt-6|gpt-5|gpt-4o(?!-mini)/i, inPer1M: 2.5, outPer1M: 10.0 },
  { match: /gpt-4o-mini|gpt-4\.1-mini|o4-mini|o3-mini/i, inPer1M: 0.6, outPer1M: 2.4 }
];

export function shanghaiNowParts() {
  const now = new Date();
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(now);
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Shanghai", hour: "2-digit", hour12: false }).format(now)
  );
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).format(now);
  return { date, ym: date.slice(0, 7), hour, time };
}

export function getModelRates(provider, model) {
  if (provider === "workersAi") return { inPer1M: 0, outPer1M: 0 };
  const target = `${provider}/${model || ""}`;
  for (const r of RATE_TABLE) {
    if (r.match.test(target)) return { inPer1M: r.inPer1M, outPer1M: r.outPer1M };
  }
  return { inPer1M: 2.0, outPer1M: 10.0 };
}

export function estimateTokensFromMessages(messages = []) {
  let chars = 0;
  for (const m of messages || []) {
    chars += String(m?.content || "").length + 12;
  }
  // 中英混合文本约 2.4–2.8 字符 / token，取保守上估
  return Math.max(16, Math.ceil(chars / 2.5));
}

export function estimateTokensFromText(text = "") {
  const len = String(text || "").length;
  return len ? Math.max(8, Math.ceil(len / 2.6)) : 0;
}

export function calculateCostUsd({ provider, model, promptTokens = 0, completionTokens = 0, exactCostUsd = null }) {
  if (provider === "workersAi") return 0;
  if (exactCostUsd != null && Number.isFinite(Number(exactCostUsd)) && Number(exactCostUsd) >= 0) {
    return Math.round(Number(exactCostUsd) * 1e6) / 1e6;
  }
  const { inPer1M, outPer1M } = getModelRates(provider, model);
  const cost = (Math.max(0, Number(promptTokens) || 0) * inPer1M + Math.max(0, Number(completionTokens) || 0) * outPer1M) / 1e6;
  return Math.round(cost * 1e6) / 1e6;
}

export function estimateTimeoutCompletionTokens({ elapsedMs = 20000, maxTokens = 1600, isThinking = false }) {
  const sec = Math.max(1, elapsedMs / 1000);
  // 超时中止时按保守上界估算已生成（含思考）token，确保超时账目不被漏算
  const ratePerSec = isThinking ? 65 : 42;
  const cap = isThinking ? Math.max(maxTokens * 2.5, 4000) : Math.max(maxTokens, 1600);
  return Math.min(Math.round(cap), Math.max(180, Math.round(sec * ratePerSec)));
}

async function sbRest(env, method, path, body = null) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY;
  if (!env.SUPABASE_URL || !key) return null;
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`
  };
  if (body != null) {
    headers["Content-Type"] = "application/json";
    headers.Prefer = "return=minimal";
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const resp = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
      method,
      headers,
      body: body != null ? JSON.stringify(body) : undefined,
      signal: ctrl.signal
    });
    if (!resp.ok) return null;
    if (method === "GET") return await resp.json().catch(() => []);
    return true;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function normalizeBudgets(raw = {}) {
  const clamp = (v, fb) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) return fb;
    return Math.round(Math.min(100, n) * 1000) / 1000;
  };
  return {
    total_daily_usd: clamp(raw.total_daily_usd, DEFAULT_BUDGETS.total_daily_usd),
    gemini_daily_usd: clamp(raw.gemini_daily_usd, DEFAULT_BUDGETS.gemini_daily_usd),
    openai_daily_usd: clamp(raw.openai_daily_usd, DEFAULT_BUDGETS.openai_daily_usd),
    openrouter_daily_usd: clamp(raw.openrouter_daily_usd, DEFAULT_BUDGETS.openrouter_daily_usd),
    fx_usd_cny: FX_USD_CNY
  };
}

export async function loadBudgetConfig(env) {
  const rows = await sbRest(env, "GET", "study_events?page=eq.ai_budget_cfg&select=meta,created_at&order=created_at.desc&limit=1");
  const latest = Array.isArray(rows) && rows[0]?.meta ? rows[0].meta : {};
  return normalizeBudgets(latest);
}

export async function saveBudgetConfig(env, patch = {}) {
  const prev = await loadBudgetConfig(env);
  const next = normalizeBudgets({ ...prev, ...patch });
  const { date, hour } = shanghaiNowParts();
  await sbRest(env, "POST", "study_events", {
    event_date: date,
    hour_cst: hour,
    page: "ai_budget_cfg",
    event_type: "budget_update",
    duration_sec: 0,
    meta: next
  });
  return next;
}

export async function loadTodaySpent(env) {
  const { date } = shanghaiNowParts();
  const rows = await sbRest(
    env,
    "GET",
    `study_events?page=eq.ai_billing&event_date=eq.${date}&select=event_type,meta&limit=500`
  );
  const byProvider = { gemini: 0, openai: 0, openrouter: 0, workersAi: 0 };
  let totalUsd = 0;
  for (const r of Array.isArray(rows) ? rows : []) {
    const m = r?.meta || {};
    const c = Number(m.cost_usd) || 0;
    const p = m.provider;
    if (p && p in byProvider) byProvider[p] += c;
    totalUsd += c;
  }
  return {
    date,
    total_usd: Math.round(totalUsd * 1e6) / 1e6,
    by_provider: {
      gemini: Math.round(byProvider.gemini * 1e6) / 1e6,
      openai: Math.round(byProvider.openai * 1e6) / 1e6,
      openrouter: Math.round(byProvider.openrouter * 1e6) / 1e6,
      workersAi: 0
    }
  };
}

export class BudgetExceededError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "BudgetExceededError";
    this.status = 429;
    this.details = details;
  }
}

export async function checkBudgetForProvider(env, provider, { budgets = null, spent = null } = {}) {
  if (provider === "workersAi") return { allowed: true, budgets, spent };
  const [b, s] = await Promise.all([
    budgets ? Promise.resolve(budgets) : loadBudgetConfig(env),
    spent ? Promise.resolve(spent) : loadTodaySpent(env)
  ]);
  if (b.total_daily_usd > 0 && s.total_usd >= b.total_daily_usd) {
    return {
      allowed: false,
      scope: "total",
      budgets: b,
      spent: s,
      reason: `⛔ 今日 AI 总费用已达上限 ($${s.total_usd.toFixed(4)} / $${b.total_daily_usd.toFixed(2)})，已自动熔断保护！请切换「⚡ Workers AI (免费)」或到战报页调高日上限。`
    };
  }
  const key = `${provider}_daily_usd`;
  const pCap = Number(b[key] || 0);
  const pSpent = Number(s.by_provider?.[provider] || 0);
  if (pCap > 0 && pSpent >= pCap) {
    return {
      allowed: false,
      scope: provider,
      budgets: b,
      spent: s,
      reason: `⛔ 今日 ${provider} 模型费用已达上限 ($${pSpent.toFixed(4)} / $${pCap.toFixed(2)})，已自动熔断！请切换其他引擎或免费 Workers AI。`
    };
  }
  return { allowed: true, budgets: b, spent: s };
}

export async function recordBillingEvent(env, {
  provider = "unknown",
  model = "",
  endpoint = "unknown",
  tier = "fast",
  status = "ok", // ok | timeout | bad_json | error | blocked
  promptTokens = 0,
  completionTokens = 0,
  costUsd = 0,
  estimated = false,
  latencyMs = 0,
  error = ""
} = {}) {
  const { date, hour, time } = shanghaiNowParts();
  const eventType =
    status === "ok"
      ? "llm_ok"
      : status === "timeout"
      ? "llm_timeout"
      : status === "blocked"
      ? "llm_blocked_budget"
      : "llm_error";
  await sbRest(env, "POST", "study_events", {
    event_date: date,
    hour_cst: hour,
    page: "ai_billing",
    event_type: eventType,
    duration_sec: Math.max(0, Math.round((Number(latencyMs) || 0) / 1000)),
    meta: {
      provider,
      model: String(model || "").slice(0, 80),
      endpoint: String(endpoint || "unknown").slice(0, 60),
      tier,
      status,
      time_cst: time,
      prompt_tokens: Math.max(0, Math.round(Number(promptTokens) || 0)),
      completion_tokens: Math.max(0, Math.round(Number(completionTokens) || 0)),
      cost_usd: Math.round((Number(costUsd) || 0) * 1e6) / 1e6,
      estimated: !!estimated,
      latency_ms: Math.max(0, Math.round(Number(latencyMs) || 0)),
      ...(error ? { error: String(error).slice(0, 180) } : {})
    }
  });
}

function emptyBucket() {
  return {
    total_usd: 0,
    total_cny: 0,
    calls: 0,
    ok_calls: 0,
    timeout_calls: 0,
    timeout_usd: 0,
    error_calls: 0,
    blocked_calls: 0,
    prompt_tokens: 0,
    completion_tokens: 0
  };
}

function accumulate(bucket, m) {
  const c = Number(m.cost_usd) || 0;
  const st = m.status || "ok";
  bucket.total_usd += c;
  bucket.calls += 1;
  if (st === "ok") bucket.ok_calls += 1;
  else if (st === "timeout") {
    bucket.timeout_calls += 1;
    bucket.timeout_usd += c;
  } else if (st === "blocked") {
    bucket.blocked_calls += 1;
  } else {
    bucket.error_calls += 1;
  }
  bucket.prompt_tokens += Number(m.prompt_tokens) || 0;
  bucket.completion_tokens += Number(m.completion_tokens) || 0;
}

function finalizeBucket(b) {
  b.total_usd = Math.round(b.total_usd * 1e5) / 1e5;
  b.timeout_usd = Math.round(b.timeout_usd * 1e5) / 1e5;
  b.total_cny = Math.round(b.total_usd * FX_USD_CNY * 100) / 100;
  return b;
}

export async function getBillingSummary(env, requestedYm = "") {
  const { date: today, ym: curYm } = shanghaiNowParts();
  const targetYm = /^\d{4}-\d{2}$/.test(String(requestedYm || "")) ? String(requestedYm) : curYm;
  // 拉取最近 365 天账单（个人用量极轻，单次即可同时算出当日、目标月与所有历史月度汇总）
  const sinceYear = `${Number(today.slice(0, 4)) - 1}-${today.slice(5)}`;
  const [budgets, rows] = await Promise.all([
    loadBudgetConfig(env),
    sbRest(
      env,
      "GET",
      `study_events?page=eq.ai_billing&event_date=gte.${sinceYear}&select=id,event_date,event_type,meta,created_at&order=created_at.desc&limit=2000`
    )
  ]);

  const list = Array.isArray(rows) ? rows : [];
  const todaySum = emptyBucket();
  const todayByProvider = {
    gemini: emptyBucket(),
    openai: emptyBucket(),
    openrouter: emptyBucket(),
    workersAi: emptyBucket()
  };

  const monthSum = emptyBucket();
  const monthByProvider = {
    gemini: emptyBucket(),
    openai: emptyBucket(),
    openrouter: emptyBucket(),
    workersAi: emptyBucket()
  };
  const monthByEndpoint = {};
  const monthByDay = {};
  const monthsMap = {};
  const recent = [];

  for (const r of list) {
    const d = String(r.event_date || "");
    const ym = d.slice(0, 7);
    const m = r.meta || {};
    const p = m.provider in todayByProvider ? m.provider : "workersAi";
    const ep = m.endpoint || "other";

    if (ym) {
      if (!monthsMap[ym]) monthsMap[ym] = { ym, ...emptyBucket() };
      accumulate(monthsMap[ym], m);
    }

    if (d === today) {
      accumulate(todaySum, m);
      accumulate(todayByProvider[p], m);
    }

    if (ym === targetYm) {
      accumulate(monthSum, m);
      accumulate(monthByProvider[p], m);
      if (!monthByEndpoint[ep]) monthByEndpoint[ep] = { endpoint: ep, ...emptyBucket() };
      accumulate(monthByEndpoint[ep], m);
      if (!monthByDay[d]) monthByDay[d] = { date: d, ...emptyBucket() };
      accumulate(monthByDay[d], m);
      if (recent.length < 25) {
        recent.push({
          date: d,
          time_cst: m.time_cst || "",
          provider: m.provider || "",
          model: m.model || "",
          tier: m.tier || "",
          endpoint: ep,
          status: m.status || "ok",
          prompt_tokens: m.prompt_tokens || 0,
          completion_tokens: m.completion_tokens || 0,
          cost_usd: Number(m.cost_usd) || 0,
          cost_cny: Math.round((Number(m.cost_usd) || 0) * FX_USD_CNY * 1000) / 1000,
          estimated: !!m.estimated,
          latency_ms: m.latency_ms || 0,
          error: m.error || ""
        });
      }
    }
  }

  finalizeBucket(todaySum);
  Object.values(todayByProvider).forEach(finalizeBucket);
  finalizeBucket(monthSum);
  Object.values(monthByProvider).forEach(finalizeBucket);
  const endpoints = Object.values(monthByEndpoint).map(finalizeBucket).sort((a, b) => b.total_usd - a.total_usd || b.calls - a.calls);
  const days = Object.values(monthByDay).map(finalizeBucket).sort((a, b) => b.date.localeCompare(a.date));
  if (!monthsMap[curYm]) monthsMap[curYm] = { ym: curYm, ...emptyBucket() };
  const monthlyHistory = Object.values(monthsMap).map(finalizeBucket).sort((a, b) => b.ym.localeCompare(a.ym));

  return {
    ok: true,
    today: { date: today, ...todaySum, by_provider: todayByProvider },
    budgets,
    month: {
      ym: targetYm,
      ...monthSum,
      by_provider: monthByProvider,
      by_endpoint: endpoints,
      by_day: days
    },
    monthly_history: monthlyHistory,
    recent
  };
}
