// AI Learn Cloudflare Worker:
// 1) POST /api/transcribe  -> Workers AI Whisper 秒级跟读转写（2-4s，校验 Supabase Auth JWT）
// 2) Cron 0 13 * * * (北京 21:00) -> 未完成今日 3 分钟保底时发 Resend 邮件 / Telegram 提醒
// 3) Cron 10 23 * * * (北京 07:10) -> 读取真实 sentence_dictations + reading_marks 自动出题 + 音频直传 R2 + 单 Commit 推送 GitHub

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

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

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

// ---------- Supabase Service Role 查询（仅服务端 Cron 使用） ----------
async function sbAdminGet(env, table, query) {
  if (!env.SUPABASE_SERVICE_ROLE_KEY) return [];
  const resp = await fetch(`${env.SUPABASE_URL}/rest/v1/${table}?${query}`, {
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
    }
  });
  if (!resp.ok) return [];
  return resp.json().catch(() => []);
}

async function sbAdminPost(env, table, body) {
  if (!env.SUPABASE_SERVICE_ROLE_KEY) return false;
  const resp = await fetch(`${env.SUPABASE_URL}/rest/v1/${table}`, {
    method: "POST",
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal"
    },
    body: JSON.stringify(body)
  });
  return resp.ok;
}

// ---------- 晚间 21:00 智能保底提醒（今天已练则静默不打扰） ----------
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
    results.email = r.ok ? "sent" : `error_${r.status}`;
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

// ---------- 晨间 07:10 自动出题（直读真实 sentence_dictations + R2 直传音频 + 单 Commit 推 GitHub） ----------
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
  if (!resp.ok) throw new Error(`GitHub ${method} ${path} -> ${resp.status}`);
  return resp.json();
}

async function synthesizeToR2(env, text, key) {
  const audioResp = await env.AI.run("@cf/deepgram/aura-1", {
    text,
    speaker: "asteria",
    encoding: "mp3"
  });
  let bytes;
  if (audioResp instanceof Response) bytes = await audioResp.arrayBuffer();
  else if (audioResp instanceof ReadableStream) bytes = await new Response(audioResp).arrayBuffer();
  else if (audioResp instanceof ArrayBuffer || ArrayBuffer.isView(audioResp)) bytes = audioResp;
  else throw new Error("unexpected TTS response");

  await env.AUDIO_BUCKET.put(key, bytes, {
    httpMetadata: {
      contentType: "audio/mpeg",
      cacheControl: "public, max-age=31536000, immutable"
    }
  });
  return `${env.R2_PUBLIC_BASE}/${key}`;
}

