-- ============================================================================
-- 20261211_weekly_paper_fallback.sql —— 12-13 周测「缺卷」的最小兼容候选（**隔离候选，未发布**）
--
-- 授权依据：SUPERVISOR-2213 `7623200409`
--   「12月13日周测缺卷是独立紧急风险，先只读核对正式课表/现有真实周测卷是否存在并准备
--     最小兼容修复，不自行造题或发布。」
--
-- ── 只读核对结论（仓库侧证据，L1）─────────────────────────────────────────────
--   · 生产答案键注册表实际内容（L2 实测，见 docs/v6-assessment-key-registry-20261211.md §2.3）：
--       2026-11-15, 2026-11-22, 2026-11-29    ← 只有三份 11 月周测卷
--   · 生产映射函数 `r5_weekly_paper_for_exam(p_exam_date)` 正文（L2 实测，同文件 §2.2）：
--       '2026-11-22' → '2026-11-15'
--       '2026-11-29' → '2026-11-22'
--       '2026-12-06' → '2026-11-29'
--       ELSE           to_char(p_exam_date - 7, 'YYYY-MM-DD')
--   · 因此 **2026-12-13 的周测**会映射到 '2026-12-06'，而该日期**不在注册表里**
--     → `r5_weekly_answer_key('2026-12-06')` 为 NULL → 周测 RPC 返回 R5_WEEKLY_UNKNOWN_PAPER。
--     这不是推断，是把上面两条实测直接代入即可得出；12-13 一过，之后每周都会这样断。
--   · 仓库里**没有**任何 12 月题卷内容（v6/weekly-exam.js 只有 11-15/11-22/11-29 三套），
--     所以「补一份 12 月卷」必须由内容侧产出 + 老板批准 → 候选**不造题**。
--
-- ── 本候选做的事（最小、可回滚、不新增任何题面）──────────────────────────────
--   只替换 `r5_weekly_paper_for_exam` 一个函数：显式映射原样保留；当按原规则算出的
--   paper_week **尚未登记** 时，退回到「注册表中日期 ≤ 目标日期的最新一份卷」；
--   一份可用卷都没有 → 返回 NULL（fail-closed，仍然 UNKNOWN_PAPER，不静默换成任意卷）。
--
--   ⚠️ **必须让主管知道的行为变化**：12-13 及之后的周测将复用 11-29 那份卷的同一套题与答案键。
--      - 好处：孩子下周日照常能考、成绩能落库，不会整周断掉；
--      - 代价：连续多周考同一份卷 → 同一 attempt 内容会被判「内容级冲突」，
--        且「每周独立」的成绩语义被削弱；这属于**规则层决策，不是技术细节**，故本候选只准备、
--        不发布，等主管/老板明确是否接受「复用旧卷」这一临时口径。
--      - 若接受：建议同时把「复用第几周」写进成绩行（本候选不做，避免越权改记录格式）。
--
-- 回滚：`20261211_weekly_paper_fallback_rollback.sql`（逐字节还原生产原函数）。
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.r5_weekly_paper_for_exam(p_exam_date date)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_target text;
  v_key    jsonb;
  v_paper  text;
BEGIN
  IF p_exam_date IS NULL THEN
    RETURN NULL;
  END IF;

  -- ① 既有显式映射（与生产原函数**逐字相同**，一行未改语义）
  v_target := CASE p_exam_date::text
    WHEN '2026-11-22' THEN '2026-11-15'
    WHEN '2026-11-29' THEN '2026-11-22'
    WHEN '2026-12-06' THEN '2026-11-29'
    ELSE to_char(p_exam_date - 7, 'YYYY-MM-DD')
  END;

  -- ② 已登记 → 原样返回（绝大多数情况走这里，行为与生产完全一致）
  v_key := public.r5_weekly_answer_key_all();
  IF v_key ? v_target THEN
    RETURN v_target;
  END IF;

  -- ③ 未登记（缺卷）→ 退回「日期 ≤ 目标的最新一份已登记卷」；没有任何可用卷 → NULL
  SELECT k INTO v_paper
    FROM jsonb_object_keys(v_key) k
   WHERE k <= v_target
     AND k ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   ORDER BY k DESC
   LIMIT 1;

  RETURN v_paper;   -- 可能为 NULL：调用方（周测 RPC）会按 UNKNOWN_PAPER 拒绝，不静默换卷
END;
$function$;

COMMENT ON FUNCTION public.r5_weekly_paper_for_exam(date) IS
  '考试日 → 周测卷 id。既有显式映射不变；缺卷时退回「≤ 目标日期的最新已登记卷」，'
  '一份都没有则返回 NULL（fail-closed）。缺卷兜底属临时口径，复用旧卷需主管批准。';

COMMIT;

-- ============================================================================
-- 只读预检（建议在正式 DDL 前由属主会话执行，确认现状）：
--   SELECT public.r5_weekly_paper_for_exam('2026-12-13');            -- 现网：2026-12-06（未登记）
--   SELECT public.r5_weekly_answer_key('2026-12-06') IS NULL;        -- 现网：true
--   SELECT string_agg(k, ', ') FROM jsonb_object_keys(public.r5_weekly_answer_key_all()) k;
-- ============================================================================
