-- AGO-WB-REAL-002 / SUPERVISOR REVIEW-M 7513762717 —— V6 碎片「固定 3 片」正式根因【最小只读】核对
-- 用途：由持正式只读凭据的主管/运维在**只读事务**内执行，导出下述字段即可定位根因。
-- 边界：纯 SELECT；无 INSERT/UPDATE/DELETE/DDL/GRANT；不写生产；不含任何 Token。
-- 输出保留在运维本机，不上传公开 PR、不回帖原始数据。
-- 与 20261114_fragment_server_authority.sql:66-93 / :282-285 对应。
BEGIN READ ONLY;

-- 1) 奖励配置的**实际生效行**：全局 '*' 与该家庭的覆盖行。
--    关键判定：r5_fragment_claim 只在 status = 'active' 时发放；迁移里 '*' 行默认
--    'pending-parent-confirmation' → 若两行都不是 'active'，领取必然返回 REWARD_NOT_ACTIVE。
SELECT family_id, drop_percent, daily_cap, rare_daily_cap, pity_target,
       eligible_record_types, rare_record_types, status, updated_at
  FROM public.r5_reward_config
 WHERE family_id IN ('*', 'little-growth-family-001')
 ORDER BY family_id;

-- 2) 碎片余额与保底计数（按家庭/设备）：判断「3 片」是余额停滞还是从未入账。
SELECT family_id, device_id, fragment_id, qty, updated_at
  FROM public.r5_fragment_state
 WHERE family_id = 'little-growth-family-001'
 ORDER BY device_id, fragment_id;

-- 3) 已入账掉落（去重键 record_id）：最后一条时间 vs 最近学习完成时间，直接看出「多久没新片」。
SELECT family_id, record_id, fragment_id, outcome, created_at
  FROM public.r5_fragment_drops
 WHERE family_id = 'little-growth-family-001'
 ORDER BY created_at DESC
 LIMIT 20;

-- 4) 近 14 天「可触发奖励」的真实完成记录：是否有 record_id 可供领取（领取要求 record_day = 今天）。
SELECT record_id, subject, (created_at AT TIME ZONE 'Asia/Shanghai')::date AS sh_day,
       created_at
  FROM public.growth_learning_records
 WHERE family_id = 'little-growth-family-001'
   AND created_at >= now() - interval '14 days'
 ORDER BY created_at DESC
 LIMIT 50;

-- 5) 领取函数的现行定义摘要（只看是否仍读表配置、是否仍要求 active；不导出函数体全量）。
SELECT p.oid::regprocedure::text AS signature,
       pg_get_userbyid(p.proowner) AS owner,
       p.prosecdef AS security_definer,
       (pg_get_functiondef(p.oid) ILIKE '%r5_reward_config%') AS reads_config_table,
       (pg_get_functiondef(p.oid) ILIKE '%REWARD_NOT_ACTIVE%') AS has_active_gate
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.proname IN ('r5_fragment_claim', 'r5_fragment_member_claim', 'r5_child_complete_course')
 ORDER BY signature;

COMMIT;

-- 判读口径（不擅自改规则、不补发）：
--   A. 第 1 段 status 全部 <> 'active'           → 根因＝奖励未激活（REWARD_NOT_ACTIVE，零写入），与「固定 3 片」一致；
--   B. status = 'active' 但第 3 段最近一条早于第 4 段最近完成 → 根因在「完成态派生/入队/领取触发」链路，
--      下一步只读核对 r5_child_complete_course 是否对当日课次返回 completed + record_id；
--   C. 第 3 段有当日掉落但余额不变 → 根因在余额读取（设备/家庭成员快照口径不一致），
--      再核对 r5_fragment_member_snapshot() 与 r5_fragment_snapshot() 的 device 口径。
-- 任一段无法执行（无只读凭据）→ 结论标 null，不推测为已修复。
