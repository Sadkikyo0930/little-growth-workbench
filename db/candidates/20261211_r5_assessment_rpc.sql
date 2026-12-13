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
-- ★ 2026-12-11 生产只读实测后的**设计纠正**（推翻本文件初稿的一个前提）：
--   初稿假定存在「题卷答案键表 r5_exam_papers(month, subject, version, total, answer_key)」。
--   生产实测 `to_regclass('public.r5_exam_papers')` = **NULL**（该表不存在，仓库里也没建过），
--   而生产**已有**答案键注册表函数 `r5_weekly_answer_key_all()` / `r5_weekly_answer_key(paper_week)`，
--   且 `r5_weekly_assessment_upload(p_family_id, p_payload)` 已是「服务端逐题算分」的完整链路
--   （身份 / 设备 / 周日 / 题卷绑定 / 逐题答案键 / 每科 80% / 幂等 / 冲突检测）。
--   因此初稿的新表方案在本轮被**删除**：题卷答案键复用生产既有函数，不再新建表，
--   也不再按 version 维度自造题卷（生产题卷 id 就是日期字符串，如 '2026-11-15'）。
--   纠正详情与实测证据见 `docs/v6-assessment-key-registry-20261211.md`。
--
-- 本文件解决的三个已证实阻塞（见 docs/v6-prod-contract-readonly-20261211.md §1.2 / §4）：
--   P1 `authenticated` 对 growth_learning_records **只有 SELECT**、`pg_policy` 为空
--      → 客户端拼行直插必被拒 → 月测/补测在正式链路上一行也落不了库（生产 monthly-exam=0 行）。
--   P2 客户端自报 correct/total/score 无任何服务端校验 → 直接采信即可「自造满分」。
--   P3 跨月补测没有「历史课程资格」这个概念，只能靠放宽正常日课校验（被明令禁止）。
--
-- 设计要点（每条都可在 tests/assessment-rpc-contract.test.mjs 里找到对应断言）：
--   · 入参**没有** correct / total / score，也没有 month：客户端只能提交**题卷 id + 逐题作答**。
--     月份由题卷 id（日期）在服务端推导，避免「客户端声称的月份」与「题卷实际月份」不一致。
--   · 答对数由服务端比对 `public.r5_weekly_answer_key(p_paper)` 得出（不采信任何自报值，P2）。
--     题卷未在键表登记 → `UNKNOWN_PAPER`，绝不返回答案键、也不静默按 0 分记。
--   · 身份取 `auth.jwt()->>'sub'`，再查 `growth_family_members`；`p_family` 必须属于调用者，
--     否则 `FORBIDDEN_FAMILY`，且**在任何写之前**返回（拒绝跨家庭）。
--   · 题量：由答案键的对象键数在服务端推导；提交的题号集合必须与答案键**完全相等**
--     （多一题、少一题、换题号都拒）。
--   · 月份资格：月测收**题卷当月**，或**历史月且「已批准历史课程资格」自动成立**
--     （该月有真实课程记录；未来月一律拒；不新增家长手工审批 —— SUPERVISOR-2116）；
--     补测必须持**独立授权**的 `r5_makeup_grants` 行，且授权的 `source_month` 必须等于题卷月份；
--     正常日课校验一行未改。
--   · 真实答题证据：必须存在同月同科的 `growth_learning_records` 作答行（补测按授权历史日），
--     否则 `EVIDENCE_MISSING`。
--   · 80% 阈值写死在函数内（`v_gate 0.8`），不从入参取；达标只影响返回的 passed，
--     **不用于解锁**任何其它东西。
--   · 重放幂等：行 id = `v6-assess-<kind>-<family>-<month>-<subject>-<correct>of<total>`；
--     同一份卷重传命中主键 → `ALREADY_RECORDED`（不新增行）。
--   · 「仅更高分更新」的实现：**不原地 UPDATE**（表对 authenticated 无 UPDATE 授权，
--     且 `r5_record_write_guard` 对不可变行的 UPDATE 行为仓库不可证=null），
--     改为「更高分写新行 + 读取取最大」。行数上界 total+1/科/月/类，有界。
--   · `learning_day` 一律 NULL（月测/补测不是「第 N 日」），但不是用它绕过校验：
--     月份、科目、题卷、证据、资格全部显式校验在前。
--   · 权限：`SECURITY DEFINER` + `SET search_path TO 'public','pg_temp'`；
--     `REVOKE ALL ... FROM PUBLIC, anon`，只 `GRANT EXECUTE ... TO authenticated`。
--     `r5_makeup_grants` 开 RLS 且**不建策略**、对 anon/authenticated 全部收权。
--
-- ★ 2026-12-11 第二轮修正（对应 SUPERVISOR-2213 `7623200409` 的五条硬要求）：
--   ① **月测答案键独立命名空间 / 类型绑定**：不再读周测注册表 `r5_weekly_answer_key()`，
--      改读 `public.r5_exam_paper_key(p_paper, p_subject)`（表 `r5_exam_papers`，id 只能是
--      `month-YYYY-MM`，kind 只能是 'monthly'）。周测日期 id 在这里一律 `BAD_PAPER`
--      → 「周测卷当用测卷交」在入口被拒；周测路径一行未改 → 「月测卷当周测交」也不可能。
--   ② **题号严格化**：键必须是**规范十进制** 1..N（`'01'` 拒），且去重后正好 N 个；
--      原实现只查 `r5_safe_int` 范围，`'1'` 与 `'01'` 会被算成两题互相顶替。
--   ③ **证据按科目 + 完整历史课程资格**：证据行必须同科（原实现只查同月任意科）；
--      资格判定改成按科目比对**真实排课日覆盖**（`r5_course_month_plan`），缺该月计划 → `PLAN_MISSING`
--      fail-closed，不静默放行、也不新增人工审批。
--   ④ **补测行 id 带原课程日**：`v6-assess-makeup-<家庭>-<原月>-<科>-d<原日>-<对>of<总>`，
--      不同历史日同科同分不再撞同一主键被静默吞掉。
--   ⑤ **复用生产身份/设备撤销守卫 + 整数 80%**：身份走既有 `r5_assert_member()`，
--      设备走既有 `r5_device`（绑本家庭 + `revoked_at IS NULL`）；达标判定改
--      `correct*100 >= total*80` 整数比较，不经浮点/小数舍入。
--
-- ★ 部署前置条件（未满足即不得上线，不是建议）：
--   C1 本函数必须由 `r5_weekly_answer_key_all()` 的属主角色创建：该函数与 `_all()` 均为
--      SECURITY **INVOKER** 且 ACL 只授属主（实测 authenticated/anon 均无 EXECUTE），
--      SECURITY DEFINER 函数以属主身份调用才可读到答案键；换成别的属主部署 → 读键失败。
--   C2 题卷必须先在答案键注册表登记：本轮实测只有 `2026-11-15 / 2026-11-22 / 2026-11-29`
--      三份周测卷，**没有任何月底卷**（也没有 12 月卷）→ 现在上线，月测 RPC 只会返回
--      `UNKNOWN_PAPER`。补题卷内容属产品/内容决策，需老板批准，候选不造题。
--
-- 回滚：见 `20261211_r5_assessment_rpc_rollback.sql`（删函数与策略；行数据默认保留，见说明）。
-- 隔离验证脚本：`db/isolated/run-assessment-rpc.mjs`（PGlite 真实数据库往返）。
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. 补测历史课程资格（独立显式授权；不放宽正常日课校验）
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
-- 1b. 跨月月测「历史课程资格」自动判定（SUPERVISOR-2116：不新增家长手工审批）
--
-- 为什么需要：原候选只允许「题卷月份 == 北京时间当月」，于是 11 月课程在 12 月才补完、
--   11 月月底测评只能在 12 月做时被一律判 MONTH_NOT_CURRENT —— 这不是业务规则，是闸门写窄了。
--   指令要求「按已批准历史课程资格自动判断，不新增家长手工审批流程」。
--
-- 判定口径（全部可由数据自动得出，无人工步骤）：
--   ① p_month 必须是 YYYY-MM，且 **不得是未来月**（未来卷一律拒）；
--   ② 该家庭在该月必须存在**真实课程记录**（course-attempt / answer）——
--      这就是「已批准历史课程资格」的可验证代理：孩子确实按这份课表学过那个月；
--   ③ 课程归属月按记录自带 scope 解析：`YYYY-MM-DD` 与跨月键 `YYYY-MM:dd` 都认，
--      退化时才用 created_at 的北京月 + learning_day(1..30)。
--   ④ 返回值带 rows / covered_days / subjects 便于主管核对，不做「推断完成度」的额外闸门
--      （生产实测一个月的真实作答行只有 ~18 天量级，硬套 30/30 会把合法跨月月测永远拒掉；
--        月度完成时序仍由前端既有学习闸门控制，本函数不改它）。
--   本函数 **只读**，不写任何行。
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.r5_month_course_qualification(
  p_family  text,
  p_month   text,
  p_subject text
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_now_month text := to_char((now() AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM');
  v_scheduled int  := 0;
  v_covered   int  := 0;
  v_missing_n int  := 0;
  v_missing   jsonb := '[]'::jsonb;
BEGIN
  IF p_family IS NULL OR p_family = '' THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_FAMILY');
  END IF;
  IF p_month IS NULL OR p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_MONTH');
  END IF;
  IF p_subject IS NULL OR p_subject NOT IN ('cn','ma','en','sc') THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_SUBJECT');
  END IF;
  IF p_month > v_now_month THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'FUTURE_MONTH',
      'server_month', v_now_month, 'month', p_month);
  END IF;

  -- ① 该月该科的真实排课日（缺计划 = 没有可核对的「完整课程」，fail-closed）
  SELECT count(*) INTO v_scheduled
    FROM public.r5_course_month_plan p
   WHERE p.month = p_month AND p.subject = p_subject;
  IF v_scheduled = 0 THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'PLAN_MISSING',
      'month', p_month, 'subject', p_subject, 'server_month', v_now_month);
  END IF;

  -- ② 该月该科**真实课程记录**覆盖到的排课日
  --    单日判定统一走 public.r5_course_day_covered（与补测派生共用同一份解析，避免两处漂移）。
  --    解析顺序：record_data.date（'YYYY-MM-DD' 或跨月键 'YYYY-MM:dd'）→ 退化 created_at 北京月 +
  --    learning_day(1..31)；解析不出来不计入。
  WITH plan AS (
    SELECT p.day FROM public.r5_course_month_plan p
     WHERE p.month = p_month AND p.subject = p_subject
  ), cov AS (
    SELECT pl.day,
           public.r5_course_day_covered(p_family, p_month, p_subject, pl.day) AS ok
      FROM plan pl
  )
  SELECT
    count(*) FILTER (WHERE ok),
    count(*) FILTER (WHERE NOT ok),
    coalesce(jsonb_agg(day ORDER BY day) FILTER (WHERE NOT ok), '[]'::jsonb)
    INTO v_covered, v_missing_n, v_missing
    FROM cov;

  IF v_covered < v_scheduled THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'COURSE_INCOMPLETE',
      'month', p_month, 'subject', p_subject, 'server_month', v_now_month,
      'scheduled_days', v_scheduled, 'covered_days', v_covered, 'missing_days', v_missing);
  END IF;

  RETURN jsonb_build_object(
    'qualified', true, 'reason', 'COURSE_HISTORY_OK',
    'month', p_month, 'subject', p_subject, 'server_month', v_now_month,
    'scheduled_days', v_scheduled, 'covered_days', v_covered);
