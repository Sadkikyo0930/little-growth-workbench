-- ============================================================================
-- 20261211_weekly_paper_fallback_rollback.sql —— 还原 `20261211_weekly_paper_fallback.sql`
--
-- 逐字节还原生产原函数（正文取自生产 `pg_proc.prosrc` 的只读实测，见
-- docs/v6-assessment-key-registry-20261211.md §2.2）。
-- 只还原一个函数；不碰答案键注册表、不碰任何成绩行。
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.r5_weekly_paper_for_exam(p_exam_date date)
RETURNS text
LANGUAGE sql
STABLE
AS $function$
  SELECT CASE p_exam_date::text
    WHEN '2026-11-22' THEN '2026-11-15'
    WHEN '2026-11-29' THEN '2026-11-22'
    WHEN '2026-12-06' THEN '2026-11-29'
    ELSE to_char(p_exam_date - 7, 'YYYY-MM-DD')
  END;
$function$;

COMMENT ON FUNCTION public.r5_weekly_paper_for_exam(date) IS NULL;

COMMIT;

-- 还原后 `r5_weekly_paper_for_exam('2026-12-13')` 重新返回 '2026-12-06'（未登记 → UNKNOWN_PAPER）。
