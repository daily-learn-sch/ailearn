-- AI Learn v4.0「铁面英语操作系统 · 三端闭环与防发虚标尺」增量迁移脚本
-- 仅新增 5 张轻量单用户 RLS 表，零破坏，不影响任何既有学习记录。

-- 1. 统一每日习惯总账（彻底退役 Obsidian 手工打卡表 + 记录 3 档生活节奏与周日逃避审计）
CREATE TABLE IF NOT EXISTS public.daily_habit_logs (
  log_date DATE PRIMARY KEY,
  day_mode TEXT NOT NULL DEFAULT 'iron' CHECK (day_mode IN ('fallback', 'iron', 'deep')),
  eudic_done BOOLEAN NOT NULL DEFAULT false,
  eudic_words INTEGER NOT NULL DEFAULT 0,
  listening_done BOOLEAN NOT NULL DEFAULT false,
  listening_min INTEGER NOT NULL DEFAULT 0,
  italki_done BOOLEAN NOT NULL DEFAULT false,
  italki_teacher TEXT,
  italki_notes TEXT,
  murphy_unit INTEGER,
  sleep_level SMALLINT NOT NULL DEFAULT 2 CHECK (sleep_level BETWEEN 1 AND 3),
  distraction_tag TEXT,
  note TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. 结构化主线课程推进表（外教 test-english A2 12 课 + Murphy 蓝皮书 Unit 44-120 高价值顺序）
CREATE TABLE IF NOT EXISTS public.curriculum_progress (
  item_key TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('a2_listening', 'b1_listening', 'murphy_grammar')),
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'done')),
  accuracy INTEGER,
  steps_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes TEXT,
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_curriculum_kind ON public.curriculum_progress (kind, status);

-- 3. 5 分钟真实英语微日记 & 今日金句（从语雀第 417 天无缝续接，自动带真人发音与推欧路）
CREATE TABLE IF NOT EXISTS public.diary_entries (
  id BIGSERIAL PRIMARY KEY,
  entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
  raw_text TEXT NOT NULL,
  corrected_text TEXT,
  i_plus_1_text TEXT,
  band_7_text TEXT,
  grammar_fixes JSONB NOT NULL DEFAULT '[]'::jsonb,
  extracted_words JSONB NOT NULL DEFAULT '[]'::jsonb,
  golden_sentence TEXT,
  golden_source TEXT NOT NULL DEFAULT '#微日记',
  error_density NUMERIC(5,2),
  synced_eudic BOOLEAN NOT NULL DEFAULT false,
  model_used TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_diary_entries_date ON public.diary_entries (entry_date DESC, created_at DESC);

-- 4. 30 天声音时间胶囊（同题月度录音 A/B 对比，不可自欺的口语流利度证明）
CREATE TABLE IF NOT EXISTS public.voice_capsules (
  id BIGSERIAL PRIMARY KEY,
  capsule_date DATE NOT NULL DEFAULT CURRENT_DATE,
  prompt_id TEXT NOT NULL DEFAULT 'baseline_intro_v1',
  prompt_en TEXT NOT NULL,
  audio_url TEXT,
  transcript TEXT,
  seconds INTEGER NOT NULL DEFAULT 0,
  band_est NUMERIC(3,1),
  error_density NUMERIC(5,2),
  feedback_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_voice_capsules_date ON public.voice_capsules (capsule_date DESC);

-- 5. 外部独立硬标尺记录（双月盲测对标 2026-07-12 4.25 基线 + Andrea 外教月度 3 维校准）
CREATE TABLE IF NOT EXISTS public.external_benchmarks (
  id BIGSERIAL PRIMARY KEY,
  test_date DATE NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('ielts_blind', 'andrea_monthly', 'a2_milestone')),
  source TEXT NOT NULL,
  listening_score NUMERIC(4,2),
  reading_score NUMERIC(4,2),
  writing_score NUMERIC(4,2),
  speaking_score NUMERIC(4,2),
  overall_band NUMERIC(4,2),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_external_benchmarks_date ON public.external_benchmarks (test_date DESC);

-- 预置历史客观基线（幂等，重复执行不会重复插入）
INSERT INTO public.external_benchmarks (test_date, kind, source, overall_band, notes)
SELECT DATE '2026-07-12', 'ielts_blind', 'IELTS 官方机考熟悉测试 (Listening + Reading)', 4.25, '历史基线：5个月高输入零输出后的官方实测起点'
WHERE NOT EXISTS (
  SELECT 1 FROM public.external_benchmarks
  WHERE test_date = DATE '2026-07-12' AND kind = 'ielts_blind'
);

-- 统一开启单用户 RLS（仅本人 authenticated 会话可读写）
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'daily_habit_logs',
    'curriculum_progress',
    'diary_entries',
    'voice_capsules',
    'external_benchmarks'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS owner_all ON public.%I', tbl);
    EXECUTE format(
      'CREATE POLICY owner_all ON public.%I FOR ALL TO authenticated USING (true) WITH CHECK (true)',
      tbl
    );
  END LOOP;
END $$;
