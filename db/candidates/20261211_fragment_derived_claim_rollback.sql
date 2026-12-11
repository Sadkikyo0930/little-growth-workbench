-- ============================================================================
-- 20261211_fragment_derived_claim_rollback.sql —— 回滚 `20261211_fragment_derived_claim.sql`
--
-- 内容 = 仓库原文 `db/20261114_fragment_scope_guard.sql` 里的 `r5_fragment_claim` 函数**逐字节还原** + DROP 新增判定函数。
-- 不触碰任何表、任何数据、任何配置行；DROP 之后领取行为与打补丁前完全一致。
-- 生成方式：`tools/gen-fragment-derived-claim.mjs`（与原补丁同一次生成，禁止手改）。
-- ============================================================================

BEGIN;

-- 1) 先还原函数（去掉对 r5_record_reward_eligible 的依赖）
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
  IF v_kind = 'course-complete' THEN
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
  IF NOT (v_kind = ANY (v_cfg.eligible_record_types)) THEN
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

-- 2) 再删判定函数（顺序不可颠倒：先还原再删，避免中间态出现「函数找不到」）
DROP FUNCTION IF EXISTS public.r5_record_reward_eligible(text, text, text, public.r5_reward_config);

COMMIT;
