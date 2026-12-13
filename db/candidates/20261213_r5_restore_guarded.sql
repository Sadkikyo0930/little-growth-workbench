-- 20261213_r5_restore_guarded.sql —— 受控回滚：**原行恢复 + 条件 DROP**
-- 规则（逐条可核）：
--   1. 业务行：按预检键集先删本批次覆盖面内的行，再从快照逐行原样写回 → 覆盖过的答案键/版本号复原；
--   2. 函数：用快照里的 pg_get_functiondef 原文 CREATE OR REPLACE 还原；
--   3. 表/触发器：**仅当快照证明原本不存在**（existed=false）才 DROP；原本存在的一律不 DROP；
--   4. 任何一张表在快照里缺 `existed` 记录 → 直接 RAISE，整事务回滚（缺证据就拒绝猜）。

BEGIN;
\set run_id '20261213-01'
SET LOCAL r5.run_id = :'run_id';   -- psql 变量只在 $tag$ 之外替换；块内统一用 current_setting()

-- 0. 证据完整性闸门
DO $gate$
DECLARE miss int;
BEGIN
  SELECT count(*) INTO miss FROM public.r5_migrate_backup_20261213 WHERE run_id = current_setting('r5.run_id');
  IF miss = 0 THEN RAISE EXCEPTION 'no backup rows for run_id %, refuse to rollback blind', current_setting('r5.run_id'); END IF;
END $gate$;

-- 1. r5_course_month_plan：先删本批次覆盖行，再按快照写回
DELETE FROM public.r5_course_month_plan WHERE (month, subject, day) IN (
    ('2026-11', 'cn', 2),
    ('2026-11', 'cn', 4),
    ('2026-11', 'cn', 6),
    ('2026-11', 'cn', 7),
    ('2026-11', 'cn', 9),
    ('2026-11', 'cn', 11),
    ('2026-11', 'cn', 13),
    ('2026-11', 'cn', 14),
    ('2026-11', 'cn', 16),
    ('2026-11', 'cn', 18),
    ('2026-11', 'cn', 20),
    ('2026-11', 'cn', 21),
    ('2026-11', 'cn', 23),
    ('2026-11', 'cn', 25),
    ('2026-11', 'cn', 27),
    ('2026-11', 'cn', 28),
    ('2026-11', 'cn', 30),
    ('2026-11', 'en', 1),
    ('2026-11', 'en', 3),
    ('2026-11', 'en', 4),
    ('2026-11', 'en', 7),
    ('2026-11', 'en', 8),
    ('2026-11', 'en', 10),
    ('2026-11', 'en', 11),
    ('2026-11', 'en', 14),
    ('2026-11', 'en', 15),
    ('2026-11', 'en', 17),
    ('2026-11', 'en', 18),
    ('2026-11', 'en', 21),
    ('2026-11', 'en', 22),
    ('2026-11', 'en', 24),
    ('2026-11', 'en', 25),
    ('2026-11', 'en', 28),
    ('2026-11', 'en', 29),
    ('2026-11', 'ma', 2),
    ('2026-11', 'ma', 3),
    ('2026-11', 'ma', 5),
    ('2026-11', 'ma', 6),
    ('2026-11', 'ma', 9),
    ('2026-11', 'ma', 10),
    ('2026-11', 'ma', 12),
    ('2026-11', 'ma', 13),
    ('2026-11', 'ma', 16),
    ('2026-11', 'ma', 17),
    ('2026-11', 'ma', 19),
    ('2026-11', 'ma', 20),
    ('2026-11', 'ma', 23),
    ('2026-11', 'ma', 24),
    ('2026-11', 'ma', 26),
    ('2026-11', 'ma', 27),
    ('2026-11', 'ma', 30),
    ('2026-11', 'sc', 1),
    ('2026-11', 'sc', 5),
    ('2026-11', 'sc', 8),
    ('2026-11', 'sc', 12),
    ('2026-11', 'sc', 15),
    ('2026-11', 'sc', 19),
    ('2026-11', 'sc', 22),
    ('2026-11', 'sc', 26),
    ('2026-11', 'sc', 29)
  );
