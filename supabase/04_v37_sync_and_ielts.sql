-- AI Learn v3.7「跨设备云同步 + 雅思 7.0 冲刺作战室」迁移脚本
-- 仅新增 2 张表（daily_study_state / ielts_attempts），零破坏，不影响任何既有学习数据。
-- 与 v3.5 一致，统一开启单用户 authenticated RLS。

-- 1. 跨设备云端同步表（Mac <-> iPhone 实时同步今日弹性排课、已完成块、真实专注时长与加餐精听）
CREATE TABLE IF NOT EXISTS public.daily_study_state (
  study_date DATE PRIMARY KEY,
  preferred_minutes INTEGER NOT NULL DEFAULT 15,
  day_plan JSONB NOT NULL DEFAULT '{}'::jsonb,
  completed_block_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  focus_stats JSONB NOT NULL DEFAULT '{}'::jsonb,
  extra_drills JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. 雅思 7.0 专项冲刺实测记录（听力 S1-S4 / 写作 Task1-2 / 阅读 TFNG / 口语模考）
CREATE TABLE IF NOT EXISTS public.ielts_attempts (
  id BIGSERIAL PRIMARY KEY,
  attempt_date DATE NOT NULL DEFAULT CURRENT_DATE,
  module TEXT NOT NULL CHECK (module IN ('listening', 'reading', 'writing', 'speaking')),
  task_type TEXT NOT NULL,
  topic TEXT,
  prompt_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  user_response JSONB NOT NULL DEFAULT '{}'::jsonb,
  band_est NUMERIC(3,1),
  scores_detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  feedback_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  model_used TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ielts_attempts_date ON public.ielts_attempts (attempt_date DESC);
CREATE INDEX IF NOT EXISTS idx_ielts_attempts_module ON public.ielts_attempts (module, created_at DESC);

-- 3. 统一开启单用户 RLS（仅登录本人 authenticated 可读写）
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['daily_study_state', 'ielts_attempts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS owner_all ON public.%I', tbl);
    EXECUTE format(
      'CREATE POLICY owner_all ON public.%I FOR ALL TO authenticated USING (true) WITH CHECK (true)',
      tbl
    );
  END LOOP;
END $$;
