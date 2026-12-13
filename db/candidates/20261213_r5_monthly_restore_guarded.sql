-- ============================================================================
-- 20261213_r5_monthly_restore_guarded.sql —— 月测发布**受控回滚**（按 run_id 快照；条件 DROP）
--
-- 授权依据：SUPERVISOR-1516 `7668048453`「月测回滚仍无条件 DROP 既有表/函数 …… 使用已有安全
--   快照方案修复月测实际涉及对象的回滚（空库缺表及 existed 错误）」。
--
-- 规则（逐条可核）：
--   1. **缺证据即拒绝**：该 run_id 在备份表里 0 行 → RAISE，整事务回滚，不猜、不动业务行。
--   2. **只有快照证明「原本不存在」才 DROP**（表 / 触发器 / 函数各自按 existed 判断）；
--      原本存在的一律不 DROP。
--   3. 原本存在的表：只删**本批次覆盖面内**的行（2026-11 排课日 / month-2026-11 题卷），
--      再从快照逐行原样写回 → 被迁移覆盖过的答案键/摘要/行内容逐字节复原；
--      覆盖面外的新行（如 2026-12 排课日、迁移后才建的卷）**不删**。
--   4. 原本存在的函数：用快照里的 `pg_get_functiondef` 原文 CREATE OR REPLACE 还原；
--      原本不存在的：按精确签名 DROP。
--   5. 顺序：触发器 → 函数（依赖在前，covered 先于 basis）→ 表。
--      为什么不是先表：原本不存在的函数被 DROP 前必须先撤掉依赖它的触发器；
--      而原本存在的表在回填旧行时应先还原旧触发器函数，否则新函数可能拒绝旧行形状。
--   6. 顺序不可省：本文件只回滚月测三份迁移涉及的对象；**不碰** r5_day_papers /
--      r5_makeup_grants / 碎片 / 周测（它们不在本次发布范围，也不在快照范围）。
--
-- 用法（psql）：\set run_id 'monthly-20261213-01'
--              \i db/candidates/20261213_r5_monthly_restore_guarded.sql
-- 限制：psql 的 `:'run_id'` 不会在 $tag$ 内替换，所以块内一律用 current_setting('r5.run_id')。
-- ============================================================================

BEGIN;

SET LOCAL r5.run_id = :'run_id';

-- ---------------------------------------------------------------------------
-- 0. 证据完整性闸门
-- ---------------------------------------------------------------------------
DO $gate$
DECLARE miss int;
BEGIN
  -- 备份表本身不存在（从未做过快照）与「快照为空」要报同一个结论：不猜。
  IF to_regclass('public.r5_migrate_backup_20261213') IS NULL THEN
    RAISE EXCEPTION 'no backup rows for run_id % (backup table absent), refuse to rollback blind',
      current_setting('r5.run_id');
  END IF;
  SELECT count(*) INTO miss FROM public.r5_migrate_backup_20261213
   WHERE run_id = current_setting('r5.run_id');
  IF miss = 0 THEN
    RAISE EXCEPTION 'no backup rows for run_id %, refuse to rollback blind', current_setting('r5.run_id');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.r5_migrate_backup_20261213
                  WHERE run_id = current_setting('r5.run_id') AND object_kind = 'table-absent-check'
                    AND object_name = 'r5_exam_papers') THEN
    RAISE EXCEPTION 'backup for run_id % lacks table-absent-check(r5_exam_papers)', current_setting('r5.run_id');
  END IF;
END $gate$;

