// AI Learn Cloudflare Worker:
// 1) POST /api/transcribe    -> Workers AI Whisper 秒级跟读转写（2-4s，校验 Supabase Auth JWT）
// 2) POST /api/test-reminder -> 鉴权手动验收晚间保底提醒
// 3) POST /api/test-morning  -> 鉴权手动触发并验收晨间出题 + R2 TTS + 单 Commit 推送 + 阅读入库
// 4) Cron 0 13 * * * (北京 21:00) -> 未完成今日 3 分钟保底时发 Resend 邮件 / Telegram 提醒
// 5) Cron 10 23 * * * (北京 07:10) -> 读取真实 sentence_dictations + reading_marks 自动出题 + 音频直传 R2 + 单 Commit 推送 GitHub

const ALLOWED_ORIGINS = new Set([
  "https://learn.xiaohaixiong.com",
  "https://daily-learn-sch.github.io",
  "http://127.0.0.1:8080",
  "http://localhost:8080"
]);

function corsHeaders(req) {
  const origin = req.headers.get("Origin") || "";
  const allow = ALLOWED_ORIGINS.has(origin) || /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)
    ? origin
    : "https://learn.xiaohaixiong.com";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Vary": "Origin"
  };
}

function jsonResp(req, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(req) }
  });
}

function shanghaiToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

function decodeBase64Utf8(b64) {
  const bin = atob(String(b64 || "").replace(/\s+/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder("utf-8").decode(bytes);
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function verifySupabaseJwt(req, env) {
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const token = auth.slice(7).trim();
  if (!token || token.startsWith("sb_publishable_")) return null;
  const apikey = env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!apikey) return null;
  const resp = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey, Authorization: `Bearer ${token}` }
  });
  if (!resp.ok) return null;
  return resp.json().catch(() => null);
}

// ---------- 1. 秒级跟读转写 ----------
async function handleTranscribe(req, env) {
  const user = await verifySupabaseJwt(req, env);
  if (!user) {
    return jsonResp(req, { ok: false, error: "unauthorized: please sign in first" }, 401);
  }
  const form = await req.formData().catch(() => null);
  const file = form ? form.get("audio") : null;
  if (!file || typeof file.arrayBuffer !== "function") {
    return jsonResp(req, { ok: false, error: "missing audio file" }, 400);
  }
  const buf = await file.arrayBuffer();
  if (buf.byteLength < 500 || buf.byteLength > 10 * 1024 * 1024) {
    return jsonResp(req, { ok: false, error: "invalid audio size" }, 400);
  }

  let text = "";
  try {
    const out = await env.AI.run("@cf/openai/whisper-large-v3-turbo", {
      audio: arrayBufferToBase64(buf),
      language: "en"
    });
    text = (out && out.text ? String(out.text) : "").trim();
  } catch {
    const out2 = await env.AI.run("@cf/openai/whisper", {
      audio: [...new Uint8Array(buf)]
    });
    text = (out2 && out2.text ? String(out2.text) : "").trim();
  }
  return jsonResp(req, { ok: true, text });
}

function sbAdminHeaders(env, extra = {}) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY || "";
  const h = { apikey: key };
  // 新版 sb_secret_* 非 JWT，PostgREST 必须只放 apikey，不可放 Authorization Bearer；旧版 JWT service_role 才带 Bearer
  if (key && !key.startsWith("sb_secret_")) {
    h.Authorization = `Bearer ${key}`;
  }
  return Object.assign(h, extra);
}

// ---------- Supabase Service Role 查询（仅服务端 Cron/管理操作使用） ----------
async function sbAdminGet(env, table, query) {
  if (!env.SUPABASE_SERVICE_ROLE_KEY) return [];
  const resp = await fetch(`${env.SUPABASE_URL}/rest/v1/${table}?${query}`, {
    headers: sbAdminHeaders(env)
  });
  if (!resp.ok) return [];
  return resp.json().catch(() => []);
}

async function sbAdminUpsert(env, table, body, onConflict = "") {
  if (!env.SUPABASE_SERVICE_ROLE_KEY) return { ok: false, status: 0 };
  const q = onConflict ? `?on_conflict=${encodeURIComponent(onConflict)}` : "";
  const resp = await fetch(`${env.SUPABASE_URL}/rest/v1/${table}${q}`, {
    method: "POST",
    headers: sbAdminHeaders(env, {
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=minimal"
    }),
    body: JSON.stringify(body)
  });
  return { ok: resp.ok, status: resp.status, text: resp.ok ? "" : await resp.text().catch(() => "") };
}

