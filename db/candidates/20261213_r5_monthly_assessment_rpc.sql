-- ============================================================================
-- 20261213_r5_monthly_assessment_rpc.sql —— **纯月测**成绩 RPC（取代 20261211 版本的月测部分）
--
-- 授权依据：SUPERVISOR-1516 `7668048453`（2026-12-13T07:16:14Z）
--   「候选 20261211_r5_assessment_rpc.sql 仍 CREATE r5_makeup_grants、引用已排除的
--     r5_day_papers / r5_day_paper_key，并允许 makeup；**仅修这两处**：从已有月测实现提取
--     纯 monthly RPC，拒绝 makeup 且不依赖日卷对象，保留原日课完成判定。」
--
-- 与 20261211 版本的差异（逐条可核，只减不增）：
--   1. **删除** `CREATE TABLE r5_makeup_grants` 及其 RLS/REVOKE/COMMENT —— 补测已撤出发布范围，
--      本文件**不建任何表**，只建/换函数（注册表两张表由 20261211_r5_monthly_paper_registry.sql 负责）。
--   2. **删除** `r5_makeup_qualified()` 与 `r5_course_day_covered()` 的定义：
--      · 后者归 `20261212_r5_course_day_covered_legacy.sql`（basis + 严格口径 + 历史日 legacy-answer），
--        本文件**只调用不重定义** —— 否则执行顺序一反就会把 basis 版本覆盖掉（详见 §依赖）。
--      · 前者是补测派生资格，属已撤出范围。
--   3. 入参 `p_kind` 保留（不改客户端契约），但**只接受 'monthly'**；'makeup' 或其它值一律
--      `KIND_NOT_IN_THIS_RELEASE` + `zero_write:true`，绝不进入任何写分支。
--   4. **删除**日卷命名空间、`r5_day_paper_key()` 调用、补测卷版本 digest 强校验、
--      补测授权行/撤回/派生资格、补测证据分支 —— 这些全部只服务已撤出的日课补测。
--   5. `r5_child_assessment_best()` 同样只接受 'monthly'，读回前缀与原实现**逐字符一致**
--      （`v6-assess-monthly-<家庭>-<月>-<科>-`），历史已落行不受影响。
--
-- 保持不变（原月测口径,一行未改）：
--   · 身份 `auth.jwt()->>'sub'` + 生产既有 `r5_assert_member()` + 既有 `r5_device` 撤销守卫；
--   · 答案键复用 `r5_exam_paper_key()`（月测独立命名空间 month-YYYY-MM，不读周测键）；
--   · 题号必须规范十进制 1..N 且去重后正好 N 个；答案必须是该题选项集合内的载荷/下标；
--   · 答对数由服务端比对答案键得出，客户端 correct/total/score **不在入参**；
--   · 达标线 `correct*100 >= total*80`（整数比较，16/20=80% 达标、15/20=75% 不达标）；
--   · 月份资格 `r5_month_course_qualification()`（**原日课完成判定**：该科该月排课日全部有
--     同科真实完成凭证）；未来月拒；跨月历史月只要课程完成即放行（11 月课 12 月补完仍可月测）；
--   · 真实答题证据（同月同科 course-attempt/answer 行）；重放幂等（同分同卷 → ALREADY_RECORDED）；
--   · 更高分写新行、读取取最大（不原地 UPDATE），低分不覆盖已达标；行数上界 total+1/科/月。
--
-- ★ 依赖（本文件**不创建**，缺一即在建函数前 RAISE，避免装出半套）：
--   `20261211_r5_monthly_paper_registry.sql` → r5_exam_papers / r5_course_month_plan / r5_exam_paper_key
--   `20261212_r5_course_day_covered_legacy.sql` → r5_course_day_covered / r5_course_day_covered_basis
--   生产既有：growth_learning_records / growth_family_members / r5_device / r5_assert_member / r5_safe_int
--
-- ★ 执行顺序（强制）：registry → legacy(course_day_covered) → **本文件**。
--   反序会让 qualification 读不到 covered 函数（本文件已加前置断言，不会静默建出坏链路）。
--
-- 回滚：**不再使用** `20261211_r5_assessment_rpc_rollback.sql` 的无条件 DROP。
--   见 `20261213_r5_monthly_presnapshot.sql`（前滚前快照）+ `20261213_r5_monthly_restore_guarded.sql`
--   （按 run_id 快照还原既有行/函数；仅当快照证明原本不存在才 DROP）。
-- 隔离闭环证据：`db/isolated/run-monthly-closed-loop.mjs`（PGlite 真引擎）。
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 0. 前置依赖断言（缺一即失败，不装半套）
-- ---------------------------------------------------------------------------
DO $dep$
DECLARE
  v_missing text[] := ARRAY[]::text[];
