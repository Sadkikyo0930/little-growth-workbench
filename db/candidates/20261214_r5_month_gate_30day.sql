-- AGO-WB-REAL-002 / PROGRAM-30DAY-GATE（月测资格 = 学习进度 30/30，取消月计划依赖）
-- 指令：OWNER-RULING-SIMPLE-30DAY-GATE-20261214 `7691820639`（2026-12-14T08:06:17Z）
--       领取回执 `7692230237`（唯一一次）；上一版口径 OWNER-RULING-COURSE-DAYS-NO-MAKEUP `7691739472`
--       的「按历史月计划逐日覆盖 / 11 月 41 天补做」部分按本裁决作废。
--
-- 老板裁决要点（本文件唯一依据）：
--   1) V6 学习流程按连续的学习进度日 1/30 → 30/30 推进；真实完成第 30 天当天安排的课程后，
--      **第二天**开放四科月测；
--   2) 资格判断不再依赖日历日期、月份天数或 11 月月计划；
--   3) 不要求追补首月系统故障 / 手动跳过 / 家长密码放行期间的任何历史课程日；
--   4) 第 30 天必须是**真实完成**（家长放行、手动跳过不得伪造成完成）；
--   5) 保留每科 20 题与 80% 达标线、成绩覆盖规则；不改题库、不改日常课程内容。
--
-- 生产只读实证（2026-12-14 17:05 上海，写入 0 行 0 对象）：
--   · r5_family_progress.authoritative_day = 18（本题家庭；previous_day=17，last_advanced_on=2026-12-13）
--     —— 这就是前端「学习第 18/30 天」的服务端权威字段，1..30，封顶 30（见 db/20261115_auto_next_learning_day.sql:70）
--   · r5_subject_template 共 30 行，day_index=30 的 subjects = ["语文","数学"]
--   · r5_day_evidence(family,18) = {passed:false, reason:NOT_PASSED, subjects:["语文","英语"], plan_date:2026-12-14}
--   · r5_course_month_plan 仍只有 2026-11（12 月内容冻结），本文件**不再读它**做门槛
--
-- 本文件只改 1 个函数（零数据写入、零新增对象、零 DROP、零表结构变更）：
--   r5_month_course_qualification(p_family,p_month,p_subject) ← 改为 PROGRAM_30DAY_GATE_V1
--   签名 / STABLE / SECURITY DEFINER / search_path / ACL 全部与现网一致（REVOKE 段逐字保留）。
--
-- 明确不做：
--   · 不改每科月测题量（20）、不改 80% 达标线、不改成绩覆盖规则、不改周测取最佳；
--   · 不改 r5_child_complete_course / r5_course_day_covered_basis（本文件不重定义它们）；
--   · 不写 growth_learning_records、不补造完成/成绩、不迁移历史数据；
--   · 不碰碎片奖励（60% / 每日 2 / 保底 5）、赛车闸门、家长放行、身份隔离、跨设备同步。
--
-- 回退：db/candidates/20261214_r5_month_gate_30day_rollback.sql（逐字退回现网口径）

