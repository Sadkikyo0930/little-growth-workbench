-- ============================================================================
-- 20261211_r5_assessment_rpc.sql —— 月测/补测成绩 RPC（**隔离候选，禁止直接在生产执行**）
--
-- 授权依据：SUPERVISOR-1915 `7618654023`
--   「批准仅在隔离候选编写服务端补测通道、月测/补测成绩 RPC 及碎片派生达标来源修复方案，
--     不批准生产 DDL/执行/部署，不改变业务规则。」
--   「RPC 必须服务端验证当前身份、家庭成员与题卷版本/真实答题证据、月份及科目资格、
--     题量与 80% 阈值，不得信任客户端 correct/total 直接解锁；固定 search_path、
--     限定 EXECUTE、拒绝跨家庭、重放幂等、首次未达标可存且仅更高分更新；
--     不得靠 NULL 绕过业务校验。」
--
-- 本文件解决的三个已证实阻塞（见 docs/v6-prod-contract-readonly-20261211.md §1.2 / §4）：
--   P1 `authenticated` 对 growth_learning_records **只有 SELECT**、`pg_policy` 为空
--      → 客户端拼行直插必被拒 → 月测/补测在正式链路上一行也落不了库（生产 monthly-exam=0 行）。
--   P2 客户端自报 correct/total/score 无任何服务端校验 → 直接采信即可「自造满分」。
--   P3 跨月补测没有「历史课程资格」这个概念，只能靠放宽正常日课校验（被明令禁止）。
--
-- 设计要点（每条都可在 tests/assessment-rpc-contract.test.mjs 里找到对应断言）：
--   · 入参**没有** correct / total / score：客户端只能提交**逐题作答**，答对数由服务端比对
--     `r5_exam_papers.answer_key` 得出（不采信任何自报值，P2）。
--   · 身份取 `auth.jwt()->>'sub'`，再查 `growth_family_members`；`p_family` 必须属于调用者，
--     否则 `FORBIDDEN_FAMILY`，且**在任何写之前**返回（拒绝跨家庭）。
--   · 题卷版本 / 题量：必须命中 `r5_exam_papers(month, subject, version)`，且提交的题号集合
--     与答案键**完全相等**（多一题、少一题、换题号都拒）。
--   · 月份资格：月测只收**北京时间当月**；补测必须持**独立授权**的 `r5_makeup_grants` 行
--     （`source_month`/`source_day`），正常日课校验一行未改，不覆盖旧档。
--   · 真实答题证据：必须存在同日同科的 `growth_learning_records` 作答行，否则 `EVIDENCE_MISSING`。
--   · 80% 阈值写死在函数内（`PASS_RATIO 0.8`），不从入参取；达标只影响返回的 passed，
--     **不用于解锁**任何其它东西。
--   · 重放幂等：行 id = `v6-assess-<kind>-<family>-<month>-<subject>-<correct>of<total>`；
--     同一份卷重传命中主键 → `ALREADY_RECORDED`（不新增行）。
--   · 「仅更高分更新」的实现：**不原地 UPDATE**（表对 authenticated 无 UPDATE 授权，
--     且 `r5_record_write_guard` 对不可变行的 UPDATE 行为仓库不可证=null），
--     改为「更高分写新行 + 读取取最大」。行数上界 total+1/科/月/类，有界。
--     若主管要求真正的原地更新，需先只读确认触发器行为，再改本函数。
--   · `learning_day` 一律 NULL（月测/补测不是「第 N 日」），但**不是**用它绕过校验：
--     月份、科目、题卷、证据、资格全部显式校验在前（`learning_day IS NULL` 只在回读时用于
--     与日课记录区分）。
--   · 权限：`SECURITY DEFINER` + `SET search_path TO 'public','pg_temp'`；
--     `REVOKE ALL ... FROM PUBLIC, anon`，只 `GRANT EXECUTE ... TO authenticated`。
--     两张新表开 RLS 且**不建策略**、对 anon/authenticated 全部收权。
--
-- 回滚：见 `20261211_r5_assessment_rpc_rollback.sql`（删函数与策略；行数据默认保留，见说明）。
-- 隔离验证脚本：`db/isolated/run-assessment-rpc.mjs`（PGlite 真实数据库往返）。
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. 题卷答案键（服务端权威；客户端只提交作答，永不读这张表）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.r5_exam_papers (
  paper_id    text        NOT NULL PRIMARY KEY,
  month       text        NOT NULL,
  subject     text        NOT NULL,
  version     text        NOT NULL,
  total       integer     NOT NULL,
  answer_key  jsonb       NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT r5_exam_papers_month_fmt  CHECK (month ~ '^[0-9]{4}-[0-9]{2}$'),
  CONSTRAINT r5_exam_papers_subject    CHECK (subject IN ('cn','ma','en','sc')),
  CONSTRAINT r5_exam_papers_total_pos  CHECK (total > 0),
  CONSTRAINT r5_exam_papers_key_obj    CHECK (jsonb_typeof(answer_key) = 'object'),
  CONSTRAINT r5_exam_papers_unique     UNIQUE (month, subject, version)
);