BEGIN
  IF to_regclass('public.r5_exam_papers') IS NULL THEN
    v_missing := v_missing || 'table r5_exam_papers';
  END IF;
  IF to_regclass('public.r5_course_month_plan') IS NULL THEN
    v_missing := v_missing || 'table r5_course_month_plan';
  END IF;
  IF to_regprocedure('public.r5_exam_paper_key(text,text)') IS NULL THEN
    v_missing := v_missing || 'r5_exam_paper_key(text,text)';
  END IF;
  IF to_regprocedure('public.r5_course_day_covered(text,text,text,int)') IS NULL THEN
    v_missing := v_missing || 'r5_course_day_covered(text,text,text,int)';
  END IF;
  IF to_regprocedure('public.r5_safe_int(text)') IS NULL THEN
    v_missing := v_missing || 'r5_safe_int(text)';
  END IF;
  IF array_length(v_missing, 1) IS NOT NULL THEN
    RAISE EXCEPTION 'PREREQUISITE_MISSING: % —— 先执行 registry 与 course_day_covered 两份迁移',
      array_to_string(v_missing, ', ');
  END IF;
  -- 生产既有守卫；缺失说明环境不对（隔离演练脚本会显式提供同语义桩）
  IF to_regprocedure('public.r5_assert_member(text,boolean)') IS NULL THEN
    RAISE EXCEPTION 'PREREQUISITE_MISSING: r5_assert_member(text,boolean)（生产既有，本迁移不创建）';
  END IF;
END $dep$;

-- ---------------------------------------------------------------------------
-- 1. 月测「完整历史课程资格」（只读；原日课完成判定，未改口径）
-- ---------------------------------------------------------------------------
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
BEGIN
  IF p_family IS NULL OR p_family = '' THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_FAMILY');
  END IF;
  IF p_month IS NULL OR p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_MONTH');
  END IF;
  IF p_subject IS NULL OR p_subject NOT IN ('cn','ma','en','sc') THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_SUBJECT');
  END IF;
  IF p_month > v_now_month THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'FUTURE_MONTH',
      'server_month', v_now_month, 'month', p_month);
  END IF;

  -- ① 该月该科的真实排课日（缺计划 = 没有可核对的「完整课程」，fail-closed）
  SELECT count(*) INTO v_scheduled
    FROM public.r5_course_month_plan p
   WHERE p.month = p_month AND p.subject = p_subject;
  IF v_scheduled = 0 THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'PLAN_MISSING',
      'month', p_month, 'subject', p_subject, 'server_month', v_now_month);
  END IF;

  -- ② 该月该科**真实课程记录**覆盖到的排课日（单日判定统一走 r5_course_day_covered）
  WITH plan AS (
    SELECT p.day FROM public.r5_course_month_plan p
     WHERE p.month = p_month AND p.subject = p_subject
  ), cov AS (
    SELECT pl.day,
           public.r5_course_day_covered(p_family, p_month, p_subject, pl.day) AS ok
      FROM plan pl
  )
  SELECT
    count(*) FILTER (WHERE ok),
    coalesce(jsonb_agg(day ORDER BY day) FILTER (WHERE NOT ok), '[]'::jsonb)
    INTO v_covered, v_missing
    FROM cov;

  IF v_covered < v_scheduled THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'COURSE_INCOMPLETE',
      'month', p_month, 'subject', p_subject, 'server_month', v_now_month,
      'scheduled_days', v_scheduled, 'covered_days', v_covered, 'missing_days', v_missing);
  END IF;

  RETURN jsonb_build_object(
    'qualified', true, 'reason', 'COURSE_HISTORY_OK',
    'month', p_month, 'subject', p_subject, 'server_month', v_now_month,
    'scheduled_days', v_scheduled, 'covered_days', v_covered);
END;
$function$;