-- ─────────────────────────────────────────────────────────────────────────────
-- 月测资格：PROGRAM_30DAY_GATE_V1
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
  c_gate_day     constant integer := 30;   -- 裁决第 1 条：连续学习进度日 1..30
  v_now_sh       date := (now() AT TIME ZONE 'Asia/Shanghai')::date;
  v_now_month    text := to_char((now() AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM');
  v_scode        text;                -- 规范化科目代码 cn/ma/en/sc（仅用于回显与别名集合）
  v_subs         text[];              -- 该科别名集合（历史中文值 ↔ 代码，读取时等价）
  v_progress     integer;             -- 服务端权威学习进度日
  v_prog_row     public.r5_family_progress%ROWTYPE;
  v_need         jsonb := '[]'::jsonb;-- 第 30 天当天安排的科目（真实排课）
  v_have         jsonb := '[]'::jsonb;-- 其中已有真实完成记录的科目
  v_missing_sub  jsonb := '[]'::jsonb;-- 第 30 天缺完成的科目
  v_done_date    date;                -- 第 30 天课程的真实完成日期（取最后一科）
  v_unlock_date  date;                -- 开放日 = 完成日期 + 1（裁决第 1 条「第二天」）
  v_policy       text := 'PROGRAM_30DAY_GATE_V1';
  v_base         jsonb;
BEGIN
  /* ① 入参护栏（与现网一致，逐条不变） */
  IF p_family IS NULL OR p_family = '' THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_FAMILY',
                              'policy', v_policy, 'gate_day', c_gate_day);
  END IF;
  IF p_month IS NULL OR p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_MONTH',
                              'policy', v_policy, 'gate_day', c_gate_day);
  END IF;
  v_scode := CASE lower(btrim(coalesce(p_subject, '')))
               WHEN 'cn' THEN 'cn' WHEN '语文' THEN 'cn' WHEN 'chinese' THEN 'cn'
               WHEN 'ma' THEN 'ma' WHEN '数学' THEN 'ma'
               WHEN 'en' THEN 'en' WHEN '英语' THEN 'en'
               WHEN 'sc' THEN 'sc' WHEN '科学' THEN 'sc'
               ELSE NULL END;
  IF v_scode IS NULL THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_SUBJECT',
                              'subject_input', p_subject, 'policy', v_policy, 'gate_day', c_gate_day);
  END IF;
  v_subs := ARRAY[v_scode,
    CASE v_scode WHEN 'cn' THEN '语文' WHEN 'ma' THEN '数学'
                 WHEN 'en' THEN '英语' ELSE '科学' END];
  IF v_scode = 'cn' THEN
    v_subs := v_subs || 'chinese'::text;
  END IF;
  IF p_month > v_now_month THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'FUTURE_MONTH',
                              'month', p_month, 'server_month', v_now_month,
                              'policy', v_policy, 'gate_day', c_gate_day);
  END IF;

  v_base := jsonb_build_object(
    'month', p_month, 'subject', v_scode, 'subject_input', p_subject,
    'server_month', v_now_month, 'server_date', to_char(v_now_sh, 'YYYY-MM-DD'),
    'policy', v_policy, 'gate_day', c_gate_day, 'no_makeup', true);

  /* ② 服务端权威学习进度日（前端「学习第 X/30 天」的真正来源；不读日历、不读月计划） */
  SELECT * INTO v_prog_row
    FROM public.r5_family_progress
   WHERE family_id = p_family;
  IF NOT FOUND THEN
    RETURN v_base || jsonb_build_object(
      'qualified', false, 'reason', 'COURSE_INCOMPLETE',
      'sub_reason', 'PROGRESS_UNINITIALIZED', 'progress_day', NULL,
      'next_step', 'CONTINUE_COURSE');
  END IF;
  v_progress := coalesce(v_prog_row.authoritative_day, 0);

  IF v_progress < c_gate_day THEN
    RETURN v_base || jsonb_build_object(
      'qualified', false, 'reason', 'COURSE_INCOMPLETE',
      'sub_reason', 'PROGRESS_NOT_30',
      'progress_day', v_progress, 'progress_label', format('%s/%s', v_progress, c_gate_day),
      'remaining_days', c_gate_day - v_progress,
      'day30_passed', false, 'waived_history_days', true, 'no_makeup', true,
      'next_step', 'CONTINUE_COURSE');
  END IF;

  /* ③ 第 30 天当天真实排课（r5_subject_template 是课程日序号 → 科目的权威表，不是月计划） */
  SELECT coalesce(jsonb_agg(DISTINCT s ORDER BY s), '[]'::jsonb) INTO v_need
    FROM public.r5_subject_template t,
         LATERAL jsonb_array_elements_text(coalesce(t.subjects, '[]'::jsonb)) s
   WHERE t.day_index = c_gate_day;

  /* 兜底：模板缺该行时，取该家 day_index=30 的已发布日计划科目（仍不读月计划） */
  IF jsonb_array_length(v_need) = 0 THEN
    SELECT coalesce(p.subjects, '[]'::jsonb) INTO v_need
      FROM public.r5_daily_plan p
     WHERE p.family_id = p_family AND p.day_index = c_gate_day
     ORDER BY p.study_date DESC
     LIMIT 1;
    v_need := coalesce(v_need, '[]'::jsonb);
  END IF;

  /* ④ 第 30 天完成证据：只认服务端派生的 course-complete（家长放行/手动跳过不产生该行） */
  WITH want AS (
    SELECT x AS subj FROM jsonb_array_elements_text(v_need) x
  ), got AS (
    SELECT w.subj,
           max((left(coalesce(r.record_data ->> 'completed_at', ''), 10))::date) AS done_on
      FROM want w
      JOIN public.growth_learning_records r
        ON r.family_id = p_family
       AND r.record_type = 'course-complete'
       AND r.learning_day = c_gate_day
       AND (
             r.subject = w.subj
          OR r.subject = ANY (ARRAY[CASE w.subj WHEN '语文' THEN 'cn' WHEN '数学' THEN 'ma'
                                              WHEN '英语' THEN 'en' ELSE 'sc' END,
                                    CASE w.subj WHEN '语文' THEN 'chinese' ELSE NULL END]::text[])
       )
       AND left(coalesce(r.record_data ->> 'completed_at', ''), 10) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     GROUP BY w.subj
  )
  SELECT coalesce(jsonb_agg(subj ORDER BY subj), '[]'::jsonb),
         max(done_on)
    INTO v_have, v_done_date
    FROM got;

  SELECT coalesce(jsonb_agg(x ORDER BY x), '[]'::jsonb) INTO v_missing_sub
    FROM (SELECT x FROM jsonb_array_elements_text(v_need) x
          WHERE x NOT IN (SELECT y FROM jsonb_array_elements_text(v_have) y)) m;

  IF jsonb_array_length(v_need) = 0 THEN
    /* 无法确定第 30 天排课 = 不能证明「当天课程已完成」→ fail-closed（不猜、不放行） */
    RETURN v_base || jsonb_build_object(
      'qualified', false, 'reason', 'COURSE_INCOMPLETE',
      'sub_reason', 'DAY30_PLAN_UNKNOWN', 'progress_day', v_progress,
      'day30_subjects', v_need, 'day30_completed_subjects', v_have,
      'next_step', 'CONTINUE_COURSE');
  END IF;

  IF jsonb_array_length(v_missing_sub) > 0 OR v_done_date IS NULL THEN
    RETURN v_base || jsonb_build_object(
      'qualified', false, 'reason', 'COURSE_INCOMPLETE',
      'sub_reason', 'DAY30_NOT_COMPLETED', 'progress_day', v_progress,
      'day30_subjects', v_need, 'day30_completed_subjects', v_have,
      'day30_missing_subjects', v_missing_sub,
      'day30_passed', false, 'next_step', 'CONTINUE_COURSE');
  END IF;

  /* ⑤ 「第二天开放」：完成日次日 00:00（上海）起可进月测；同日不提前放行 */
  v_unlock_date := v_done_date + 1;
  IF v_done_date > v_now_sh THEN
    RETURN v_base || jsonb_build_object(
      'qualified', false, 'reason', 'COURSE_INCOMPLETE',
      'sub_reason', 'DAY30_EVIDENCE_INVALID', 'progress_day', v_progress,
      'day30_done_on', to_char(v_done_date, 'YYYY-MM-DD'),
      'next_step', 'CONTINUE_COURSE');
  END IF;
  IF v_now_sh < v_unlock_date THEN
    RETURN v_base || jsonb_build_object(
      'qualified', false, 'reason', 'COURSE_INCOMPLETE',
      'sub_reason', 'DAY30_DONE_UNLOCK_NEXT_DAY', 'progress_day', v_progress,
      'day30_passed', true, 'day30_done_on', to_char(v_done_date, 'YYYY-MM-DD'),
      'unlock_on', to_char(v_unlock_date, 'YYYY-MM-DD'),
      'next_step', 'CONTINUE_COURSE');
  END IF;

  /* ⑥ 月卷归属：只允许「当前月」或「30/30 完成当月」的月卷（防止解锁后回头补考任意历史月） */
  IF p_month <> v_now_month AND p_month <> to_char(v_done_date, 'YYYY-MM') THEN
    RETURN v_base || jsonb_build_object(
      'qualified', false, 'reason', 'HISTORY_MONTH_CLOSED',
      'sub_reason', 'PAPER_MONTH_NOT_COMPLETION_MONTH',
      'progress_day', v_progress, 'day30_done_on', to_char(v_done_date, 'YYYY-MM-DD'),
      'completion_month', to_char(v_done_date, 'YYYY-MM'), 'next_step', 'CONTINUE_COURSE');
  END IF;

  RETURN v_base || jsonb_build_object(
    'qualified', true, 'reason', 'PROGRAM_30DAY_COMPLETE',
    'sub_reason', NULL,
    'progress_day', v_progress, 'progress_label', format('%s/%s', v_progress, c_gate_day),
    'gate_day', c_gate_day, 'day30_passed', true,
    'day30_subjects', v_need, 'day30_completed_subjects', v_have,
    'day30_done_on', to_char(v_done_date, 'YYYY-MM-DD'),
    'unlock_on', to_char(v_unlock_date, 'YYYY-MM-DD'),
    'four_subjects_open', true,
    'history_month', p_month < v_now_month,
    'waived_history_days', true, 'no_makeup', true,
    /* 保留旧字段名（只做信息回显，不参与判定；调用方 r5_child_record_assessment 会原样透出） */
    'scheduled_days', NULL, 'covered_days', NULL, 'missing_days', '[]'::jsonb,
    'next_step', 'MONTHLY_ASSESSMENT');
END $function$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 权限（与现网逐字一致：仅 service_role 可执行，anon/authenticated 一律收回）
-- ─────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.r5_month_course_qualification(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_month_course_qualification(text, text, text) FROM anon, authenticated;
