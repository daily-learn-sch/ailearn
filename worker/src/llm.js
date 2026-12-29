// XHX Learn 多模型智能路由层 v4.2（精准计费含超时入账 + 单模型/总日上限硬熔断 + 防连环超时烧钱 + Workers AI 零越权扣费）
// 所有 API Key 均保存在 Cloudflare Worker Secret，永不暴露到前端。

import {
  BudgetExceededError,
  checkBudgetForProvider,
  loadBudgetConfig,
  loadTodaySpent,
  estimateTokensFromMessages,
  estimateTokensFromText,
  estimateTimeoutCompletionTokens,
  calculateCostUsd,
  recordBillingEvent
} from "./billing.js";

export { BudgetExceededError };

export const CURRENT_GOAL_FOCUS =
  "根据你的真实数据，有反馈、有监督、有进度地指导你实现 IELTS 7.0 与海外远程面试。";

function parseList(raw, fallback) {
  const s = String(raw || "").trim();
  const arr = s ? s.split(",").map((x) => x.trim()).filter(Boolean) : [];
  return arr.length ? arr : fallback;
}

export function getProviderConfig(env) {
  const geminiModels = parseList(env.GEMINI_MODELS, [
    "gemini-4-neon",
    "gemini-4-carbon",
    "gemini-4-hydrogen",
    "gemini-flash-latest"
  ]);
  const openaiModels = parseList(env.OPENAI_MODELS, [
    "gpt-6.3-astra",
    "gpt-6.2-sol",
    "gpt-4o"
  ]);
  const openrouterModels = parseList(env.OPENROUTER_MODELS, [
    "anthropic/claude-fable-5.2",
    "google/gemini-4-neon",
    "openai/gpt-6.3-astra"
  ]);

  return {
    gemini: {
      enabled: !!env.GEMINI_API_KEY,
      label: "Gemini Neon",
      thinkingLevel: String(env.GEMINI_THINKING_LEVEL || "MEDIUM").toUpperCase(),
      fastThinkingLevel: String(env.GEMINI_FAST_THINKING_LEVEL || "LOW").toUpperCase(),
      models: geminiModels
    },
    openai: {
      enabled: !!env.OPENAI_API_KEY,
      label: "OpenAI Astra 6.3",
      models: openaiModels
    },
    openrouter: {
      enabled: !!env.OPENROUTER_API_KEY,
      label: "OpenRouter Fable 5.2",
      models: openrouterModels
    },
    workersAi: {
      enabled: !!env.AI,
      label: "Workers AI (免费)",
      models: ["@cf/meta/llama-3.3-70b-instruct-fp8-fast"]
    }
  };
}

export function extractJsonFromText(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw;
  }
  const s = String(raw || "")
    .replace(/```json\s*/gi, "")
    .replace(/```/g, "")
    .trim();
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start >= 0 && end > start) {
    const slice = s.slice(start, end + 1);
    try {
      return JSON.parse(slice);
    } catch {
      // 轻度容错：修复尾部多余逗号（常见于开源模型如 Llama 3.3）
      const cleaned = slice.replace(/,\s*([}\]])/g, "$1");
      return JSON.parse(cleaned);
    }
  }
  throw new Error(`Model did not return valid JSON (preview: ${s.slice(0, 180)})`);
}

