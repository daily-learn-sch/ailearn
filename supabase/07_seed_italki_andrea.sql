-- AI Learn v4.1.1：一键导入 italki 外教 Andrea 真实 6 节历史课记录 + 预标已练 4 节 A2 听力（完全幂等，包含 06 建表前置保护）
-- 无论你之前是否点过 06_v41_polish.sql 的 Run，执行本文件均安全无重复！

ALTER TABLE public.diary_entries
  ADD COLUMN IF NOT EXISTS shadow_score INTEGER,
  ADD COLUMN IF NOT EXISTS shadow_audio_url TEXT,
  ADD COLUMN IF NOT EXISTS shadow_transcript TEXT,
  ADD COLUMN IF NOT EXISTS is_pinned_golden BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.curriculum_progress
  DROP CONSTRAINT IF EXISTS curriculum_progress_kind_check;
ALTER TABLE public.curriculum_progress
  ADD CONSTRAINT curriculum_progress_kind_check
  CHECK (kind IN ('a2_listening', 'b1_listening', 'murphy_grammar', 'murphy_debt'));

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

-- 1. 导入 Andrea 真实 6 节历史课（幂等：按 lesson_url 去重）
INSERT INTO public.italki_lessons (lesson_date, lesson_time, teacher, status, prep_topic, prep_a2_num, lesson_url, teacher_summary, corrections_json, extracted_words, my_notes)
SELECT DATE '2026-07-24', '22:45', 'Andrea', 'completed', '第1课：IELTS Part 1 自我介绍与家庭（45m）', NULL, 'https://www.italki.com/en/lesson/5454574208',
  '重点：Part 1 每题答 2-3 完整句；避免 be + 动词原形；区分一般现在时(习惯事实)与现在进行时(此刻)。课后作业：Engoo Level 6 Talking about Family。',
  '[{"better":"We get along well. (present simple - facts/habits)","rule_tag":"时态与be+原形"},{"better":"We are getting along now. (present continuous - now)","rule_tag":"进行时"},{"better":"Right now, I work as a back-end Java developer at iFLYTEK.","rule_tag":"自我介绍"},{"better":"She looks up to her step-mother.","rule_tag":"短语动词"}]'::jsonb,
  '["get along well","look up to","back-end developer"]'::jsonb,
  'Engoo 链接：https://engoo.com/app/lessons/ielts-speaking-test-preparation-level-6-talking-about-family/GODoeuaHEei5F7Or5U1tVQ'
WHERE NOT EXISTS (SELECT 1 FROM public.italki_lessons WHERE lesson_url = 'https://www.italki.com/en/lesson/5454574208');

INSERT INTO public.italki_lessons (lesson_date, lesson_time, teacher, status, prep_topic, prep_a2_num, lesson_url, teacher_summary, corrections_json, extracted_words, my_notes)
SELECT DATE '2026-08-07', '22:45', 'Andrea', 'completed', '第2课：兴趣与 A2 听力 #1 What are your roommates like?', 1, 'https://www.italki.com/en/lesson/5926549208',
  'Andrea 正式定级并推荐 test-english.com A2 听力库；纠正过去式表达童年经历与 both of my... 结构。',
  '[{"better":"I can''t play an instrument, I just like listening to music.","rule_tag":"自然表达"},{"better":"He was my math teacher during my childhood / when I was a child.","rule_tag":"过去式与时间状语"},{"better":"Both of my favorite teachers were math teachers.","rule_tag":"主谓一致"}]'::jsonb,
  '["during my childhood","play an instrument","say out loud"]'::jsonb,
  '素材：https://test-english.com/listening/a2/what-are-your-roommates-like-a2-english-listening-test/'
WHERE NOT EXISTS (SELECT 1 FROM public.italki_lessons WHERE lesson_url = 'https://www.italki.com/en/lesson/5926549208');

INSERT INTO public.italki_lessons (lesson_date, lesson_time, teacher, status, prep_topic, prep_a2_num, lesson_url, teacher_summary, corrections_json, extracted_words, my_notes)
SELECT DATE '2026-08-14', '22:30', 'Andrea', 'completed', '第3课：A2 听力 #2 Checking into a hotel & 问路', 2, 'https://www.italki.com/en/lesson/3044566508',
  '核心纠错：住酒店用 stay at a hotel，不能说 live at a hotel（听起来像常住家）；用代词 one 避免重复名词。',
  '[{"better":"We stayed at a hotel for four days. (NOT live at a hotel)","rule_tag":"高频直译词对"},{"better":"There''s a pharmacy not far from here. / There''s one not far from here.","rule_tag":"代词one"},{"better":"I will get a haircut.","rule_tag":"搭配"}]'::jsonb,
  '["stay at a hotel","not far from here","wake-up call","get a haircut"]'::jsonb,
  '素材：https://test-english.com/listening/a2/checking-into-a-hotel-a2-english-listening-test/'
WHERE NOT EXISTS (SELECT 1 FROM public.italki_lessons WHERE lesson_url = 'https://www.italki.com/en/lesson/3044566508');

