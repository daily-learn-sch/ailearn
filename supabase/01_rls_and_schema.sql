-- AI Learn 安全加固（单用户 Supabase Auth + 全表 RLS）与新模块建表脚本
-- 执行前请在 Supabase Dashboard -> Authentication -> Providers -> Email 中关闭 "Allow new users to sign up"，
-- 并在 Authentication -> Users 手动创建你本人的唯一账号（勾选 Auto Confirm User）。
-- 注意：如果 Supabase SQL Editor 多行粘贴出现自动补括号报错，请改用同目录的 01_rls_and_schema.oneline.sql 单行版。

-- 1. 新增跨模块错词 SRS 表
CREATE TABLE IF NOT EXISTS public.vocab_srs (
  term TEXT PRIMARY KEY,
  source TEXT NOT NULL DEFAULT 'manual',
  meaning TEXT,
  context_en TEXT,
  wrong_as TEXT,
  ease NUMERIC(4,2) NOT NULL DEFAULT 2.50,
  interval_days INTEGER NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  due_date DATE NOT NULL DEFAULT CURRENT_DATE,
  last_reviewed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. 新增每日双档打卡表（支持 3 分钟保底 & 15 分钟标准）
CREATE TABLE IF NOT EXISTS public.daily_checkins (
  checkin_date DATE PRIMARY KEY,
  mode TEXT NOT NULL DEFAULT 'quick_3min',
  activities JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_seconds INTEGER NOT NULL DEFAULT 0,
  best_score INTEGER,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. 新增语法云端进度表
CREATE TABLE IF NOT EXISTS public.grammar_progress (
  id TEXT PRIMARY KEY,
  studied_page INTEGER NOT NULL DEFAULT 42,
  reviewed_page INTEGER NOT NULL DEFAULT 12,
  recent_results JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. 全量开启 RLS：仅允许已登录个人账号（authenticated）读写，彻底禁止匿名（anon）读写删
DO $$
DECLARE
  tbl TEXT;
  tables TEXT[] := ARRAY[
    'drill_sessions',
    'sentence_dictations',
    'dictation_practice',
    'shadowing_submissions',
    'englishpod_sessions',
    'englishpod_shadow',
    'englishpod_reviews',
    'englishpod_completions',
    'reading_articles',
    'reading_sessions',
    'reading_marks',
    'vocab_srs',
    'daily_checkins',
    'grammar_progress'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('DROP POLICY IF EXISTS owner_all ON public.%I', tbl);
      EXECUTE format('DROP POLICY IF EXISTS anon_all ON public.%I', tbl);
      EXECUTE format('DROP POLICY IF EXISTS public_read ON public.%I', tbl);
      EXECUTE format(
        'CREATE POLICY owner_all ON public.%I FOR ALL TO authenticated USING (true) WITH CHECK (true)',
        tbl
      );
    END IF;
  END LOOP;
END $$;

-- 5. 让统计视图继承调用方 RLS 权限（PostgreSQL 15+）
DO $$
DECLARE
  v TEXT;
BEGIN
  FOREACH v IN ARRAY ARRAY['weekly_stats', 'monthly_stats', 'top_mistakes'] LOOP
    IF to_regclass('public.' || v) IS NOT NULL THEN
      EXECUTE format('ALTER VIEW public.%I SET (security_invoker = true)', v);
    END IF;
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- 6. 加固 Storage 桶 shadowing-recordings：仅登录本人可上传/更新/删除，限制音频类型与 10MB 上限
UPDATE storage.buckets
SET
  file_size_limit = 10485760,
  allowed_mime_types = ARRAY['audio/mp4', 'audio/mpeg', 'audio/webm', 'audio/ogg', 'audio/wav', 'audio/x-m4a']
WHERE id = 'shadowing-recordings';

DROP POLICY IF EXISTS "shadowing_owner_insert" ON storage.objects;
DROP POLICY IF EXISTS "shadowing_owner_update" ON storage.objects;
DROP POLICY IF EXISTS "shadowing_owner_delete" ON storage.objects;
DROP POLICY IF EXISTS "shadowing_owner_select" ON storage.objects;

CREATE POLICY "shadowing_owner_select" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'shadowing-recordings');

CREATE POLICY "shadowing_owner_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'shadowing-recordings');

CREATE POLICY "shadowing_owner_update" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'shadowing-recordings')
  WITH CHECK (bucket_id = 'shadowing-recordings');

CREATE POLICY "shadowing_owner_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'shadowing-recordings');