// ---------- 2. 晚间 21:00 智能保底提醒 ----------
async function runEveningReminder(env, { force = false } = {}) {
  const today = shanghaiToday();
  if (!force) {
    const [checkins, drills, reads, sds] = await Promise.all([
      sbAdminGet(env, "daily_checkins", `checkin_date=eq.${today}&select=checkin_date&limit=1`),
      sbAdminGet(env, "drill_sessions", `drill_date=eq.${today}&finished_at=not.is.null&select=id&limit=1`),
      sbAdminGet(env, "reading_sessions", `read_date=eq.${today}&passed=eq.true&select=id&limit=1`),
      sbAdminGet(env, "sentence_dictations", `drill_date=eq.${today}&select=id&limit=1`)
    ]);
    if (checkins.length || drills.length || reads.length || sds.length) {
      return { skipped: true, reason: "already_checked_in_today", today };
    }
  }

  const quickUrl = `${env.SITE_URL}/?quick=1`;
  const reviewUrl = `${env.SITE_URL}/review/index.html?mode=quick`;
  const results = { today, email: "not_configured", telegram: "not_configured" };

  if (env.RESEND_API_KEY && env.REMINDER_TO_EMAIL) {
    const html = `
      <div style="font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;max-width:520px;margin:0 auto;padding:20px;color:#171a18">
        <h2 style="margin:0 0 8px;color:#16654e">⚡ 睡前 3 分钟，保住今天的英语连胜</h2>
        <p style="color:#4b534e;line-height:1.7;margin:0 0 16px">今天（${today}）还没打卡，哪怕今天很忙也没关系——点下面任一入口，花 2–3 分钟做 3 句智能挖空或听 5 个错词就能完成今日保底。</p>
        <div style="margin:18px 0">
          <a href="${quickUrl}" style="display:inline-block;background:#16654e;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:700;margin-right:8px">⚡ 3 句智能挖空</a>
          <a href="${reviewUrl}" style="display:inline-block;background:#f0f2ec;color:#171a18;text-decoration:none;padding:12px 18px;border-radius:10px;font-weight:600">🧠 复习 5 个错词</a>
        </div>
        <p style="color:#6f7872;font-size:12px">AI Learn · 目标 IELTS 7.0（完成当日打卡后本提醒会自动静默）</p>
      </div>`;
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: env.REMINDER_FROM || "AI Learn Coach <coach@xiaohaixiong.com>",
        to: [env.REMINDER_TO_EMAIL],
        subject: `⚡ ${today} 睡前 3 分钟英语保底提醒`,
        html
      })
    });
    results.email = r.ok ? "sent" : `error_${r.status}_${(await r.text().catch(() => "")).slice(0, 120)}`;
  }

  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    const text = `⚡ ${today} 英语保底提醒\n今天还没打卡，花 3 分钟点一下就续签：\n• 3 句智能挖空：${quickUrl}\n• 5 词听音复习：${reviewUrl}`;
    const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, disable_web_page_preview: true })
    });
    results.telegram = r.ok ? "sent" : `error_${r.status}`;
  }

  return results;
}

// ---------- 3. 晨间 07:10 自动出题（真实错题 + Workers AI LLM/TTS + R2 直传 + 单 Commit） ----------
async function ghApi(env, path, { method = "GET", body = null } = {}) {
  const resp = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.GITHUB_PAT}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "ailearn-api-worker",
      ...(body ? { "Content-Type": "application/json" } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`GitHub ${method} ${path} -> ${resp.status}: ${errText.slice(0, 180)}`);
  }
  return resp.json();
}

async function synthesizeToR2(env, text, key) {
  const audioResp = await env.AI.run(
    "@cf/deepgram/aura-1",
    { text, speaker: "asteria", encoding: "mp3" },
    { returnRawResponse: true }
  );

  let bytes;
  if (audioResp instanceof Response) {
    if (!audioResp.ok) throw new Error(`TTS HTTP ${audioResp.status}`);
    bytes = await audioResp.arrayBuffer();
  } else if (audioResp instanceof ReadableStream) {
    bytes = await new Response(audioResp).arrayBuffer();
  } else if (audioResp instanceof ArrayBuffer) {
    bytes = audioResp;
  } else if (ArrayBuffer.isView(audioResp)) {
    bytes = audioResp.buffer.slice(audioResp.byteOffset, audioResp.byteOffset + audioResp.byteLength);
  } else if (audioResp && typeof audioResp.audio === "string") {
    const bin = atob(audioResp.audio);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    bytes = u8.buffer;
  } else {
    throw new Error("unexpected TTS output format");
  }

  if (!bytes || bytes.byteLength < 2000) {
    throw new Error(`TTS audio too small (${bytes ? bytes.byteLength : 0} bytes) for ${key}`);
  }

  await env.AUDIO_BUCKET.put(key, bytes, {
    httpMetadata: {
      contentType: "audio/mpeg",
      cacheControl: "public, max-age=31536000, immutable"
    }
  });
  return { url: `${env.R2_PUBLIC_BASE}/${key}`, bytes: bytes.byteLength };
}

