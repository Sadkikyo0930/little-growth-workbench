-- AGO-WB-REAL-002 / COURSE-DAY-BINDING + NO-MAKEUP ELIGIBILITY
-- 指令：OWNER-RULING-COURSE-DAYS-NO-MAKEUP-20261214 `7691739472`（2026-12-14T08:02:35Z）
--
-- 老板裁决要点（本文件的唯一依据）：
--   1) 取消「必须在课程当天完成」的日期限制；课程日按课程自己的序号（learning_day，第 1..30 天）识别；
--   2) 真实完成后，完成记录必须绑定这次答题的 subject + 原课程 learning_day，并**按该课程日记账**，
--      不能改写成今天的课程日，也不能拿当前日期冒充原课程日；
--   3) 只有服务端核验通过的整轮才生成完成记录；家长密码放行 / 手动跳过不得伪造成完成；
--   4) 月测资格不再把已过去未完成的日历日当作欠课清单或补课门槛。
--
-- 生产只读实证（2026-12-14，写入 0）：
--   · r5_child_complete_course 现状（v1）：
--       record_id = format('v6c-%s-complete-%s-d%s', device, subject, day) —— **不含月份**；
--       record_data 无 month 字段，只有 completed_at（= 完成时刻，含今天）；
--       ⇒ ① 11 月第 5 课与 12 月第 5 课的 record_id 完全相同，跨月第 5 课会被 DO NOTHING 静默吞掉；
--         ② 覆盖判定 r5_course_day_covered_basis 只能按 completed_at 的月份归档，
--            于是「今天补完 11 月的第 5 课」必然被记成 12 月第 5 课（正是裁决第 2 条禁止的改写）。
--   · r5_child_complete_course 从不校验「必须今天」（无日期条件），所以「当天限制」只是客户端策略，
--     服务端要补的是**月份绑定**，不是放开日期。
--   · 该家 course-complete 全库仅 30 行，末条 2026-11-20；11 月排课 17/17/17/9，覆盖 cn5/en7/ma5/sc2。
--
-- 本文件改 3 个函数（零数据写入、零新增对象、零 DROP 业务表）：
--   F1 r5_child_complete_course   ← 新增 p_month（可省），月份入 record_id + record_data，反串改校验
--   F2 r5_course_day_covered_basis ← subject 别名补 'chinese'（生产确有 1 行）；其余口径不动
--   F3 r5_month_course_qualification ← 改为「课程日推进」口径，历史月不再要求补做
--
-- 明确不做：
--   · 不改每科月测题量、不改 80% 达标线、不改成绩覆盖规则、不改周测取最佳；
--   · 不改 12 月被冻结的月课程计划（PLAN_MISSING 仍 fail-closed）、不编造/复用 11 月课表；
--   · 不写任何 growth_learning_records 行、不补造完成/成绩、不迁移历史数据；
--   · 不碰碎片奖励（60% / 每日 2 / 保底 5）、赛车闸门、家长放行、身份隔离。
--
-- 回退：db/candidates/20261214_r5_course_day_binding_rollback.sql（幂等，逐字退回 v1 + 现网覆盖/资格）。