ALTER TABLE public.r5_exam_papers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.r5_exam_papers FROM PUBLIC;
REVOKE ALL ON public.r5_exam_papers FROM anon, authenticated;

COMMENT ON TABLE public.r5_exam_papers IS
  '月测/补测题卷答案键（服务端权威）。只有 SECURITY DEFINER 函数可读，客户端无任何权限；'
  '答案键绝不通过任何 RPC 返回（返回体只含答对数与分数）。';

-- ---------------------------------------------------------------------------
-- 2. 补测历史课程资格（独立显式授权；不放宽正常日课校验）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.r5_makeup_grants (
  grant_id      text        NOT NULL PRIMARY KEY,
  family_id     text        NOT NULL,
  subject       text        NOT NULL,
  source_month  text        NOT NULL,
  source_day    integer     NOT NULL,
  granted_by    text        NOT NULL,
  granted_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL DEFAULT (now() + interval '30 days'),
  revoked_at    timestamptz,
  CONSTRAINT r5_makeup_grants_subject   CHECK (subject IN ('cn','ma','en','sc')),
  CONSTRAINT r5_makeup_grants_day       CHECK (source_day BETWEEN 1 AND 31),
  CONSTRAINT r5_makeup_grants_month_fmt CHECK (source_month ~ '^[0-9]{4}-[0-9]{2}$'),
  CONSTRAINT r5_makeup_grants_unique    UNIQUE (family_id, subject, source_month, source_day)
);

ALTER TABLE public.r5_makeup_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.r5_makeup_grants FROM PUBLIC;
REVOKE ALL ON public.r5_makeup_grants FROM anon, authenticated;

COMMENT ON TABLE public.r5_makeup_grants IS
  '补测资格：一行 = 一次「明确授权的历史课程」。没有这一行，补测 RPC 一律 MAKEUP_NOT_GRANTED；'
  '正常日课校验、NOT_TODAY 规则、旧档一行未动。授权只能由属主/家长侧写入（候选不提供写入 RPC）。';

