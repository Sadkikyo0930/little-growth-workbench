-- ============================================================================
-- 20261213_r5_monthly_presnapshot.sql —— 月测发布前快照（只写备份表，**不动业务行**）
--
-- 授权依据：SUPERVISOR-1516 `7668048453`「使用已有安全快照方案修复月测实际涉及对象的回滚
--   （空库缺表及 existed 错误）」。
--
-- 与 20261213_r5_presnapshot.sql（超集版）的差别只有两处，都是修上一轮演练的失败项：
--   ① **空库安全（D13）**：table-row 采集改到 DO 块内 `to_regclass` 守卫 + 动态 SQL。
--      超集版直接 `INSERT ... SELECT ... FROM public.r5_course_month_plan`，表不存在时整段失败。
--   ② **existed 真实（D14）**：function-def / trigger-def 行改为「无条件插一行」，
--      existed = to_regprocedure(...) / pg_trigger 查询结果，payload 在不存在时写 NULL。
--      超集版写死 `true`，导致空库回滚时「不敢 DROP」，新函数/新表就留在库里。
--
-- 范围：只含月测三份迁移真正涉及的对象（2 表 + 1 触发器 + 7 函数）。
-- 备份表沿用既有 `r5_migrate_backup_20261213`（同一套方案，同一张表，按 run_id 分批次）。
-- 必须在**任何前滚 DDL 之前**执行。
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.r5_migrate_backup_20261213 (
  run_id      text NOT NULL,
  object_kind text NOT NULL,          -- table-row / table-absent-check / trigger-def / function-def
  object_name text NOT NULL,
  key_text    text NOT NULL,
  existed     boolean NOT NULL,
  payload     jsonb,
  captured_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.r5_migrate_backup_20261213 IS '候选 DDL 原行/原函数快照（可逆回滚依据；不参与业务读取）';

-- run_id 同一批次用同一值（psql）：\set run_id 'monthly-20261213-01'
SET LOCAL r5.run_id = :'run_id';

-- ---------------------------------------------------------------------------
-- 1. 表/触发器的「原本是否存在」（existed 是条件 DROP 的唯一依据）
-- ---------------------------------------------------------------------------
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'table-absent-check', 'r5_exam_papers', 'r5_exam_papers',
       to_regclass('public.r5_exam_papers') IS NOT NULL, NULL;
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'table-absent-check', 'r5_course_month_plan', 'r5_course_month_plan',
       to_regclass('public.r5_course_month_plan') IS NOT NULL, NULL;

-- 触发器：存在性 + 定义原文（存在时还原，不存在时 DROP）
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'trigger-def', 'r5_exam_papers_validate_tg', 'r5_exam_papers_validate_tg',
       EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
                WHERE t.tgname = 'r5_exam_papers_validate_tg' AND NOT t.tgisinternal
                  AND c.relnamespace = 'public'::regnamespace),
       (SELECT jsonb_build_object('def', pg_get_triggerdef(t.oid))
          FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
         WHERE t.tgname = 'r5_exam_papers_validate_tg' AND NOT t.tgisinternal
           AND c.relnamespace = 'public'::regnamespace
         LIMIT 1);

-- ---------------------------------------------------------------------------
-- 2. 既有业务行原文（按批次覆盖面：2026-11 的排课日 / month-2026-11 的题卷）
--    空库安全：表不存在时跳过并留一条 NOTICE（existed=false 已由第 1 段记录）
-- ---------------------------------------------------------------------------
DO $snap$
DECLARE
  v_run text := current_setting('r5.run_id');
  v_n   int;
BEGIN
  IF to_regclass('public.r5_course_month_plan') IS NOT NULL THEN
    EXECUTE $sql$
      INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
      SELECT $1, 'table-row', 'r5_course_month_plan',
             coalesce(to_jsonb(t) ->> 'month', '') || ':' || (to_jsonb(t) ->> 'subject') || ':' || (to_jsonb(t) ->> 'day'),
             true, to_jsonb(t)
        FROM public.r5_course_month_plan t
       WHERE t.month = '2026-11'
    $sql$ USING v_run;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RAISE NOTICE 'PRESNAPSHOT r5_course_month_plan rows=%', v_n;
  ELSE
    RAISE NOTICE 'PRESNAPSHOT r5_course_month_plan ABSENT (existed=false 已在 table-absent-check 记录)';
  END IF;

  IF to_regclass('public.r5_exam_papers') IS NOT NULL THEN
    EXECUTE $sql$
      INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
      SELECT $1, 'table-row', 'r5_exam_papers',
             (to_jsonb(t) ->> 'paper_id') || ':' || (to_jsonb(t) ->> 'subject'),
             true, to_jsonb(t)
        FROM public.r5_exam_papers t
       WHERE t.paper_id = 'month-2026-11'
    $sql$ USING v_run;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RAISE NOTICE 'PRESNAPSHOT r5_exam_papers rows=%', v_n;
  ELSE
    RAISE NOTICE 'PRESNAPSHOT r5_exam_papers ABSENT (existed=false 已在 table-absent-check 记录)';
  END IF;
END $snap$;

-- ---------------------------------------------------------------------------
-- 3. 函数原文（**无条件插一行**：不存在时 existed=false / payload=NULL）
--    CASE 是惰性的：existed 为 false 时不会求值 pg_get_functiondef，空库不报错。
-- ---------------------------------------------------------------------------
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'function-def', v.name, v.sig, to_regprocedure(v.sig) IS NOT NULL,
       CASE WHEN to_regprocedure(v.sig) IS NOT NULL
            THEN jsonb_build_object('def', pg_get_functiondef(to_regprocedure(v.sig)))
            ELSE NULL END
  FROM (VALUES
    ('r5_exam_papers_validate',      'public.r5_exam_papers_validate()'),
    ('r5_exam_paper_key',            'public.r5_exam_paper_key(text,text)'),
    ('r5_course_day_covered_basis',  'public.r5_course_day_covered_basis(text,text,text,int)'),
    ('r5_course_day_covered',        'public.r5_course_day_covered(text,text,text,int)'),
    ('r5_month_course_qualification','public.r5_month_course_qualification(text,text,text)'),
    ('r5_child_record_assessment',   'public.r5_child_record_assessment(text,text,text,text,text,integer,jsonb)'),
    ('r5_child_assessment_best',     'public.r5_child_assessment_best(text,text,text,text)')
  ) AS v(name, sig);

COMMIT;

-- 校验（可选，只读）：应看到 2 个 table-absent-check + 1 个 trigger-def + 7 个 function-def
--   SELECT object_kind, existed, count(*) FROM public.r5_migrate_backup_20261213
--    WHERE run_id = 'monthly-20261213-01' GROUP BY 1,2 ORDER BY 1,2;