async function fetchWithTimeout(url, opts, timeoutMs = 45000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function isOpenAiReasoningModel(model) {
  return /^(gpt-6|gpt-5|o1|o3|o4)/i.test(String(model || "").trim());
}

function isTimeoutErr(e) {
  return !!(e && (e.name === "AbortError" || /aborted|timeout|timed out/i.test(String(e.message || ""))));
}

function isHardRejectHttpErr(msg) {
  return /HTTP (400|401|402|403|404|429)\b|API key not valid|API_KEY_INVALID|not found/i.test(String(msg || ""));
}

async function callOpenAI({ apiKey, model, messages, jsonMode, maxTokens, temperature, effort = "", timeoutMs = 45000 }) {
  const reasoning = isOpenAiReasoningModel(model);
  const payload = { model, messages };
  if (reasoning) {
    payload.max_completion_tokens = Math.max(maxTokens * 2, 4096);
    if (effort) payload.reasoning_effort = effort;
  } else {
    payload.max_tokens = maxTokens;
    payload.temperature = temperature;
  }
  if (jsonMode) payload.response_format = { type: "json_object" };

  const resp = await fetchWithTimeout(
    "https://api.openai.com/v1/chat/completions",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    },
    timeoutMs
  );
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 220)}`);
  }
  const data = await resp.json();
  const content = data?.choices?.[0]?.message?.content;
  const usage = data?.usage || {};
  const promptTokens = Number(usage.prompt_tokens) || estimateTokensFromMessages(messages);
  const completionTokens = Number(usage.completion_tokens) || estimateTokensFromText(content);
  if (!content) {
    const err = new Error(`Empty response content from ${model}`);
    err.usage = { promptTokens, completionTokens };
    throw err;
  }
  return {
    text: typeof content === "string" ? content : JSON.stringify(content),
    usage: { promptTokens, completionTokens, exactCostUsd: null }
  };
}

async function callOpenRouter({ apiKey, model, messages, jsonMode, maxTokens, temperature, siteUrl, timeoutMs = 45000 }) {
  const payload = {
    model,
    messages,
    max_tokens: Math.max(maxTokens, 2000)
  };
  if (!/fable|o1|o3|gpt-6/i.test(model)) payload.temperature = temperature;
  if (jsonMode && !/anthropic\//i.test(model)) payload.response_format = { type: "json_object" };

  const resp = await fetchWithTimeout(
    "https://openrouter.ai/api/v1/chat/completions",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": siteUrl || "https://learn.xiaohaixiong.com",
        "X-Title": "XHX Learn Coach"
      },
      body: JSON.stringify(payload)
    },
    timeoutMs
  );
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 220)}`);
  }
  const data = await resp.json();
  const content = data?.choices?.[0]?.message?.content;
  const usage = data?.usage || {};
  const promptTokens = Number(usage.prompt_tokens) || estimateTokensFromMessages(messages);
  const completionTokens = Number(usage.completion_tokens) || estimateTokensFromText(content);
  const exactCostUsd = usage.cost != null && Number.isFinite(Number(usage.cost)) ? Number(usage.cost) : null;
  if (!content) {
    const err = new Error(`Empty response content from ${model}`);
    err.usage = { promptTokens, completionTokens, exactCostUsd };
    throw err;
  }
  return {
    text: typeof content === "string" ? content : JSON.stringify(content),
    usage: { promptTokens, completionTokens, exactCostUsd }
  };
}

