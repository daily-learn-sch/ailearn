// XHX Learn 多模型智能路由层（默认主力：Gemini 4 Neon XHIGH；可选切换 OpenAI GPT-6.3 Astra / OpenRouter Claude Fable 5.2 / Workers AI）
// 所有 API Key 均保存在 Cloudflare Worker Secret，永不暴露到前端。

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
      label: "Gemini Neon (XHIGH)",
      thinkingLevel: String(env.GEMINI_THINKING_LEVEL || "XHIGH").toUpperCase(),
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
      label: "Workers AI (免费兜底)",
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
    return JSON.parse(s.slice(start, end + 1));
  }
  throw new Error(`Model did not return valid JSON (preview: ${s.slice(0, 180)})`);
}

async function fetchWithTimeout(url, opts, timeoutMs = 85000) {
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

async function callOpenAI({ apiKey, model, messages, jsonMode, maxTokens, temperature, effort = "", timeoutMs = 85000 }) {
  const reasoning = isOpenAiReasoningModel(model);
  const payload = {
    model,
    messages
  };
  if (reasoning) {
    // 推理模型（如 gpt-6.3-astra）使用 max_completion_tokens 且省略 temperature
    payload.max_completion_tokens = Math.max(maxTokens * 3, 6000);
    if (effort) payload.reasoning_effort = effort;
  } else {
    payload.max_tokens = maxTokens;
    payload.temperature = temperature;
  }
  if (jsonMode) {
    payload.response_format = { type: "json_object" };
  }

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
  if (!content) throw new Error(`Empty response content from ${model}`);
  return typeof content === "string" ? content : JSON.stringify(content);
}

async function callOpenRouter({ apiKey, model, messages, jsonMode, maxTokens, temperature, siteUrl, timeoutMs = 85000 }) {
  const payload = {
    model,
    messages,
    max_tokens: Math.max(maxTokens, 2000)
  };
  if (!/fable|o1|o3|gpt-6/i.test(model)) {
    payload.temperature = temperature;
  }
  if (jsonMode && !/anthropic\//i.test(model)) {
    payload.response_format = { type: "json_object" };
  }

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
  if (!content) throw new Error(`Empty response content from ${model}`);
  return typeof content === "string" ? content : JSON.stringify(content);
}

async function callGemini({ apiKey, model, messages, jsonMode, maxTokens, temperature, thinkingLevel = "XHIGH", timeoutMs = 95000 }) {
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
    // 思考模型的思考 token 也计入 maxOutputTokens，因此放宽上限避免截断 JSON
    maxOutputTokens: isNeonOrThinking ? Math.max(maxTokens * 4, 8192) : maxTokens,
    ...(jsonMode ? { responseMimeType: "application/json" } : {})
  };

  if (/neon/i.test(cleanModel)) {
    // Gemini 4 Neon 忽略自定义 temperature，支持 thinkingConfig.thinkingLevel = LOW | MEDIUM | HIGH | XHIGH
    generationConfig.thinkingConfig = {
      thinkingLevel: thinkingLevel || "XHIGH"
    };
  } else {
    generationConfig.temperature = temperature;
  }

  const body = {
    contents,
    generationConfig
  };
  if (sysParts) {
    body.systemInstruction = { parts: [{ text: sysParts }] };
  }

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
      {
        method: "POST",
        headers: ep.headers,
        body: JSON.stringify(body)
      },
      timeoutMs
    );
    if (resp.ok) break;
    const errText = await resp.text().catch(() => "");
    errParts.push(`${ep.name} HTTP ${resp.status}: ${errText.replace(/\s+/g, " ").slice(0, 260)}`);
  }
  if (!resp || !resp.ok) {
    throw new Error(`[len=${apiKey.length},prefix=${apiKey.slice(0, 3)}] ${errParts.join(" || ")}`);
  }
  const data = await resp.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  // 过滤思考过程片段（thought: true），仅取最终输出文本
  const visible = parts.filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text).join("").trim();
  const fallbackAll = parts.map((p) => p.text || "").join("").trim();
  const text = visible || fallbackAll;
  if (!text) {
    throw new Error(`Empty Gemini candidate from ${cleanModel}`);
  }
  return text;
}

async function callWorkersAi({ env, model, messages, jsonMode, maxTokens, temperature }) {
  const out = await env.AI.run(model, {
    messages,
    ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
    max_tokens: maxTokens,
    temperature
  });
  const cand = out?.response ?? out?.result?.response ?? out?.choices?.[0]?.message?.content ?? out;
  if (cand && typeof cand === "object" && !Array.isArray(cand)) {
    return JSON.stringify(cand);
  }
  const text = String(cand || "").trim();
  if (!text) throw new Error("Empty Workers AI response");
  return text;
}

