-- ⚠️ 已被取代（SUPERVISOR-1516 `7668048453`）：本文件含**无条件 DROP**，不得用于生产发布回滚。
--    生产回滚请用：db/candidates/20261213_r5_monthly_presnapshot.sql（前滚前快照）
--                 + db/candidates/20261213_r5_monthly_restore_guarded.sql（按 run_id 还原 / 条件 DROP）。
--    本文件仅作历史档案保留（隔离演练/审计用），不再列入发布清单。
-- ============================================================================
-- 20261211_r5_monthly_paper_registry_rollback.sql —— 回滚 `20261211_r5_monthly_paper_registry.sql`
--
-- 只撤**本轮新增的对象**；生产既有周测答案键注册表（`r5_weekly_answer_key_all()` /
-- `r5_weekly_answer_key(text)`）与周测 RPC **一个字节未改**，因此不在回滚范围内。
--
-- 这些对象里**没有任何孩子数据**：只有题库元数据（题号/答案下标/题面哈希/来源）与
-- 排课日元数据。删掉不会丢成绩、不会丢授权、不会影响周测。
--
-- 顺序：先回滚 `20261211_r5_assessment_rpc_rollback.sql`（撤成绩 RPC），再执行本文件。
-- ============================================================================

BEGIN;

-- 触发器先于函数删（触发器依赖函数）
DROP TRIGGER IF EXISTS r5_exam_papers_validate_tg ON public.r5_exam_papers;
DROP FUNCTION IF EXISTS public.r5_exam_papers_validate();

-- 取值函数（答案键唯一出口）
DROP FUNCTION IF EXISTS public.r5_exam_paper_key(text, text);

-- 两张元数据表（顺序无依赖）
DROP TABLE IF EXISTS public.r5_exam_papers;
DROP TABLE IF EXISTS public.r5_course_month_plan;

COMMIT;

-- ============================================================================
-- 回滚影响清单：
--   · 表：2 张（月测题库元数据 / 每月排课日）→ 删除后月测 RPC 一律 UNKNOWN_PAPER 或 PLAN_MISSING；
--   · 函数：2 个（取值 / 触发器校验）→ 无其它对象依赖；
--   · 孩子成绩行：**不受影响**（在 growth_learning_records 里，本文件不碰）；
--   · 补测授权行：不受影响（在 r5_makeup_grants 里）；
--   · 周测：不受影响（本文件与周测注册表/周测 RPC 完全不相交）。
-- ============================================================================