REVOKE ALL ON FUNCTION public.r5_month_course_qualification(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_month_course_qualification(text, text, text) FROM anon, authenticated;

COMMENT ON FUNCTION public.r5_month_course_qualification(text, text, text) IS
  '月测「完整历史课程资格」按科目判定（只读）：该科该月排课日必须全部有同科真实课程记录；'
  '缺计划 → PLAN_MISSING；缺课日 → COURSE_INCOMPLETE（带 missing_days）。仅内部调用，不授 authenticated。';

-- ---------------------------------------------------------------------------
-- 2. 月测成绩提交（唯一写入入口；只接受 kind=monthly）
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.r5_child_record_assessment(
  p_family  text,
  p_device  text,
  p_paper   text,
  p_subject text,
  p_kind    text,
  p_source_day integer,      -- 月测必须 NULL（保留入参只为不改客户端契约）
  p_answers jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid         text;
  v_role        text;
  v_paper_month text;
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

  IF p_subject IS NULL OR p_subject NOT IN ('cn', 'ma', 'en', 'sc') THEN
    RETURN jsonb_build_object('status', 'BAD_SUBJECT', 'zero_write', true);
  END IF;

  -- ▼ 3. 类型闸门（SUPERVISOR-1516）：本发布**只有月测**。
  --     补测（kind='makeup'）已撤出发布范围 → 显式拒绝，且不进任何写分支。
  --     为什么不用 BAD_KIND：调用方（旧补测页）需要区分「参数错」与「本版本未发布该功能」。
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

  -- ▼ 4. 题卷 id：只认月测命名空间 month-YYYY-MM；月份只由题卷 id 推导
  IF p_paper IS NULL OR p_paper !~ '^month-[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RETURN jsonb_build_object('status', 'BAD_PAPER',
      'reason', 'not_monthly_namespace', 'paper', p_paper, 'zero_write', true);
  END IF;
  v_paper_month := substr(p_paper, 7);

  -- ▼ 4b. 题卷存在性（未登记一律 UNKNOWN_PAPER，不按 0 分记）
  v_key := public.r5_exam_paper_key(p_paper, p_subject);
  IF v_key IS NULL OR jsonb_typeof(v_key) <> 'array' THEN
    RETURN jsonb_build_object('status', 'UNKNOWN_PAPER',
      'paper', p_paper, 'subject', p_subject, 'zero_write', true);
  END IF;

  -- ▼ 5. 月份/资格：未来月拒；当月与历史月都要求「该科该月排课日全部有同科真实课程记录」
  --     （这条不是新规则，是把既有「课程全部完成才进入月底测评」的前端学习闸门落到服务端）
  IF v_paper_month > v_now_month THEN
    RETURN jsonb_build_object('status', 'MONTH_NOT_CURRENT',
      'server_month', v_now_month, 'paper_month', v_paper_month,
      'reason', 'FUTURE_MONTH', 'zero_write', true);
  END IF;

  IF p_source_day IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'BAD_SOURCE_DAY',
      'reason', 'monthly_must_not_carry_source_day', 'zero_write', true);
  END IF;

  v_qual := public.r5_month_course_qualification(p_family, v_paper_month, p_subject);
  IF coalesce((v_qual ->> 'qualified')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('status', 'MONTH_NOT_QUALIFIED',
      'server_month', v_now_month, 'paper_month', v_paper_month, 'subject', p_subject,
      'reason', v_qual ->> 'reason',
      'next_step', CASE
                     WHEN v_qual ->> 'reason' = 'COURSE_INCOMPLETE'
                          AND extract(dow FROM (now() AT TIME ZONE 'Asia/Shanghai')) = 0
                       THEN 'WEEKLY_TEST'
                     ELSE 'CONTINUE_COURSE'
                   END,
      'weekday_today', extract(dow FROM (now() AT TIME ZONE 'Asia/Shanghai'))::int,
      'scheduled_days', coalesce(v_qual -> 'scheduled_days', 'null'::jsonb),
      'covered_days', coalesce(v_qual -> 'covered_days', 'null'::jsonb),
      'missing_days', coalesce(v_qual -> 'missing_days', 'null'::jsonb),
      'zero_write', true);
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

  -- ▼ 7. 真实答题证据（同月同科存在作答行）
  SELECT count(*) INTO v_evidence
    FROM public.growth_learning_records r
   WHERE r.family_id = p_family
     AND r.record_type IN ('course-attempt', 'answer')
     AND r.subject = p_subject
     AND (
       left(coalesce(r.record_data ->> 'date', ''), 7) = v_paper_month
       OR (r.learning_day BETWEEN 1 AND 31
           AND to_char((r.created_at AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM') = v_paper_month)
     );
  IF v_evidence = 0 THEN
    RETURN jsonb_build_object('status', 'EVIDENCE_MISSING',
      'kind', v_kind, 'subject', p_subject, 'month', v_paper_month, 'zero_write', true);
  END IF;

  -- ▼ 8. 幂等写入：行 id = 家庭+月+科+类+答对数 of 总题数（重放命中主键 → ALREADY_RECORDED）
  v_prefix := 'v6-assess-monthly-' || p_family || '-' || v_paper_month || '-' || p_subject || '-';
  v_record_id := v_prefix || v_correct::text || 'of' || v_total::text;

  v_detail := jsonb_build_object(
    'version', 1,
    'source', 'r5-assessment-rpc',
    'kind', 'monthly',
    'month', v_paper_month,
    'paper_kind', 'month',
    'paper', p_paper,
    'subject', p_subject,
    'correct', v_correct,
    'total', v_total,
    'score', v_score,
    'ratio', v_ratio,
    'gate', v_gate,
    'passed', v_passed,
    'familyId', p_family,
    'member_role', v_role,
    'source_month', v_paper_month,
    'source_day', NULL,
    'grant_id', NULL,
    'paper_digest', v_digest,
    'recorded_at', to_char((now() AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM-DD"T"HH24:MI:SS'),
    'note', '服务端算分；不覆盖日课/周测/游戏存档；不改旧档'
  );

  INSERT INTO public.growth_learning_records
    (record_id, family_id, record_type, subject, learning_day, record_data, created_by, created_at)
  VALUES
    (v_record_id, p_family, 'monthly-exam', p_subject, NULL, v_detail, v_uid, now())
  ON CONFLICT (record_id) DO NOTHING;
  GET DIAGNOSTICS v_ins = ROW_COUNT;

  -- ▼ 9. 跨设备明细：取同家庭/月/科最高分（不原地 UPDATE，读取取最大）
  SELECT max((r.record_data ->> 'score')::numeric) INTO v_best
    FROM public.growth_learning_records r
   WHERE r.family_id = p_family
     AND r.record_id LIKE v_prefix || '%';

  RETURN jsonb_build_object(
    'status', CASE WHEN v_ins > 0 THEN 'RECORDED' ELSE 'ALREADY_RECORDED' END,
    'record_id', v_record_id,
    'kind', 'monthly',
    'month', v_paper_month,
    'paper', p_paper,
    'subject', p_subject,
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
REVOKE ALL ON FUNCTION public.r5_child_record_assessment(text, text, text, text, text, integer, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.r5_child_record_assessment(text, text, text, text, text, integer, jsonb) TO authenticated;

COMMENT ON FUNCTION public.r5_child_record_assessment(text, text, text, text, text, integer, jsonb) IS
  '月测成绩唯一写入入口（kind 只接受 monthly；补测已撤出发布 → KIND_NOT_IN_THIS_RELEASE 零写入）。'
  '服务端校验身份/家庭/设备/题卷存在/逐题答案键/题量/月份资格/80% 阈值；correct/total/score 全部服务端推导。'
  '重放幂等，更高分写新行、读取取最大。';

-- ---------------------------------------------------------------------------
-- 3. 回读（跨设备明细可见；含未达标）
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.r5_child_assessment_best(
  p_family  text,
  p_month   text,
  p_subject text,
  p_kind    text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid      text;
  v_kind     text := lower(coalesce(p_kind, ''));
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
  IF p_month !~ '^[0-9]{4}-[0-9]{2}$' OR p_subject NOT IN ('cn','ma','en','sc') THEN
    RETURN jsonb_build_object('status', 'BAD_INPUT', 'rows', '[]'::jsonb);
  END IF;

  v_prefix := 'v6-assess-' || v_kind || '-' || p_family || '-' || p_month || '-' || p_subject || '-';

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
           r.record_data ->> 'recorded_at' AS recorded_at
      FROM public.growth_learning_records r
     WHERE r.family_id = p_family AND r.record_id LIKE v_prefix || '%'
     ORDER BY (r.record_data ->> 'score')::numeric DESC, r.record_id ASC
     LIMIT 1
  ) x;

  RETURN jsonb_build_object(
    'status', 'OK',
    'kind', v_kind, 'month', p_month, 'subject', p_subject,
    'attempts', v_attempts,
    'best', coalesce(v_best, 'null'::jsonb),
    'gate', 0.8
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.r5_child_assessment_best(text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_child_assessment_best(text, text, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.r5_child_assessment_best(text, text, text, text) TO authenticated;

COMMENT ON FUNCTION public.r5_child_assessment_best(text, text, text, text) IS
  '月测最佳成绩读回（kind 只接受 monthly）：返回 attempts 与最高分那一行；低分不覆盖已达标。';

COMMIT;

-- ============================================================================
-- 未证实项（如实列 null，不要当已验证）：
--   · 生产 `r5_record_write_guard` 触发器对 record_type='monthly-exam'、learning_day IS NULL
--     的插入是否放行 —— 仓库不可证，需只读预检 A 段/老板执行时确认。
--   · 生产 `r5_exam_papers` / `r5_course_month_plan` 是否已存在 = null（本机无生产只读凭据）。
--   · 生产 owner 是否满足 relforcerowsecurity=false（历史实测 false，本轮未复测）。
-- ============================================================================