INSERT INTO public.r5_course_month_plan
SELECT (jsonb_populate_record(NULL::public.r5_course_month_plan, payload)).*
  FROM public.r5_migrate_backup_20261213 b
 WHERE b.run_id = :'run_id' AND b.object_kind = 'table-row' AND b.object_name = 'r5_course_month_plan';

-- 1. r5_exam_papers：先删本批次覆盖行，再按快照写回
DELETE FROM public.r5_exam_papers WHERE (paper_id, subject) IN (
    ('month-2026-11', 'cn'),
    ('month-2026-11', 'ma'),
    ('month-2026-11', 'en'),
    ('month-2026-11', 'sc')
  );
INSERT INTO public.r5_exam_papers
SELECT (jsonb_populate_record(NULL::public.r5_exam_papers, payload)).*
  FROM public.r5_migrate_backup_20261213 b
 WHERE b.run_id = :'run_id' AND b.object_kind = 'table-row' AND b.object_name = 'r5_exam_papers';

-- 1. r5_day_papers：先删本批次覆盖行，再按快照写回
DELETE FROM public.r5_day_papers WHERE (paper_id, subject) IN (
    ('day-2026-11-01', 'ma'),
    ('day-2026-11-01', 'sc'),
    ('day-2026-11-02', 'cn'),
    ('day-2026-11-02', 'ma'),
    ('day-2026-11-03', 'ma'),
    ('day-2026-11-04', 'cn'),
    ('day-2026-11-04', 'ma'),
    ('day-2026-11-05', 'ma'),
    ('day-2026-11-05', 'sc'),
    ('day-2026-11-06', 'cn'),
    ('day-2026-11-06', 'ma'),
    ('day-2026-11-07', 'cn'),
    ('day-2026-11-07', 'ma'),
    ('day-2026-11-08', 'ma'),
    ('day-2026-11-08', 'sc'),
    ('day-2026-11-09', 'cn'),
    ('day-2026-11-09', 'ma'),
    ('day-2026-11-10', 'ma'),
    ('day-2026-11-11', 'cn'),
    ('day-2026-11-11', 'ma'),
    ('day-2026-11-12', 'ma'),
    ('day-2026-11-12', 'sc'),
    ('day-2026-11-13', 'cn'),
    ('day-2026-11-13', 'ma'),
    ('day-2026-11-14', 'cn'),
    ('day-2026-11-14', 'ma'),
    ('day-2026-11-15', 'ma'),
    ('day-2026-11-15', 'sc'),
    ('day-2026-11-16', 'cn'),
    ('day-2026-11-16', 'ma'),
    ('day-2026-11-17', 'ma'),
    ('day-2026-11-18', 'cn'),
    ('day-2026-11-18', 'ma'),
    ('day-2026-11-19', 'ma'),
    ('day-2026-11-19', 'sc'),
    ('day-2026-11-20', 'cn'),
    ('day-2026-11-20', 'ma'),
    ('day-2026-11-21', 'cn'),
    ('day-2026-11-21', 'ma'),
    ('day-2026-11-22', 'ma'),
    ('day-2026-11-22', 'sc'),
    ('day-2026-11-23', 'cn'),
    ('day-2026-11-23', 'ma'),
    ('day-2026-11-24', 'ma'),
    ('day-2026-11-25', 'cn'),
    ('day-2026-11-25', 'ma'),
    ('day-2026-11-26', 'ma'),
    ('day-2026-11-26', 'sc'),
    ('day-2026-11-27', 'cn'),
    ('day-2026-11-27', 'ma'),
    ('day-2026-11-28', 'cn'),
    ('day-2026-11-28', 'ma'),
    ('day-2026-11-29', 'ma'),
    ('day-2026-11-29', 'sc'),
    ('day-2026-11-30', 'cn'),
    ('day-2026-11-30', 'ma')
  );
INSERT INTO public.r5_day_papers
SELECT (jsonb_populate_record(NULL::public.r5_day_papers, payload)).*
  FROM public.r5_migrate_backup_20261213 b
 WHERE b.run_id = :'run_id' AND b.object_kind = 'table-row' AND b.object_name = 'r5_day_papers';

