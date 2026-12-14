-- AGO-WB-REAL-002 / LEARNING-CYCLE-ROUND（月测按「30 天学习周期轮次」管理，取消日历月份资格门槛）
-- 指令：OWNER-RULING-LEARNING-CYCLE-NOT-CALENDAR-20261214 `7696149446`（2026-12-14T10:52:51Z）
--       领取回执 `7696427759`（唯一一次）
--
-- 老板裁决原文要点（本文件唯一依据）：
--   1) 第一轮学习进度达到 30/30，且第 30 天当天安排课程真实完成后，第二天开放四科月测；
--   2) 第一轮月测使用目前唯一已发布的四科试卷；库内标签 `2026-11` 只是**旧标签**，
--      不得据此判定过期、拒绝进入或要求补做 11 月课程；成绩仍关联这套实际使用的试卷，
--      保留每科 20 题、80% 达标线、重考与更高分覆盖规则；
--   3) 以后不再按 2026-11 / 2026-12 / 2027-01 等日历月份决定学习资格、月测开放、
--      试卷是否过期或是否可考；不允许因完成 30 天时已跨月而出现无卷可考；
--   4) 试卷按学习周期/轮次管理（第 1 轮 / 第 2 轮 …），新一轮只有对应试卷真实制作并发布后才可用；
--   5) 不再用 HISTORY_MONTH_CLOSED / UNKNOWN_PAPER 这类日历护栏阻止第一轮孩子参加已发布试卷；
--   6) 不改题目内容、每科 20 题、80% 线、学习日内容、周测、碎片、赛车、家长放行、12 月课表冻结；
--      不补造课程完成或答题成绩。
--
-- ─────────────────────────────────────────────────────────────────────────────
-- 本文件以**生产现网**为基线（不是以未合并的 ae381b30 / 2f750a9 为基线）：
--   生产只读核对（2026-12-14T11:0xZ，写入 0 行 0 对象）：
--     · r5_month_course_qualification  2,942 字符，PROGRAM_30DAY_GATE_V1 命中 0、FUTURE_MONTH 命中 1409
--       ⇒ 线上仍是「按月计划逐日覆盖」旧口径；30 天门槛候选**未上线**
--     · r5_child_record_assessment    11,458 字符，含 not_monthly_namespace / UNKNOWN_PAPER / FUTURE_MONTH
--       ⇒ 线上仍是「月份命名空间」旧口径；sub_reason 透出候选**未上线**
--     · r5_exam_papers                4 行，全部 paper_id='month-2026-11'，四科各 20 题，
--                                     created_at 2026-12-14 08:16:04+08（同一批发布 ⇒ 天然是「第 1 轮」）
--     · r5_subject_template           30 行，day_index 1..30；day30 = ["语文","数学"]
--     · r5_family_progress            真实家庭 authoritative_day=18（previous 17，last_advanced_on 12-13）
--     · r5_advance_day                函数体内 `IF prog.authoritative_day >= 30 THEN RETURN max_day_reached`
--                                     ⇒ 进度日**硬封顶 30**（第 2 轮及以后当前不可达，见文末「已知限制」）
--
-- 因此本文件**自带** 30 天门槛与 sub_reason 透出（合并进 RPC），不依赖前两份候选的 SQL 执行顺序。
--
-- 本文件做 5 件事（零数据写入、零新增表、零 DROP、零表结构变更）：
--   ① 新增 r5_assessment_rounds()            —— 已发布轮次清单（由「同 label 的四科卷为一套」派生，按发布先后编号）
--   ② 新增 r5_assessment_round_papers(int)   —— 第 N 轮的卷归属（round → 每科实际 paper_id）
--   ③ 新增 r5_assessment_paper_round(text)   —— 卷/轮互认（'round-1' 或旧标签 'month-2026-11' → 同一轮）
--   ④ 重定义 r5_month_course_qualification   —— LEARNING_CYCLE_GATE_V1：只按学习周期判定，
--                                               删除 FUTURE_MONTH / HISTORY_MONTH_CLOSED；
--                                               本轮无已发布卷 → PAPER_NOT_PUBLISHED
--   ⑤ 重定义 r5_child_record_assessment      —— 卷归属/月份过滤改为轮次解析；成绩仍按**实际使用的试卷**记账；
--                                               追加资格回执 12 键透出（前端文案依赖）
--   另：重定义 r5_child_assessment_best      —— 读路径同步接受 'round-N'（否则成绩读不回来）
--
-- 明确不做：
--   · 不改 r5_exam_papers 的任何一行、不改其 CHECK 约束（旧标签保留为**存储标识**，
--     只作为卷的 id，不再参与任何资格判定）；
--   · 不改 r5_advance_day 的 30 天封顶、不改学习日内容、不改 12 月课表冻结；
--   · 不改每科题量（20）/ 80% 线（correct*100 >= total*80）/ 成绩覆盖（更高分覆盖、已达标不被低分覆盖）；
--   · 不碰周测、碎片、赛车、家长放行、身份隔离、跨设备同步；
--   · 不写 growth_learning_records、不补造完成或成绩、不迁移历史数据。
--
-- 回退：db/candidates/20261214_r5_learning_cycle_round_rollback.sql
--   （逐字退回生产现网 3 个函数 + 删除本文件新增的 3 个只读解析函数）

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- ① 已发布轮次清单：同一 label 的四科卷 = 一套；按最早发布时间编号（同刻按 label 升序）
--    只读、派生、不落库：没有任何「轮次表」需要维护，发布新卷自动成为下一轮。
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.r5_assessment_rounds()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH sets AS (
    SELECT p.month                       AS paper_label,
           min(p.created_at)             AS first_published_at,
           jsonb_object_agg(p.subject, p.paper_id ORDER BY p.subject) AS papers,
           count(DISTINCT p.subject)     AS subject_count,
           min(p.item_count)             AS item_min,
           max(p.item_count)             AS item_max
      FROM public.r5_exam_papers p
     GROUP BY p.month
  ), ranked AS (
    SELECT s.*,
           row_number() OVER (ORDER BY s.first_published_at, s.paper_label) AS round_no
      FROM sets s
  )
  SELECT coalesce(jsonb_agg(
           jsonb_build_object(
             'round',          r.round_no,
             'round_label',    '第' || r.round_no || '轮30天学习测评',
             'paper_label',    r.paper_label,
             'papers',         r.papers,
             'subject_count',  r.subject_count,
             'item_count_min', r.item_min,
             'item_count_max', r.item_max,
             'published',      r.subject_count = 4,
             'gate_day',       30 * r.round_no,
             'published_at',   to_char(r.first_published_at AT TIME ZONE 'Asia/Shanghai',
                                       'YYYY-MM-DD"T"HH24:MI:SS')
           ) ORDER BY r.round_no), '[]'::jsonb)
    FROM ranked r;
