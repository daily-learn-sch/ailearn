-- AI Learn v3.5「AI 私人教练版」新增表与单用户 RLS 迁移脚本
-- 仅新增 3 张表（coach_reports / speaking_sessions / writing_drills），不影响任何既有数据。
-- 如在 Supabase SQL Editor 多行粘贴出现异常，请使用同目录 03_ai_coach_schema.oneline.sql。

-- 1. 每周/按需 AI 教练诊断与动态学习处方
CREATE TABLE IF NOT EXISTS public.coach_reports (
  id TEXT PRIMARY KEY,
  report_date DATE NOT NULL DEFAULT CURRENT_DATE,
  stage TEXT NOT NULL DEFAULT 'Stage 1 (A2->B1)',
  target_level TEXT NOT NULL DEFAULT 'B1',
  target_speed INTEGER NOT NULL DEFAULT 85,
  summary_cn TEXT NOT NULL,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  prescription JSONB NOT NULL DEFAULT '{}'::jsonb,
  model_used TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. 每日 60 秒微口语训练记录（IELTS + 海外远程 Java 面试）
CREATE TABLE IF NOT EXISTS public.speaking_sessions (
  id BIGSERIAL PRIMARY KEY,
  speak_date DATE NOT NULL DEFAULT CURRENT_DATE,
  category TEXT NOT NULL DEFAULT 'ielts_part1',
  prompt_en TEXT NOT NULL,
  prompt_cn TEXT,
  target_words JSONB NOT NULL DEFAULT '[]'::jsonb,
  transcript TEXT,
  audio_url TEXT,
  seconds INTEGER NOT NULL DEFAULT 0,
  band_est NUMERIC(3,1),
  feedback JSONB NOT NULL DEFAULT '{}'::jsonb,
  model_used TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. 错词造句微写作训练记录
CREATE TABLE IF NOT EXISTS public.writing_drills (
  id BIGSERIAL PRIMARY KEY,
  write_date DATE NOT NULL DEFAULT CURRENT_DATE,
  target_words JSONB NOT NULL DEFAULT '[]'::jsonb,
  prompt_cn TEXT,
  user_text TEXT NOT NULL,
  score INTEGER,
  feedback JSONB NOT NULL DEFAULT '{}'::jsonb,
  model_used TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. 统一开启单用户 RLS（仅登录本人 authenticated 可读写）
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['coach_reports', 'speaking_sessions', 'writing_drills'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS owner_all ON public.%I', tbl);
    EXECUTE format(
      'CREATE POLICY owner_all ON public.%I FOR ALL TO authenticated USING (true) WITH CHECK (true)',
      tbl
    );
  END LOOP;
END $$;