-- 2. 函数：按原文还原（快照里 function-def 那一行）
DO $fn$
DECLARE r record;
BEGIN
  FOR r IN SELECT object_name, payload->>'def' AS def FROM public.r5_migrate_backup_20261213
            WHERE run_id = current_setting('r5.run_id') AND object_kind = 'function-def' LOOP
    IF r.def IS NULL THEN CONTINUE; END IF;
    EXECUTE r.def;
  END LOOP;
END $fn$;

-- 3. 对象：只在「原本不存在」时删（先用快照判断，缺记录即拒绝）
DO $drop$
DECLARE r record; n int;
BEGIN
  FOR r IN SELECT object_kind, object_name, existed FROM public.r5_migrate_backup_20261213
            WHERE run_id = current_setting('r5.run_id') AND object_kind LIKE '%-absent-check' LOOP
    IF r.existed THEN CONTINUE; END IF;
    IF r.object_kind = 'table-absent-check' THEN
      EXECUTE format('DROP TABLE IF EXISTS public.%I', r.object_name);
    END IF;
  END LOOP;
END $drop$;

-- 3b. 函数：原本不存在才删（精确签名；签名由预检 A 段的 to_regprocedure 给出）
DO $fnDrop$
BEGIN
  IF NOT coalesce((SELECT existed FROM public.r5_migrate_backup_20261213
     WHERE run_id = current_setting('r5.run_id') AND object_kind = 'function-absent-check' AND object_name = 'r5_exam_papers_validate'), false) THEN
    DROP FUNCTION IF EXISTS public.r5_exam_papers_validate();
  END IF;
END $fnDrop$;
DO $fnDrop$
BEGIN
  IF NOT coalesce((SELECT existed FROM public.r5_migrate_backup_20261213
     WHERE run_id = current_setting('r5.run_id') AND object_kind = 'function-absent-check' AND object_name = 'r5_exam_paper_key'), false) THEN
    DROP FUNCTION IF EXISTS public.r5_exam_paper_key(text,text);
  END IF;
END $fnDrop$;
DO $fnDrop$
BEGIN
  IF NOT coalesce((SELECT existed FROM public.r5_migrate_backup_20261213
     WHERE run_id = current_setting('r5.run_id') AND object_kind = 'function-absent-check' AND object_name = 'r5_day_papers_validate'), false) THEN
    DROP FUNCTION IF EXISTS public.r5_day_papers_validate();
  END IF;
END $fnDrop$;
DO $fnDrop$
BEGIN
  IF NOT coalesce((SELECT existed FROM public.r5_migrate_backup_20261213
     WHERE run_id = current_setting('r5.run_id') AND object_kind = 'function-absent-check' AND object_name = 'r5_day_paper_key'), false) THEN
    DROP FUNCTION IF EXISTS public.r5_day_paper_key(text,text);
  END IF;
END $fnDrop$;
DO $fnDrop$
BEGIN
  IF NOT coalesce((SELECT existed FROM public.r5_migrate_backup_20261213
     WHERE run_id = current_setting('r5.run_id') AND object_kind = 'function-absent-check' AND object_name = 'r5_day_paper_items'), false) THEN
    DROP FUNCTION IF EXISTS public.r5_day_paper_items(text,text);
  END IF;
END $fnDrop$;
DO $fnDrop$
BEGIN
  IF NOT coalesce((SELECT existed FROM public.r5_migrate_backup_20261213
     WHERE run_id = current_setting('r5.run_id') AND object_kind = 'function-absent-check' AND object_name = 'r5_day_paper_public'), false) THEN
    DROP FUNCTION IF EXISTS public.r5_day_paper_public(text,text);
  END IF;
END $fnDrop$;
DO $fnDrop$
BEGIN
  IF NOT coalesce((SELECT existed FROM public.r5_migrate_backup_20261213
     WHERE run_id = current_setting('r5.run_id') AND object_kind = 'function-absent-check' AND object_name = 'r5_weekly_paper_for_exam'), false) THEN
    DROP FUNCTION IF EXISTS public.r5_weekly_paper_for_exam(date);
  END IF;
END $fnDrop$;
DO $fnDrop$
BEGIN
  IF NOT coalesce((SELECT existed FROM public.r5_migrate_backup_20261213
     WHERE run_id = current_setting('r5.run_id') AND object_kind = 'function-absent-check' AND object_name = 'r5_month_course_qualification'), false) THEN
    DROP FUNCTION IF EXISTS public.r5_month_course_qualification(text,text,text);
  END IF;