function extractJsonObject(llmOut) {
  const candidates = [
    llmOut?.response,
    llmOut?.result?.response,
    llmOut?.choices?.[0]?.message?.content,
    llmOut
  ];
  for (const cand of candidates) {
    if (!cand) continue;
    if (typeof cand === "object" && !Array.isArray(cand)) {
      if (cand.topic || cand.passage || cand.title || cand.sections) return cand;
      continue;
    }
    if (typeof cand === "string") {
      const s = cand.replace(/```json\s*/gi, "").replace(/```/g, "").trim();
      const start = s.indexOf("{");
      const end = s.lastIndexOf("}");
      if (start >= 0 && end > start) {
        return JSON.parse(s.slice(start, end + 1));
      }
    }
  }
  const preview = JSON.stringify(llmOut || null).slice(0, 220);
  throw new Error(`LLM did not return JSON object (preview: ${preview})`);
}

async function runMorningContentPipeline(env, { force = false } = {}) {
  const missing = [];
  if (!env.GITHUB_PAT) missing.push("GITHUB_PAT");
  if (!env.SUPABASE_SERVICE_ROLE_KEY) missing.push("SUPABASE_SERVICE_ROLE_KEY");
  if (missing.length) {
    return { ok: false, skipped: true, reason: "missing_secrets", missing };
  }

  const today = shanghaiToday();
  const repo = env.GITHUB_REPO || "daily-learn-sch/ailearn";

  // 1. 拉取线上最新 index.json（正确 UTF-8 解码！）
  const idxFile = await ghApi(env, `/repos/${repo}/contents/listening/data/index.json?ref=main`);
  const idxData = JSON.parse(decodeBase64Utf8(idxFile.content));
  if (!force && (idxData.drills || []).some((d) => d.date === today)) {
    return { ok: true, skipped: true, reason: "already_published_today", today };
  }

  // 2. 读取真实错题（sentence_dictations + reading_marks）
  const [recentSd, recentMarks] = await Promise.all([
    sbAdminGet(env, "sentence_dictations", "select=mistakes&order=drill_date.desc&limit=30"),
    sbAdminGet(env, "reading_marks", "select=text,meaning&marked=eq.true&order=created_at.desc&limit=15")
  ]);
  const mistakeWords = [];
  for (const r of recentSd) {
    for (const m of r.mistakes || []) {
      if (m.expected && !m.expected.startsWith("(") && m.expected.length > 2) mistakeWords.push(m.expected);
    }
  }
  const topTargets = [...new Set([...mistakeWords.slice(0, 12), ...recentMarks.map((m) => m.text).slice(0, 6)])].slice(0, 10);
  const recentTopics = (idxData.drills || []).slice(0, 14).map((d) => d.topic).join("; ");

  // 3. 生成贴近 IELTS 7.0 + 海外远程 Java 工程师语境的精听内容
  const drillPrompt = `You are an IELTS 7.0 listening coach for a Chinese Java backend engineer preparing for overseas remote work.
Generate ONE fresh, engaging B1 spoken English listening passage (155-185 words) for ${today}.
Theme rotation: pick ONE realistic scenario — remote engineering standup, technical debugging story, overseas interview question, IELTS practical scene (renting, banking, transit, healthcare), or developer productivity.
NEVER repeat these recent topics: ${recentTopics}.
Weave in past-tense -ed verbs, phrasal verbs, and naturally include a few of these learner target words: ${topTargets.join(", ") || "picked up, checked, handed, worked out, although"}.
Return STRICT valid JSON only (no markdown code fence):
{
  "topic": "Short English Title",
  "topic_cn": "简短中文标题",
  "passage": "Full passage text (spell out small numbers, natural spoken style, 2-3 short paragraphs separated by \\n\\n)",
  "sentences": [
    {"text": "Exact sentence copied verbatim from passage (12-20 words)", "hint_cn": "8-18字中文内容提示，不直译"}
  ],
  "shadow_sentences": [
    {"text": "Simple A2 everyday sentence (8-14 words)"}
  ],
  "coach_rationale": "2-3句中文说明今天为什么选这个主题与靶向语言点",
  "vocab": [
    {"word": "word or phrase", "phonetic": "/.../", "note": "简短中文释义与连读/语法提示"}
  ]
}
Requirements: exactly 3 items in sentences, exactly 3 items in shadow_sentences, 8-12 items in vocab.`;

  const llmDrill = await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
    messages: [
      { role: "system", content: "You are a precise IELTS listening coach. Output ONLY valid JSON matching the requested schema." },
      { role: "user", content: drillPrompt }
    ],
    response_format: { type: "json_object" },
    max_tokens: 1800,
    temperature: 0.7
  });
  const gen = extractJsonObject(llmDrill);

  // 4. 合成 7 条 MP3 音频并直写 R2（零 VPS / 零 scp！）
  const audioSizes = {};
  const mainRes = await synthesizeToR2(env, gen.passage, `${today}.mp3`);
  audioSizes[`${today}.mp3`] = mainRes.bytes;

  const sentences = [];
  for (let i = 0; i < (gen.sentences || []).slice(0, 3).length; i++) {
    const s = gen.sentences[i];
    const r = await synthesizeToR2(env, s.text, `${today}-s${i}.mp3`);
    audioSizes[`${today}-s${i}.mp3`] = r.bytes;
    sentences.push({ text: s.text, hint_cn: s.hint_cn || "", audio: r.url });
  }
  const shadowSentences = [];
  for (let i = 0; i < (gen.shadow_sentences || []).slice(0, 3).length; i++) {
    const s = gen.shadow_sentences[i];
    const r = await synthesizeToR2(env, s.text, `${today}-sh${i}.mp3`);
    audioSizes[`${today}-sh${i}.mp3`] = r.bytes;
    shadowSentences.push({ text: s.text, audio: r.url });
  }

  const drillJson = {
    date: today,
    topic: gen.topic,
    topic_cn: gen.topic_cn,
    level: "B1",
    speed: 85,
    audio: mainRes.url,
    passage: gen.passage,
    sentences,
    shadow_sentences: shadowSentences,
    shadow_level: "A2",
    coach_rationale: gen.coach_rationale || "",
    vocab: gen.vocab || []
  };

  // 去重后插入最新日期到最前面
  idxData.updated = today;
  idxData.drills = [
    {
      date: today,
      topic: gen.topic,
      topic_cn: gen.topic_cn,
      level: "B1",
      speed: 85,
      audio: mainRes.url,
      data: `data/${today}.json`
    },
    ...(idxData.drills || []).filter((d) => d.date !== today)
  ];

  // 5. Git Data API 单次原子提交（1 Commit 更新 2 个 JSON，告别一天 9 个 Commit！）
  const ref = await ghApi(env, `/repos/${repo}/git/ref/heads/main`);
  const baseCommitSha = ref.object.sha;
  const baseCommit = await ghApi(env, `/repos/${repo}/git/commits/${baseCommitSha}`);
  const tree = await ghApi(env, `/repos/${repo}/git/trees`, {
    method: "POST",
    body: {
      base_tree: baseCommit.tree.sha,
      tree: [
        { path: `listening/data/${today}.json`, mode: "100644", type: "blob", content: JSON.stringify(drillJson, null, 2) + "\n" },
        { path: "listening/data/index.json", mode: "100644", type: "blob", content: JSON.stringify(idxData, null, 2) + "\n" }
      ]
    }
  });
  const newCommit = await ghApi(env, `/repos/${repo}/git/commits`, {
    method: "POST",
    body: {
      message: `chore(drill): 每日精听更新 ${today} (R2)`,
      tree: tree.sha,
      parents: [baseCommitSha]
    }
  });
  await ghApi(env, `/repos/${repo}/git/refs/heads/main`, {
    method: "PATCH",
    body: { sha: newCommit.sha }
  });

  // 6. 生成配套短阅读文章 + 4 题测验并写入 Supabase reading_articles
  let readingStatus = "skipped";
  try {
    const readPrompt = `Write a clear, practical A2-B1 English technical/career short article (320-400 words) for a Java backend developer preparing for IELTS 7.0 and remote overseas work.
Date: ${today}. Pick a useful engineering or workplace communication topic (e.g., idempotent APIs, cache invalidation, writing clear pull requests, asynchronous team communication, database indexing, graceful shutdown).
Return STRICT valid JSON only (no markdown fence):
{
  "slug": "url-friendly-english-slug",
  "title": "Clear English Title",
  "level": "B1",
  "reason_cn": "2句中文具体推荐理由，关联后端工程与核心词组",
  "sections": [
    {"heading": "Section heading", "paragraphs": ["Paragraph 1...", "Paragraph 2..."]}
  ],
  "vocab": [
    {"word": "exact word or phrase from article", "pos": "词组 or n./v./adj.", "meaning": "中文释义（英文简释）"}
  ],
  "quiz": [
    {"q": "English comprehension question?", "options": ["Opt A", "Opt B", "Opt C", "Opt D"], "answer": 0, "explain": "一句中文解析"}
  ]
}
Requirements: 3-4 sections, 18-28 vocab entries (at least 6 multi-word phrases with pos="词组" that appear verbatim in sections), and exactly 4 quiz questions (answer is 0-3).`;

    const llmRead = await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
      messages: [
        { role: "system", content: "You are a precise English reading coach. Output ONLY valid JSON matching the requested schema." },
        { role: "user", content: readPrompt }
      ],
      response_format: { type: "json_object" },
      max_tokens: 2400,
      temperature: 0.7
    });
    const rg = extractJsonObject(llmRead);
    const allText = (rg.sections || []).flatMap((s) => s.paragraphs || []).join(" ");
    const wordCount = allText.split(/\s+/).filter(Boolean).length;
    const artId = `${String(rg.slug || "daily-article").toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 48)}-${today}`;
    const up = await sbAdminUpsert(
      env,
      "reading_articles",
      {
        id: artId,
        read_date: today,
        title: rg.title,
        source: "AI Learn Coach",
        url: null,
        level: rg.level || "B1",
        word_count: wordCount,
        est_minutes: Math.max(3, Math.ceil(wordCount / 95)),
        reason_cn: rg.reason_cn || "",
        sections: rg.sections || [],
        vocab: rg.vocab || [],
        quiz: rg.quiz || []
      },
      "id"
    );
    readingStatus = up.ok ? `saved:${artId}` : `error_${up.status}:${up.text.slice(0, 100)}`;
  } catch (e) {
    readingStatus = `failed:${e.message}`;
  }

  return {
    ok: true,
    today,
    topic: gen.topic,
    topic_cn: gen.topic_cn,
    commit: newCommit.sha,
    audioSizes,
    readingStatus
  };
}

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(req) });
    }
    const url = new URL(req.url);
    if (url.pathname === "/api/health") {
      return jsonResp(req, {
        ok: true,
        service: "ailearn-api",
        today: shanghaiToday(),
        configured: {
          authCheck: !!env.SUPABASE_ANON_KEY,
          supabaseAdmin: !!env.SUPABASE_SERVICE_ROLE_KEY,
          resend: !!(env.RESEND_API_KEY && env.REMINDER_TO_EMAIL),
          telegram: !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID),
          githubPush: !!env.GITHUB_PAT
        }
      });
    }
    if (url.pathname === "/api/transcribe" && req.method === "POST") {
      return handleTranscribe(req, env);
    }
    if (url.pathname === "/api/test-reminder" && req.method === "POST") {
      const user = await verifySupabaseJwt(req, env);
      if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
      const res = await runEveningReminder(env, { force: true });
      return jsonResp(req, { ok: true, result: res });
    }
    if (url.pathname === "/api/test-morning" && req.method === "POST") {
      const user = await verifySupabaseJwt(req, env);
      if (!user) return jsonResp(req, { ok: false, error: "unauthorized" }, 401);
      try {
        const res = await runMorningContentPipeline(env, { force: true });
        return jsonResp(req, res, res.ok ? 200 : 500);
      } catch (e) {
        return jsonResp(req, { ok: false, error: e.message }, 500);
      }
    }
    return jsonResp(req, { ok: false, error: "not_found" }, 404);
  },

  async scheduled(controller, env, ctx) {
    if (controller.cron === "0 13 * * *") {
      ctx.waitUntil(runEveningReminder(env));
    } else if (controller.cron === "10 23 * * *") {
      ctx.waitUntil(runMorningContentPipeline(env));
    }
  }
};
