-- ============================================================================
-- 20261211_fragment_derived_claim.sql —— 碎片「派生达标来源」候选补丁（**隔离候选，未授权生产执行**）
--
-- 授权依据：SUPERVISOR-1915 `7618654023` + SUPERVISOR-2116 `7621624961`
--   「碎片只修复与现行服务端达标来源的兼容性，保留 60%/cap2/pity5/NOT_TODAY 及既有领取去重，
--     不补发；先核实 verify OK 与 course_complete_ok 区别，不能将 32 条 OK 等同达标。」
--   「碎片补丁仍仅在 v_kind=course-complete 时执行同日同科去重，新 course-attempt 可重复抽奖，
--     须在家庭锁内统一两种类型的同日同科去重，且 helper SECURITY DEFINER 不得直接向
--     authenticated 暴露任意记录判分。」
--
-- 生成方式：由 `tools/gen-fragment-derived-claim.mjs` 从 `db/20261114_fragment_scope_guard.sql` 抽出原函数字节后**只替换两处**。
-- 本文件因此可被机器验证：除两处 REPLACEMENT 外，函数体与仓库原文逐字节相同（见
-- `tests/assessment-rpc-contract.test.mjs` 的 FR-1..FR-6）。
--
-- 改动内容（总计 2 处）：
--   1) 原：  IF NOT (v_kind = ANY (v_cfg.eligible_record_types)) THEN
--      新：  IF NOT public.r5_record_reward_eligible(p_family, p_record_id, v_kind, v_cfg) THEN
--   2) 原：  IF v_kind = 'course-complete' THEN
--      新：  IF v_kind IN ('course-complete', 'course-attempt') THEN
--
-- 未改动（逐项确认，均有断言）：
--   · `v_day <> v_today → NOT_TODAY`（离线次日补同步仍领不到，规则保留）
--   · 掉落概率 / 每日上限 / 保底 / 碎片 id 全部仍读 `r5_reward_config`（60 / cap2 / pity5）
--   · `ALREADY_CLAIMED`（同 record_id）与 `duplicate_course`（同日同科）判定逻辑原样保留，
--     只把「参与去重的类型集合」从 1 种扩到 2 种；去重查询仍在家庭存档行 FOR UPDATE 之后
--   · 入口守卫 `r5_fragment_scope_ok`、`SAVE_NOT_INITIALIZED`、`REWARD_NOT_ACTIVE` 全部原样
--   · 不补发：函数不遍历历史行、不写任何 `r5_fragment_drops` 之外的补偿
--
-- 回滚：`20261211_fragment_derived_claim_rollback.sql`（原函数字节还原 + DROP 新判定函数）。
-- 注意：`CREATE OR REPLACE FUNCTION` **保留既有 ACL**，所以补丁与回滚都不需要重发 GRANT。
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 0. 达标来源判定（新增；不动任何规则常量）
--    ① 现行口径：record_type ∈ r5_reward_config.eligible_record_types → 达标（原样保留）
--    ② 兼容口径：record_type='course-attempt' 时，只有**服务端派生**的
--       course_complete_ok=true 才算达标（不得把「verify OK」当达标，也不能把全部 attempt 纳入奖励）
--    ③ 其它情况一律 false
--    安全（SUPERVISOR-2116）：本函数是 SECURITY DEFINER，**不授予 authenticated / anon**
--       —— 否则任何登录用户都能拿任意 record_id 来问「这条算不算达标」，等于暴露判分口子。
--       只授 service_role，由 SECURITY DEFINER 的 r5_fragment_claim（属主权限）内部调用。
--       另外在这里自己复核「记录归属」与「类型一致」：不能拿 A 家庭的记录替 B 家庭判分，
--       也不能把 course-complete 的记录冒充 course-attempt 传入。
--    算分函数名/签名取自 docs/v6-prod-contract-readonly-20261211.md §3.4（生产函数体内引用），
--    但**签名未在只读预检中确认** → 用 to_regprocedure 探测，探测不到就 fail-closed，
--    绝不因为「拿不到判据」而放行。
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.r5_record_reward_eligible(
  p_family    text,
  p_record_id text,
  p_kind      text,
  p_cfg       public.r5_reward_config
) RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_derived text;
  v_kind    text;
