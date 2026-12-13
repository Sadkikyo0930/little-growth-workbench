-- 20261212_r5_day_paper_registry_rollback.sql
-- 回滚 db/candidates/20261212_r5_day_paper_registry.sql（补测原课程日卷注册表）。
--
-- 顺序：触发器 → 校验函数 → 密钥读取函数 → 表。
-- 说明：
--   · `r5_day_paper_key` 被成绩 RPC（r5_child_record_assessment 的 makeup 分支）调用，
--     **回滚 RPC 之前必须先回滚本函数**，否则 RPC 会在运行期报 undefined_function。
--     因此整体回滚顺序应为：成绩 RPC → 日卷注册表 → 月测注册表 → 周测兜底 → 碎片派生达标。
--   · 本文件只删本轮新增对象，不动 r5_exam_papers / r5_course_month_plan / r5_weekly_answer_key_*。
--   · 执行需老板正式发布授权；本轮（隔离研发）未对生产执行任何 DDL。

BEGIN;

DROP TRIGGER IF EXISTS r5_day_papers_validate_trg ON public.r5_day_papers;
DROP FUNCTION IF EXISTS public.r5_day_papers_validate();
DROP FUNCTION IF EXISTS public.r5_day_paper_public(text, text);
DROP FUNCTION IF EXISTS public.r5_day_paper_items(text, text);
DROP FUNCTION IF EXISTS public.r5_day_paper_key(text, text);
DROP TABLE IF EXISTS public.r5_day_papers;

COMMIT;