-- ---------------------------------------------------------------------------
-- 1. 触发器：原本不存在才删；原本存在按原文重建
-- ---------------------------------------------------------------------------
DO $trg$
DECLARE r record;
BEGIN
  SELECT existed, payload -> 'def' AS def INTO r
    FROM public.r5_migrate_backup_20261213
   WHERE run_id = current_setting('r5.run_id') AND object_kind = 'trigger-def'
     AND object_name = 'r5_exam_papers_validate_tg';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'backup lacks trigger-def(r5_exam_papers_validate_tg)';
  END IF;
  IF r.existed THEN
    IF (r.def #>> '{}') IS NULL THEN
      RAISE EXCEPTION 'backup says trigger existed but carries no definition';
    END IF;
    -- pg_get_triggerdef 产出 `CREATE TRIGGER …`；回滚时该触发器通常还在（迁移只更换），
    -- 直接 EXECUTE 会报 already exists → 统一改写成幂等的 CREATE OR REPLACE TRIGGER（PG14+）。
    EXECUTE regexp_replace(r.def #>> '{}', '^CREATE TRIGGER', 'CREATE OR REPLACE TRIGGER');
  ELSE
    IF to_regclass('public.r5_exam_papers') IS NOT NULL THEN
      EXECUTE 'DROP TRIGGER IF EXISTS r5_exam_papers_validate_tg ON public.r5_exam_papers';
    END IF;
  END IF;
END $trg$;

-- ---------------------------------------------------------------------------
-- 2. 函数：存在→原文还原；不存在→精确签名 DROP（依赖方先于被依赖方）
-- ---------------------------------------------------------------------------
DO $fn$
DECLARE
  r record;
  v_order text[] := ARRAY[
    'r5_child_assessment_best',            -- 只依赖记录表
    'r5_child_record_assessment',          -- 依赖 qualification / exam_paper_key
    'r5_month_course_qualification',       -- 依赖 course_day_covered
    'r5_course_day_covered',               -- SQL 函数，依赖 basis
    'r5_course_day_covered_basis',
    'r5_exam_paper_key',
    'r5_exam_papers_validate'
  ];
  v_key text;
BEGIN
  FOREACH v_key IN ARRAY v_order LOOP
    SELECT existed, key_text, payload -> 'def' AS def INTO r
      FROM public.r5_migrate_backup_20261213
     WHERE run_id = current_setting('r5.run_id') AND object_kind = 'function-def'
       AND object_name = v_key;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'backup lacks function-def(%) —— 快照不完整，拒绝回滚', v_key;
    END IF;
    IF r.existed THEN
      IF (r.def #>> '{}') IS NULL THEN
        RAISE EXCEPTION 'backup says % existed but carries no definition', v_key;
      END IF;
      EXECUTE (r.def #>> '{}');
    ELSE
      EXECUTE format('DROP FUNCTION IF EXISTS %s', r.key_text);
    END IF;
  END LOOP;
END $fn$;

-- ---------------------------------------------------------------------------
-- 3. 表：原本不存在 → DROP；原本存在 → 删本批次覆盖面内的行后按快照回填
-- ---------------------------------------------------------------------------
DO $tbl$
DECLARE
  r record;
  v_n int;
  v_spec record;
BEGIN
  FOR v_spec IN
    SELECT * FROM (VALUES
      ('r5_course_month_plan', 'DELETE FROM public.r5_course_month_plan WHERE month = $1', '2026-11'),
      ('r5_exam_papers',       'DELETE FROM public.r5_exam_papers WHERE paper_id = $1', 'month-2026-11')
    ) AS s(tbl, del_sql, scope_key)
  LOOP
    SELECT existed INTO r FROM public.r5_migrate_backup_20261213
     WHERE run_id = current_setting('r5.run_id') AND object_kind = 'table-absent-check'
       AND object_name = v_spec.tbl;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'backup lacks table-absent-check(%) —— 缺 existed 证据，拒绝猜', v_spec.tbl;
    END IF;

    IF NOT r.existed THEN
      EXECUTE format('DROP TABLE IF EXISTS public.%I', v_spec.tbl);
      RAISE NOTICE 'RESTORE % ABSENT-originally → DROPPED', v_spec.tbl;
      CONTINUE;
    END IF;

    EXECUTE v_spec.del_sql USING v_spec.scope_key;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    EXECUTE format(
      'INSERT INTO public.%I SELECT (jsonb_populate_record(NULL::public.%I, b.payload)).*'
      '  FROM public.r5_migrate_backup_20261213 b'
      ' WHERE b.run_id = $1 AND b.object_kind = ''table-row'' AND b.object_name = $2', v_spec.tbl, v_spec.tbl)
      USING current_setting('r5.run_id'), v_spec.tbl;
    RAISE NOTICE 'RESTORE % deleted=% and re-inserted from snapshot', v_spec.tbl, v_n;
  END LOOP;
END $tbl$;

COMMIT;

-- ============================================================================
-- 回滚影响清单（逐项，避免「承诺无后果」）：
--   · 表 2 张：r5_exam_papers / r5_course_month_plan —— 只含题库与排课日元数据，**无孩子成绩**；
--     原本存在 → 行按快照复原，表保留；原本不存在 → DROP。
--   · 触发器 1 个 + 函数 7 个：原本存在 → 原文还原（含 ACL 之外的 body/logic）；原本不存在 → DROP。
--   · 成绩行：`v6-assess-monthly-*` 在 growth_learning_records 里，**本文件一行不动**
--     （删成绩必须单独审批并按家庭/月份精确删除）。
--   · 覆盖面外的新数据（迁移后新增的 2026-12 排课日 / 新卷）：**不删**（演练 L9 有断言）。
--   · 生产既有周测注册表/RPC、日卷、补测授权表、碎片、游戏存档：本文件完全不相交。
--   · 未执行生产：本文件与配套演练均为隔离 PGlite；`executed_in_production=false`。
-- ============================================================================
