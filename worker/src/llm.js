// AI Learn 多模型智能路由层（OpenRouter Claude Fable 5.2 / OpenAI GPT / Gemini / Workers AI 兜底）
// 所有 API Key 均保存在 Cloudflare Worker Secret，永不暴露到前端。

export const SYSTEM_MISSION =
  "用 AI 教练替你做学习决策，把每天 3–15 分钟的碎片训练，稳步转化为 IELTS 7.0 与海外远程 Java 实战力。";

function parseList(raw, fallback) {
  const s = String(raw || "").trim();
  const arr = s ? s.split(",").map((x) => x.trim()).filter(Boolean) : [];
  return arr.length ? arr : fallback;
}

export function getProviderConfig(env) {
  return {
    openrouter: {
      enabled: !!env.OPENROUTER_API_KEY,
      deep: parseList(env.OPENROUTER_MODELS, [
        "anthropic/claude-fable-5.2",
        "openai/gpt-6.2-sol",
        "google/gemini-4-hydrogen"
      ]),
      fast: parseList(env.OPENROUTER_FAST_MODELS || env.OPENROUTER_MODELS, [
        "anthropic/claude-fable-5.2",
        "google/gemini-3.7-flash",
        "openai/gpt-6-luna"
      ])
    },
    openai: {
      enabled: !!env.OPENAI_API_KEY,
      deep: parseList(env.OPENAI_DEEP_MODELS || env.OPENAI_MODELS, [
        "gpt-6.2-sol",
        "gpt-6.3-astra",
        "gpt-4o",
        "gpt-4o-mini"
      ]),
      fast: parseList(env.OPENAI_FAST_MODELS || env.OPENAI_MODELS, [
        "gpt-6-luna",
        "gpt-6.1-terra",
        "gpt-6.2-sol",
        "gpt-4o-mini"
      ])
    },
    gemini: {
      enabled: !!env.GEMINI_API_KEY,
      deep: parseList(env.GEMINI_DEEP_MODELS || env.GEMINI_MODELS, [
        "gemini-4-hydrogen",
        "gemini-4-carbon",
        "gemini-flash-latest",
        "gemini-2.5-pro",
        "gemini-2.5-flash"
      ]),
      fast: parseList(env.GEMINI_FAST_MODELS || env.GEMINI_MODELS, [
        "gemini-flash-latest",
        "gemini-3.7-flash",
        "gemini-4-hydrogen",
        "gemini-2.5-flash"
      ])
    },
    workersAi: {
      enabled: !!env.AI,
      deep: ["@cf/meta/llama-3.3-70b-instruct-fp8-fast"],
      fast: ["@cf/meta/llama-3.3-70b-instruct-fp8-fast"]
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

async function fetchWithTimeout(url, opts, timeoutMs = 35000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function callOpenAICompatible({ url, apiKey, model, messages, jsonMode, maxTokens, temperature, extraHeaders = {}, timeoutMs = 35000 }) {
  const payload = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens
  };
  if (jsonMode) {
    payload.response_format = { type: "json_object" };
  }
  const resp = await fetchWithTimeout(
    url,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        ...extraHeaders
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
  if (!content) {
    throw new Error(`Empty response content from ${model}`);
  }
  return typeof content === "string" ? content : JSON.stringify(content);
}

async function callGemini({ apiKey, model, messages, jsonMode, maxTokens, temperature, timeoutMs = 35000 }) {
  const sysParts = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const contents = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: String(m.content || "") }]
    }));

  const body = {
    contents,
    generationConfig: {
      temperature,
      maxOutputTokens: maxTokens,
      ...(jsonMode ? { responseMimeType: "application/json" } : {})
    }
  };
  if (sysParts) {
    body.systemInstruction = { parts: [{ text: sysParts }] };
  }

  const cleanModel = model.replace(/^models\//, "");
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetchWithTimeout(
    url,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    },
    timeoutMs
  );
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 220)}`);
  }
  const data = await resp.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.map((p) => p.text || "").join("").trim();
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

async function tryProvider(env, provider, tier, opts) {
  const cfg = getProviderConfig(env)[provider];
  if (!cfg || !cfg.enabled) {
    throw new Error(`${provider} not configured`);
  }
  const models = opts.explicitModel ? [opts.explicitModel] : (cfg[tier] || cfg.fast);
  let lastErr = null;
  for (const model of models) {
    const t0 = Date.now();
    try {
      let text = "";
      if (provider === "openrouter") {
        text = await callOpenAICompatible({
          url: "https://openrouter.ai/api/v1/chat/completions",
          apiKey: env.OPENROUTER_API_KEY,
          model,
          messages: opts.messages,
          jsonMode: opts.jsonMode,
          maxTokens: opts.maxTokens,
          temperature: opts.temperature,
          timeoutMs: opts.timeoutMs,
          extraHeaders: {
            "HTTP-Referer": env.SITE_URL || "https://learn.xiaohaixiong.com",
            "X-Title": "AI Learn Coach"
          }
        });
      } else if (provider === "openai") {
        text = await callOpenAICompatible({
          url: "https://api.openai.com/v1/chat/completions",
          apiKey: env.OPENAI_API_KEY,
          model,
          messages: opts.messages,
          jsonMode: opts.jsonMode,
          maxTokens: opts.maxTokens,
          temperature: opts.temperature,
          timeoutMs: opts.timeoutMs
        });
      } else if (provider === "gemini") {
        text = await callGemini({
          apiKey: env.GEMINI_API_KEY,
          model,
          messages: opts.messages,
          jsonMode: opts.jsonMode,
          maxTokens: opts.maxTokens,
          temperature: opts.temperature,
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
        model,
        text,
        json: parsed,
        latencyMs: Date.now() - t0
      };
    } catch (e) {
      lastErr = new Error(`${provider}/${model}: ${e.message || e}`);
      // 如果是鉴权/余额错误（401/402/403），跳过该厂商剩余候选模型直接切下一厂商
      if (/HTTP 401|HTTP 402|HTTP 403/i.test(String(e.message || ""))) {
        break;
      }
    }
  }
  throw lastErr || new Error(`${provider} failed`);
}

// tier: "deep" (OpenRouter Fable 5.2 -> OpenAI -> Gemini -> Workers AI)
//       "fast" (Gemini Flash -> OpenAI -> OpenRouter -> Workers AI)
export async function callLlm(env, {
  tier = "fast",
  preferredProvider = "",
  system = "",
  user = "",
  messages = null,
  jsonMode = false,
  maxTokens = 1600,
  temperature = 0.6,
  timeoutMs = 35000
}) {
  const finalMessages = messages
    ? messages
    : [
        ...(system ? [{ role: "system", content: system }] : []),
        { role: "user", content: user }
      ];

  let order =
    tier === "deep"
      ? ["openrouter", "openai", "gemini", "workersAi"]
      : ["gemini", "openai", "openrouter", "workersAi"];

  if (preferredProvider && order.includes(preferredProvider)) {
    order = [preferredProvider, ...order.filter((p) => p !== preferredProvider)];
  }

  const errors = [];
  for (const provider of order) {
    const cfg = getProviderConfig(env)[provider];
    if (!cfg || !cfg.enabled) continue;
    try {
      return await tryProvider(env, provider, tier, {
        messages: finalMessages,
        jsonMode,
        maxTokens,
        temperature,
        timeoutMs
      });
    } catch (e) {
      errors.push(e.message || String(e));
    }
  }
  throw new Error(`All AI providers failed: ${errors.join(" | ")}`);
}

export async function probeAllProviders(env) {
  const cfg = getProviderConfig(env);
  const providers = ["openrouter", "openai", "gemini", "workersAi"];
  const results = {};
  await Promise.all(
    providers.map(async (p) => {
      if (!cfg[p].enabled) {
        results[p] = { configured: false, ok: false };
        return;
      }
      try {
        const tier = p === "openrouter" ? "deep" : "fast";
        const out = await tryProvider(env, p, tier, {
          messages: [
            { role: "system", content: "Reply with strict JSON only." },
            { role: "user", content: 'Return {"pong":true}' }
          ],
          jsonMode: true,
          maxTokens: 60,
          temperature: 0,
          timeoutMs: 18000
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
          error: String(e.message || e).slice(0, 220)
        };
      }
    })
  );
  return results;
}