INSERT INTO public.italki_lessons (lesson_date, lesson_time, teacher, status, prep_topic, prep_a2_num, lesson_url, teacher_summary, corrections_json, extracted_words, my_notes)
SELECT DATE '2026-08-22', '22:30', 'Andrea', 'completed', '第4课：加班与 A2 听力 #3 Household chores', 3, 'https://www.italki.com/en/lesson/2119595608',
  '高频纠错：讲日常作息/习惯用一般现在时（I work 13 hours every day），绝不能用 will（will 只表将来预测）。',
  '[{"better":"I work 13 hours every day. (present simple for routines, NOT will)","rule_tag":"日常不用will"},{"better":"I have been working overtime lately.","rule_tag":"现在完成进行时"},{"better":"Chores include washing the dishes, sweeping, mopping, and making the bed.","rule_tag":"家务高频词"}]'::jsonb,
  '["household chores","work overtime","exhausting","commuting"]'::jsonb,
  '素材：https://test-english.com/listening/a2/do-your-kids-help-with-household-chores-a2-english-listening-test/'
WHERE NOT EXISTS (SELECT 1 FROM public.italki_lessons WHERE lesson_url = 'https://www.italki.com/en/lesson/2119595608');

INSERT INTO public.italki_lessons (lesson_date, lesson_time, teacher, status, prep_topic, prep_a2_num, lesson_url, teacher_summary, corrections_json, extracted_words, my_notes)
SELECT DATE '2026-08-28', '22:45', 'Andrea', 'completed', '第5课：租车与 A2 听力 #4 What do you have to do at home?', 4, 'https://www.italki.com/en/lesson/5120505608',
  '核心纠错：短期租车 rent a car vs 长期按月 lease a car；过去习惯用 used to，不要和将来 will 混淆；掌握 every other week。',
  '[{"better":"I used to rent a car every year. (past habits, NOT will)","rule_tag":"used to vs will"},{"better":"Rent a car (short-term travel) vs lease a car (long-term monthly).","rule_tag":"词义精准区分"},{"better":"every other week = every two weeks","rule_tag":"高频表达"},{"better":"I didn''t practice this exercise.","rule_tag":"一般过去时"}]'::jsonb,
  '["every other week","rent a car","lease a car","colleagues"]'::jsonb,
  '素材：https://test-english.com/listening/a2/what-do-you-have-to-do-at-home-a2-english-listening-test/'
WHERE NOT EXISTS (SELECT 1 FROM public.italki_lessons WHERE lesson_url = 'https://www.italki.com/en/lesson/5120505608');

INSERT INTO public.italki_lessons (lesson_date, lesson_time, teacher, status, prep_topic, prep_a2_num, lesson_url, teacher_summary, corrections_json, extracted_words, my_notes)
SELECT DATE '2026-09-04', '23:00', 'Andrea', 'completed', '第6课：聚会与听记策略（5课时包完结）', NULL, 'https://www.italki.com/en/lesson/2434500808',
  '核心纠错：tired（描述人累）vs tiring（描述事让人累：Work is tiring）。9/7 留下一节待交作业：Have you ever…? (Experiences) 听记并准备口头复述。',
  '[{"better":"Work is tiring. / I feel tired after work.","rule_tag":"-ed vs -ing形容词"},{"better":"out of tune / overwhelming","rule_tag":"高频表达"}]'::jsonb,
  '["tiring","overwhelming","out of tune"]'::jsonb,
  '待交作业（9/7 留）：https://test-english.com/listening/a2/have-you-ever-experiences-a2-english-listening-test/'
WHERE NOT EXISTS (SELECT 1 FROM public.italki_lessons WHERE lesson_url = 'https://www.italki.com/en/lesson/2434500808');

-- 2. 预标你在 Andrea 课上已实打实完成的前 4 课 A2 听力（让第 5 课 Andrea 9/7 留的作业自动成为「🎯 当前主攻」！）
INSERT INTO public.curriculum_progress (item_key, kind, title, status, steps_json, notes, completed_at)
VALUES
  ('a2_01', 'a2_listening', 'What are your roommates like?', 'done', '{"quiz":true,"transcript":true,"retell":true}'::jsonb, 'Andrea 第2课 (2026-08-07) 课上完成', TIMESTAMPTZ '2026-08-07T15:30:00Z'),
  ('a2_02', 'a2_listening', 'Checking into a hotel', 'done', '{"quiz":true,"transcript":true,"retell":true}'::jsonb, 'Andrea 第3课 (2026-08-14) 课上完成', TIMESTAMPTZ '2026-08-14T15:15:00Z'),
  ('a2_03', 'a2_listening', 'Do your kids help with household chores?', 'done', '{"quiz":true,"transcript":true,"retell":true}'::jsonb, 'Andrea 第4课 (2026-08-22) 课上完成', TIMESTAMPTZ '2026-08-22T15:15:00Z'),
  ('a2_04', 'a2_listening', 'What do you have to do at home?', 'done', '{"quiz":true,"transcript":true,"retell":true}'::jsonb, 'Andrea 第5课 (2026-08-28) 课上完成', TIMESTAMPTZ '2026-08-28T15:30:00Z')
ON CONFLICT (item_key) DO NOTHING;