BEGIN
  IF p_cfg IS NULL OR p_family IS NULL OR p_family = '' THEN
    RETURN false;
  END IF;
  IF p_record_id IS NULL OR p_record_id = '' THEN
    RETURN false;
  END IF;
  -- 记录归属 + 类型一致：判分对象必须是**本家庭**的记录，且类型与调用方声称的一致
  SELECT r.record_type INTO v_kind
    FROM public.growth_learning_records r
   WHERE r.record_id = p_record_id
     AND r.family_id = p_family;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF v_kind IS DISTINCT FROM p_kind THEN
    RETURN false;
  END IF;
  -- ① 现行口径（与打补丁前完全一致）
  IF p_kind = ANY (p_cfg.eligible_record_types) THEN
    RETURN true;
  END IF;
  -- ② 兼容口径：只对 course-attempt 生效
  IF p_kind IS DISTINCT FROM 'course-attempt' THEN
    RETURN false;
  END IF;
  BEGIN
    IF to_regprocedure('public.r5_round_score_unified(text)') IS NOT NULL THEN
      EXECUTE 'SELECT public.r5_round_score_unified($1)::jsonb ->> ''course_complete_ok'''
        INTO v_derived USING p_record_id;
    ELSIF to_regprocedure('public.r5_round_score_v5(text)') IS NOT NULL THEN
      EXECUTE 'SELECT public.r5_round_score_v5($1)::jsonb ->> ''course_complete_ok'''
        INTO v_derived USING p_record_id;
    ELSE
      RETURN false;   -- 判据函数不存在 → 不放行（fail-closed）
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RETURN false;     -- 算分抛错 / 返回形状不符 → 不放行
  END;
  RETURN v_derived = 'true';
END;
$function$;

REVOKE ALL ON FUNCTION public.r5_record_reward_eligible(text, text, text, public.r5_reward_config) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_record_reward_eligible(text, text, text, public.r5_reward_config) FROM anon;
REVOKE ALL ON FUNCTION public.r5_record_reward_eligible(text, text, text, public.r5_reward_config) FROM authenticated;
-- 只授 service_role：authenticated 直接调用会被拒（不能拿 record_id 问「算不算达标」）
GRANT EXECUTE ON FUNCTION public.r5_record_reward_eligible(text, text, text, public.r5_reward_config) TO service_role;

