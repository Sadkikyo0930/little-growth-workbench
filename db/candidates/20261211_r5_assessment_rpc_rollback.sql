-- ⚠️ 已被取代（SUPERVISOR-1516 `7668048453`）：本文件含**无条件 DROP**，不得用于生产发布回滚。
--    生产回滚请用：db/candidates/20261213_r5_monthly_presnapshot.sql（前滚前快照）
--                 + db/candidates/20261213_r5_monthly_restore_guarded.sql（按 run_id 还原 / 条件 DROP）。
--    本文件仅作历史档案保留（隔离演练/审计用），不再列入发布清单。
-- ============================================================================
-- 20261211_r5_assessment_rpc_rollback.sql —— 回滚 `20261211_r5_assessment_rpc.sql`
--
-- **只在隔离/测试库整表回滚时使用。** 生产环境如果已经落过真实成绩，**不要**执行本文件里的
-- DROP TABLE 段：那些行是孩子的真实成绩，删了不可恢复。生产撤功能只需要执行第一段（DROP 函数），
-- 补测授权表留在库里、保持 RLS + 收权，不产生任何副作用。
--
-- 2026-12-11 第二轮修订（SUPERVISOR-2213）：候选改读**独立月测注册表**
-- `r5_exam_papers` / `r5_exam_paper_key()` / `r5_course_month_plan`，
-- 这三样由**另一份文件** `20261211_r5_monthly_paper_registry.sql` 负责，
-- 其回滚见 `20261211_r5_monthly_paper_registry_rollback.sql`。
-- 本文件只回滚成绩 RPC 与其授权表；**生产既有周测答案键函数仍未改、无需回滚**。
--
-- 顺序建议：先回滚本文件（撤 RPC）→ 再回滚注册表（撤表/函数）。
-- 反过来会让 RPC 在「注册表已删」的状态下短暂报错（不会写错数据，只是 UNKNOWN_PAPER）。
--
-- 回滚后：客户端 `assessment-client` 会收到 404（RPC 不存在）→ 明确失败，不写任何东西；
-- monthly/makeup 的旧直插路径在正式库仍然无权限（生产只授 SELECT），不会因为回滚而"悄悄恢复"。
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 第一段（生产也安全）：只撤函数，数据与配置表保留
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.r5_child_assessment_best(text, text, text, text);
-- 两个签名都删（上一轮的 5 参版本 + 本轮的 6 参带设备版本），避免残留可调用旧逻辑
DROP FUNCTION IF EXISTS public.r5_child_record_assessment(text, text, text, text, text, jsonb);
DROP FUNCTION IF EXISTS public.r5_child_record_assessment(text, text, text, text, jsonb);
-- 跨月/当月月测资格判定（SUPERVISOR-2116/2213；只读函数）
DROP FUNCTION IF EXISTS public.r5_month_course_qualification(text, text, text);
DROP FUNCTION IF EXISTS public.r5_month_course_qualification(text, text);
-- 单日课程覆盖判定 + 补测资格派生（SUPERVISOR-2320；只读函数）
DROP FUNCTION IF EXISTS public.r5_makeup_qualified(text, text, text, int);
DROP FUNCTION IF EXISTS public.r5_course_day_covered(text, text, text, int);

-- 函数已删，授权表对 anon/authenticated 仍然收权且无策略；若确认不再需要，再执行第二段。

-- ---------------------------------------------------------------------------
-- 第二段（**仅隔离/测试库**，生产禁止）：连表一起删
--
--   DROP TABLE IF EXISTS public.r5_makeup_grants;
--
-- 生产上这张表若已有数据（补测授权行），删除等于丢失授权配置，必须另行备份并取得批准。
-- 本轮候选**没有**在仓库里附带任何题卷种子数据，也没有改生产答案键注册表函数，
-- 因此回滚不涉及题目/答案键丢失，只有授权行会丢。
-- ---------------------------------------------------------------------------

COMMIT;

-- ============================================================================
-- 回滚影响清单（逐项，避免"承诺无后果"）：
--   · 函数：2 个（读/写各一）→ DROP 后客户端立即 fail-closed；
--   · 表：1 张（补测授权）→ 第一段保留；第二段删除会丢授权行；
--   · 本轮新增依赖（另一份文件，需**单独**回滚）：`r5_exam_papers`（月测注册表）、
--     `r5_exam_paper_key(text,text)`、`r5_course_month_plan`（排课日表）、
--     `r5_exam_papers_validate()`（触发器函数）。它们**不含任何孩子数据**，只含题库/课表元数据。
--   · 生产既有对象：`r5_weekly_answer_key_all()` / `r5_weekly_answer_key(text)`、
--     `r5_weekly_assessment_upload/status`、`r5_safe_int` **一个字节未改**（候选只读不写）；
--   · 记录行：**不由本回滚删除**。`v6-assess-*` 行属于成绩数据，
--     如需清理必须单独审批并按家庭/月份精确删除（`record_data->>'source'='r5-assessment-rpc'`）。
--     注意 `r5_child_assessment_best` 已删后这些行不会再被读取，但仍是数据。
--   · 触发器 / 权限 / 既有 80% 闸门 / NOT_TODAY / 掉落配置：本回滚一行未改。
-- ============================================================================