async function runMorningContentPipeline(env) {
  if (!env.GITHUB_PAT || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return { skipped: true, reason: "missing_secrets" };
  }
  const today = shanghaiToday();
  const repo = env.GITHUB_REPO || "daily-learn-sch/ailearn";

  // 1. 拉取线上最新 index.json，防重复生成
  const idxFile = await ghApi(env, `/repos/${repo}/contents/listening/data/index.json?ref=main`);
  const idxData = JSON.parse(atob(idxFile.content.replace(/\n/g, "")));
  if ((idxData.drills || []).some((d) => d.date === today)) {
    return { skipped: true, reason: "already_published_today", today };
  }

  // 2. 读取真实错题（修复旧脚本误查空表 dictation_practice 的问题！）
  const [recentSd, recentMarks] = await Promise.all([
    sbAdminGet(env, "sentence_dictations", "select=mistakes&order=drill_date.desc&limit=30"),
    sbAdminGet(env, "reading_marks", "select=text,meaning&marked=eq.true&order=created_at.desc&limit=15")
  ]);
  const mistakeWords = [];
  for (const r of recentSd) {
    for (const m of r.mistakes || []) {
      if (m.expected && !m.expected.startsWith("(")) mistakeWords.push(m.expected);
    }
  }
  const topTargets = [...new Set([...mistakeWords.slice(0, 12), ...recentMarks.map((m) => m.text).slice(0, 6)])].slice(0, 10);
  const recentTopics = (idxData.drills || []).slice(0, 12).map((d) => d.topic).join("; ");

  // 3. 生成贴近 IELTS 7.0 + 海外远程 Java 工程师真实语境的听力材料
  const prompt = `You are an IELTS 7.0 listening coach for a Chinese Java backend engineer preparing for overseas remote work.
Generate ONE fresh, realistic B1-level spoken English passage (155-185 words) for ${today}.
Theme rotation: alternate among remote engineering standups, technical architecture discussions, overseas job interviews, IELTS everyday scenarios (housing, travel, health, public services), and practical productivity.
Avoid repeating these recent topics: ${recentTopics}.
Naturally weave in past-tense -ed verbs, phrasal verbs, and if natural, a few of these learner weak words: ${topTargets.join(", ") || "picked up, checked, handed, worked out, although"}.
Return STRICT valid JSON only (no markdown fences) with schema:
{
  "topic": "English title",
  "topic_cn": "简短中文标题",
  "passage": "Full passage text (spell out small numbers, natural spoken style)",
  "sentences": [
    {"text": "Exact sentence from passage (12-20 words)", "hint_cn": "8-18字中文内容提示，不直译"}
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

  const llmOut = await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
    messages: [{ role: "user", content: prompt }],
    max_tokens: 1800,
    temperature: 0.7
  });
  const raw = String(llmOut?.response || llmOut?.result?.response || "").trim();
  const jsonStart = raw.indexOf("{");
  const jsonEnd = raw.lastIndexOf("}");
  if (jsonStart < 0 || jsonEnd <= jsonStart) throw new Error("LLM did not return JSON");
  const gen = JSON.parse(raw.slice(jsonStart, jsonEnd + 1));

  // 4. 直接合成音频并写入 R2（零 VPS / 零 scp！）
  const mainAudioUrl = await synthesizeToR2(env, gen.passage, `${today}.mp3`);
  const sentences = [];
  for (let i = 0; i < (gen.sentences || []).slice(0, 3).length; i++) {
    const s = gen.sentences[i];
    const url = await synthesizeToR2(env, s.text, `${today}-s${i}.mp3`);
    sentences.push({ text: s.text, hint_cn: s.hint_cn || "", audio: url });
  }
  const shadowSentences = [];
  for (let i = 0; i < (gen.shadow_sentences || []).slice(0, 3).length; i++) {
    const s = gen.shadow_sentences[i];
    const url = await synthesizeToR2(env, s.text, `${today}-sh${i}.mp3`);
    shadowSentences.push({ text: s.text, audio: url });
  }

  const drillJson = {
    date: today,
    topic: gen.topic,
    topic_cn: gen.topic_cn,
    level: "B1",
    speed: 85,
    audio: mainAudioUrl,
    passage: gen.passage,
    sentences,
    shadow_sentences: shadowSentences,
    shadow_level: "A2",
    coach_rationale: gen.coach_rationale || "",
    vocab: gen.vocab || []
  };

  idxData.updated = today;
  idxData.drills = [
    {
      date: today,
      topic: gen.topic,
      topic_cn: gen.topic_cn,
      level: "B1",
      speed: 85,
      audio: mainAudioUrl,
      data: `data/${today}.json`
    },
    ...(idxData.drills || [])
  ];

  // 5. 用 Git Data API 一次原子提交更新 2 个 JSON 文件（告别一天 9 个 commit！）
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

  // 6. 同步写入一篇配套阅读到 Supabase reading_articles（非阻断）
  try {
    const slug = `daily-tech-${today}`;
    await sbAdminPost(env, "reading_articles", {
      id: slug,
      title: gen.topic,
      source: "AI Learn Coach",
      read_date: today,
      level: "B1",
      word_count: gen.passage.split(/\s+/).length,
      est_minutes: 6,
      reason_cn: gen.coach_rationale || "配套今日精听话题，加深词汇与句型复现。",
      sections: [{ heading: gen.topic, paragraphs: gen.passage.split(/\n+/).filter(Boolean) }],
      vocab: (gen.vocab || []).map((v) => ({ word: v.word, pos: v.word.includes(" ") ? "词组" : "", meaning: v.note || "" })),
      quiz: []
    });
  } catch {}

  return { ok: true, today, topic: gen.topic, commit: newCommit.sha };
}

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(req) });
    }
    const url = new URL(req.url);
    if (url.pathname === "/api/health") {
      return jsonResp(req, { ok: true, service: "ailearn-api", today: shanghaiToday() });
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