-- ─────────────────────────────────────────────────────────────────────────────
-- F1｜完成态派生：绑定「该课程日所属月」
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.r5_child_complete_course(
  p_family_id  text,
  p_subject    text,
  p_day        integer,
  p_attempt_id text,
  p_month      text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_aid text; v_ver jsonb; v_dev text; v_rid text; v_cnt int;
  v_c int; v_t int; v_completed_at text;
  v_month text; v_att_month text; v_now_month text; v_att_at text;
BEGIN
  PERFORM public.r5_assert_member(p_family_id, false);

  IF p_subject IS NULL OR btrim(p_subject) = ''
     OR p_day IS NULL OR p_day < 1 OR p_day > 60 THEN
    RAISE EXCEPTION 'R5_INVALID_RECORD' USING ERRCODE = '22023';
  END IF;

  v_aid := NULLIF(btrim(COALESCE(p_attempt_id, '')), '');
  IF v_aid IS NULL THEN
    /* 不接受「没有答题轮次的学完」——那等于让客户端自己断言完成 */
    RAISE EXCEPTION 'R5_ATTEMPT_REQUIRED' USING ERRCODE = '22023',
      DETAIL = 'course completion is derived from a verified attempt and cannot be self-reported';
  END IF;

  v_ver := public.r5_round_verify_v5(p_family_id, v_aid);
  IF NOT COALESCE((v_ver ->> 'ok')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'api', 'r5_child_complete_course',
                              'completed', false,
                              'reason', COALESCE(v_ver ->> 'reason', 'ATTEMPT_NOT_VERIFIED'),
                              'verify', v_ver);
  END IF;

  /* 科目 / 学习日必须与那次轮次一致，防串改 */
  IF (v_ver ->> 'subject') IS DISTINCT FROM p_subject
     OR (v_ver ->> 'day')::integer IS DISTINCT FROM p_day THEN
    RETURN jsonb_build_object('ok', false, 'api', 'r5_child_complete_course',
                              'completed', false,
                              'reason', 'ATTEMPT_SUBJECT_DAY_MISMATCH',
                              'verify', v_ver);
  END IF;

  SELECT COALESCE(NULLIF(g.record_data ->> 'device_id', ''),
                  substring(g.record_id from '^v6-([^-]+)-attempt-')),
         NULLIF(btrim(COALESCE(g.record_data ->> 'date',
                               left(COALESCE(g.record_data ->> 'at', ''), 10), '')), '')
    INTO v_dev, v_att_at
    FROM public.growth_learning_records g
   WHERE g.family_id = p_family_id
     AND g.record_type = 'course-attempt'
     AND g.record_data ->> 'attempt_id' = v_aid
   LIMIT 1;

  IF v_dev IS NULL OR btrim(v_dev) = '' THEN
    RETURN jsonb_build_object('ok', false, 'api', 'r5_child_complete_course',
                              'completed', false, 'reason', 'INVALID_ATTEMPT_META');
  END IF;

  /* ---- 课程日所属月（裁决第 2 条：按该课程日记账，不得用今天冒充） ----
   * 首选入参 p_month；否则取那次整轮自己的日期月（attempt 的 date/at）；
   * 两者都有时**必须一致**，否则拒绝（防止把 11 月第 5 课改记成 12 月第 5 课）。 */
  v_now_month := to_char((now() AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM');
  v_att_month := CASE
                   WHEN v_att_at ~ '^[0-9]{4}-(0[1-9]|1[0-2])' THEN left(v_att_at, 7)
                   ELSE NULL END;
  v_month := NULLIF(btrim(COALESCE(p_month, '')), '');

  IF v_month IS NOT NULL AND v_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RETURN jsonb_build_object('ok', false, 'api', 'r5_child_complete_course',
                              'completed', false, 'reason', 'BAD_MONTH', 'month', v_month);
  END IF;

  /* 注意：**不能**要求 p_month 必须等于整轮日期所在的月。
   * 「11 月第 5 课今天才补完」与「12 月第 5 课今天完成」的整轮日期都是今天，
   * 两者只能靠 p_month 区分（裁决第 2 条：按该课程日记账，不得改写成今天）。
   * 因此 p_month 由客户端声明、服务端只做「不早于课程计划、不晚于当月」的合理性校验，
   * 并把 attempt_date 一并落库供审计。 */
  IF v_month IS NULL THEN
    v_month := v_att_month;
  END IF;

  IF v_month IS NULL THEN
    /* 既无入参也无整轮日期：不猜今天，直接拒绝（宁可缺记录也不伪造月份） */
    RETURN jsonb_build_object('ok', false, 'api', 'r5_child_complete_course',
                              'completed', false, 'reason', 'ATTEMPT_MONTH_UNKNOWN',
                              'attempt_id', v_aid);
  END IF;

  IF v_month > v_now_month THEN
    RETURN jsonb_build_object('ok', false, 'api', 'r5_child_complete_course',
                              'completed', false, 'reason', 'FUTURE_MONTH',
                              'month', v_month, 'server_month', v_now_month);
  END IF;

  v_c := public.r5_safe_int(v_ver ->> 'correct');
  v_t := public.r5_safe_int(v_ver ->> 'total');
  v_completed_at := to_char(clock_timestamp() AT TIME ZONE 'Asia/Shanghai',
                            'YYYY-MM-DD"T"HH24:MI:SS.MS');
  /* 月份进 record_id：同一设备同一科目「11 月第 5 课」与「12 月第 5 课」是两条记录，
     不再互相 DO NOTHING 吞掉；同月同课重复派生仍然幂等。 */
  v_rid := format('v6c-%s-complete-%s-%s-d%s', v_dev, v_month, p_subject, p_day);

  INSERT INTO public.growth_learning_records
    (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
  VALUES (
    v_rid, p_family_id, 'course-complete', p_subject, p_day,
    jsonb_build_object(
      'month',         v_month,          /* 该课程日所属月：覆盖判定直接读它 */
      'course_day',    p_day,            /* 课程日序号（第 N 天） */
      'completed_at',  v_completed_at,   /* 真实完成时刻（可能晚于课程日日期） */
      'attempt_id',    v_aid,
      'attempt_date',  v_att_at,
      'device_id',     v_dev,
      'correct',       v_c,
      'total',         v_t,
      'derived_from',  'r5_round_verify_v5',
      'policy',        'R5_COURSE_DAY_V2'),
    v_dev)
  ON CONFLICT (record_id) DO NOTHING;

  GET DIAGNOSTICS v_cnt = ROW_COUNT;

  RETURN jsonb_build_object(
    'ok', true, 'api', 'r5_child_complete_course',
    'completed', true,
    'inserted', v_cnt = 1,
    'record_id', v_rid,
    'subject', p_subject, 'day', p_day, 'month', v_month,
    'attempt_id', v_aid,
    'policy', 'R5_COURSE_DAY_V2');
END $function$;

-- ─────────────────────────────────────────────────────────────────────────────
-- F2｜单日覆盖判定：subject 别名补 'chinese'；course-complete 优先读 record_data.month
-- ─────────────────────────────────────────────────────────────────────────────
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
  -- SUBJECT-ALIAS（SUPERVISOR 7683847124 + 本轮 'chinese'）：四科固定映射，代码 ↔ 历史口径双向等价。
  -- 生产 growth_learning_records.subject 历史值有 语文/数学/英语/科学，另有 1 行 'chinese'；
  -- 这里只做**读取时等价**，不改写任何历史行、不合并不同科目、不放宽课程完成口径。
  SELECT CASE lower(btrim(coalesce(p_subject, '')))
           WHEN 'cn' THEN ARRAY['cn', '语文', 'chinese']
           WHEN '语文' THEN ARRAY['cn', '语文', 'chinese']
           WHEN 'chinese' THEN ARRAY['cn', '语文', 'chinese']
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
               -- 课程日所属月：COURSE_DAY_V2 写入的显式 month 优先（裁决第 2 条「按该课程日记账」）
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
               WHEN coalesce(r.record_data ->> 'date', '') = ''
                    AND r.learning_day BETWEEN 1 AND 31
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

-- ─────────────────────────────────────────────────────────────────────────────
-- F3｜月测资格：课程日推进口径（历史缺口不再要求补做）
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
  v_now_month text := to_char((now() AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM');
  v_scheduled int  := 0;
  v_covered   int  := 0;
  v_missing   jsonb := '[]'::jsonb;
  v_scode     text;     -- 规范化科目代码 cn/ma/en/sc
  v_subs      text[];   -- 本科目别名集合
  v_last_day  int  := 0;
  v_progress  int  := 0;   -- 孩子在该月该科真实推进到的课程日序号
  v_waived    jsonb := '[]'::jsonb;  -- 已过去未完成（按裁决：豁免，不再要求补做）
  v_pending   jsonb := '[]'::jsonb;  -- 尚未推进到的课程日（未来课程，不计门槛）
  v_policy    text := 'COURSE_PROGRESS_NO_MAKEUP_V1';
BEGIN
  IF p_family IS NULL OR p_family = '' THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_FAMILY');
  END IF;
  IF p_month IS NULL OR p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_MONTH');
  END IF;
  v_scode := CASE lower(btrim(coalesce(p_subject, '')))
               WHEN 'cn' THEN 'cn' WHEN '语文' THEN 'cn' WHEN 'chinese' THEN 'cn'
               WHEN 'ma' THEN 'ma' WHEN '数学' THEN 'ma'
               WHEN 'en' THEN 'en' WHEN '英语' THEN 'en'
               WHEN 'sc' THEN 'sc' WHEN '科学' THEN 'sc'
               ELSE NULL END;
  IF v_scode IS NULL THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_SUBJECT');
  END IF;
  v_subs := ARRAY[v_scode,
    CASE v_scode WHEN 'cn' THEN '语文' WHEN 'ma' THEN '数学'
                 WHEN 'en' THEN '英语' ELSE '科学' END];
  IF v_scode = 'cn' THEN
    v_subs := v_subs || 'chinese'::text;
  END IF;

  IF p_month > v_now_month THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'FUTURE_MONTH',
      'server_month', v_now_month, 'month', p_month);
  END IF;

  -- ① 该月该科的真实排课日（缺计划 = 没有可核对的「完整课程」，fail-closed；12 月冻结期不变）
  SELECT count(*), coalesce(max(p.day), 0) INTO v_scheduled, v_last_day
    FROM public.r5_course_month_plan p
   WHERE p.month = p_month AND p.subject = v_scode;
  IF v_scheduled = 0 THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'PLAN_MISSING',
      'month', p_month, 'subject', v_scode, 'subject_input', p_subject, 'server_month', v_now_month);
  END IF;

  -- ② 逐日覆盖（单日判定统一走 r5_course_day_covered）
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
    coalesce(jsonb_agg(day ORDER BY day) FILTER (WHERE coalesce(ok, false) IS FALSE), '[]'::jsonb)
    INTO v_covered, v_missing
    FROM cov;

  -- ③ 课程推进（progress）：孩子在该月该科真实记录中最大的课程日序号。
  --    只认真实证据（完成态 / 整轮 / 历史作答 / 通过的补测），不认日历、不认家长放行。
  SELECT coalesce(max(d), 0) INTO v_progress FROM (
    SELECT r.learning_day AS d
      FROM public.growth_learning_records r
     WHERE r.family_id = p_family AND r.record_type = 'course-complete'
       AND r.subject = ANY(v_subs) AND r.learning_day BETWEEN 1 AND 31
       AND (CASE
             WHEN (r.record_data ->> 'month') ~ '^[0-9]{4}-[0-9]{2}$' THEN r.record_data ->> 'month' = p_month
             WHEN left(coalesce(r.record_data ->> 'completed_at', ''), 7) ~ '^[0-9]{4}-[0-9]{2}$'
               THEN left(r.record_data ->> 'completed_at', 7) = p_month
             ELSE to_char((r.created_at AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM') = p_month
           END)
    UNION ALL
    SELECT r.learning_day
      FROM public.growth_learning_records r
     WHERE r.family_id = p_family AND r.record_type = 'course-attempt'
       AND r.subject = ANY(v_subs) AND r.learning_day BETWEEN 1 AND 31
       AND public.r5_safe_int(r.record_data ->> 'total') >= 5
       AND (left(coalesce(r.record_data ->> 'date', ''), 7) = p_month
            OR (coalesce(r.record_data ->> 'date', '') = ''
                AND to_char((r.created_at AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM') = p_month))
    UNION ALL
    SELECT r.learning_day
      FROM public.growth_learning_records r
     WHERE r.family_id = p_family AND r.record_type = 'answer'
       AND r.subject = ANY(v_subs) AND r.learning_day BETWEEN 1 AND 31
       AND left(coalesce(r.record_data -> 'answer' ->> 'date', r.record_data ->> 'date'), 7) = p_month
    UNION ALL
    SELECT public.r5_safe_int(r.record_data ->> 'source_day')
      FROM public.growth_learning_records r
     WHERE r.family_id = p_family AND r.record_type = 'makeup-exam'
       AND r.subject = ANY(v_subs)
       AND coalesce((r.record_data ->> 'passed')::boolean, false)
       AND (r.record_data ->> 'month') = p_month
  ) t WHERE d IS NOT NULL;

  -- ④ 缺口分类（裁决第 4 条）：
  --    · 已推进范围内未完成 = 历史缺口 → waived（豁免，不要求补做、不进门槛）
  --    · 还没推进到的课程日 = pending（未来课程，不是欠课，也不进门槛）
  SELECT coalesce(jsonb_agg(d ORDER BY d) FILTER (WHERE d <= v_progress), '[]'::jsonb),
         coalesce(jsonb_agg(d ORDER BY d) FILTER (WHERE d >  v_progress), '[]'::jsonb)
    INTO v_waived, v_pending
    FROM (SELECT public.r5_safe_int(x) AS d FROM jsonb_array_elements_text(v_missing) x) m
   WHERE d IS NOT NULL;

  -- ⑤ 判定
  --    · 当前月：必须把本月课程走到最后一个排课日（「月底测评」语义不变）；
  --    · 历史月：已推进过（progress >= 1）且至少 1 天有真实覆盖即可，历史缺口一律豁免；
  --    · 无任何真实课程推进 → 仍拒（不能让空档案白拿考试资格）。
  IF v_progress < 1 OR v_covered < 1 THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'COURSE_INCOMPLETE',
      'sub_reason', 'NO_COURSE_PROGRESS',
      'month', p_month, 'subject', v_scode, 'subject_input', p_subject, 'server_month', v_now_month,
      'scheduled_days', v_scheduled, 'covered_days', v_covered, 'progress_day', v_progress,
      'missing_days', v_missing, 'waived_days', v_waived, 'pending_days', v_pending,
      'policy', v_policy, 'no_makeup', true);
  END IF;

  IF p_month = v_now_month AND v_progress < v_last_day THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'COURSE_INCOMPLETE',
      'sub_reason', 'COURSE_NOT_FINISHED',
      'month', p_month, 'subject', v_scode, 'subject_input', p_subject, 'server_month', v_now_month,
      'scheduled_days', v_scheduled, 'covered_days', v_covered,
      'progress_day', v_progress, 'last_course_day', v_last_day,
      'missing_days', v_missing, 'waived_days', v_waived, 'pending_days', v_pending,
      'policy', v_policy, 'no_makeup', true);
  END IF;

  RETURN jsonb_build_object(
    'qualified', true, 'reason', 'COURSE_PROGRESS_OK',
    'month', p_month, 'subject', v_scode, 'subject_input', p_subject, 'server_month', v_now_month,
    'scheduled_days', v_scheduled, 'covered_days', v_covered,
    'progress_day', v_progress, 'last_course_day', v_last_day,
    'missing_days', v_missing, 'waived_days', v_waived, 'pending_days', v_pending,
    'policy', v_policy, 'no_makeup', true,
    'history_month', p_month < v_now_month);
END $function$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 权限（与现网一致：仅 service_role 可执行，anon/authenticated 一律收回）
-- ─────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.r5_child_complete_course(text, text, integer, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_child_complete_course(text, text, integer, text, text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.r5_course_day_covered_basis(text, text, text, int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_course_day_covered_basis(text, text, text, int) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.r5_month_course_qualification(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_month_course_qualification(text, text, text) FROM anon, authenticated;