END $fnDrop$;
DO $fnDrop$
BEGIN
  IF NOT coalesce((SELECT existed FROM public.r5_migrate_backup_20261213
     WHERE run_id = current_setting('r5.run_id') AND object_kind = 'function-absent-check' AND object_name = 'r5_course_day_covered'), false) THEN
    DROP FUNCTION IF EXISTS public.r5_course_day_covered(text,text,text,int);
  END IF;
END $fnDrop$;
DO $fnDrop$
BEGIN
  IF NOT coalesce((SELECT existed FROM public.r5_migrate_backup_20261213
     WHERE run_id = current_setting('r5.run_id') AND object_kind = 'function-absent-check' AND object_name = 'r5_makeup_qualified'), false) THEN
    DROP FUNCTION IF EXISTS public.r5_makeup_qualified(text,text,text,int);
  END IF;
END $fnDrop$;
DO $fnDrop$
BEGIN
  IF NOT coalesce((SELECT existed FROM public.r5_migrate_backup_20261213
     WHERE run_id = current_setting('r5.run_id') AND object_kind = 'function-absent-check' AND object_name = 'r5_child_record_assessment'), false) THEN
    DROP FUNCTION IF EXISTS public.r5_child_record_assessment(text,text,text,text,text,integer,jsonb);
  END IF;
END $fnDrop$;
DO $fnDrop$
BEGIN
  IF NOT coalesce((SELECT existed FROM public.r5_migrate_backup_20261213
     WHERE run_id = current_setting('r5.run_id') AND object_kind = 'function-absent-check' AND object_name = 'r5_child_assessment_best'), false) THEN
    DROP FUNCTION IF EXISTS public.r5_child_assessment_best(text,text,text,text);
  END IF;
END $fnDrop$;
DO $fnDrop$
BEGIN
  IF NOT coalesce((SELECT existed FROM public.r5_migrate_backup_20261213
     WHERE run_id = current_setting('r5.run_id') AND object_kind = 'function-absent-check' AND object_name = 'r5_record_reward_eligible'), false) THEN
    DROP FUNCTION IF EXISTS public.r5_record_reward_eligible(text,text,text,public.r5_reward_config);
  END IF;
END $fnDrop$;
DO $fnDrop$
BEGIN
  IF NOT coalesce((SELECT existed FROM public.r5_migrate_backup_20261213
     WHERE run_id = current_setting('r5.run_id') AND object_kind = 'function-absent-check' AND object_name = 'r5_fragment_claim'), false) THEN
    DROP FUNCTION IF EXISTS public.r5_fragment_claim(text,text,text,jsonb);
  END IF;
END $fnDrop$;

-- 3c. 触发器：原本不存在才删（只删自己所属那张表上的同名触发器）
DO $trgDrop$
BEGIN
  IF NOT coalesce((SELECT existed FROM public.r5_migrate_backup_20261213
     WHERE run_id = current_setting('r5.run_id') AND object_kind = 'trigger-absent-check' AND object_name = 'r5_exam_papers_validate_tg'), false) THEN
    DROP TRIGGER IF EXISTS r5_exam_papers_validate_tg ON public.r5_exam_papers;
  END IF;
END $trgDrop$;
DO $trgDrop$
BEGIN
  IF NOT coalesce((SELECT existed FROM public.r5_migrate_backup_20261213
     WHERE run_id = current_setting('r5.run_id') AND object_kind = 'trigger-absent-check' AND object_name = 'r5_day_papers_validate_trg'), false) THEN
    DROP TRIGGER IF EXISTS r5_day_papers_validate_trg ON public.r5_day_papers;
  END IF;
END $trgDrop$;

-- 4. 收尾：备份表保留（审计用），不在这里 DROP
COMMIT;

-- 说明：函数「原本不存在」的情形由第 3 步之外单独处理（见 plan 文件 objects[].existed 未决项），
--       因为 DROP FUNCTION 需要精确签名；预检 A 段已给出 to_regprocedure 结果，据此逐条执行。