async function callGemini({ apiKey, model, messages, jsonMode, maxTokens, temperature, thinkingLevel = "MEDIUM", timeoutMs = 48000 }) {
  const sysParts = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const contents = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: String(m.content || "") }]
    }));

  const cleanModel = String(model || "").replace(/^models\//, "");
  const isNeonOrThinking = /neon|carbon|hydrogen|2\.5|3\.|4-/i.test(cleanModel);

  const generationConfig = {
    maxOutputTokens: isNeonOrThinking ? Math.max(maxTokens * 3, 6144) : maxTokens,
    ...(jsonMode ? { responseMimeType: "application/json" } : {})
  };

  if (/neon/i.test(cleanModel)) {
    generationConfig.thinkingConfig = {
      thinkingLevel: thinkingLevel || "MEDIUM"
    };
  } else {
    generationConfig.temperature = temperature;
  }

  const body = { contents, generationConfig };
  if (sysParts) body.systemInstruction = { parts: [{ text: sysParts }] };

  const isAqKey = apiKey.startsWith("AQ.");
  const endpoints = isAqKey
    ? [
        {
          name: "ai-studio",
          url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`,
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey }
        },
        {
          name: "vertex-express",
          url: `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(cleanModel)}:generateContent`,
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey }
        }
      ]
    : [
        {
          name: "ai-studio",
          url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`,
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey }
        }
      ];

  let resp = null;
  const errParts = [];
  for (const ep of endpoints) {
    resp = await fetchWithTimeout(
      ep.url,
      { method: "POST", headers: ep.headers, body: JSON.stringify(body) },
      timeoutMs
    );
    if (resp.ok) break;
    const errText = await resp.text().catch(() => "");
    errParts.push(`${ep.name} HTTP ${resp.status}: ${errText.replace(/\s+/g, " ").slice(0, 240)}`);
  }
  if (!resp || !resp.ok) {
    throw new Error(`[len=${apiKey.length},prefix=${apiKey.slice(0, 3)}] ${errParts.join(" || ")}`);
  }
  const data = await resp.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const visible = parts.filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text).join("").trim();
  const fallbackAll = parts.map((p) => p.text || "").join("").trim();
  const text = visible || fallbackAll;

  const um = data?.usageMetadata || {};
  const promptTokens = Number(um.promptTokenCount) || estimateTokensFromMessages(messages);
  // Gemini 思考 token 与候选输出 token 均按输出单价计费！
  const outTokens = (Number(um.candidatesTokenCount) || 0) + (Number(um.thoughtsTokenCount) || 0);
  const completionTokens = outTokens > 0 ? outTokens : estimateTokensFromText(text);

  if (!text) {
    const err = new Error(`Empty Gemini candidate from ${cleanModel}`);
    err.usage = { promptTokens, completionTokens };
    throw err;
  }
  return {
    text,
    usage: { promptTokens, completionTokens, exactCostUsd: null }
  };
}

async function callWorkersAi({ env, model, messages, jsonMode, maxTokens, temperature }) {
  const out = await env.AI.run(model, {
    messages,
    ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
    max_tokens: maxTokens,
    temperature
  });
  const cand = out?.response ?? out?.result?.response ?? out?.choices?.[0]?.message?.content ?? out;
  const text = cand && typeof cand === "object" && !Array.isArray(cand) ? JSON.stringify(cand) : String(cand || "").trim();
  if (!text) throw new Error("Empty Workers AI response");
  return {
    text,
    usage: {
      promptTokens: estimateTokensFromMessages(messages),
      completionTokens: estimateTokensFromText(text),
      exactCostUsd: 0
    }
  };
}

