-- 20261213_r5_presnapshot.sql —— 只写 `r5_migrate_backup_20261213`，**不动业务行**
-- 必须在执行任何前滚 DDL 之前运行；不建业务对象、不改既有行。

BEGIN;

CREATE TABLE IF NOT EXISTS public.r5_migrate_backup_20261213 (
  run_id      text NOT NULL,
  object_kind text NOT NULL,          -- table-row / function / trigger / table-absent
  object_name text NOT NULL,
  key_text    text NOT NULL,          -- 表行的主键文本 / 函数签名 / 触发器名
  existed     boolean NOT NULL,
  payload     jsonb,                  -- 表行 to_jsonb / 函数 pg_get_functiondef 文本
  captured_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.r5_migrate_backup_20261213 IS '20261213 候选 DDL 的原行/原函数快照（可逆回滚依据；不参与业务读取）';

-- run_id 由执行人填（同一批次用同一值）：\set run_id '20261213-01'

INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'table-row', 'r5_course_month_plan', (to_jsonb(t) ->> 'month'), true, to_jsonb(t)
  FROM public.r5_course_month_plan t
 WHERE (month, subject, day) IN (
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

INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'table-row', 'r5_exam_papers', (to_jsonb(t) ->> 'paper_id'), true, to_jsonb(t)
  FROM public.r5_exam_papers t
 WHERE (paper_id, subject) IN (
    ('month-2026-11', 'cn'),
    ('month-2026-11', 'ma'),
    ('month-2026-11', 'en'),
    ('month-2026-11', 'sc')
  );

INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'table-row', 'r5_day_papers', (to_jsonb(t) ->> 'paper_id'), true, to_jsonb(t)
  FROM public.r5_day_papers t
 WHERE (paper_id, subject) IN (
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

-- 对象存在性（决定回滚时是否允许 DROP）
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
VALUES (:'run_id', 'table-absent-check', 'r5_exam_papers', 'r5_exam_papers', to_regclass('public.r5_exam_papers') IS NOT NULL, NULL);
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
VALUES (:'run_id', 'table-absent-check', 'r5_course_month_plan', 'r5_course_month_plan', to_regclass('public.r5_course_month_plan') IS NOT NULL, NULL);
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
VALUES (:'run_id', 'function-absent-check', 'r5_exam_papers_validate', 'public.r5_exam_papers_validate()', to_regprocedure('public.r5_exam_papers_validate()') IS NOT NULL, NULL);
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
VALUES (:'run_id', 'function-absent-check', 'r5_exam_paper_key', 'public.r5_exam_paper_key(text,text)', to_regprocedure('public.r5_exam_paper_key(text,text)') IS NOT NULL, NULL);
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
VALUES (:'run_id', 'trigger-absent-check', 'r5_exam_papers_validate_tg', 'r5_exam_papers_validate_tg', EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'r5_exam_papers_validate_tg' AND NOT tgisinternal), NULL);
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
VALUES (:'run_id', 'table-absent-check', 'r5_day_papers', 'r5_day_papers', to_regclass('public.r5_day_papers') IS NOT NULL, NULL);
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
VALUES (:'run_id', 'function-absent-check', 'r5_day_papers_validate', 'public.r5_day_papers_validate()', to_regprocedure('public.r5_day_papers_validate()') IS NOT NULL, NULL);
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
VALUES (:'run_id', 'function-absent-check', 'r5_day_paper_key', 'public.r5_day_paper_key(text,text)', to_regprocedure('public.r5_day_paper_key(text,text)') IS NOT NULL, NULL);
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
VALUES (:'run_id', 'function-absent-check', 'r5_day_paper_items', 'public.r5_day_paper_items(text,text)', to_regprocedure('public.r5_day_paper_items(text,text)') IS NOT NULL, NULL);
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
VALUES (:'run_id', 'function-absent-check', 'r5_day_paper_public', 'public.r5_day_paper_public(text,text)', to_regprocedure('public.r5_day_paper_public(text,text)') IS NOT NULL, NULL);
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
VALUES (:'run_id', 'trigger-absent-check', 'r5_day_papers_validate_trg', 'r5_day_papers_validate_trg', EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'r5_day_papers_validate_trg' AND NOT tgisinternal), NULL);
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
VALUES (:'run_id', 'function-absent-check', 'r5_weekly_paper_for_exam', 'public.r5_weekly_paper_for_exam(date)', to_regprocedure('public.r5_weekly_paper_for_exam(date)') IS NOT NULL, NULL);
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
VALUES (:'run_id', 'table-absent-check', 'r5_makeup_grants', 'r5_makeup_grants', to_regclass('public.r5_makeup_grants') IS NOT NULL, NULL);
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
VALUES (:'run_id', 'function-absent-check', 'r5_month_course_qualification', 'public.r5_month_course_qualification(text,text,text)', to_regprocedure('public.r5_month_course_qualification(text,text,text)') IS NOT NULL, NULL);
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
VALUES (:'run_id', 'function-absent-check', 'r5_course_day_covered', 'public.r5_course_day_covered(text,text,text,int)', to_regprocedure('public.r5_course_day_covered(text,text,text,int)') IS NOT NULL, NULL);
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
VALUES (:'run_id', 'function-absent-check', 'r5_makeup_qualified', 'public.r5_makeup_qualified(text,text,text,int)', to_regprocedure('public.r5_makeup_qualified(text,text,text,int)') IS NOT NULL, NULL);
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
VALUES (:'run_id', 'function-absent-check', 'r5_child_record_assessment', 'public.r5_child_record_assessment(text,text,text,text,text,integer,jsonb)', to_regprocedure('public.r5_child_record_assessment(text,text,text,text,text,integer,jsonb)') IS NOT NULL, NULL);
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
VALUES (:'run_id', 'function-absent-check', 'r5_child_assessment_best', 'public.r5_child_assessment_best(text,text,text,text)', to_regprocedure('public.r5_child_assessment_best(text,text,text,text)') IS NOT NULL, NULL);
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
VALUES (:'run_id', 'function-absent-check', 'r5_record_reward_eligible', 'public.r5_record_reward_eligible(text,text,text,public.r5_reward_config)', to_regprocedure('public.r5_record_reward_eligible(text,text,text,public.r5_reward_config)') IS NOT NULL, NULL);
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
VALUES (:'run_id', 'function-absent-check', 'r5_fragment_claim', 'public.r5_fragment_claim(text,text,text,jsonb)', to_regprocedure('public.r5_fragment_claim(text,text,text,jsonb)') IS NOT NULL, NULL);

-- 函数原文（回滚时按原文 CREATE OR REPLACE 还原）
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'function-def', 'r5_exam_papers_validate', 'public.r5_exam_papers_validate()', true,
       jsonb_build_object('def', pg_get_functiondef(to_regprocedure('public.r5_exam_papers_validate()')))
 WHERE to_regprocedure('public.r5_exam_papers_validate()') IS NOT NULL;
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'function-def', 'r5_exam_paper_key', 'public.r5_exam_paper_key(text,text)', true,
       jsonb_build_object('def', pg_get_functiondef(to_regprocedure('public.r5_exam_paper_key(text,text)')))
 WHERE to_regprocedure('public.r5_exam_paper_key(text,text)') IS NOT NULL;
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'function-def', 'r5_day_papers_validate', 'public.r5_day_papers_validate()', true,
       jsonb_build_object('def', pg_get_functiondef(to_regprocedure('public.r5_day_papers_validate()')))
 WHERE to_regprocedure('public.r5_day_papers_validate()') IS NOT NULL;
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'function-def', 'r5_day_paper_key', 'public.r5_day_paper_key(text,text)', true,
       jsonb_build_object('def', pg_get_functiondef(to_regprocedure('public.r5_day_paper_key(text,text)')))
 WHERE to_regprocedure('public.r5_day_paper_key(text,text)') IS NOT NULL;
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'function-def', 'r5_day_paper_items', 'public.r5_day_paper_items(text,text)', true,
       jsonb_build_object('def', pg_get_functiondef(to_regprocedure('public.r5_day_paper_items(text,text)')))
 WHERE to_regprocedure('public.r5_day_paper_items(text,text)') IS NOT NULL;
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'function-def', 'r5_day_paper_public', 'public.r5_day_paper_public(text,text)', true,
       jsonb_build_object('def', pg_get_functiondef(to_regprocedure('public.r5_day_paper_public(text,text)')))
 WHERE to_regprocedure('public.r5_day_paper_public(text,text)') IS NOT NULL;
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'function-def', 'r5_weekly_paper_for_exam', 'public.r5_weekly_paper_for_exam(date)', true,
       jsonb_build_object('def', pg_get_functiondef(to_regprocedure('public.r5_weekly_paper_for_exam(date)')))
 WHERE to_regprocedure('public.r5_weekly_paper_for_exam(date)') IS NOT NULL;
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'function-def', 'r5_month_course_qualification', 'public.r5_month_course_qualification(text,text,text)', true,
       jsonb_build_object('def', pg_get_functiondef(to_regprocedure('public.r5_month_course_qualification(text,text,text)')))
 WHERE to_regprocedure('public.r5_month_course_qualification(text,text,text)') IS NOT NULL;
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'function-def', 'r5_course_day_covered', 'public.r5_course_day_covered(text,text,text,int)', true,
       jsonb_build_object('def', pg_get_functiondef(to_regprocedure('public.r5_course_day_covered(text,text,text,int)')))
 WHERE to_regprocedure('public.r5_course_day_covered(text,text,text,int)') IS NOT NULL;
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'function-def', 'r5_makeup_qualified', 'public.r5_makeup_qualified(text,text,text,int)', true,
       jsonb_build_object('def', pg_get_functiondef(to_regprocedure('public.r5_makeup_qualified(text,text,text,int)')))
 WHERE to_regprocedure('public.r5_makeup_qualified(text,text,text,int)') IS NOT NULL;
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'function-def', 'r5_child_record_assessment', 'public.r5_child_record_assessment(text,text,text,text,text,integer,jsonb)', true,
       jsonb_build_object('def', pg_get_functiondef(to_regprocedure('public.r5_child_record_assessment(text,text,text,text,text,integer,jsonb)')))
 WHERE to_regprocedure('public.r5_child_record_assessment(text,text,text,text,text,integer,jsonb)') IS NOT NULL;
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'function-def', 'r5_child_assessment_best', 'public.r5_child_assessment_best(text,text,text,text)', true,
       jsonb_build_object('def', pg_get_functiondef(to_regprocedure('public.r5_child_assessment_best(text,text,text,text)')))
 WHERE to_regprocedure('public.r5_child_assessment_best(text,text,text,text)') IS NOT NULL;
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'function-def', 'r5_record_reward_eligible', 'public.r5_record_reward_eligible(text,text,text,public.r5_reward_config)', true,
       jsonb_build_object('def', pg_get_functiondef(to_regprocedure('public.r5_record_reward_eligible(text,text,text,public.r5_reward_config)')))
 WHERE to_regprocedure('public.r5_record_reward_eligible(text,text,text,public.r5_reward_config)') IS NOT NULL;
INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)
SELECT :'run_id', 'function-def', 'r5_fragment_claim', 'public.r5_fragment_claim(text,text,text,jsonb)', true,
       jsonb_build_object('def', pg_get_functiondef(to_regprocedure('public.r5_fragment_claim(text,text,text,jsonb)')))
 WHERE to_regprocedure('public.r5_fragment_claim(text,text,text,jsonb)') IS NOT NULL;

COMMIT;
