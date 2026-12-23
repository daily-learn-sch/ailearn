# AI Learn API Worker (`ailearn-api`)

零服务器、零密钥入库的 Cloudflare Worker，提供三项能力：

1. **`POST /api/transcribe`**：基于 Cloudflare Workers AI (`@cf/openai/whisper-large-v3-turbo`) 实现 2–4 秒级 iPhone 跟读转写（强制校验 Supabase Auth JWT）。
2. **每日 21:00（北京时间 / `0 13 * * *`）智能保底提醒**：检查当天是否已完成任意 3 分钟保底或标准打卡；未完成则通过 Resend 邮件（或可选 Telegram）发送一键直达链接；已完成则静默不打扰。
3. **每日 07:10（北京时间 / `10 23 * * *`）新版内容生成流水线**：读取真实的 `sentence_dictations` 与 `reading_marks`，生成贴近 IELTS 7.0 + 海外 Java 远程工作语境的精听与阅读材料，TTS 音频直接写入绑定 R2 桶 `ailearn-audio`（零 VPS / 零 `scp`），以单次原子 Commit 更新 GitHub JSON。

## 部署与密钥配置（本地执行，严禁入库）

```bash
cd worker
wrangler deploy

# 1. 开启秒级跟读转写校验（必填）
wrangler secret put SUPABASE_ANON_KEY

# 2. 开启 21:00 智能提醒 & 07:10 自动出题（按需填写）
wrangler secret put SUPABASE_SERVICE_ROLE_KEY
wrangler secret put RESEND_API_KEY
wrangler secret put REMINDER_TO_EMAIL
# 可选 Telegram 提醒：
# wrangler secret put TELEGRAM_BOT_TOKEN
# wrangler secret put TELEGRAM_CHAT_ID
# 可选 07:10 自动推送 JSON 到 GitHub：
# wrangler secret put GITHUB_PAT
```