async function tryProvider(env, provider, opts) {
  const cfg = getProviderConfig(env)[provider];
  if (!cfg || !cfg.enabled) {
    throw new Error(`${provider} not configured`);
  }

  // 1) 发起上游请求前硬检查每日预算上限！
  const budgetRes = await checkBudgetForProvider(env, provider, {
    budgets: opts._budgets,
    spent: opts._spent
  });
  if (!budgetRes.allowed) {
    await recordBillingEvent(env, {
      provider,
      model: cfg.models[0] || provider,
      endpoint: opts.endpoint || "unknown",
      tier: opts.tier || "fast",
      status: "blocked",
      costUsd: 0,
      error: budgetRes.reason
    });
    throw new BudgetExceededError(budgetRes.reason, {
      scope: budgetRes.scope,
      budgets: budgetRes.budgets,
      spent: budgetRes.spent
    });
  }

  // 2) 防止连环烧钱：非模型 404 错误（尤其是超时！）绝不继续盲目循环重试同厂第 2/3 个高价模型！
  const models = opts.explicitModel ? [opts.explicitModel] : cfg.models;
  let lastErr = null;
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const t0 = Date.now();
    const isThinking = /neon|gpt-6|gpt-5|o1|o3|fable/i.test(model);
    let rawRes = null;
    try {
      if (provider === "gemini") {
        rawRes = await callGemini({
          apiKey: String(env.GEMINI_API_KEY || "").trim(),
          model,
          messages: opts.messages,
          jsonMode: opts.jsonMode,
          maxTokens: opts.maxTokens,
          temperature: opts.temperature,
          thinkingLevel: opts.thinkingLevel || cfg.thinkingLevel || "MEDIUM",
          timeoutMs: opts.timeoutMs
        });
      } else if (provider === "openai") {
        rawRes = await callOpenAI({
          apiKey: String(env.OPENAI_API_KEY || "").trim(),
          model,
          messages: opts.messages,
          jsonMode: opts.jsonMode,
          maxTokens: opts.maxTokens,
          temperature: opts.temperature,
          effort: opts.openaiEffort || "",
          timeoutMs: opts.timeoutMs
        });
      } else if (provider === "openrouter") {
        rawRes = await callOpenRouter({
          apiKey: String(env.OPENROUTER_API_KEY || "").trim(),
          model,
          messages: opts.messages,
          jsonMode: opts.jsonMode,
          maxTokens: opts.maxTokens,
          temperature: opts.temperature,
          siteUrl: env.SITE_URL,
          timeoutMs: opts.timeoutMs
        });
      } else if (provider === "workersAi") {
        rawRes = await callWorkersAi({
          env,
          model,
          messages: opts.messages,
          jsonMode: opts.jsonMode,
          maxTokens: opts.maxTokens,
          temperature: opts.temperature
        });
      }

      const latencyMs = Date.now() - t0;
      const usage = rawRes.usage || {
        promptTokens: estimateTokensFromMessages(opts.messages),
        completionTokens: estimateTokensFromText(rawRes.text),
        exactCostUsd: null
      };
      const costUsd = calculateCostUsd({
        provider,
        model,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        exactCostUsd: usage.exactCostUsd
      });

      let parsed = null;
      if (opts.jsonMode) {
        try {
          parsed = extractJsonFromText(rawRes.text);
        } catch (parseErr) {
          // JSON 解析失败但上游已生成完响应 -> 依然实打实记录本次费用！
          await recordBillingEvent(env, {
            provider,
            model,
            endpoint: opts.endpoint || "unknown",
            tier: opts.tier || "fast",
            status: "bad_json",
            promptTokens: usage.promptTokens,
            completionTokens: usage.completionTokens,
            costUsd,
            estimated: usage.exactCostUsd == null && provider !== "workersAi",
            latencyMs,
            error: parseErr.message
          });
          throw parseErr;
        }
      }

      await recordBillingEvent(env, {
        provider,
        model,
        endpoint: opts.endpoint || "unknown",
        tier: opts.tier || "fast",
        status: "ok",
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        costUsd,
        estimated: false,
        latencyMs
      });

      const modelLabel =
        provider === "gemini" && /neon/i.test(model)
          ? `${model} (${opts.thinkingLevel || cfg.thinkingLevel || "MEDIUM"})`
          : model;

      return {
        provider,
        model: modelLabel,
        text: rawRes.text,
        json: parsed,
        latencyMs,
        usage,
        costUsd
      };
    } catch (e) {
      const latencyMs = Date.now() - t0;
      const msg = String(e?.message || e);
      const timedOut = isTimeoutErr(e);
      // 若不是前面 bad_json 已记过账，这里补记超时或错误账目（超时强制估算入账！）
      if (!/Model did not return valid JSON/i.test(msg)) {
        const rejectedBeforeGen = !timedOut && isHardRejectHttpErr(msg);
        const promptTokens = rejectedBeforeGen ? 0 : (e?.usage?.promptTokens || estimateTokensFromMessages(opts.messages));
        const completionTokens = rejectedBeforeGen
          ? 0
          : (e?.usage?.completionTokens || (timedOut ? estimateTimeoutCompletionTokens({ elapsedMs: latencyMs, maxTokens: opts.maxTokens, isThinking }) : 0));
        const costUsd = rejectedBeforeGen
          ? 0
          : calculateCostUsd({
              provider,
              model,
              promptTokens,
              completionTokens,
              exactCostUsd: e?.usage?.exactCostUsd ?? null
            });

        await recordBillingEvent(env, {
          provider,
          model,
          endpoint: opts.endpoint || "unknown",
          tier: opts.tier || "fast",
          status: timedOut ? "timeout" : "error",
          promptTokens,
          completionTokens,
          costUsd,
          estimated: timedOut || !e?.usage,
          latencyMs,
          error: timedOut ? `上游超时 (${Math.round(latencyMs / 1000)}s)` : msg
        });
      }

      lastErr = new Error(`${provider}/${model}: ${timedOut ? `超时 (${Math.round(latencyMs / 1000)}s)` : msg}`);

      // 关键防连环烧钱策略：只有模型 404 / 不存在才试同厂下一个模型；超时/鉴权/额度错误立刻停止循环！
      if (!/HTTP 404|not found|does not exist|deprecated/i.test(msg)) {
        break;
      }
    }
  }
  throw lastErr || new Error(`${provider} failed`);
}

