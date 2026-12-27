-- AI Learn v4.1 收官升级增量迁移（完全幂等，零破坏）
-- 1. 微日记增加真实跟读录音评分、云端回听 URL 与随身金句置顶字段
ALTER TABLE public.diary_entries
  ADD COLUMN IF NOT EXISTS shadow_score INTEGER,
  ADD COLUMN IF NOT EXISTS shadow_audio_url TEXT,
  ADD COLUMN IF NOT EXISTS shadow_transcript TEXT,
  ADD COLUMN IF NOT EXISTS is_pinned_golden BOOLEAN NOT NULL DEFAULT false;

-- 2. 扩展 curriculum_progress 支持 Murphy 旧债清仓轨 (murphy_debt)
ALTER TABLE public.curriculum_progress
  DROP CONSTRAINT IF EXISTS curriculum_progress_kind_check;
ALTER TABLE public.curriculum_progress
  ADD CONSTRAINT curriculum_progress_kind_check
  CHECK (kind IN ('a2_listening', 'b1_listening', 'murphy_grammar', 'murphy_debt'));

-- 3. Andrea 外教约课计划与课后复盘档案表
CREATE TABLE IF NOT EXISTS public.italki_lessons (
  id BIGSERIAL PRIMARY KEY,
  lesson_date DATE NOT NULL,
  lesson_time TEXT NOT NULL DEFAULT '20:00',
  teacher TEXT NOT NULL DEFAULT 'Andrea',
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'cancelled')),
  prep_topic TEXT,
  prep_a2_num INTEGER,
  lesson_url TEXT,
  teacher_summary TEXT,
  corrections_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  extracted_words JSONB NOT NULL DEFAULT '[]'::jsonb,
  my_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_italki_lessons_date ON public.italki_lessons (lesson_date DESC, created_at DESC);

-- 4. 轻量高信号学习行为轨迹表（只记进页时段、开始/完成/放弃，供周报习惯诊断）
CREATE TABLE IF NOT EXISTS public.study_events (
  id BIGSERIAL PRIMARY KEY,
  event_date DATE NOT NULL DEFAULT CURRENT_DATE,
  hour_cst SMALLINT NOT NULL DEFAULT 8,
  page TEXT NOT NULL,
  event_type TEXT NOT NULL,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_study_events_date ON public.study_events (event_date DESC, created_at DESC);

-- 统一开启单用户 RLS
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['italki_lessons', 'study_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS owner_all ON public.%I', tbl);
    EXECUTE format(
      'CREATE POLICY owner_all ON public.%I FOR ALL TO authenticated USING (true) WITH CHECK (true)',
      tbl
    );
  END LOOP;
END $$;
