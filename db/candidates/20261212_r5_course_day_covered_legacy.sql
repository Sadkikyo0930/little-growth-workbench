-- AGO-WB-REAL-002 / SUPERVISOR-1620 `7648108167` 第 1 项（月测优先）
-- 历史已完成日不得未经核实变缺课：新增 basis 函数，历史日保留原「answer 即覆盖」口径并显式标记
-- basis='legacy-answer'；2026-12-12 及以后仍按 course-complete / 整轮 course-attempt / 已达标补测
-- 严格口径。80% 闸门与成绩覆盖规则完全不动。
--
-- 只读核对结论（本轮实跑，只读通道）：收紧后会被误判成缺课的日 = 13 个
--   little-growth-family-001：2026-11-06(2 条) / 11-09(47) / 11-11(5) / 11-12(14) / 11-14(35)
--                             11-15(27) / 11-16(15) / 11-17(5) / 11-18(5) / 11-20(70)
--   r5-selftest-family    ：2026-11-09(19) / 11-11(10) / 11-13(2)
-- 这些日没有任何 course-complete / 整轮 course-attempt —— 不保留就是让孩子重做已完成的课。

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
  SELECT CASE
    WHEN EXISTS (
      SELECT 1 FROM public.growth_learning_records r
       WHERE r.family_id = p_family AND r.subject = p_subject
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
      SELECT 1 FROM public.growth_learning_records r
       WHERE r.family_id = p_family AND r.subject = p_subject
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
      SELECT 1 FROM public.growth_learning_records r
       WHERE r.family_id = p_family AND r.subject = p_subject
         AND r.record_type = 'makeup-exam'
         AND coalesce((r.record_data ->> 'passed')::boolean, false)
         AND (r.record_data ->> 'month') = p_month
         AND public.r5_safe_int(r.record_data ->> 'source_day') = p_day
    ) THEN 'makeup-exam'
    WHEN EXISTS (
      SELECT 1 FROM public.growth_learning_records r
       WHERE r.family_id = p_family AND r.subject = p_subject
         AND r.record_type = 'answer'
         AND coalesce(r.record_data -> 'answer' ->> 'date', r.record_data ->> 'date') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         AND coalesce(r.record_data -> 'answer' ->> 'date', r.record_data ->> 'date')::date < DATE '2026-12-12'
         AND left(coalesce(r.record_data -> 'answer' ->> 'date', r.record_data ->> 'date'), 7) = p_month
         AND public.r5_safe_int(right(coalesce(r.record_data -> 'answer' ->> 'date', r.record_data ->> 'date'), 2)) = p_day
    ) THEN 'legacy-answer'
    ELSE NULL
  END
$function$;

REVOKE ALL ON FUNCTION public.r5_course_day_covered_basis(text, text, text, int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_course_day_covered_basis(text, text, text, int) FROM anon, authenticated;

COMMENT ON FUNCTION public.r5_course_day_covered_basis(text, text, text, int) IS
  '某家庭某月某科某日的覆盖来源：course-complete / course-attempt / makeup-exam / legacy-answer / null。'
  'legacy-answer 仅用于 2026-12-12 之前的历史日（保留既有已完成记录，不冒充整课核实结论）。只读、内部调用。';

CREATE OR REPLACE FUNCTION public.r5_course_day_covered(
  p_family  text,
  p_month   text,
  p_subject text,
  p_day     int
) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT public.r5_course_day_covered_basis(p_family, p_month, p_subject, p_day) IS NOT NULL;
$function$;

REVOKE ALL ON FUNCTION public.r5_course_day_covered(text, text, text, int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_course_day_covered(text, text, text, int) FROM anon, authenticated;

COMMENT ON FUNCTION public.r5_course_day_covered(text, text, text, int) IS
  '某家庭某月某科某日是否已完成（= basis 非空）。严格口径 + 历史日 legacy-answer 兼容；'
  '逐题 answer 在 2026-12-12 起不再算整课（SUPERVISOR-1419 7646214181 / SUPERVISOR-1620 7648108167）。';
