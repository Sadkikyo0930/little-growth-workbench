-- ⚠️ 已被取代（SUPERVISOR-1516 `7668048453`）：本文件含**无条件 DROP**，不得用于生产发布回滚。
--    生产回滚请用：db/candidates/20261213_r5_monthly_presnapshot.sql（前滚前快照）
--                 + db/candidates/20261213_r5_monthly_restore_guarded.sql（按 run_id 还原 / 条件 DROP）。
--    本文件仅作历史档案保留（隔离演练/审计用），不再列入发布清单。
-- 回滚：恢复 2026-12-11 候选的 r5_course_day_covered（不含 legacy-answer 兼容分支）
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
  SELECT EXISTS (
    SELECT 1
      FROM public.growth_learning_records r
     WHERE r.family_id = p_family
       AND r.subject = p_subject
       AND (
         -- (1) 真实课程记录（SUPERVISOR-1419 `7646214181` 第 2 项：只认原有真实完成凭证）
         --     · `course-complete` = 正式完成凭证（客户端只在真实完成该课后写 v6Course.subjects，
         --       再由 family-auto-sync 上传为 course-complete）。原口径**漏了它**，本轮补上。
         --     · `course-attempt` = 整轮交卷记录：必须有**整轮计数证据**（total>=5 且 correct 在 0..total），
         --       与 attempt-upload-policy.legacyVerifiedBest 的 MIN_ROUND_TOTAL 同一口径；
         --       `{date,subject}` 这类没有题量的残缺行 = 练了几题就退出，不算整课。
         --       （不额外要求 attempt_id：旧客户端整轮行可能没有该字段，强制会有历史回归。）
         --     · `answer` = **逐题**记录（一行一题）。一条 answer 就把整日算完成 =
         --       「孩子只答一题退出也算那天学完了」，比原规则宽 → 本轮移出覆盖集合。
         --       历史日若只有 answer，该日按「缺课」处理，孩子走既有派生补测（不新增人工审批）。
         (r.record_type = 'course-complete'
          AND r.learning_day BETWEEN 1 AND 31
          AND r.learning_day = p_day
          -- 月份归属优先级：跨月显式 month > 完成时刻 completed_at 的年月前缀 > 上传时间（created_at）
          -- 为什么不能只用 created_at：11 月的课在 12 月才补传时，created_at 已是 12 月，
          -- 会让「真实的 11 月完成」被判成没完成（历史月资格被误判成缺课）。
          AND CASE
                WHEN (r.record_data ->> 'month') ~ '^[0-9]{4}-[0-9]{2}$'
                  THEN r.record_data ->> 'month' = p_month
                WHEN left(coalesce(r.record_data ->> 'completed_at', ''), 7) ~ '^[0-9]{4}-[0-9]{2}$'
                  THEN left(r.record_data ->> 'completed_at', 7) = p_month
                ELSE to_char((r.created_at AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM') = p_month
              END)
          OR (r.record_type = 'course-attempt'
              AND public.r5_safe_int(r.record_data ->> 'total') >= 5
              AND public.r5_safe_int(r.record_data ->> 'correct') BETWEEN 0
                  AND public.r5_safe_int(r.record_data ->> 'total')
              AND (
                CASE
                  WHEN r.record_data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}[-:][0-9]{1,2}$'
                    THEN left(r.record_data ->> 'date', 7) = p_month
                     AND (regexp_replace(r.record_data ->> 'date', '^[0-9]{4}-[0-9]{2}[-:]', ''))::int = p_day
                  WHEN r.learning_day BETWEEN 1 AND 31
                    THEN to_char((r.created_at AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM') = p_month
                     AND r.learning_day = p_day
                  ELSE false
                END))
         -- (2) MAKEUP-DAYPAPER-20261212: a PASSED makeup exam means that missed course day is made up.
         --     Why it must count: makeup eligibility is defined as "that day has no course record";
         --     if completing it still did not count as covered, the child would deadlock:
         --     missing day -> monthly refused -> makeup done -> monthly still refused.
         --     Only passed=true counts: a failed attempt does not cover, so the child can retake
         --     (the "first upload, then only higher score overwrites" rule is unchanged).
         OR (r.record_type = 'makeup-exam'
             AND coalesce((r.record_data ->> 'passed')::boolean, false)
             AND (r.record_data ->> 'month') = p_month
             AND public.r5_safe_int(r.record_data ->> 'source_day') = p_day)
       )
  );
$function$;

DROP FUNCTION IF EXISTS public.r5_course_day_covered_basis(text, text, text, int);
