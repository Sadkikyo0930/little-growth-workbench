CREATE OR REPLACE FUNCTION public.r5_weekly_paper_for_exam(p_exam_date date)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE p_exam_date::text
    WHEN '2026-11-22' THEN '2026-11-15'
    WHEN '2026-11-29' THEN '2026-11-22'
    WHEN '2026-12-06' THEN '2026-11-29'
    ELSE to_char(p_exam_date - 7, 'YYYY-MM-DD')
  END;
$function$