async function tryProvider(env, provider, opts) {
  const cfg = getProviderConfig(env)[provider];
  if (!cfg || !cfg.enabled) {
    throw new Error(`${provider} not configured`);
  }
  const models = opts.explicitModel ? [opts.explicitModel] : cfg.models;
  let lastErr = null;
  for (const model of models) {
    const t0 = Date.now();
    try {
      let text = "";
      if (provider === "gemini") {
        text = await callGemini({
          apiKey: String(env.GEMINI_API_KEY || "").trim(),
          model,
          messages: opts.messages,
          jsonMode: opts.jsonMode,
          maxTokens: opts.maxTokens,
          temperature: opts.temperature,
          thinkingLevel: opts.thinkingLevel || cfg.thinkingLevel || "XHIGH",
          timeoutMs: opts.timeoutMs
        });
      } else if (provider === "openai") {
        text = await callOpenAI({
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
        text = await callOpenRouter({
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
        text = await callWorkersAi({
          env,
          model,
          messages: opts.messages,
          jsonMode: opts.jsonMode,
          maxTokens: opts.maxTokens,
          temperature: opts.temperature
        });
      }

      const parsed = opts.jsonMode ? extractJsonFromText(text) : null;
      return {
        provider,
        model: provider === "gemini" && /neon/i.test(model)
          ? `${model} (${opts.thinkingLevel || cfg.thinkingLevel || "XHIGH"})`
          : model,
        text,
        json: parsed,
        latencyMs: Date.now() - t0
      };
    } catch (e) {
      lastErr = new Error(`${provider}/${model}: ${e.message || e}`);
      if (/HTTP 401|HTTP 402|HTTP 403|API key not valid|API_KEY_INVALID/i.test(String(e.message || ""))) {
        break;
      }
    }
  }
  throw lastErr || new Error(`${provider} failed`);
}

// 全局默认引擎：Gemini（gemini-4-neon XHIGH） -> OpenAI（gpt-6.3-astra） -> OpenRouter（claude-fable-5.2） -> Workers AI
// 当用户在前端选择器里切换引擎时，preferredProvider 优先执行，失败仍自动容灾兜底。
export async function callLlm(env, {
  tier = "deep",
  preferredProvider = "",
  system = "",
  user = "",
  messages = null,
  jsonMode = false,
  maxTokens = 1600,
  temperature = 0.55,
  timeoutMs = 95000
}) {
  const finalMessages = messages
    ? messages
    : [
        ...(system ? [{ role: "system", content: system }] : []),
        { role: "user", content: user }
      ];

  const defaultProvider = String(env.DEFAULT_AI_PROVIDER || "gemini").trim();
  const baseOrder = ["gemini", "openai", "openrouter", "workersAi"];
  let order = baseOrder.includes(defaultProvider)
    ? [defaultProvider, ...baseOrder.filter((p) => p !== defaultProvider)]
    : baseOrder;

  if (preferredProvider && baseOrder.includes(preferredProvider)) {
    order = [preferredProvider, ...order.filter((p) => p !== preferredProvider)];
  }

  const deepThinking = String(env.GEMINI_THINKING_LEVEL || "XHIGH").toUpperCase();
  const fastThinking = String(env.GEMINI_FAST_THINKING_LEVEL || "LOW").toUpperCase();
  const thinkingLevel = tier === "fast" ? fastThinking : deepThinking;
  const errors = [];
  for (const provider of order) {
    const cfg = getProviderConfig(env)[provider];
    if (!cfg || !cfg.enabled) continue;
    try {
      return await tryProvider(env, provider, {
        messages: finalMessages,
        jsonMode,
        maxTokens,
        temperature,
        thinkingLevel,
        openaiEffort: tier === "fast" ? "low" : "medium",
        timeoutMs
      });
    } catch (e) {
      errors.push(e.message || String(e));
    }
  }
  throw new Error(`All AI providers failed: ${errors.join(" | ")}`);
}

// v4.1 双旗舰交叉严审：并行调用两家不同顶级模型（如 Gemini Neon + OpenRouter Claude Fable / OpenAI Astra），避免单模型打分偏松或偏严
export async function callDualLlm(env, opts = {}) {
  const cfg = getProviderConfig(env);
  const all = ["gemini", "openrouter", "openai", "workersAi"].filter((p) => cfg[p]?.enabled);
  if (all.length < 2) {
    const single = await callLlm(env, opts);
    return { primary: single, secondary: null };
  }
  const preferred = String(opts.preferredProvider || env.DEFAULT_AI_PROVIDER || "gemini").trim();
  const p1 = all.includes(preferred) ? preferred : all[0];
  const p2 = all.find((p) => p !== p1 && p !== "workersAi") || all.find((p) => p !== p1);

  const finalMessages = opts.messages
    ? opts.messages
    : [
        ...(opts.system ? [{ role: "system", content: opts.system }] : []),
        { role: "user", content: opts.user || "" }
      ];
  const deepThinking = String(env.GEMINI_THINKING_LEVEL || "XHIGH").toUpperCase();
  const fastThinking = String(env.GEMINI_FAST_THINKING_LEVEL || "LOW").toUpperCase();
  const thinkingLevel = opts.tier === "fast" ? fastThinking : deepThinking;
  const runOpts = {
    messages: finalMessages,
    jsonMode: !!opts.jsonMode,
    maxTokens: opts.maxTokens || 1600,
    temperature: opts.temperature ?? 0.45,
    thinkingLevel,
    openaiEffort: opts.tier === "fast" ? "low" : "medium",
    timeoutMs: opts.timeoutMs || 85000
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
  // 两者都失败时回落标准容灾链路
  const fallback = await callLlm(env, opts);
  return { primary: fallback, secondary: null };
}

export async function probeAllProviders(env) {
  const cfg = getProviderConfig(env);
  const providers = ["gemini", "openai", "openrouter", "workersAi"];
  const results = {};
  await Promise.all(
    providers.map(async (p) => {
      if (!cfg[p].enabled) {
        results[p] = { configured: false, ok: false };
        return;
      }
      try {
        const out = await tryProvider(env, p, {
          messages: [
            { role: "system", content: "Reply with strict JSON only." },
            { role: "user", content: 'Return {"pong":true}' }
          ],
          jsonMode: true,
          maxTokens: 120,
          temperature: 0,
          thinkingLevel: p === "gemini" ? cfg.gemini.thinkingLevel : "",
          openaiEffort: "low",
          timeoutMs: 35000
        });
        results[p] = {
          configured: true,
          ok: true,
          model: out.model,
          latencyMs: out.latencyMs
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