// 全局智能路由：
// - 若用户显式选了免费 Workers AI，绝不偷偷越权回落去烧付费模型！
// - 按 tier 精准控制超时与思考档位（fast=28s/LOW, deep=48s/MEDIUM, max=65s/HIGH），彻底杜绝 95s 死等与多次重试烧钱！
export async function callLlm(env, {
  tier = "fast",
  endpoint = "unknown",
  preferredProvider = "",
  system = "",
  user = "",
  messages = null,
  jsonMode = false,
  maxTokens = 1600,
  temperature = 0.55,
  timeoutMs = null
}) {
  const finalMessages = messages
    ? messages
    : [
        ...(system ? [{ role: "system", content: system }] : []),
        { role: "user", content: user }
      ];

  const defaultProvider = String(env.DEFAULT_AI_PROVIDER || "gemini").trim();
  const baseOrder = ["gemini", "openai", "openrouter", "workersAi"];
  const explicit = preferredProvider && baseOrder.includes(preferredProvider) ? preferredProvider : "";

  let order;
  if (explicit === "workersAi") {
    // 用户明确选免费模型 -> 绝不暗中切去烧付费 Key！
    order = ["workersAi"];
  } else if (explicit) {
    // 用户明确选了某个付费模型 -> 优先用它，失败时仅兜底免费 Workers AI（绝不连环烧完另外两家付费 Key！）
    order = [explicit, "workersAi"];
  } else {
    order = baseOrder.includes(defaultProvider)
      ? [defaultProvider, ...baseOrder.filter((p) => p !== defaultProvider)]
      : baseOrder;
  }

  const thinkingLevel =
    tier === "fast"
      ? String(env.GEMINI_FAST_THINKING_LEVEL || "LOW").toUpperCase()
      : tier === "max"
      ? String(env.GEMINI_THINKING_LEVEL || "HIGH").toUpperCase()
      : "MEDIUM";

  const resolvedTimeout =
    timeoutMs || (tier === "fast" ? 30000 : tier === "max" ? 60000 : 48000);

  const [budgets, spent] = await Promise.all([loadBudgetConfig(env), loadTodaySpent(env)]);
  const errors = [];
  let budgetErr = null;

  for (const provider of order) {
    const cfg = getProviderConfig(env)[provider];
    if (!cfg || !cfg.enabled) continue;
    try {
      return await tryProvider(env, provider, {
        endpoint,
        tier,
        messages: finalMessages,
        jsonMode,
        maxTokens,
        temperature,
        thinkingLevel,
        openaiEffort: tier === "fast" ? "low" : "medium",
        timeoutMs: resolvedTimeout,
        _budgets: budgets,
        _spent: spent
      });
    } catch (e) {
      if (e instanceof BudgetExceededError) {
        budgetErr = e;
        // 若用户显式选了该付费模型且已触顶，立刻把清晰的限额提醒返回给用户（不偷偷换模型）
        if (explicit && provider === explicit) throw e;
        errors.push(e.message);
        continue;
      }
      errors.push(e.message || String(e));
    }
  }
  if (budgetErr && errors.length <= 1) throw budgetErr;
  throw new Error(errors[0] ? `AI 调用失败：${errors.join(" | ")}` : "暂无可用 AI 引擎");
}