-- ---------------------------------------------------------------------------
-- 1. 打补丁后的 r5_fragment_claim（除下方判定行外，与仓库原文逐字节一致）
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.r5_fragment_claim(p_family text, p_device text, p_record_id text, p_cfg jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_cfg         public.r5_reward_config;
  v_kind        text;
  v_subject     text;
  v_day         date;
  v_today       date := (now() AT TIME ZONE 'Asia/Shanghai')::date;
  v_prev        public.r5_fragment_drops;
  v_state       public.r5_fragment_state;
  v_cap         int;
  v_pity_target int;
  v_frag        text;
  v_rare_frag   text;
  v_pity        int;
  v_daily       int;
  v_daily_rare  int;
  v_pity_exempt boolean := false;
  v_outcome     text;
  v_count       int := 0;
  v_rare_count  int := 0;
  v_pity_after  int := 0;
  v_daily_index int := 0;
  v_rev         bigint;
BEGIN
  -- ▼ 入口守卫（读写之前）：非特权连接必须持家庭成员 JWT
  IF NOT public.r5_fragment_scope_ok(p_family, p_device) THEN
    RETURN jsonb_build_object('status', 'FORBIDDEN_SCOPE', 'zero_write', true);
  END IF;
  -- ▲

  IF p_family IS NULL OR p_family = '' THEN
    RETURN jsonb_build_object('status', 'BAD_FAMILY', 'zero_write', true);
  END IF;
  IF p_record_id IS NULL OR p_record_id = '' OR length(p_record_id) > 160 THEN
    RETURN jsonb_build_object('status', 'BAD_RECORD_ID', 'zero_write', true);
  END IF;

  -- 幂等：同一条记录只结算一次
  SELECT * INTO v_prev FROM public.r5_fragment_drops d
   WHERE d.family_id = p_family AND d.source_record_id = p_record_id;
  IF FOUND THEN
    RETURN public.r5_fragment_snapshot_internal(p_family) || jsonb_build_object(
      'status', 'ALREADY_CLAIMED', 'outcome', v_prev.outcome,
      'granted_normal', v_prev.fragment_count, 'granted_rare', v_prev.rare_count,
      'fragment_id', v_prev.fragment_id, 'rare_fragment_id', v_prev.rare_fragment_id,
      'pity_points', COALESCE((SELECT pity_points FROM public.r5_fragment_state WHERE family_id = p_family), 0),
      'claimed_at', v_prev.created_at, 'zero_write', true);
  END IF;

  -- ▼ 服务端验证真实学习记录（阻断项 3 的核心）
  SELECT r.record_type,
         COALESCE(r.subject, ''),
         (r.created_at AT TIME ZONE 'Asia/Shanghai')::date
    INTO v_kind, v_subject, v_day
    FROM public.growth_learning_records r
   WHERE r.record_id = p_record_id
     AND r.family_id = p_family;
  IF NOT FOUND THEN
    RETURN public.r5_fragment_snapshot_internal(p_family)
      || jsonb_build_object('status', 'RECORD_NOT_FOUND', 'zero_write', true);
  END IF;
  IF v_day <> v_today THEN
    RETURN public.r5_fragment_snapshot_internal(p_family)
      || jsonb_build_object('status', 'NOT_TODAY', 'record_day', v_day::text, 'zero_write', true);
  END IF;
  -- ▲

  -- ▼ 服务端配置（掉落概率 / 上限 / 保底 / 碎片 id）
  SELECT * INTO v_cfg FROM public.r5_reward_config c WHERE c.family_id = p_family;
  IF NOT FOUND THEN
    SELECT * INTO v_cfg FROM public.r5_reward_config c WHERE c.family_id = '*';
  END IF;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'CONFIG_MISSING', 'zero_write', true);
  END IF;

  -- Explicit parent approval is a hard authorization gate, not merely a UI label.
  -- Must exit before any claim row, pity counter, fragment event or save revision write.
  -- A zero drop percent is NOT a substitute: pity and rare awards have separate paths.
  IF v_cfg.status IS DISTINCT FROM 'active' THEN
    RETURN jsonb_build_object(
      'status', 'REWARD_NOT_ACTIVE',
      'config_status', v_cfg.status,
      'zero_write', true
    );
  END IF;

  v_cap := GREATEST(0, v_cfg.daily_cap);
  v_pity_target := GREATEST(2, v_cfg.pity_target);
  v_frag := NULLIF(v_cfg.common_fragment_id, '');
  v_rare_frag := NULLIF(v_cfg.rare_fragment_id, '');
  -- ▲

  SELECT s.revision INTO v_rev FROM public.r5_racing_saves s
   WHERE s.family_id = p_family FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'SAVE_NOT_INITIALIZED', 'zero_write', true);
  END IF;

  -- The same course/day/subject may be uploaded on several authorized devices
  -- with different record IDs. Locking the family save above serializes this check.
  -- Only one of these cloud records may earn a fragment reward.
  -- ▼ 同日同科去重（候选改动 2/2，SUPERVISOR-2116）：两种课程类记录统一去重。
  --   原版只对 course-complete 去重，course-attempt 可被多台设备重复抽奖；
  --   同一个家庭存档行已在上方 FOR UPDATE 加锁，因此统一去重仍在同一把家庭锁内。
  IF v_kind IN ('course-complete', 'course-attempt') THEN
    SELECT * INTO v_prev FROM public.r5_fragment_drops d
     WHERE d.family_id = p_family
       AND d.record_day = v_day
       AND d.record_kind = v_kind
       AND d.subject = v_subject
     ORDER BY d.created_at, d.source_record_id LIMIT 1;
    IF FOUND THEN
      RETURN public.r5_fragment_snapshot_internal(p_family) || jsonb_build_object(
        'status','ALREADY_CLAIMED', 'duplicate_course',true,
        'granted_normal',v_prev.fragment_count,
        'granted_rare',v_prev.rare_count, 'zero_write',true);
    END IF;
  END IF;

  INSERT INTO public.r5_fragment_state (family_id) VALUES (p_family)
  ON CONFLICT (family_id) DO NOTHING;
  SELECT * INTO v_state FROM public.r5_fragment_state st
   WHERE st.family_id = p_family FOR UPDATE;

  IF v_state.daily_day = v_today THEN
    v_pity := v_state.pity_points;
    v_daily := v_state.daily_normal_count;
    v_daily_rare := v_state.daily_rare_count;
  ELSE
    v_pity := v_state.pity_points;
    v_daily := 0;
    v_daily_rare := 0;
  END IF;

  -- 记录类型不在白名单 → 不产出、也不消耗保底
  -- ▼ 派生达标兼容（候选改动 1/2）：白名单仍优先，只有服务端派生 course_complete_ok=true 的
  --   course-attempt 才放行；算分函数签名未确认时 fail-closed（返回 false，不产出也不消耗保底）
  IF NOT public.r5_record_reward_eligible(p_family, p_record_id, v_kind, v_cfg) THEN
    v_outcome := 'none';
    v_pity_exempt := true;
  ELSIF v_daily >= v_cap THEN
    v_outcome := 'capped';
    v_pity_exempt := true;
  ELSIF (random() * 100) < v_cfg.drop_percent THEN
    v_outcome := 'drop';
  ELSE
    v_outcome := 'none';
  END IF;

  IF v_outcome = 'drop' THEN
    v_count := 1;
    v_daily_index := v_daily + 1;
    v_pity_after := 0;
  ELSIF v_outcome = 'none' THEN
    IF v_pity_exempt THEN
      v_pity_after := v_pity;
    ELSE
      v_pity_after := v_pity + 1;
      IF v_pity_after >= v_pity_target THEN
        v_outcome := 'pity';
        v_count := 1;
        v_daily_index := v_daily + 1;
        v_pity_after := 0;
      END IF;
    END IF;
  ELSE
    v_pity_after := v_pity;
  END IF;

  IF v_kind = ANY (v_cfg.rare_record_types)
     AND v_rare_frag IS NOT NULL
     AND v_daily_rare < v_cfg.rare_daily_cap THEN
    v_rare_count := 1;
  END IF;

  INSERT INTO public.r5_fragment_drops (
    family_id, source_record_id, record_day, record_kind, subject, outcome,
    fragment_id, fragment_count, rare_fragment_id, rare_count,
    pity_before, pity_after, daily_index, device)
  VALUES (
    p_family, p_record_id, v_day, v_kind, v_subject, v_outcome,
    CASE WHEN v_count > 0 THEN v_frag ELSE NULL END, v_count,
    CASE WHEN v_rare_count > 0 THEN v_rare_frag ELSE NULL END, v_rare_count,
    v_pity, v_pity_after, v_daily_index, COALESCE(p_device, ''))
  ON CONFLICT (family_id, source_record_id) DO NOTHING;

  IF NOT FOUND THEN
    SELECT * INTO v_prev FROM public.r5_fragment_drops d
     WHERE d.family_id = p_family AND d.source_record_id = p_record_id;
    RETURN public.r5_fragment_snapshot_internal(p_family) || jsonb_build_object(
      'status', 'ALREADY_CLAIMED', 'outcome', v_prev.outcome,
      'granted_normal', v_prev.fragment_count, 'granted_rare', v_prev.rare_count,
      'zero_write', true);
  END IF;

  IF v_count > 0 AND v_frag IS NOT NULL THEN
    INSERT INTO public.r5_racing_events (family_id, event_id, kind, coin_delta, payload, device, applied_at, result_balance)
    VALUES (p_family, 'frag:' || p_record_id, 'fragment_change', 0,
      jsonb_build_object('item_id', v_frag, 'quantity_delta', v_count, 'source', 'study',
                         'record_id', p_record_id, 'record_kind', v_kind, 'subject', v_subject,
                         'record_day', v_day::text, 'outcome', v_outcome, 'pity_after', v_pity_after),
      COALESCE(p_device, ''), now(), NULL)
    ON CONFLICT (family_id, event_id) DO NOTHING;
  END IF;

  IF v_rare_count > 0 AND v_rare_frag IS NOT NULL THEN
    INSERT INTO public.r5_racing_events (family_id, event_id, kind, coin_delta, payload, device, applied_at, result_balance)
    VALUES (p_family, 'frag:' || p_record_id || ':rare', 'fragment_change', 0,
      jsonb_build_object('item_id', v_rare_frag, 'quantity_delta', v_rare_count, 'source', 'study-rare',
                         'record_id', p_record_id, 'record_kind', v_kind, 'subject', v_subject,
                         'record_day', v_day::text),
      COALESCE(p_device, ''), now(), NULL)
    ON CONFLICT (family_id, event_id) DO NOTHING;
  END IF;

  UPDATE public.r5_fragment_state st
     SET pity_points = v_pity_after,
         pity_total = st.pity_total + CASE WHEN v_outcome = 'pity' THEN 1 ELSE 0 END,
         daily_day = v_today,
         daily_normal_count = v_daily + v_count,
         daily_rare_count = v_daily_rare + v_rare_count,
         updated_at = now()
   WHERE st.family_id = p_family;

  UPDATE public.r5_racing_saves s
     SET revision = s.revision + 1, updated_at = now(), updated_by_device = COALESCE(p_device, '')
   WHERE s.family_id = p_family;

  RETURN public.r5_fragment_snapshot_internal(p_family) || jsonb_build_object(
    'status', 'CLAIMED', 'outcome', v_outcome,
    'granted_normal', v_count, 'granted_rare', v_rare_count,
    'fragment_id', CASE WHEN v_count > 0 THEN v_frag ELSE NULL END,
    'rare_fragment_id', CASE WHEN v_rare_count > 0 THEN v_rare_frag ELSE NULL END,
    'pity_points', v_pity_after, 'pity_before', v_pity,
    'daily_normal_count', v_daily + v_count, 'daily_rare_count', v_daily_rare + v_rare_count,
    'daily_index', v_daily_index, 'record_day', v_day::text, 'record_kind', v_kind,
    'zero_write', false);
END;
$function$;

COMMIT;