END;
$function$;

REVOKE ALL ON FUNCTION public.r5_month_course_qualification(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_month_course_qualification(text, text, text) FROM anon, authenticated;

COMMENT ON FUNCTION public.r5_month_course_qualification(text, text, text) IS
  '月测「完整历史课程资格」按科目判定（只读）：该科该月排课日必须全部有同科真实课程记录；'
  '缺计划 → PLAN_MISSING；缺课日 → COURSE_INCOMPLETE（带 missing_days）。'
  '仅供 SECURITY DEFINER 的成绩 RPC 内部调用，不授权 authenticated/anon 直接查询。';

-- ---------------------------------------------------------------------------
-- 1b. 「某月某科某日是否已有真实课程记录」——单一实现，供资格判定与补测派生共用
--     （SUPERVISOR-2320 `7625134036`：补测不得再依赖家长手工写授权行，须按真实历史缺课派生。
--      两条判定若各写一份解析，必然漂移，所以只留这一份。）
--     解析顺序与 r5_month_course_qualification 完全一致：
--       record_data.date（'YYYY-MM-DD' 或跨月键 'YYYY-MM:dd'）→ 退化 created_at 北京月 + learning_day(1..31)。
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.r5_course_day_covered(
  p_family  text,
  p_month   text,
  p_subject text,
  p_day     int
) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.growth_learning_records r
     WHERE r.family_id = p_family
       AND r.subject = p_subject
       AND (
         -- (1) 真实课程记录（SUPERVISOR-1419 `7646214181` 第 2 项：只认原有真实完成凭证）
         --     · `course-complete` = 正式完成凭证（客户端只在真实完成该课后写 v6Course.subjects，
         --       再由 family-auto-sync 上传为 course-complete）。原口径**漏了它**，本轮补上。
         --     · `course-attempt` = 整轮交卷记录：必须有**整轮计数证据**（total>=5 且 correct 在 0..total），
         --       与 attempt-upload-policy.legacyVerifiedBest 的 MIN_ROUND_TOTAL 同一口径；
         --       `{date,subject}` 这类没有题量的残缺行 = 练了几题就退出，不算整课。
         --       （不额外要求 attempt_id：旧客户端整轮行可能没有该字段，强制会有历史回归。）
         --     · `answer` = **逐题**记录（一行一题）。一条 answer 就把整日算完成 =
         --       「孩子只答一题退出也算那天学完了」，比原规则宽 → 本轮移出覆盖集合。
         --       历史日若只有 answer，该日按「缺课」处理，孩子走既有派生补测（不新增人工审批）。
         (r.record_type = 'course-complete'
          AND r.learning_day BETWEEN 1 AND 31
          AND r.learning_day = p_day
          -- 月份归属优先级：跨月显式 month > 完成时刻 completed_at 的年月前缀 > 上传时间（created_at）
          -- 为什么不能只用 created_at：11 月的课在 12 月才补传时，created_at 已是 12 月，
          -- 会让「真实的 11 月完成」被判成没完成（历史月资格被误判成缺课）。
          AND CASE
                WHEN (r.record_data ->> 'month') ~ '^[0-9]{4}-[0-9]{2}$'
                  THEN r.record_data ->> 'month' = p_month
                WHEN left(coalesce(r.record_data ->> 'completed_at', ''), 7) ~ '^[0-9]{4}-[0-9]{2}$'
                  THEN left(r.record_data ->> 'completed_at', 7) = p_month
                ELSE to_char((r.created_at AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM') = p_month
              END)
          OR (r.record_type = 'course-attempt'
              AND public.r5_safe_int(r.record_data ->> 'total') >= 5
              AND public.r5_safe_int(r.record_data ->> 'correct') BETWEEN 0
                  AND public.r5_safe_int(r.record_data ->> 'total')
              AND (
                CASE
                  WHEN r.record_data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}[-:][0-9]{1,2}$'
                    THEN left(r.record_data ->> 'date', 7) = p_month
                     AND (regexp_replace(r.record_data ->> 'date', '^[0-9]{4}-[0-9]{2}[-:]', ''))::int = p_day
                  WHEN r.learning_day BETWEEN 1 AND 31
                    THEN to_char((r.created_at AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM') = p_month
                     AND r.learning_day = p_day
                  ELSE false
                END))
         -- (2) MAKEUP-DAYPAPER-20261212: a PASSED makeup exam means that missed course day is made up.
         --     Why it must count: makeup eligibility is defined as "that day has no course record";
         --     if completing it still did not count as covered, the child would deadlock:
         --     missing day -> monthly refused -> makeup done -> monthly still refused.
         --     Only passed=true counts: a failed attempt does not cover, so the child can retake
         --     (the "first upload, then only higher score overwrites" rule is unchanged).
         OR (r.record_type = 'makeup-exam'
             AND coalesce((r.record_data ->> 'passed')::boolean, false)
             AND (r.record_data ->> 'month') = p_month
             AND public.r5_safe_int(r.record_data ->> 'source_day') = p_day)
       )
  );
$function$;

REVOKE ALL ON FUNCTION public.r5_course_day_covered(text, text, text, int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_course_day_covered(text, text, text, int) FROM anon, authenticated;

COMMENT ON FUNCTION public.r5_course_day_covered(text, text, text, int) IS
  '某家庭某月某科某日是否已完成：真实完成凭证（course-complete，或整轮 course-attempt：attempt_id+total>=5），'
  '或该日该科补测已达标（makeup-exam passed）。逐题 answer 单条不算整课（SUPERVISOR-1419 7646214181）。'
  '只读、仅内部调用；未达标的补测不算覆盖（因此可重考）。';

-- ---------------------------------------------------------------------------
-- 1c. 补测资格派生（SUPERVISOR-2320）：不新增家长操作，按真实历史缺课判定
--     合格 = ①该月该科该日**有排课**（有课才谈补）②该日不在未来
--            ③该日该科**确实没有**课程记录（真缺课；做过就不需要补）
--     不合格原因分层，便于前端给出准确提示；一律 fail-closed，不静默放行。
--     人工授权表 r5_makeup_grants 保留为「个案特批 / 撤回」覆盖层，不再是前提条件。
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.r5_makeup_qualified(
  p_family  text,
  p_month   text,
  p_subject text,
  p_day     int
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_today  date := (now() AT TIME ZONE 'Asia/Shanghai')::date;
  v_target date;
  v_sched  boolean;
  v_cov    boolean;
BEGIN
  IF p_family IS NULL OR p_family = '' THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_FAMILY');
  END IF;
  IF p_month IS NULL OR p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_MONTH');
  END IF;
  IF p_subject IS NULL OR p_subject NOT IN ('cn','ma','en','sc') THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_SUBJECT');
  END IF;
  IF p_day IS NULL OR p_day NOT BETWEEN 1 AND 31 THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_DAY');
  END IF;

  BEGIN
    v_target := (p_month || '-' || lpad(p_day::text, 2, '0'))::date;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_DAY');   -- 02-31 之类
  END;

  IF v_target > v_today THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'FUTURE_DAY',
      'day', p_day, 'month', p_month, 'today', v_today::text);
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.r5_course_month_plan p
     WHERE p.month = p_month AND p.subject = p_subject AND p.day = p_day
  ) INTO v_sched;
  IF NOT v_sched THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'NO_SCHEDULED_COURSE',
      'month', p_month, 'subject', p_subject, 'day', p_day);
  END IF;

  v_cov := public.r5_course_day_covered(p_family, p_month, p_subject, p_day);
  IF v_cov THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'COURSE_NOT_MISSED',
      'month', p_month, 'subject', p_subject, 'day', p_day);
  END IF;

  RETURN jsonb_build_object('qualified', true, 'reason', 'DERIVED_MISSED_COURSE',
    'month', p_month, 'subject', p_subject, 'day', p_day, 'source', 'derived');
END;
$function$;

REVOKE ALL ON FUNCTION public.r5_makeup_qualified(text, text, text, int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_makeup_qualified(text, text, text, int) FROM anon, authenticated;

COMMENT ON FUNCTION public.r5_makeup_qualified(text, text, text, int) IS
  '补测资格按真实历史缺课派生（该日有排课、未到未来、该日该科确无记录）。'
  '人工授权表只作特批/撤回覆盖层；仅内部调用，不授 authenticated。';

-- ---------------------------------------------------------------------------
-- 2. 成绩提交（月测 / 补测共用；唯一写入入口。答案键来自生产既有函数，不建表）
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.r5_child_record_assessment(
  p_family  text,
  p_device  text,
  p_paper   text,
  p_subject text,
  p_kind    text,
  p_source_day integer,      -- 补测必填（原课程日 1..31）；月测必须 NULL
  p_answers jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid         text;
  v_role        text;
  v_paper_month text;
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
  v_qual        jsonb;
  v_prior_row   record;
  v_digest      text;         -- 客户端回传的卷版本（source_digest）
  v_cur_digest  text;         -- 注册表当前卷版本
  v_answers     jsonb;        -- 解封套后的逐题作答
BEGIN
  -- ▼ 1. 身份：只认当前会话 JWT，不接受调用方自报 uid
  v_uid := nullif(auth.jwt() ->> 'sub', '');
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('status', 'UNAUTHENTICATED', 'zero_write', true);
  END IF;

  IF p_family IS NULL OR p_family = '' OR p_family !~ '^[A-Za-z0-9_-]{4,60}$' THEN
    RETURN jsonb_build_object('status', 'BAD_FAMILY', 'zero_write', true);
  END IF;

  -- ▼ 2. 复用**生产既有**身份守卫 r5_assert_member（会话 JWT + 家庭成员，跨家庭抛错）；
  --     不另写一套成员判定。守卫抛错捕获成 jsonb 状态，仍然在任何写之前返回。
  BEGIN
    PERFORM public.r5_assert_member(p_family, false);
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('status', 'FORBIDDEN_FAMILY',
      'reason', 'r5_assert_member_rejected', 'sqlstate', SQLSTATE, 'zero_write', true);
  END;

  SELECT m.member_role INTO v_role
    FROM public.growth_family_members m
   WHERE m.family_id = p_family
     AND m.user_id = v_uid;

  -- ▼ 2b. 复用**生产既有**设备撤销守卫：设备必须绑定在本家庭且 revoked_at IS NULL。
  --      设备不是认证凭证（身份永远来自 JWT），这里只做纵深防御与审计。
  IF p_device IS NULL OR p_device !~ '^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$' THEN
    RETURN jsonb_build_object('status', 'BAD_DEVICE', 'zero_write', true);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.r5_device d
     WHERE d.device_uid = p_device
       AND d.family_id = p_family
       AND d.revoked_at IS NULL
  ) THEN
    RETURN jsonb_build_object('status', 'DEVICE_REVOKED',
      'device', p_device, 'zero_write', true);
  END IF;

  IF p_subject IS NULL OR p_subject NOT IN ('cn', 'ma', 'en', 'sc') THEN
    RETURN jsonb_build_object('status', 'BAD_SUBJECT', 'zero_write', true);
  END IF;
  IF v_kind NOT IN ('monthly', 'makeup') THEN
    RETURN jsonb_build_object('status', 'BAD_KIND', 'zero_write', true);
  END IF;

  IF p_answers IS NULL OR jsonb_typeof(p_answers) <> 'object' THEN
    RETURN jsonb_build_object('status', 'BAD_ANSWERS', 'zero_write', true);
  END IF;

  -- ▼ 5b. 作答封套（MA-SC-COURSEWARE 20261213）：`{"paper_digest":"<sha256>","picks":{"1":0,...}}`
  --     题号是 1..N，所以 `picks` 这个键不可能与题号冲突，用它作判别是安全的。
  --     旧形态（直接 `{"1":0,...}`）继续接受 —— 不改既有调用方契约。
  IF p_answers ? 'picks' THEN
    v_digest  := nullif(btrim(coalesce(p_answers ->> 'paper_digest', '')), '');
    v_answers := p_answers -> 'picks';
  ELSE
    v_digest  := NULL;
    v_answers := p_answers;
  END IF;
  IF v_answers IS NULL OR jsonb_typeof(v_answers) <> 'object' THEN
    RETURN jsonb_build_object('status', 'BAD_ANSWERS', 'reason', 'picks_not_object', 'zero_write', true);
  END IF;

  -- ▼ 3. 题卷 id：**按类型分命名空间**，两个方向都拒（MAKEUP-DAYPAPER-20261212）。
  --     月测 → `month-YYYY-MM`（r5_exam_papers）；补测 → `day-YYYY-MM-DD`（r5_day_papers）。
  --     为什么要改（SUPERVISOR-1017 `7642193418` 第 2 点「补测必须原课程日题目，
  --     不用月测替代」）：旧实现不管 kind 一律只认 month- 卷，于是「补 11-05 那天的数学」
  --     实际判分用的是整月 20 题月测卷 —— 既不是那天孩子没上的那节课，也等于提前做了一次月测。
  --     现在两个命名空间**物理分表**：
  --       · 拿月测卷交补测 → BAD_PAPER/monthly_paper_cannot_substitute_makeup（零写入）
  --       · 拿日卷交月测   → BAD_PAPER/not_monthly_namespace（零写入）
  --       · 周测日期 id（2026-11-15）两边都不匹配 → BAD_PAPER
  --     纵深：命名空间判断在「题卷存在性」之前，未登记卷不会先暴露排课/覆盖统计。
  IF v_kind = 'makeup' THEN
    IF p_paper IS NULL OR p_paper !~ '^day-[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' THEN
      RETURN jsonb_build_object('status', 'BAD_PAPER',
        'reason', CASE WHEN p_paper ~ '^month-[0-9]{4}-(0[1-9]|1[0-2])$'
                       THEN 'monthly_paper_cannot_substitute_makeup'
                       ELSE 'not_day_namespace' END,
        'paper', p_paper, 'kind', v_kind, 'zero_write', true);
    END IF;
    -- 月份只由题卷 id 推导（day-YYYY-MM-DD → 第 5..11 位），客户端无法另报月份
    v_paper_month := substr(p_paper, 5, 7);
  ELSE
    IF p_paper IS NULL OR p_paper !~ '^month-[0-9]{4}-(0[1-9]|1[0-2])$' THEN
      RETURN jsonb_build_object('status', 'BAD_PAPER',
        'reason', 'not_monthly_namespace', 'paper', p_paper, 'kind', v_kind, 'zero_write', true);
    END IF;
    v_paper_month := substr(p_paper, 7);
  END IF;

  -- ▼ 4. 题卷存在性：月测只认月测注册表，补测只认日卷注册表。
  --     未登记一律 UNKNOWN_PAPER（不按 0 分记）。先判题卷存在再看资格：否则任意月份都会
  --     先暴露「该月排课/覆盖」统计，而且未登记卷的报错会变成 PLAN_MISSING/COURSE_INCOMPLETE。
  IF v_kind = 'makeup' THEN
    v_key := public.r5_day_paper_key(p_paper, p_subject);
  ELSE
    v_key := public.r5_exam_paper_key(p_paper, p_subject);
  END IF;
  IF v_key IS NULL OR jsonb_typeof(v_key) <> 'array' THEN
    RETURN jsonb_build_object('status', 'UNKNOWN_PAPER',
      'paper', p_paper, 'subject', p_subject, 'kind', v_kind, 'zero_write', true);
  END IF;

  -- ▼ 4b. 题卷版本绑定（SUPERVISOR-2120 `7652305281`「校验题卷版本绑定、防止旧卷提交新卷」）：
  --     只靠「题量对不上」来挡旧卷是不可靠的 —— 换版后题量可能相同、内容却全变了，
  --     旧卷的下标会被按新卷答案键判分（= 用错题判分）。所以补测**必须**回传卷版本
  --     （页面从 r5_day_paper_public 拿到 source_digest），与注册表当前版本逐字符相等才判分。
  --     月测保持原契约（不新增参数），本次不动。
  IF v_kind = 'makeup' THEN
    SELECT p.source_digest INTO v_cur_digest
      FROM public.r5_day_papers p
     WHERE p.paper_id = p_paper AND p.subject = p_subject;
    IF v_digest IS NULL THEN
      RETURN jsonb_build_object('status', 'PAPER_VERSION_REQUIRED',
        'paper', p_paper, 'subject', p_subject,
        'reason', 'makeup_must_carry_paper_digest', 'zero_write', true);
    END IF;
    IF v_cur_digest IS DISTINCT FROM v_digest THEN
      RETURN jsonb_build_object('status', 'PAPER_VERSION_MISMATCH',
        'paper', p_paper, 'subject', p_subject,
        'current_digest', v_cur_digest, 'submitted_digest', v_digest,
        'reason', 'stale_paper_resubmitted', 'zero_write', true);
    END IF;
  END IF;

  -- ▼ 5. 月份/资格：
  --     月测：未来月一律拒；**当月与历史月都要求「该科该月排课日全部有同科真实课程记录」**
  --     （SUPERVISOR-2213：「只要求任意一次作答，不能替代完整历史课程资格」）。
  --     这条不是新规则，是把既有「课程全部完成才进入月底测评」的前端学习闸门落到服务端；
  --     缺计划（如 12 月课表尚未批准）→ PLAN_MISSING fail-closed，不静默放行。
  --     补测：必须持独立授权的 `r5_makeup_grants` 行，且授权月份 == 题卷月份。
  IF v_kind = 'monthly' THEN
    IF v_paper_month > v_now_month THEN
      RETURN jsonb_build_object('status', 'MONTH_NOT_CURRENT',
        'server_month', v_now_month, 'paper_month', v_paper_month,
        'reason', 'FUTURE_MONTH', 'zero_write', true);
    END IF;
    v_qual := public.r5_month_course_qualification(p_family, v_paper_month, p_subject);
    IF coalesce((v_qual ->> 'qualified')::boolean, false) IS NOT TRUE THEN
      -- 「课程未完」时给的是诊断，不是放行：周日且未完 → 当天该走周测；非周日 → 继续上课。
      -- 两种情形都**不进月测**（SUPERVISOR-2320：不是 30 天全勤，也不是任意一次作答）。
      RETURN jsonb_build_object('status', 'MONTH_NOT_QUALIFIED',
        'server_month', v_now_month, 'paper_month', v_paper_month, 'subject', p_subject,
        'reason', v_qual ->> 'reason',
        'next_step', CASE
                       WHEN v_qual ->> 'reason' = 'COURSE_INCOMPLETE'
                            AND extract(dow FROM (now() AT TIME ZONE 'Asia/Shanghai')) = 0
                         THEN 'WEEKLY_TEST'
                       ELSE 'CONTINUE_COURSE'
                     END,
        'weekday_today', extract(dow FROM (now() AT TIME ZONE 'Asia/Shanghai'))::int,
        'scheduled_days', coalesce(v_qual -> 'scheduled_days', 'null'::jsonb),
        'covered_days', coalesce(v_qual -> 'covered_days', 'null'::jsonb),
        'missing_days', coalesce(v_qual -> 'missing_days', 'null'::jsonb),
        'zero_write', true);
    END IF;
    IF p_source_day IS NOT NULL THEN
      RETURN jsonb_build_object('status', 'BAD_SOURCE_DAY',
        'reason', 'monthly_must_not_carry_source_day', 'zero_write', true);
    END IF;
    v_src_month := v_paper_month;
    v_src_day := NULL;
  ELSE
    -- 补测：调用方必须**指定原课程日**（哪一天没学/没考，就补那一天），
    -- 不能再由服务端「取最新一条授权」代选 —— 那样 5 日与 12 日的两张授权只会永远命中同一张。
    IF p_source_day IS NULL OR p_source_day NOT BETWEEN 1 AND 31 THEN
      RETURN jsonb_build_object('status', 'BAD_SOURCE_DAY', 'zero_write', true);
    END IF;
    -- 日卷与源课程日必须**同一日**：`day-2026-11-05` 只能配 p_source_day=5。
    -- 否则可以拿 5 日的题卷去记 12 日的补测（题目与日期不符 = 证据失真）。
    IF p_source_day <> substr(p_paper, 13, 2)::int THEN
      RETURN jsonb_build_object('status', 'BAD_SOURCE_DAY',
        'reason', 'source_day_mismatch_paper', 'paper', p_paper,
        'paper_day', substr(p_paper, 13, 2)::int, 'source_day', p_source_day,
        'zero_write', true);
    END IF;
    -- 补测资格（SUPERVISOR-2320 `7625134036`）：不再要求家长手工写授权行。
    --   ① 撤回优先：同键存在 revoked_at 非空的行 → 拒（家长可以单独关掉某一天）
    --   ② 显式授权行仍有效 → 放行（向后兼容历史人工授权，也可用于个案特批）
    --   ③ 否则按**真实历史缺课**派生（该日该科有排课、该日未到未来、该日该科确无课程记录）
    IF EXISTS (
      SELECT 1 FROM public.r5_makeup_grants g
       WHERE g.family_id = p_family
         AND g.subject = p_subject
         AND g.source_month = v_paper_month
         AND g.source_day = p_source_day
         AND g.revoked_at IS NOT NULL
    ) THEN
      RETURN jsonb_build_object('status', 'MAKEUP_REVOKED',
        'paper_month', v_paper_month, 'source_day', p_source_day, 'zero_write', true);
    END IF;
    SELECT * INTO v_grant
      FROM public.r5_makeup_grants g
     WHERE g.family_id = p_family
       AND g.subject = p_subject
       AND g.source_month = v_paper_month
       AND g.source_day = p_source_day
       AND g.revoked_at IS NULL
     LIMIT 1;
    IF FOUND THEN
      IF v_grant.expires_at <= now() THEN
        RETURN jsonb_build_object('status', 'MAKEUP_GRANT_EXPIRED',
          'grant_id', v_grant.grant_id, 'zero_write', true);
      END IF;
      v_src_month := v_grant.source_month;
      v_src_day   := v_grant.source_day;
    ELSE
      v_qual := public.r5_makeup_qualified(p_family, v_paper_month, p_subject, p_source_day);
      IF coalesce((v_qual ->> 'qualified')::boolean, false) IS NOT TRUE THEN
        -- 幂等优先于资格（2026-12-12 修）：补测达标后该日该科**就不再是缺课**，资格判定会转为
        -- COURSE_NOT_MISSED。若此时先判资格，同一份卷的网络重试就会被报成「未保存」——
        -- 而它其实早就落库了（= 已保存却报失败，与「断网不假成功」正好相反的另一类谎报）。
        -- 所以这里先按「同家庭/同 paper/同科目/同来源日」查一次既有行：命中即 ALREADY_RECORDED。
        SELECT r.record_id AS record_id, r.record_data AS record_data
          INTO v_prior_row
          FROM public.growth_learning_records r
         WHERE r.family_id = p_family
           AND r.record_type = 'makeup-exam'
           AND r.subject = p_subject
           AND r.record_data ->> 'paper' = p_paper
           AND (r.record_data ->> 'source_day')::int = p_source_day
         ORDER BY (r.record_data ->> 'score')::numeric DESC
         LIMIT 1;
        IF v_prior_row.record_data IS NOT NULL THEN
          RETURN v_prior_row.record_data || jsonb_build_object(
            'status', 'ALREADY_RECORDED',
            'idempotent_replay', true,
            'record_id', v_prior_row.record_id,
            'zero_write', true);
        END IF;
        RETURN jsonb_build_object('status', 'MAKEUP_NOT_QUALIFIED',
          'paper_month', v_paper_month, 'source_day', p_source_day, 'subject', p_subject,
          'reason', v_qual ->> 'reason', 'detail', v_qual, 'zero_write', true);
      END IF;
      v_src_month := v_paper_month;
      v_src_day   := p_source_day;
    END IF;
  END IF;


  -- 服务端按题卷键数推导题量（不取客户端声称的 total）
  SELECT count(*) INTO v_total FROM jsonb_array_elements(v_key) e;
  IF v_total <= 0 THEN
    RETURN jsonb_build_object('status', 'PAPER_SUBJECT_MISSING',
      'paper', p_paper, 'subject', p_subject, 'zero_write', true);
  END IF;

  -- 题号集合必须与答案键完全相等：多一题/少一题/换题号都拒（防止「只提交会做的那几题」）
  SELECT count(*) INTO v_submitted FROM jsonb_object_keys(v_answers) k;
  IF v_submitted <> v_total THEN
    RETURN jsonb_build_object('status', 'ANSWER_SET_MISMATCH',
      'submitted', v_submitted, 'paper_total', v_total, 'zero_write', true);
  END IF;
  -- 键必须是**规范十进制**：`'01'` 拒。原实现只查 safe_int 范围，
  -- 于是 '1' 与 '01' 会被当成两个不同题号，凑够 N 个键就把某题重复计一次、另一题缺失。
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(v_answers) k
     WHERE public.r5_safe_int(k) IS NULL
        OR public.r5_safe_int(k) NOT BETWEEN 1 AND v_total
        OR k IS DISTINCT FROM (public.r5_safe_int(k))::text
  ) THEN
    RETURN jsonb_build_object('status', 'ANSWER_SET_MISMATCH',
      'reason', 'non_canonical_or_unknown_question_id', 'zero_write', true);
  END IF;
  -- 去重后必须正好 N 个不同题号（= 题号集合严格等于 1..N，无重复无空洞）
  IF (SELECT count(DISTINCT public.r5_safe_int(k)) FROM jsonb_object_keys(v_answers) k) <> v_total THEN
    RETURN jsonb_build_object('status', 'ANSWER_SET_MISMATCH',
      'reason', 'duplicate_question_id', 'zero_write', true);
  END IF;

  -- ▼ 6. 答对数由服务端比对答案键得出——客户端自报的 correct/total 根本不存在于入参
  --     题号 1..N 对应答案键数组下标 0..N-1。
  --
  --     **洗牌映射（SUPERVISOR-0121 7628710644 要求）**：真实英语卷 `freshQuestions()` 每次开考
  --     都洗牌选项并重算下标，所以「第 j 个选项」不是原卷第 j 个。判分因此接受两种形态：
  --       a) 整数 → 按**原卷下标**解释（语数科页面顺序固定，走这条）；
  --       b) 载荷本身（字符串，或 scene 题的 [emoji, 中文] 数组）→ 与**正确选项载荷**做 jsonb 相等比较
  --          → 洗牌后仍然判对（英语页走这条）。
  --     两种形态都必须落在该题的选项集合内，否则该题拒收（BAD_ANSWERS），不给「伪造选项」蒙分。
  --     ⚠️ 非法载荷若静默按「错」计分，会让「提交了不存在的选项」看起来像答错，故显式拒收。
  IF EXISTS (
    SELECT 1
      FROM jsonb_object_keys(v_answers) k
     CROSS JOIN LATERAL (SELECT v_key -> (public.r5_safe_int(k) - 1) AS item) it
     WHERE CASE
             WHEN jsonb_typeof(v_answers -> k) = 'number'
               THEN public.r5_safe_int(v_answers ->> k) IS NULL
                    OR public.r5_safe_int(v_answers ->> k) NOT BETWEEN 0 AND (it.item ->> 'opt')::int - 1
             ELSE NOT EXISTS (
                    SELECT 1 FROM jsonb_array_elements(it.item -> 'choices') c
                     WHERE c = (v_answers -> k))
           END
  ) THEN
    RETURN jsonb_build_object('status', 'BAD_ANSWERS',
      'reason', 'choice_not_in_paper', 'zero_write', true);
  END IF;

  SELECT count(*) INTO v_correct
    FROM jsonb_object_keys(v_answers) k
   CROSS JOIN LATERAL (SELECT v_key -> (public.r5_safe_int(k) - 1) AS item) it
   WHERE CASE
           WHEN jsonb_typeof(v_answers -> k) = 'number'
             THEN public.r5_safe_int(v_answers ->> k) = (it.item ->> 'answer')::int
           ELSE (v_answers -> k) = (it.item -> 'correct')
         END;

  -- 80% 用**整数**比较，不经浮点/numeric 舍入：correct*100 >= total*80
  -- 5/6 → 83 分档（500/6=83.33）；4/5 = 80.00 达标；3/4 = 75 不达标。
  v_passed := (v_correct * 100) >= (v_total * 80);
  v_ratio  := round(v_correct::numeric * 10000 / v_total) / 10000;
  v_score  := round(v_correct::numeric * 10000 / v_total) / 100;

  -- ▼ 7. 真实答题证据（同月同科存在作答行；补测按授权的历史日核对）
  -- 证据必须**同科**（原实现只要求「同月任意科任意一次作答」，英语课记录能替语文月测背书）
  IF v_kind = 'monthly' THEN
    SELECT count(*) INTO v_evidence
      FROM public.growth_learning_records r
     WHERE r.family_id = p_family
       AND r.record_type IN ('course-attempt', 'answer')
       AND r.subject = p_subject
       AND (
         left(coalesce(r.record_data ->> 'date', ''), 7) = v_paper_month
         OR (r.learning_day BETWEEN 1 AND 31
             AND to_char((r.created_at AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM') = v_paper_month)
       );
  ELSE
    -- 补测证据（SUPERVISOR-2320 纠正）：**科目级**，不再要求「正好那一天有记录」。
    -- 为什么必须改：补测的资格定义就是「该日缺课」＝那天**没有**该科记录；
    -- 原实现又要求「该日存在该科作答行」才算有证据，两条互为否定 → 真缺课永远交不上补测
    -- （本轮 L3 实测 EVIDENCE_MISSING）。改成科目级后仍不可能跨科伪造背书，
    -- 且成绩本身由服务端按答案键逐题打分（客户端自报分数一律不采信），造假无收益。
    SELECT count(*) INTO v_evidence
      FROM public.growth_learning_records r
     WHERE r.family_id = p_family
       AND r.record_type IN ('course-attempt', 'answer')
       AND r.subject = p_subject;
  END IF;
  IF v_evidence = 0 THEN
    RETURN jsonb_build_object('status', 'EVIDENCE_MISSING',
      'kind', v_kind, 'subject', p_subject,
      'source', coalesce(v_src_month, v_paper_month) || coalesce('-' || lpad(v_src_day::text, 2, '0'), ''),
      'zero_write', true);
  END IF;

  -- ▼ 8. 幂等写入：行 id 由「家庭+月+科+类+答对数 of 总题数」确定，重放命中主键
  -- 行 id 按「原课程月 / 原课程日 / 科目」隔离：补测把 source_day 编进 id。
  -- 否则 11-05 与 11-12 同科同分会撞同一主键 → 第二条被 ON CONFLICT 静默吞掉（=丢成绩）。
  v_prefix := 'v6-assess-' || v_kind || '-' || p_family || '-' || v_src_month || '-' || p_subject
              || CASE WHEN v_kind = 'makeup' THEN '-d' || lpad(v_src_day::text, 2, '0') ELSE '' END
              || '-';
  v_record_id := v_prefix || v_correct::text || 'of' || v_total::text;

  v_detail := jsonb_build_object(
    'version', 1,
    'source', 'r5-assessment-rpc',
    'kind', v_kind,
    'month', coalesce(v_src_month, v_paper_month),
    'paper_kind', CASE WHEN v_kind = 'makeup' THEN 'day' ELSE 'month' END,
    'source_day', v_src_day,
    'paper', p_paper,
    'subject', p_subject,
    'correct', v_correct,
    'total', v_total,
    'score', v_score,
    'ratio', v_ratio,
    'gate', v_gate,
    'passed', v_passed,
    'familyId', p_family,
    'member_role', v_role,
    'source_month', v_src_month,
    'source_day', v_src_day,
    'grant_id', CASE WHEN v_kind = 'makeup' THEN v_grant.grant_id ELSE NULL END,
    'paper_digest', v_digest,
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
    'month', coalesce(v_src_month, v_paper_month),
    'paper', p_paper,
    'paper_kind', CASE WHEN v_kind = 'makeup' THEN 'day' ELSE 'month' END,
    'source_day', v_src_day,
    'subject', p_subject,
    'correct', v_correct,
    'total', v_total,
    'score', v_score,
    'ratio', v_ratio,
    'gate', v_gate,
    'passed', v_passed,
    'best_score', v_best,
    'paper_digest', v_digest,
    'grant_id', CASE WHEN v_kind = 'makeup' THEN v_grant.grant_id ELSE NULL END,
    'zero_write', v_ins = 0
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.r5_child_record_assessment(text, text, text, text, text, integer, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_child_record_assessment(text, text, text, text, text, integer, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.r5_child_record_assessment(text, text, text, text, text, integer, jsonb) TO authenticated;

COMMENT ON FUNCTION public.r5_child_record_assessment(text, text, text, text, text, integer, jsonb) IS
  '月测/补测成绩唯一写入入口。服务端校验身份/家庭/题卷存在/卷版本(补测)/逐题答案键/题量/月份资格/80% 阈值；'
  '客户端只提交题卷 id 与逐题作答，correct/total/score 全部服务端推导。重放幂等，行数有界。';

-- ---------------------------------------------------------------------------
-- 3. 回读（跨设备明细可见；含未达标）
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
           r.record_data ->> 'paper' AS paper,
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
--     且 learning_day IS NULL 的插入是否放行 —— 仓库不可证；本轮仍无只读入口可直接验证，
--     只能靠执行预检 `db/preflight/20261211_monthly_exam_contract_readonly.sql` 的 A 段。
--   · 本候选依赖的两张注册表（r5_exam_papers / r5_course_month_plan）在生产**不存在**，
--     必须先执行 `20261211_r5_monthly_paper_registry.sql`（正式 DDL 另批）。
--   · 生产 owner 是否满足 `relforcerowsecurity=false`（上轮实测为 false，本轮未复测）。
--   · 月底题卷的真实题面与答案：生产答案键注册表里**没有月底卷**，候选不造题、不猜答案。
--   · 补测授权行的写入路径（谁在什么界面点「授权」）：候选未提供写 RPC，需产品决定。
-- ============================================================================