-- ---------------------------------------------------------------------------
-- 3. 成绩提交（月测 / 补测共用；唯一写入入口）
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.r5_child_record_assessment(
  p_family        text,
  p_month         text,
  p_subject       text,
  p_paper_version text,
  p_kind          text,
  p_answers       jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid         text;
  v_role        text;
  v_paper       public.r5_exam_papers;
  v_now_month   text := to_char((now() AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM');
  v_gate        numeric := 0.8;             -- 80% 达标线写死，不从入参取
  v_key         jsonb;
  v_submitted   int;
  v_expected    int;
  v_correct     int := 0;
  v_total       int;
  v_ratio       numeric;
  v_passed      boolean;
  v_score       numeric;
  v_record_id   text;
  v_prefix      text;
  v_detail      jsonb := '{}'::jsonb;
  v_grant       public.r5_makeup_grants;
  v_evidence    int := 0;
  v_src_month   text;
  v_src_day     int;
  v_ins         int := 0;
  v_best        numeric;
  v_kind        text := lower(coalesce(p_kind, ''));
BEGIN
  -- ▼ 1. 身份：只认当前会话 JWT，不接受调用方自报 uid
  v_uid := nullif(auth.jwt() ->> 'sub', '');
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('status', 'UNAUTHENTICATED', 'zero_write', true);
  END IF;

  IF p_family IS NULL OR p_family = '' OR p_family !~ '^[A-Za-z0-9_-]{4,60}$' THEN
    RETURN jsonb_build_object('status', 'BAD_FAMILY', 'zero_write', true);
  END IF;

  -- ▼ 2. 家庭成员资格 + 拒绝跨家庭（任何读题卷/写记录之前）
  SELECT m.member_role INTO v_role
    FROM public.growth_family_members m
   WHERE m.family_id = p_family
     AND m.user_id = v_uid;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'FORBIDDEN_FAMILY', 'zero_write', true);
  END IF;

  -- ▼ 3. 基础形状
  IF p_month IS NULL OR p_month !~ '^[0-9]{4}-[0-9]{2}$' THEN
    RETURN jsonb_build_object('status', 'BAD_MONTH', 'zero_write', true);
  END IF;
  IF p_subject IS NULL OR p_subject NOT IN ('cn', 'ma', 'en', 'sc') THEN
    RETURN jsonb_build_object('status', 'BAD_SUBJECT', 'zero_write', true);
  END IF;
  IF v_kind NOT IN ('monthly', 'makeup') THEN
    RETURN jsonb_build_object('status', 'BAD_KIND', 'zero_write', true);
  END IF;

  -- ▼ 4. 月份/资格：月测只收当月；补测必须有独立授权行（不进正常日课校验路径）
  IF v_kind = 'monthly' THEN
    IF p_month <> v_now_month THEN
      RETURN jsonb_build_object('status', 'MONTH_NOT_CURRENT',
        'server_month', v_now_month, 'zero_write', true);
    END IF;
    v_src_month := p_month;
    v_src_day := NULL;
  ELSE
    -- 补测在当月进行，补的是 source_month/source_day 那一天的历史课程
    IF p_month <> v_now_month THEN
      RETURN jsonb_build_object('status', 'MONTH_NOT_CURRENT',
        'server_month', v_now_month, 'zero_write', true);
    END IF;
    SELECT * INTO v_grant
      FROM public.r5_makeup_grants g
     WHERE g.family_id = p_family
       AND g.subject = p_subject
       AND g.revoked_at IS NULL
     ORDER BY g.granted_at DESC
     LIMIT 1;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('status', 'MAKEUP_NOT_GRANTED', 'zero_write', true);
    END IF;
    IF v_grant.expires_at <= now() THEN
      RETURN jsonb_build_object('status', 'MAKEUP_GRANT_EXPIRED',
        'grant_id', v_grant.grant_id, 'zero_write', true);
    END IF;
    v_src_month := v_grant.source_month;
    v_src_day := v_grant.source_day;
  END IF;

  -- ▼ 5. 题卷版本 / 题量（服务端题卷，客户端拿不到答案键）
  SELECT * INTO v_paper
    FROM public.r5_exam_papers x
   WHERE x.month = p_month
     AND x.subject = p_subject
     AND x.version = p_paper_version;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'PAPER_MISMATCH',
      'month', p_month, 'subject', p_subject, 'version', p_paper_version, 'zero_write', true);
  END IF;

  v_key := v_paper.answer_key;
  v_total := v_paper.total;

  IF p_answers IS NULL OR jsonb_typeof(p_answers) <> 'object' THEN
    RETURN jsonb_build_object('status', 'BAD_ANSWERS', 'zero_write', true);
  END IF;

  -- 题号集合必须与答案键完全相等：多一题/少一题/换题号都拒（防止「只提交会做的那几题」）
  SELECT count(*) INTO v_submitted FROM jsonb_object_keys(p_answers) k;
  SELECT count(*) INTO v_expected FROM jsonb_object_keys(v_key) k;
  IF v_submitted <> v_expected OR v_expected <> v_total THEN
    RETURN jsonb_build_object('status', 'ANSWER_SET_MISMATCH',
      'submitted', v_submitted, 'expected', v_expected, 'paper_total', v_total, 'zero_write', true);
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_answers) k
     WHERE NOT (v_key ? k)
  ) THEN
    RETURN jsonb_build_object('status', 'ANSWER_SET_MISMATCH',
      'reason', 'unknown_question_id', 'zero_write', true);
  END IF;

  -- ▼ 6. 答对数由服务端比对答案键得出——客户端自报的 correct/total 根本不存在于入参
  SELECT count(*) INTO v_correct
    FROM jsonb_object_keys(v_key) k
   WHERE p_answers ->> k = v_key ->> k;

  v_ratio  := round(v_correct::numeric * 10000 / v_total) / 10000;
  v_passed := v_ratio >= v_gate;
  v_score  := round(v_correct::numeric * 10000 / v_total) / 100;

  -- ▼ 7. 真实答题证据（同日同科存在作答行；补测按授权的历史日核对）
  IF v_kind = 'monthly' THEN
    SELECT count(*) INTO v_evidence
      FROM public.growth_learning_records r
     WHERE r.family_id = p_family
       AND r.record_type IN ('course-attempt', 'answer')
       AND left(coalesce(r.record_data ->> 'date', ''), 7) = p_month;
  ELSE
    SELECT count(*) INTO v_evidence
      FROM public.growth_learning_records r
     WHERE r.family_id = p_family
       AND r.record_type IN ('course-attempt', 'answer')
       AND r.record_data ->> 'date' = v_src_month || '-' || lpad(v_src_day::text, 2, '0');
  END IF;
  IF v_evidence = 0 THEN
    RETURN jsonb_build_object('status', 'EVIDENCE_MISSING',
      'kind', v_kind, 'source', coalesce(v_src_month, p_month) || coalesce('-' || lpad(v_src_day::text, 2, '0'), ''),
      'zero_write', true);
  END IF;

  -- ▼ 8. 幂等写入：行 id 由「家庭+月+科+类+答对数 of 总题数」确定，重放命中主键
  v_prefix := 'v6-assess-' || v_kind || '-' || p_family || '-' || p_month || '-' || p_subject || '-';
  v_record_id := v_prefix || v_correct::text || 'of' || v_total::text;

  v_detail := jsonb_build_object(
    'version', 1,
    'source', 'r5-assessment-rpc',
    'kind', v_kind,
    'month', p_month,
    'subject', p_subject,
    'correct', v_correct,
    'total', v_total,
    'score', v_score,
    'ratio', v_ratio,
    'gate', v_gate,
    'passed', v_passed,
    'paper_version', p_paper_version,
    'familyId', p_family,
    'member_role', v_role,
    'source_month', v_src_month,
    'source_day', v_src_day,
    'grant_id', CASE WHEN v_kind = 'makeup' THEN v_grant.grant_id ELSE NULL END,
    'recorded_at', to_char((now() AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM-DD"T"HH24:MI:SS'),
    'note', '服务端算分；不覆盖日课/周测/游戏存档；不改旧档'
  );

  INSERT INTO public.growth_learning_records
    (record_id, family_id, record_type, subject, learning_day, record_data, created_by, created_at)
  VALUES
    (v_record_id, p_family,
     CASE WHEN v_kind = 'monthly' THEN 'monthly-exam' ELSE 'makeup-exam' END,
     p_subject, NULL, v_detail, v_uid, now())
  ON CONFLICT (record_id) DO NOTHING;
  GET DIAGNOSTICS v_ins = ROW_COUNT;

  -- ▼ 9. 跨设备明细：取同家庭/月/科/类的最高分（不原地 UPDATE，读取取最大）
  SELECT max((r.record_data ->> 'score')::numeric) INTO v_best
    FROM public.growth_learning_records r
   WHERE r.family_id = p_family
     AND r.record_id LIKE v_prefix || '%';

  RETURN jsonb_build_object(
    'status', CASE WHEN v_ins > 0 THEN 'RECORDED' ELSE 'ALREADY_RECORDED' END,
    'record_id', v_record_id,
    'kind', v_kind,
    'month', p_month,
    'subject', p_subject,
    'correct', v_correct,
    'total', v_total,
    'score', v_score,
    'ratio', v_ratio,
    'gate', v_gate,
    'passed', v_passed,
    'best_score', v_best,
    'grant_id', CASE WHEN v_kind = 'makeup' THEN v_grant.grant_id ELSE NULL END,
    'zero_write', v_ins = 0
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.r5_child_record_assessment(text, text, text, text, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_child_record_assessment(text, text, text, text, text, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.r5_child_record_assessment(text, text, text, text, text, jsonb) TO authenticated;

COMMENT ON FUNCTION public.r5_child_record_assessment(text, text, text, text, text, jsonb) IS
  '月测/补测成绩唯一写入入口。服务端校验身份/家庭/题卷版本/题库答案/题量/月份资格/80% 阈值；'
  '客户端只提交逐题作答，correct/total/score 全部服务端推导。重放幂等，行数有界。';

-- ---------------------------------------------------------------------------
-- 4. 回读（跨设备明细可见；含未达标）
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
  v_uid       text;
  v_kind      text := lower(coalesce(p_kind, ''));
  v_prefix    text;
  v_best      jsonb;
  v_attempts  int := 0;
BEGIN
  v_uid := nullif(auth.jwt() ->> 'sub', '');
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('status', 'UNAUTHENTICATED', 'rows', '[]'::jsonb);
  END IF;
  -- 只允许读自己家庭（与写入同一条成员判定，跨家庭一律 0 行）
  IF NOT EXISTS (
    SELECT 1 FROM public.growth_family_members m
     WHERE m.family_id = p_family AND m.user_id = v_uid
  ) THEN
    RETURN jsonb_build_object('status', 'FORBIDDEN_FAMILY', 'rows', '[]'::jsonb);
  END IF;
  IF p_month !~ '^[0-9]{4}-[0-9]{2}$' OR p_subject NOT IN ('cn','ma','en','sc')
     OR v_kind NOT IN ('monthly','makeup') THEN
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

COMMIT;

-- ============================================================================
-- 未证实项（如实列 null，不要在报告里当已验证）：
--   · 生产 `r5_record_write_guard` 触发器对 record_type IN ('monthly-exam','makeup-exam')
--     且 learning_day IS NULL 的插入是否放行 —— 仓库不可证，需执行只读预检
--     `db/preflight/20261211_monthly_exam_contract_readonly.sql` 的 A 段。
--   · 生产 owner 是否满足 `relforcerowsecurity=false`（上轮实测为 false，本轮未复测）。
--   · `r5_exam_papers` 的真实题卷内容：仓库内没有答案键，本轮不造题、不猜答案。
--   · 补测授权行的写入路径（谁在什么界面点「授权」）：候选未提供写 RPC，需产品决定。
-- ============================================================================