$function$;

COMMENT ON FUNCTION public.r5_assessment_rounds() IS
  '已发布月测轮次清单（派生：同 label 的四科卷为第 N 轮；按发布先后编号）。只读，无落库。';

-- ─────────────────────────────────────────────────────────────────────────────
-- ② 第 N 轮的卷归属：round → 每科实际使用的 paper_id（第一轮即现有唯一已发布四科卷）
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.r5_assessment_round_papers(p_round integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_hit jsonb;
BEGIN
  IF p_round IS NULL OR p_round < 1 THEN
    RETURN NULL;
  END IF;
  SELECT e INTO v_hit
    FROM jsonb_array_elements(public.r5_assessment_rounds()) e
   WHERE (e ->> 'round')::int = p_round
   LIMIT 1;
  RETURN v_hit;
END;
$function$;

COMMENT ON FUNCTION public.r5_assessment_round_papers(integer) IS
  '第 N 轮 30 天测评的卷归属（每科 paper_id + published + gate_day）。轮次不存在返回 NULL。';

-- ─────────────────────────────────────────────────────────────────────────────
-- ③ 卷/轮互认：'round-1'、'month-2026-11'（旧标签）、或卷 id 本身 → 同一轮的归属对象
--    「旧标签只是旧标签」的唯一实现点：这里只做 id ↔ 轮次映射，不判过期、不判月份。
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.r5_assessment_paper_round(p_paper text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_in  text := lower(btrim(coalesce(p_paper, '')));
  v_hit jsonb;
BEGIN
  IF v_in = '' THEN
    RETURN NULL;
  END IF;

  /* 轮次写法：round-1 / round-01（规范化十进制，16 轮以内足够） */
  IF v_in ~ '^round-[0-9]{1,2}$' THEN
    RETURN public.r5_assessment_round_papers(substr(v_in, 7)::int);
  END IF;

  /* 旧标签写法：month-YYYY-MM（= r5_exam_papers.month，仅作卷的存储标识） */
  IF v_in ~ '^month-[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    SELECT e INTO v_hit
      FROM jsonb_array_elements(public.r5_assessment_rounds()) e
     WHERE (e ->> 'paper_label') = substr(v_in, 7)
     LIMIT 1;
    RETURN v_hit;
  END IF;

  /* 直接给某科 paper_id（与 label 同形的历史形态）也认 */
  SELECT e INTO v_hit
    FROM jsonb_array_elements(public.r5_assessment_rounds()) e
   WHERE e -> 'papers' @> jsonb_build_object('cn', p_paper)
      OR e -> 'papers' @> jsonb_build_object('ma', p_paper)
      OR e -> 'papers' @> jsonb_build_object('en', p_paper)
      OR e -> 'papers' @> jsonb_build_object('sc', p_paper)
   LIMIT 1;
  RETURN v_hit;
END;
$function$;

COMMENT ON FUNCTION public.r5_assessment_paper_round(text) IS
  '卷/轮互认：round-N 或旧标签 month-YYYY-MM → 该卷所属轮次归属。不做任何过期/月份判定。';

-- ─────────────────────────────────────────────────────────────────────────────
-- ④ 月测资格：LEARNING_CYCLE_GATE_V1
--    判定链（唯一）：轮次可解析 → 该轮该科有已发布卷 → 学习进度 ≥ 30×N
--      → 第 30×N 天当天安排科目都有真实 course-complete → 完成日次日（上海 00:00）开放
--    删除的旧口径：FUTURE_MONTH（未来月）、HISTORY_MONTH_CLOSED（历史月不回开）、PLAN_MISSING（月计划覆盖）
--    签名不变（text,text,text）：第三个入参 p_month 现在是「卷/轮标识」，
--      调用方传 'round-1' 或旧标签都可以；r5_child_record_assessment 两种都会传通。
-- ─────────────────────────────────────────────────────────────────────────────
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
  c_days_per_round constant integer := 30;   -- 一轮 = 30 个学习进度日（裁决第 1 条）
  v_now_sh    date := (now() AT TIME ZONE 'Asia/Shanghai')::date;
  v_now_month text := to_char((now() AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM');
  v_scode     text;                -- 规范化科目代码 cn/ma/en/sc
  v_subs      text[];              -- 该科别名集合（历史中文口径 ↔ 代码，读取时等价）
  v_round_set jsonb;               -- 卷/轮归属对象
  v_round     integer;
  v_gate      integer;
  v_paper     text;                -- 该轮该科实际使用的 paper_id
  v_prog      integer;
  v_need      jsonb := '[]'::jsonb;
  v_have      jsonb := '[]'::jsonb;
  v_missing   jsonb := '[]'::jsonb;
  v_done_on   date;
  v_unlock    date;
  v_policy    text := 'LEARNING_CYCLE_GATE_V1';
  v_base      jsonb;
BEGIN
  /* ① 入参护栏（与现网同形，但不再有「月份越界」这一类） */
  IF p_family IS NULL OR p_family = '' THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_FAMILY', 'policy', v_policy);
  END IF;

  v_scode := CASE lower(btrim(coalesce(p_subject, '')))
               WHEN 'cn' THEN 'cn' WHEN '语文' THEN 'cn' WHEN 'chinese' THEN 'cn'
               WHEN 'ma' THEN 'ma' WHEN '数学' THEN 'ma'
               WHEN 'en' THEN 'en' WHEN '英语' THEN 'en'
               WHEN 'sc' THEN 'sc' WHEN '科学' THEN 'sc'
               ELSE NULL END;
  IF v_scode IS NULL THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_SUBJECT',
                              'subject_input', p_subject, 'policy', v_policy);
  END IF;
  v_subs := ARRAY[v_scode,
    CASE v_scode WHEN 'cn' THEN '语文' WHEN 'ma' THEN '数学'
                 WHEN 'en' THEN '英语' ELSE '科学' END];
  IF v_scode = 'cn' THEN
    v_subs := v_subs || 'chinese'::text;
  END IF;

  /* ② 卷/轮解析：解析不出来 = 这一轮确实没有已发布卷（fail-closed，但不是「月份不对」） */
  v_round_set := public.r5_assessment_paper_round(p_month);
  IF v_round_set IS NULL THEN
    RETURN jsonb_build_object(
      'qualified', false, 'reason', 'PAPER_NOT_PUBLISHED',
      'sub_reason', 'PAPER_NOT_PUBLISHED',
      'paper_input', p_month, 'subject', v_scode, 'subject_input', p_subject,
      'policy', v_policy, 'server_month', v_now_month, 'server_date', to_char(v_now_sh, 'YYYY-MM-DD'),
      'next_step', 'WAIT_FOR_PAPER');
  END IF;

  v_round := (v_round_set ->> 'round')::int;
  v_gate  := coalesce((v_round_set ->> 'gate_day')::int, c_days_per_round * v_round);
  v_paper := v_round_set -> 'papers' ->> v_scode;

  v_base := jsonb_build_object(
    'month', p_month,                 -- 兼容字段：仍是调用方传入的卷/轮标识
    'round', v_round,
    'round_label', v_round_set ->> 'round_label',
    'paper', v_paper,
    'paper_label', v_round_set ->> 'paper_label',
    'subject', v_scode, 'subject_input', p_subject,
    'server_month', v_now_month, 'server_date', to_char(v_now_sh, 'YYYY-MM-DD'),
    'policy', v_policy, 'gate_day', v_gate, 'days_per_round', c_days_per_round,
    'no_makeup', true);

  IF v_paper IS NULL THEN
    /* 轮次在，但该科没有卷：如实说「缺这一科」，不当成资格不通过 */
    RETURN v_base || jsonb_build_object(
      'qualified', false, 'reason', 'PAPER_SUBJECT_MISSING',
      'sub_reason', 'PAPER_SUBJECT_MISSING', 'next_step', 'WAIT_FOR_PAPER');
  END IF;

  /* ③ 服务端权威学习进度日（前端「学习第 X/30 天」的真正来源；不读日历、不读月计划） */
  SELECT f.authoritative_day INTO v_prog
    FROM public.r5_family_progress f
   WHERE f.family_id = p_family;
  IF NOT FOUND THEN
    RETURN v_base || jsonb_build_object(
      'qualified', false, 'reason', 'COURSE_INCOMPLETE',
      'sub_reason', 'PROGRESS_UNINITIALIZED', 'progress_day', NULL,
      'next_step', 'CONTINUE_COURSE');
  END IF;
  v_prog := coalesce(v_prog, 0);

  IF v_prog < v_gate THEN
    RETURN v_base || jsonb_build_object(
      'qualified', false, 'reason', 'COURSE_INCOMPLETE',
      'sub_reason', 'PROGRESS_NOT_30',
      'progress_day', v_prog, 'progress_label', format('%s/%s', v_prog, v_gate),
      'remaining_days', v_gate - v_prog,
      'day30_passed', false, 'waived_history_days', true, 'no_makeup', true,
      'next_step', 'CONTINUE_COURSE');
  END IF;

  /* ④ 第 v_gate 天当天真实排课（r5_subject_template 是课程日序号 → 科目的权威表） */
  SELECT coalesce(jsonb_agg(DISTINCT s ORDER BY s), '[]'::jsonb) INTO v_need
    FROM public.r5_subject_template t,
         LATERAL jsonb_array_elements_text(coalesce(t.subjects, '[]'::jsonb)) s
   WHERE t.day_index = v_gate;

  /* 兜底：模板缺该行时，取该家同 day_index 的已发布日计划科目（仍不读月计划/日历） */
  IF jsonb_array_length(v_need) = 0 THEN
    SELECT coalesce(p.subjects, '[]'::jsonb) INTO v_need
      FROM public.r5_daily_plan p
     WHERE p.family_id = p_family AND p.day_index = v_gate
     ORDER BY p.study_date DESC
     LIMIT 1;
    v_need := coalesce(v_need, '[]'::jsonb);
  END IF;

  /* ⑤ 当天完成证据：只认服务端派生的 course-complete（家长放行/手动跳过不产生该行） */
  WITH want AS (
    SELECT x AS subj FROM jsonb_array_elements_text(v_need) x
  ), got AS (
    SELECT w.subj,
           max((left(coalesce(r.record_data ->> 'completed_at', ''), 10))::date) AS done_on
      FROM want w
      JOIN public.growth_learning_records r
        ON r.family_id = p_family
       AND r.record_type = 'course-complete'
       AND r.learning_day = v_gate
       AND (
             r.subject = w.subj
          OR r.subject = ANY (ARRAY[CASE w.subj WHEN '语文' THEN 'cn' WHEN '数学' THEN 'ma'
                                              WHEN '英语' THEN 'en' ELSE 'sc' END,
                                    CASE w.subj WHEN '语文' THEN 'chinese' ELSE NULL END]::text[])
       )
       AND left(coalesce(r.record_data ->> 'completed_at', ''), 10) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     GROUP BY w.subj
  )
  SELECT coalesce(jsonb_agg(subj ORDER BY subj), '[]'::jsonb), max(done_on)
    INTO v_have, v_done_on
    FROM got;

  SELECT coalesce(jsonb_agg(x ORDER BY x), '[]'::jsonb) INTO v_missing
    FROM (SELECT x FROM jsonb_array_elements_text(v_need) x
          WHERE x NOT IN (SELECT y FROM jsonb_array_elements_text(v_have) y)) m;

  IF jsonb_array_length(v_need) = 0 THEN
    /* 无法确定当天排课 = 不能证明「当天课程已完成」→ fail-closed（不猜、不放行） */
    RETURN v_base || jsonb_build_object(
      'qualified', false, 'reason', 'COURSE_INCOMPLETE',
      'sub_reason', 'DAY30_PLAN_UNKNOWN', 'progress_day', v_prog,
      'day30_subjects', v_need, 'day30_completed_subjects', v_have,
      'next_step', 'CONTINUE_COURSE');
  END IF;

  IF jsonb_array_length(v_missing) > 0 OR v_done_on IS NULL THEN
    RETURN v_base || jsonb_build_object(
      'qualified', false, 'reason', 'COURSE_INCOMPLETE',
      'sub_reason', 'DAY30_NOT_COMPLETED', 'progress_day', v_prog,
      'day30_subjects', v_need, 'day30_completed_subjects', v_have,
      'day30_missing_subjects', v_missing,
      'day30_passed', false, 'next_step', 'CONTINUE_COURSE');
  END IF;

  /* ⑥ 「第二天开放」：完成日次日 00:00（上海）起可进月测；同日不提前放行 */
  v_unlock := v_done_on + 1;
  IF v_done_on > v_now_sh THEN
    RETURN v_base || jsonb_build_object(
      'qualified', false, 'reason', 'COURSE_INCOMPLETE',
      'sub_reason', 'DAY30_EVIDENCE_INVALID', 'progress_day', v_prog,
      'day30_done_on', to_char(v_done_on, 'YYYY-MM-DD'),
      'next_step', 'CONTINUE_COURSE');
  END IF;
  IF v_now_sh < v_unlock THEN
    RETURN v_base || jsonb_build_object(
      'qualified', false, 'reason', 'COURSE_INCOMPLETE',
      'sub_reason', 'DAY30_DONE_UNLOCK_NEXT_DAY', 'progress_day', v_prog,
      'day30_passed', true, 'day30_done_on', to_char(v_done_on, 'YYYY-MM-DD'),
      'unlock_on', to_char(v_unlock, 'YYYY-MM-DD'),
      'next_step', 'CONTINUE_COURSE');
  END IF;

  /* ⑦ 通过：**不再有**「当前月 / 完成当月」这类日历范围判定（裁决第 3、5 条） */
  RETURN v_base || jsonb_build_object(
    'qualified', true, 'reason', 'PROGRAM_30DAY_COMPLETE',
    'sub_reason', NULL,
    'progress_day', v_prog, 'progress_label', format('%s/%s', v_prog, v_gate),
    'day30_passed', true,
    'day30_subjects', v_need, 'day30_completed_subjects', v_have,
    'day30_done_on', to_char(v_done_on, 'YYYY-MM-DD'),
    'unlock_on', to_char(v_unlock, 'YYYY-MM-DD'),
    'unlocked_since', to_char(v_unlock, 'YYYY-MM-DD'),
    'four_subjects_open', true,
    'waived_history_days', true, 'no_makeup', true,
    'scheduled_days', NULL, 'covered_days', NULL, 'missing_days', '[]'::jsonb,
    'next_step', 'MONTHLY_ASSESSMENT');
END $function$;

REVOKE ALL ON FUNCTION public.r5_month_course_qualification(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_month_course_qualification(text, text, text) FROM anon, authenticated;

COMMENT ON FUNCTION public.r5_month_course_qualification(text, text, text) IS
  'LEARNING_CYCLE_GATE_V1：月测资格按 30 天学习周期轮次判定（30xN 进度 + 当天真实完成 + 次日开放），不使用日历月份。';

-- ─────────────────────────────────────────────────────────────────────────────
-- ⑤ 读路径：最佳成绩按「实际使用的试卷」记账，因此也接受 round-N
--    （否则前端交卷后用 round-1 读回成绩会 BAD_INPUT）
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.r5_child_assessment_best(p_family text, p_month text, p_subject text, p_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid      text;
  v_kind     text := lower(coalesce(p_kind, ''));
  v_in       text := lower(btrim(coalesce(p_month, '')));
  v_round_set jsonb;
  v_label    text;
  v_round    integer;
  v_prefix   text;
  v_best     jsonb;
  v_attempts int := 0;
BEGIN
  v_uid := nullif(auth.jwt() ->> 'sub', '');
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('status', 'UNAUTHENTICATED', 'rows', '[]'::jsonb);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.growth_family_members m
     WHERE m.family_id = p_family AND m.user_id = v_uid
  ) THEN
    RETURN jsonb_build_object('status', 'FORBIDDEN_FAMILY', 'rows', '[]'::jsonb);
  END IF;
  IF v_kind <> 'monthly' THEN
    RETURN jsonb_build_object('status', 'KIND_NOT_IN_THIS_RELEASE',
      'reason', 'makeup_excluded_from_monthly_release',
      'kind', v_kind, 'allowed_kinds', jsonb_build_array('monthly'), 'rows', '[]'::jsonb);
  END IF;

  /* 轮次写法先解析成实际卷标签；旧标签原样使用（值域校验保留，只放宽到两种写法） */
  IF v_in ~ '^round-[0-9]{1,2}$' THEN
    v_round_set := public.r5_assessment_round_papers(substr(v_in, 7)::int);
    IF v_round_set IS NULL THEN
      RETURN jsonb_build_object('status', 'PAPER_NOT_PUBLISHED', 'round_input', p_month,
                                'rows', '[]'::jsonb, 'best', 'null'::jsonb, 'gate', 0.8);
    END IF;
    v_label := v_round_set ->> 'paper_label';
    v_round := (v_round_set ->> 'round')::int;
  ELSIF v_in ~ '^month-[0-9]{4}-[0-9]{2}$' THEN
    v_label := substr(v_in, 7);
    v_round_set := public.r5_assessment_paper_round(p_month);
    v_round := CASE WHEN v_round_set IS NULL THEN NULL ELSE (v_round_set ->> 'round')::int END;
  ELSIF v_in ~ '^[0-9]{4}-[0-9]{2}$' THEN
    v_label := v_in;
    v_round_set := public.r5_assessment_paper_round('month-' || v_in);
    v_round := CASE WHEN v_round_set IS NULL THEN NULL ELSE (v_round_set ->> 'round')::int END;
  ELSE
    RETURN jsonb_build_object('status', 'BAD_INPUT', 'rows', '[]'::jsonb);
  END IF;

  IF p_subject NOT IN ('cn','ma','en','sc') OR v_label !~ '^[0-9]{4}-[0-9]{2}$' THEN
    RETURN jsonb_build_object('status', 'BAD_INPUT', 'rows', '[]'::jsonb);
  END IF;

  v_prefix := 'v6-assess-' || v_kind || '-' || p_family || '-' || v_label || '-' || p_subject || '-';

  SELECT count(*) INTO v_attempts
    FROM public.growth_learning_records r
   WHERE r.family_id = p_family AND r.record_id LIKE v_prefix || '%';

  SELECT to_jsonb(x) INTO v_best FROM (
    SELECT r.record_id,
           r.record_type,
           (r.record_data ->> 'correct')::int AS correct,
           (r.record_data ->> 'total')::int   AS total,
           (r.record_data ->> 'score')::numeric AS score,
           (r.record_data ->> 'passed')::boolean AS passed,
           r.record_data ->> 'paper' AS paper,
           r.record_data ->> 'round' AS round,
           r.record_data ->> 'recorded_at' AS recorded_at
      FROM public.growth_learning_records r
     WHERE r.family_id = p_family AND r.record_id LIKE v_prefix || '%'
     ORDER BY (r.record_data ->> 'score')::numeric DESC, r.record_id ASC
     LIMIT 1
  ) x;

  RETURN jsonb_build_object(
    'status', 'OK',
    'kind', v_kind, 'month', v_label, 'round', v_round, 'subject', p_subject,
    'attempts', v_attempts,
    'best', coalesce(v_best, 'null'::jsonb),
    'gate', 0.8
  );
END;
$function$;

COMMENT ON FUNCTION public.r5_child_assessment_best(text, text, text, text) IS
  '月测最佳成绩（按实际使用的试卷标签记账）；p_month 接受 round-N 或 month-YYYY-MM / YYYY-MM。80% 线与覆盖规则不变。';

-- ─────────────────────────────────────────────────────────────────────────────
-- ⑥ 交卷 RPC：卷归属由轮次解析，资格由学习周期判定，成绩记账到实际使用的试卷
--    与生产现网逐字相比只动这几处：
--      · 卷 id 命名空间放宽为 round-N 或 month-YYYY-MM（旧标签仍可交）
--      · 删除 FUTURE_MONTH 拦截（日历月不再是资格）
--      · 资格调用改为按轮次标签
--      · 答题证据不再按月份过滤（没有日历月份概念后，月界过滤会让跨月完成的孩子判 EVIDENCE_MISSING）
--      · 记录追加 round / cycle_label / paper_label（成绩仍归属实际使用的试卷）
--    题量、判分、80% 线、幂等键形式、更高分读取一律不变。
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.r5_child_record_assessment(p_family text, p_device text, p_paper text, p_subject text, p_kind text, p_source_day integer, p_answers jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid         text;
  v_role        text;
  v_round_set   jsonb;
  v_round       integer;
  v_paper_label text;             -- 实际使用的试卷（库内存储标识，旧标签只是 id）
  v_paper_sub   text;             -- 该轮该科实际 paper_id（= label 的卷 id）
  v_now_month   text := to_char((now() AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM');
  v_gate        numeric := 0.8;             -- 80% 达标线写死，不从入参取
  v_key         jsonb;
  v_submitted   int;
  v_total       int;
  v_correct     int := 0;
  v_ratio       numeric;
  v_passed      boolean;
  v_score       numeric;
  v_record_id   text;
  v_prefix      text;
  v_detail      jsonb := '{}'::jsonb;
  v_evidence    int := 0;
  v_ins         int := 0;
  v_best        numeric;
  v_kind        text := lower(coalesce(p_kind, ''));
  v_qual        jsonb;
  v_subs        text[];   -- 本科目等价别名集合（代码 + 历史中文口径）
  v_scode       text;     -- 规范化科目代码 cn/ma/en/sc
  v_digest      text;         -- 可选：客户端回传的卷版本（月测不做版本闸门，仅记录）
  v_answers     jsonb;        -- 解封套后的逐题作答
BEGIN
  -- ▼ 1. 身份：只认当前会话 JWT，不接受调用方自报 uid
  v_uid := nullif(auth.jwt() ->> 'sub', '');
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('status', 'UNAUTHENTICATED', 'zero_write', true);
  END IF;

  IF p_family IS NULL OR p_family = '' OR p_family !~ '^[A-Za-z0-9_-]{4,60}$' THEN
    RETURN jsonb_build_object('status', 'BAD_FAMILY', 'zero_write', true);
  END IF;

  -- ▼ 2. 复用**生产既有**身份守卫（会话 JWT + 家庭成员，跨家庭抛错），在任何写之前返回
  BEGIN
    PERFORM public.r5_assert_member(p_family, false);
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('status', 'FORBIDDEN_FAMILY',
      'reason', 'r5_assert_member_rejected', 'sqlstate', SQLSTATE, 'zero_write', true);
  END;

  SELECT m.member_role INTO v_role
    FROM public.growth_family_members m
   WHERE m.family_id = p_family
     AND m.user_id = v_uid;

  -- ▼ 2b. 设备撤销守卫（设备不是认证凭证，只做纵深防御与审计）
  IF p_device IS NULL OR p_device !~ '^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$' THEN
    RETURN jsonb_build_object('status', 'BAD_DEVICE', 'zero_write', true);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.r5_device d
     WHERE d.device_uid = p_device
       AND d.family_id = p_family
       AND d.revoked_at IS NULL
  ) THEN
    RETURN jsonb_build_object('status', 'DEVICE_REVOKED',
      'device', p_device, 'zero_write', true);
  END IF;

  -- SUBJECT-ALIAS（SUPERVISOR 7683847124）：入参接受代码 cn/ma/en/sc 或生产历史中文口径。
  v_scode := CASE lower(btrim(coalesce(p_subject, '')))
               WHEN 'cn' THEN 'cn' WHEN '语文' THEN 'cn'
               WHEN 'ma' THEN 'ma' WHEN '数学' THEN 'ma'
               WHEN 'en' THEN 'en' WHEN '英语' THEN 'en'
               WHEN 'sc' THEN 'sc' WHEN '科学' THEN 'sc'
               ELSE NULL END;
  IF v_scode IS NULL THEN
    RETURN jsonb_build_object('status', 'BAD_SUBJECT', 'zero_write', true);
  END IF;
  v_subs := ARRAY[v_scode,
    CASE v_scode WHEN 'cn' THEN '语文' WHEN 'ma' THEN '数学'
                 WHEN 'en' THEN '英语' ELSE '科学' END];

  -- ▼ 3. 类型闸门（SUPERVISOR-1516）：本发布**只有月测**（补测已撤出发布范围）
  IF v_kind <> 'monthly' THEN
    RETURN jsonb_build_object('status', 'KIND_NOT_IN_THIS_RELEASE',
      'reason', 'makeup_excluded_from_monthly_release',
      'kind', v_kind, 'allowed_kinds', jsonb_build_array('monthly'), 'zero_write', true);
  END IF;

  IF p_answers IS NULL OR jsonb_typeof(p_answers) <> 'object' THEN
    RETURN jsonb_build_object('status', 'BAD_ANSWERS', 'zero_write', true);
  END IF;

  -- ▼ 3b. 作答封套 `{"paper_digest":"…","picks":{"1":0,…}}`（兼容旧形态 `{"1":0,…}`）
  IF p_answers ? 'picks' THEN
    v_digest  := nullif(btrim(coalesce(p_answers ->> 'paper_digest', '')), '');
    v_answers := p_answers -> 'picks';
  ELSE
    v_digest  := NULL;
    v_answers := p_answers;
  END IF;
  IF v_answers IS NULL OR jsonb_typeof(v_answers) <> 'object' THEN
    RETURN jsonb_build_object('status', 'BAD_ANSWERS', 'reason', 'picks_not_object', 'zero_write', true);
  END IF;

  -- ▼ 4. 卷/轮解析：接受 round-N（学习周期轮次）或 month-YYYY-MM（旧标签，仅作卷 id）
  --     解析不出来 = 本轮确实没有已发布卷 → PAPER_NOT_PUBLISHED（不是「月份不对」）
  IF p_paper IS NULL OR btrim(p_paper) = '' THEN
    RETURN jsonb_build_object('status', 'BAD_PAPER',
      'reason', 'empty_paper', 'paper', p_paper, 'zero_write', true);
  END IF;
  IF p_paper !~* '^(round-[0-9]{1,2}|month-[0-9]{4}-(0[1-9]|1[0-2]))$' THEN
    RETURN jsonb_build_object('status', 'BAD_PAPER',
      'reason', 'not_assessment_paper_id', 'paper', p_paper,
      'allowed', jsonb_build_array('round-N', 'month-YYYY-MM'), 'zero_write', true);
  END IF;

  v_round_set := public.r5_assessment_paper_round(p_paper);
  IF v_round_set IS NULL THEN
    RETURN jsonb_build_object('status', 'PAPER_NOT_PUBLISHED',
      'paper', p_paper, 'subject', p_subject,
      'reason', 'no_published_paper_for_round', 'zero_write', true);
  END IF;

  v_round       := (v_round_set ->> 'round')::int;
  v_paper_label := v_round_set ->> 'paper_label';
  v_paper_sub   := v_round_set -> 'papers' ->> v_scode;

  -- ▼ 4b. 题卷存在性（该轮该科没有卷 → PAPER_SUBJECT_MISSING，不按 0 分记）
  IF v_paper_sub IS NULL THEN
    RETURN jsonb_build_object('status', 'PAPER_SUBJECT_MISSING',
      'round', v_round, 'round_label', v_round_set ->> 'round_label',
      'paper', p_paper, 'subject', p_subject, 'zero_write', true);
  END IF;

  v_key := public.r5_exam_paper_key(v_paper_sub, v_scode);
  IF v_key IS NULL OR jsonb_typeof(v_key) <> 'array' THEN
    RETURN jsonb_build_object('status', 'UNKNOWN_PAPER',
      'round', v_round, 'paper', v_paper_sub, 'subject', p_subject, 'zero_write', true);
  END IF;

  -- ▼ 5. 资格：学习周期轮次（30xN 进度 + 第 30xN 天真实完成 + 次日开放）。
  --     不再有「未来月 / 历史月」这类日历判定（老板 7696149446 第 3、5 条）。
  IF p_source_day IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'BAD_SOURCE_DAY',
      'reason', 'monthly_must_not_carry_source_day', 'zero_write', true);
  END IF;

  v_qual := public.r5_month_course_qualification(p_family, 'round-' || v_round, v_scode);
  IF coalesce((v_qual ->> 'qualified')::boolean, false) IS NOT TRUE
     AND v_qual ->> 'reason' <> 'PAPER_SUBJECT_MISSING' THEN
    RETURN jsonb_build_object('status', 'MONTH_NOT_QUALIFIED',
      'server_month', v_now_month, 'round', v_round,
      'round_label', v_qual ->> 'round_label',
      'paper', p_paper, 'paper_label', v_paper_label, 'subject', p_subject,
      'reason', v_qual ->> 'reason',
      'next_step', CASE
                     WHEN v_qual ->> 'reason' = 'PAPER_NOT_PUBLISHED' THEN 'WAIT_FOR_PAPER'
                     WHEN v_qual ->> 'reason' = 'COURSE_INCOMPLETE'
                          AND extract(dow FROM (now() AT TIME ZONE 'Asia/Shanghai')) = 0
                       THEN 'WEEKLY_TEST'
                     ELSE 'CONTINUE_COURSE'
                   END,
      'weekday_today', extract(dow FROM (now() AT TIME ZONE 'Asia/Shanghai'))::int,
      'scheduled_days', coalesce(v_qual -> 'scheduled_days', 'null'::jsonb),
      'covered_days', coalesce(v_qual -> 'covered_days', 'null'::jsonb),
      'missing_days', coalesce(v_qual -> 'missing_days', 'null'::jsonb),
      'zero_write', true)
      /* 学习周期通知层（指令 7694467436 A 段 + 7696149446）：只**原样透出**资格函数的判定字段，
         不新增任何判定、不放宽任何闸门；键恒存在（jsonb null 与 SQL NULL 分开，客户端可依赖）。 */
      || jsonb_build_object(
           'policy',                 v_qual -> 'policy',
           'gate_day',               v_qual -> 'gate_day',
           'days_per_round',         v_qual -> 'days_per_round',
           'sub_reason',             v_qual -> 'sub_reason',
           'progress_day',           v_qual -> 'progress_day',
           'progress_label',         v_qual -> 'progress_label',
           'remaining_days',         v_qual -> 'remaining_days',
           'day30_passed',           v_qual -> 'day30_passed',
           'day30_done_on',          v_qual -> 'day30_done_on',
           'day30_subjects',         v_qual -> 'day30_subjects',
           'day30_missing_subjects', v_qual -> 'day30_missing_subjects',
           'unlock_on',              v_qual -> 'unlock_on',
           'completion_month',       v_qual -> 'completion_month');
  END IF;

  -- 服务端按题卷键数推导题量（不取客户端声称的 total）
  SELECT count(*) INTO v_total FROM jsonb_array_elements(v_key) e;
  IF v_total <= 0 THEN
    RETURN jsonb_build_object('status', 'PAPER_SUBJECT_MISSING',
      'paper', p_paper, 'subject', p_subject, 'zero_write', true);
  END IF;

  -- 题号集合必须与答案键完全相等：多一题/少一题/换题号都拒
  SELECT count(*) INTO v_submitted FROM jsonb_object_keys(v_answers) k;
  IF v_submitted <> v_total THEN
    RETURN jsonb_build_object('status', 'ANSWER_SET_MISMATCH',
      'submitted', v_submitted, 'paper_total', v_total, 'zero_write', true);
  END IF;
  -- 键必须是**规范十进制**（'01' 拒）
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(v_answers) k
     WHERE public.r5_safe_int(k) IS NULL
        OR public.r5_safe_int(k) NOT BETWEEN 1 AND v_total
        OR k IS DISTINCT FROM (public.r5_safe_int(k))::text
  ) THEN
    RETURN jsonb_build_object('status', 'ANSWER_SET_MISMATCH',
      'reason', 'non_canonical_or_unknown_question_id', 'zero_write', true);
  END IF;
  -- 去重后必须正好 N 个不同题号
  IF (SELECT count(DISTINCT public.r5_safe_int(k)) FROM jsonb_object_keys(v_answers) k) <> v_total THEN
    RETURN jsonb_build_object('status', 'ANSWER_SET_MISMATCH',
      'reason', 'duplicate_question_id', 'zero_write', true);
  END IF;

  -- ▼ 6. 判分：整数下标按原卷下标解释；载荷（字符串/数组）与正确选项载荷比较（洗牌安全）
  IF EXISTS (
    SELECT 1
      FROM jsonb_object_keys(v_answers) k
     CROSS JOIN LATERAL (SELECT v_key -> (public.r5_safe_int(k) - 1) AS item) it
     WHERE CASE
             WHEN jsonb_typeof(v_answers -> k) = 'number'
               THEN public.r5_safe_int(v_answers ->> k) IS NULL
                    OR public.r5_safe_int(v_answers ->> k) NOT BETWEEN 0 AND (it.item ->> 'opt')::int - 1
             ELSE NOT EXISTS (
                    SELECT 1 FROM jsonb_array_elements(it.item -> 'choices') c
                     WHERE c = (v_answers -> k))
           END
  ) THEN
    RETURN jsonb_build_object('status', 'BAD_ANSWERS',
      'reason', 'choice_not_in_paper', 'zero_write', true);
  END IF;

  SELECT count(*) INTO v_correct
    FROM jsonb_object_keys(v_answers) k
   CROSS JOIN LATERAL (SELECT v_key -> (public.r5_safe_int(k) - 1) AS item) it
   WHERE CASE
           WHEN jsonb_typeof(v_answers -> k) = 'number'
             THEN public.r5_safe_int(v_answers ->> k) = (it.item ->> 'answer')::int
           ELSE (v_answers -> k) = (it.item -> 'correct')
         END;

  -- 80% 用整数比较：correct*100 >= total*80（5/6 → 83.33 分档；16/20=80% 达标）
  v_passed := (v_correct * 100) >= (v_total * 80);
  v_ratio  := round(v_correct::numeric * 10000 / v_total) / 10000;
  v_score  := round(v_correct::numeric * 10000 / v_total) / 100;

  -- ▼ 7. 真实答题证据（该科在该学习周期内有真实作答/尝试；不再按日历月份过滤）
  SELECT count(*) INTO v_evidence
    FROM public.growth_learning_records r
   WHERE r.family_id = p_family
     AND r.record_type IN ('course-attempt', 'answer')
     AND r.subject = ANY(v_subs);
  IF v_evidence = 0 THEN
    RETURN jsonb_build_object('status', 'EVIDENCE_MISSING',
      'kind', v_kind, 'subject', p_subject, 'round', v_round, 'zero_write', true);
  END IF;

  -- ▼ 8. 幂等写入：行 id = 家庭+卷标签+科+类+答对数 of 总题数（重放命中主键 → ALREADY_RECORDED）
  --     键仍用「实际使用的试卷标签」，因此成绩天然归属这套卷；轮次另存于 record_data。
  v_prefix := 'v6-assess-monthly-' || p_family || '-' || v_paper_label || '-' || v_scode || '-';
  v_record_id := v_prefix || v_correct::text || 'of' || v_total::text;

  v_detail := jsonb_build_object(
    'version', 2,
    'source', 'r5-assessment-rpc',
    'kind', 'monthly',
    'month', v_paper_label,
    'round', v_round,
    'round_label', v_round_set ->> 'round_label',
    'paper_kind', 'month',
    'paper', v_paper_sub,
    'paper_label', v_paper_label,
    'subject', v_scode,
    'subject_input', p_subject,
    'correct', v_correct,
    'total', v_total,
    'score', v_score,
    'ratio', v_ratio,
    'gate', v_gate,
    'passed', v_passed,
    'familyId', p_family,
    'member_role', v_role,
    'source_month', v_paper_label,
    'source_day', NULL,
    'grant_id', NULL,
    'paper_digest', v_digest,
    'recorded_at', to_char((now() AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM-DD"T"HH24:MI:SS'),
    'note', '服务端算分；不覆盖日课/周测/游戏存档；不改旧档'
  );

  INSERT INTO public.growth_learning_records
    (record_id, family_id, record_type, subject, learning_day, record_data, created_by, created_at)
  VALUES
    (v_record_id, p_family, 'monthly-exam', v_scode, NULL, v_detail, v_uid, now())
  ON CONFLICT (record_id) DO NOTHING;
  GET DIAGNOSTICS v_ins = ROW_COUNT;

  -- ▼ 9. 跨设备明细：取同家庭/同卷/同科最高分（不原地 UPDATE，读取取最大）
  SELECT max((r.record_data ->> 'score')::numeric) INTO v_best
    FROM public.growth_learning_records r
   WHERE r.family_id = p_family
     AND r.record_id LIKE v_prefix || '%';

  RETURN jsonb_build_object(
    'status', CASE WHEN v_ins > 0 THEN 'RECORDED' ELSE 'ALREADY_RECORDED' END,
    'record_id', v_record_id,
    'kind', 'monthly',
    'month', v_paper_label,
    'round', v_round,
    'round_label', v_round_set ->> 'round_label',
    'paper', v_paper_sub,
    'paper_label', v_paper_label,
    'subject', v_scode,
    'subject_input', p_subject,
    'correct', v_correct,
    'total', v_total,
    'score', v_score,
    'ratio', v_ratio,
    'gate', v_gate,
    'passed', v_passed,
    'best_score', v_best,
    'paper_digest', v_digest,
    'zero_write', v_ins = 0
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.r5_child_record_assessment(text, text, text, text, text, integer, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_child_record_assessment(text, text, text, text, text, integer, jsonb) FROM anon, authenticated;

COMMENT ON FUNCTION public.r5_child_record_assessment(text, text, text, text, text, integer, jsonb) IS
  '月测交卷：卷归属由学习周期轮次解析（round-N 或旧标签 month-YYYY-MM），资格按 30xN 进度+次日开放，成绩归属实际使用的试卷。';

-- ─────────────────────────────────────────────────────────────────────────────
-- 权限：三个解析函数只给 service_role（RPC 内部以 SECURITY DEFINER 调用）
-- ─────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.r5_assessment_rounds() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_assessment_rounds() FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.r5_assessment_round_papers(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_assessment_round_papers(integer) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.r5_assessment_paper_round(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_assessment_paper_round(text) FROM anon, authenticated;

COMMIT;

-- ─────────────────────────────────────────────────────────────────────────────
-- 已知限制（本文件**不**处理，需单独裁决/另行施工）：
--   1) r5_advance_day 硬封顶 authoritative_day >= 30 → max_day_reached；第 2 轮（gate_day=60）
--      当前**物理不可达**。本文件把轮次做成通用解析（round-N 可解析），但不会伪造第 2 轮进度，
--      也不会放宽 30 天封顶（那等于改学习计划长度，属规则变更）。
--   2) 第 30 天排课来自 r5_subject_template.day_index=30；未来第 2 轮需要模板扩展到 60 行，
--      否则会如实返回 DAY30_PLAN_UNKNOWN（fail-closed，不猜）。
--   3) 新轮次卷「必须真实制作并发布」才会被 r5_assessment_rounds() 看到；
--      本文件不提供任何造卷/补造入口。
-- ─────────────────────────────────────────────────────────────────────────────
