-- AGO-WB-REAL-002 / COURSE-DAY-BINDING 回退（生成物，勿手改：tools/make-course-day-binding-rollback.mjs）
-- 幂等：重复执行结果相同。
-- 回退内容：
--   1) DROP 本轮新增的 r5_child_complete_course(text,text,integer,text,text) 5 参数重载
--      （4 参数 v1 从未被替换，仍在位，DROP 后即恢复原行为）；
--   2) r5_course_day_covered_basis / r5_month_course_qualification 逐字退回
--      20261214_r5_subject_alias_fix.sql 的定义（去掉 'chinese' 别名与 COURSE_PROGRESS 口径）。
-- 回退不动任何业务行：不 DELETE / 不 UPDATE growth_learning_records。

DROP FUNCTION IF EXISTS public.r5_child_complete_course(text, text, integer, text, text);

CREATE OR REPLACE FUNCTION public.r5_course_day_covered_basis(
  p_family  text,
  p_month   text,
  p_subject text,
  p_day     int
) RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$

  -- 依次判定覆盖来源；返回值用于审计（post-hoc 可查每一天凭哪条口径算完成）
  WITH s AS (
  -- SUBJECT-ALIAS（SUPERVISOR 7683847124）：四科固定映射，代码 ↔ 生产历史中文口径双向等价。
  -- 生产 growth_learning_records.subject 历史值全是中文（语文/数学/英语/科学），
  -- 而 r5_course_month_plan / r5_exam_papers / 前端入口用代码（cn/ma/en/sc）；
  -- 这里只做**读取时等价**，不改写任何历史行、不合并不同科目、不放宽课程完成口径。
  SELECT CASE lower(btrim(coalesce(p_subject, '')))
           WHEN 'cn' THEN ARRAY['cn', '语文']
           WHEN '语文' THEN ARRAY['cn', '语文']
           WHEN 'ma' THEN ARRAY['ma', '数学']
           WHEN '数学' THEN ARRAY['ma', '数学']
           WHEN 'en' THEN ARRAY['en', '英语']
           WHEN '英语' THEN ARRAY['en', '英语']
           WHEN 'sc' THEN ARRAY['sc', '科学']
           WHEN '科学' THEN ARRAY['sc', '科学']
           ELSE ARRAY[btrim(coalesce(p_subject, ''))]
         END AS subs
)
SELECT CASE
    WHEN EXISTS (
      SELECT 1 FROM public.growth_learning_records r, s
       WHERE r.family_id = p_family AND r.subject = ANY(s.subs)
         AND r.record_type = 'course-complete'
         AND r.learning_day BETWEEN 1 AND 31 AND r.learning_day = p_day
         AND (CASE
               WHEN (r.record_data ->> 'month') ~ '^[0-9]{4}-[0-9]{2}$' THEN r.record_data ->> 'month' = p_month
               WHEN left(coalesce(r.record_data ->> 'completed_at', ''), 7) ~ '^[0-9]{4}-[0-9]{2}$'
                 THEN left(r.record_data ->> 'completed_at', 7) = p_month
               ELSE to_char((r.created_at AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM') = p_month
             END)
    ) THEN 'course-complete'
    WHEN EXISTS (
      SELECT 1 FROM public.growth_learning_records r, s
       WHERE r.family_id = p_family AND r.subject = ANY(s.subs)
         AND r.record_type = 'course-attempt'
         AND public.r5_safe_int(r.record_data ->> 'total') >= 5
         AND public.r5_safe_int(r.record_data ->> 'correct')
             BETWEEN 0 AND public.r5_safe_int(r.record_data ->> 'total')
         AND (CASE
               WHEN r.record_data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}[-:][0-9]{1,2}$'
                 THEN left(r.record_data ->> 'date', 7) = p_month
                  AND (regexp_replace(r.record_data ->> 'date', '^[0-9]{4}-[0-9]{2}[-:]', ''))::int = p_day
               WHEN r.learning_day BETWEEN 1 AND 31
                 THEN to_char((r.created_at AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM') = p_month
                  AND r.learning_day = p_day
               ELSE false
             END)
    ) THEN 'course-attempt'
    WHEN EXISTS (
      SELECT 1 FROM public.growth_learning_records r, s
       WHERE r.family_id = p_family AND r.subject = ANY(s.subs)
         AND r.record_type = 'makeup-exam'
         AND coalesce((r.record_data ->> 'passed')::boolean, false)
         AND (r.record_data ->> 'month') = p_month
         AND public.r5_safe_int(r.record_data ->> 'source_day') = p_day
    ) THEN 'makeup-exam'
    WHEN EXISTS (
      SELECT 1 FROM public.growth_learning_records r, s
       WHERE r.family_id = p_family AND r.subject = ANY(s.subs)
         AND r.record_type = 'answer'
         AND coalesce(r.record_data -> 'answer' ->> 'date', r.record_data ->> 'date') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         AND coalesce(r.record_data -> 'answer' ->> 'date', r.record_data ->> 'date')::date < DATE '2026-12-12'
         AND left(coalesce(r.record_data -> 'answer' ->> 'date', r.record_data ->> 'date'), 7) = p_month
         AND public.r5_safe_int(right(coalesce(r.record_data -> 'answer' ->> 'date', r.record_data ->> 'date'), 2)) = p_day
    ) THEN 'legacy-answer'
    ELSE NULL
  END
$function$;

CREATE OR REPLACE FUNCTION public.r5_month_course_qualification(
  p_family  text,
  p_month   text,
  p_subject text
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_now_month text := to_char((now() AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM');
  v_scheduled int  := 0;
  v_covered   int  := 0;
  v_missing   jsonb := '[]'::jsonb;
  v_scode     text;     -- 规范化科目代码 cn/ma/en/sc
BEGIN
  IF p_family IS NULL OR p_family = '' THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_FAMILY');
  END IF;
  IF p_month IS NULL OR p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_MONTH');
  END IF;
  -- SUBJECT-ALIAS（SUPERVISOR 7683847124）：入参接受代码 cn/ma/en/sc 或生产历史中文口径，
  -- 规范化为代码后再查计划/题卷（这两张表用代码），逐日覆盖再按别名等价匹配历史中文记录。
  -- 只做等价映射：不改写历史行、不混科、不放宽「该科该月排课日全部完成」的既有口径。
  v_scode := CASE lower(btrim(coalesce(p_subject, '')))
               WHEN 'cn' THEN 'cn' WHEN '语文' THEN 'cn'
               WHEN 'ma' THEN 'ma' WHEN '数学' THEN 'ma'
               WHEN 'en' THEN 'en' WHEN '英语' THEN 'en'
               WHEN 'sc' THEN 'sc' WHEN '科学' THEN 'sc'
               ELSE NULL END;
  IF v_scode IS NULL THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_SUBJECT');
  END IF;
  IF p_month > v_now_month THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'FUTURE_MONTH',
      'server_month', v_now_month, 'month', p_month);
  END IF;

  -- ① 该月该科的真实排课日（缺计划 = 没有可核对的「完整课程」，fail-closed）
  SELECT count(*) INTO v_scheduled
    FROM public.r5_course_month_plan p
   WHERE p.month = p_month AND p.subject = v_scode;
  IF v_scheduled = 0 THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'PLAN_MISSING',
      'month', p_month, 'subject', v_scode, 'subject_input', p_subject, 'server_month', v_now_month);
  END IF;

  -- ② 该月该科**真实课程记录**覆盖到的排课日（单日判定统一走 r5_course_day_covered）
  WITH plan AS (
    SELECT p.day FROM public.r5_course_month_plan p
     WHERE p.month = p_month AND p.subject = v_scode
  ), cov AS (
    SELECT pl.day,
           public.r5_course_day_covered(p_family, p_month, v_scode, pl.day) AS ok
      FROM plan pl
  )
  SELECT
    count(*) FILTER (WHERE ok),
    coalesce(jsonb_agg(day ORDER BY day) FILTER (WHERE NOT ok), '[]'::jsonb)
    INTO v_covered, v_missing
    FROM cov;

  IF v_covered < v_scheduled THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'COURSE_INCOMPLETE',
      'month', p_month, 'subject', v_scode, 'subject_input', p_subject, 'server_month', v_now_month,
      'scheduled_days', v_scheduled, 'covered_days', v_covered, 'missing_days', v_missing);
  END IF;

  RETURN jsonb_build_object(
    'qualified', true, 'reason', 'COURSE_HISTORY_OK',
    'month', p_month, 'subject', v_scode, 'subject_input', p_subject, 'server_month', v_now_month,
    'scheduled_days', v_scheduled, 'covered_days', v_covered);
END;
$function$;

REVOKE ALL ON FUNCTION public.r5_course_day_covered_basis(text, text, text, int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_course_day_covered_basis(text, text, text, int) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.r5_month_course_qualification(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_month_course_qualification(text, text, text) FROM anon, authenticated;