// 双旗舰交叉严审（仅当用户主动勾选双模型时触发，受每日预算硬熔断保护）
export async function callDualLlm(env, opts = {}) {
  const cfg = getProviderConfig(env);
  const all = ["gemini", "openrouter", "openai", "workersAi"].filter((p) => cfg[p]?.enabled);
  const preferred = String(opts.preferredProvider || env.DEFAULT_AI_PROVIDER || "gemini").trim();
  if (all.length < 2 || preferred === "workersAi") {
    const single = await callLlm(env, opts);
    return { primary: single, secondary: null };
  }
  const p1 = all.includes(preferred) ? preferred : all[0];
  const p2 = all.find((p) => p !== p1 && p !== "workersAi") || all.find((p) => p !== p1);

  const finalMessages = opts.messages
    ? opts.messages
    : [
        ...(opts.system ? [{ role: "system", content: opts.system }] : []),
        { role: "user", content: opts.user || "" }
      ];
  const tier = opts.tier || "deep";
  const thinkingLevel = tier === "fast" ? "LOW" : "MEDIUM";
  const [budgets, spent] = await Promise.all([loadBudgetConfig(env), loadTodaySpent(env)]);

  const runOpts = {
    endpoint: opts.endpoint || "dual",
    tier,
    messages: finalMessages,
    jsonMode: !!opts.jsonMode,
    maxTokens: opts.maxTokens || 1600,
    temperature: opts.temperature ?? 0.45,
    thinkingLevel,
    openaiEffort: tier === "fast" ? "low" : "medium",
    timeoutMs: opts.timeoutMs || 48000,
    _budgets: budgets,
    _spent: spent
  };

  const [r1, r2] = await Promise.allSettled([
    tryProvider(env, p1, runOpts),
    tryProvider(env, p2, runOpts)
  ]);

  if (r1.status === "fulfilled" && r2.status === "fulfilled") {
    return { primary: r1.value, secondary: r2.value };
  }
  if (r1.status === "fulfilled") return { primary: r1.value, secondary: null };
  if (r2.status === "fulfilled") return { primary: r2.value, secondary: null };
  if (r1.reason instanceof BudgetExceededError) throw r1.reason;
  if (r2.reason instanceof BudgetExceededError) throw r2.reason;
  const fallback = await callLlm(env, { ...opts, preferredProvider: "workersAi" });
  return { primary: fallback, secondary: null };
}

export async function probeAllProviders(env) {
  const cfg = getProviderConfig(env);
  const providers = ["gemini", "openai", "openrouter", "workersAi"];
  const [budgets, spent] = await Promise.all([loadBudgetConfig(env), loadTodaySpent(env)]);
  const results = {};
  await Promise.all(
    providers.map(async (p) => {
      if (!cfg[p].enabled) {
        results[p] = { configured: false, ok: false };
        return;
      }
      try {
        const out = await tryProvider(env, p, {
          endpoint: "probe",
          tier: "fast",
          messages: [
            { role: "system", content: "Reply with strict JSON only." },
            { role: "user", content: 'Return {"pong":true}' }
          ],
          jsonMode: true,
          maxTokens: 120,
          temperature: 0,
          thinkingLevel: "LOW",
          openaiEffort: "low",
          timeoutMs: 25000,
          _budgets: budgets,
          _spent: spent
        });
        results[p] = {
          configured: true,
          ok: true,
          model: out.model,
          latencyMs: out.latencyMs,
          costUsd: out.costUsd
        };
      } catch (e) {
        results[p] = {
          configured: true,
          ok: false,
          error: String(e.message || e).slice(0, 420)
        };
      }
    })
  );
  return results;
}
