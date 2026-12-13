-- ============================================================================
-- 20261213_r5_monthly_preflight_ro.sql —— 月测发布**只读**预检（不建表、不写入、不改任何对象）
--
-- 授权依据：SUPERVISOR-1516 `7668048453`
--   「月测回滚仍无条件 DROP 既有表/函数 …… 使用已有安全快照方案修复月测实际涉及对象的回滚
--     （空库缺表及 existed 错误）」「交生产只读预检 / 授权清单」。
--
-- 与 20261213_r5_preflight_ro.sql（超集版）的差别：
--   1. **范围只含月测三份迁移真正涉及的对象**（注册表 2 表 + 1 触发器 + 7 函数）；
--      日卷/碎片/周测兜底对象一律不列、不判、不碰。
--   2. **空库安全**：B 段改为 DO 块内 `to_regclass` 守卫 + 动态 SQL。超集版 B/C 段直接
--      `FROM public.r5_course_month_plan`，空库上整段报错（这是上一轮演练 D12 的失败原因）。
--   3. C 段（既有行原文）不再重复实现 —— 原文由 `..._presnapshot.sql` 的 table-row 负责，
--      两处各写一份必然漂移；本文件只出计数。
--   4. D 段（函数原文）保留为可读 SELECT；`to_regprocedure(...) IS NOT NULL` 守卫，
--      空库上返回 0 行而不是报错。
--
-- 本文件全部是 SELECT / DO+NOTICE / pg_get_functiondef，**零写入**（演练 L1 校验校验和不变）。
-- 用法（psql）：\i db/candidates/20261213_r5_monthly_preflight_ro.sql
-- ============================================================================

SET statement_timeout = '30s';

-- ---------------------------------------------------------------------------
-- A. 对象是否存在（existed=true 表示生产已有 → 回滚必须还原而不是 DROP）
-- ---------------------------------------------------------------------------
SELECT jsonb_pretty(jsonb_build_object(
  'scope', 'monthly-release-20261213',
  'table:r5_exam_papers',              to_regclass('public.r5_exam_papers') IS NOT NULL,
  'table:r5_course_month_plan',        to_regclass('public.r5_course_month_plan') IS NOT NULL,
  'function:r5_exam_papers_validate',  to_regprocedure('public.r5_exam_papers_validate()') IS NOT NULL,
  'function:r5_exam_paper_key',        to_regprocedure('public.r5_exam_paper_key(text,text)') IS NOT NULL,
  'function:r5_course_day_covered_basis', to_regprocedure('public.r5_course_day_covered_basis(text,text,text,int)') IS NOT NULL,
  'function:r5_course_day_covered',    to_regprocedure('public.r5_course_day_covered(text,text,text,int)') IS NOT NULL,
  'function:r5_month_course_qualification', to_regprocedure('public.r5_month_course_qualification(text,text,text)') IS NOT NULL,
  'function:r5_child_record_assessment', to_regprocedure('public.r5_child_record_assessment(text,text,text,text,text,integer,jsonb)') IS NOT NULL,
  'function:r5_child_assessment_best',  to_regprocedure('public.r5_child_assessment_best(text,text,text,text)') IS NOT NULL,
  'trigger:r5_exam_papers_validate_tg', EXISTS (
      SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       WHERE t.tgname = 'r5_exam_papers_validate_tg' AND NOT t.tgisinternal
         AND c.relnamespace = 'public'::regnamespace),
  -- 以下对象**不属于**本次发布：只报存在性，本批次一行不动（证明「撤出即不碰」）
  'out_of_scope:table:r5_day_papers',    to_regclass('public.r5_day_papers') IS NOT NULL,
  'out_of_scope:table:r5_makeup_grants', to_regclass('public.r5_makeup_grants') IS NOT NULL,
  'out_of_scope:function:r5_makeup_qualified', to_regprocedure('public.r5_makeup_qualified(text,text,text,int)') IS NOT NULL
));

-- ---------------------------------------------------------------------------
-- B. 本批次会覆盖的既有行（只读计数）——空库安全：缺表只报 absent，不报错
-- ---------------------------------------------------------------------------
DO $pf$
DECLARE
  v_out jsonb := '{}'::jsonb;
  v_n   bigint;
BEGIN
  IF to_regclass('public.r5_course_month_plan') IS NULL THEN
    v_out := v_out || jsonb_build_object('r5_course_month_plan', 'ABSENT');
  ELSE
    EXECUTE 'SELECT count(*) FROM public.r5_course_month_plan WHERE month = $1' INTO v_n USING '2026-11';
    v_out := v_out || jsonb_build_object('r5_course_month_plan[month=2026-11]', v_n);
  END IF;

  IF to_regclass('public.r5_exam_papers') IS NULL THEN
    v_out := v_out || jsonb_build_object('r5_exam_papers', 'ABSENT');
  ELSE
    EXECUTE 'SELECT count(*) FROM public.r5_exam_papers WHERE paper_id = $1' INTO v_n USING 'month-2026-11';
    v_out := v_out || jsonb_build_object('r5_exam_papers[paper_id=month-2026-11]', v_n);
  END IF;

  RAISE NOTICE 'PREFLIGHT_EXISTING_ROWS %', v_out::text;
END $pf$;

-- ---------------------------------------------------------------------------
-- C. 既有函数签名（空库返回 0 行；有则给出 def 长度，便于确认「将被替换的是哪一版」）
-- ---------------------------------------------------------------------------
SELECT p.oid::regprocedure::text AS signature,
       p.prosecdef               AS security_definer,
       coalesce(array_to_string(p.proacl, ','), '(default)') AS acl,
       length(pg_get_functiondef(p.oid))                     AS def_chars
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('r5_exam_papers_validate', 'r5_exam_paper_key',
                     'r5_course_day_covered_basis', 'r5_course_day_covered',
                     'r5_month_course_qualification',
                     'r5_child_record_assessment', 'r5_child_assessment_best')
 ORDER BY 1;

-- ============================================================================
-- 执行前置（runbook，均需老板正式发布授权；本文件本身**不执行**）：
--   1) \set run_id 'monthly-20261213-01'
--   2) \i db/candidates/20261213_r5_monthly_presnapshot.sql      -- 前滚前快照
--   3) \i db/candidates/20261211_r5_monthly_paper_registry.sql    -- 表 + 答案键 + 排课日
--   4) \i db/candidates/20261212_r5_course_day_covered_legacy.sql -- covered / basis
--   5) \i db/candidates/20261213_r5_monthly_assessment_rpc.sql    -- 纯月测 RPC
--   6) 回滚（如需）：\i db/candidates/20261213_r5_monthly_restore_guarded.sql
-- 顺序不可反：RPC 文件在建函数前断言 covered / registry 是否存在，缺一即 RAISE。
-- ============================================================================
