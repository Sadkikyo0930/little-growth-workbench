-- ============================================================================
-- AGO-WB-REAL-002 — 月测/跨月补测/碎片 只读预检（逐条执行版 v2）
-- 2026-12-11  口径来源：SUPERVISOR 7614318192
--
-- 与 v1 的差异（v1 见 20261211_release_blockers_readonly.sql）：
--   1) 去掉 BEGIN/COMMIT，全部拆成单条语句 —— 适配 ExecutePGSql 逐条执行；
--   2) A4 不再用 has_column_privilege(...,'INSERT'/'UPDATE')：只读校验器会把字符串字面量
--      里的 INSERT/UPDATE 当成写操作并拒绝（实测 READ_ONLY_SQL_REQUIRED）。
--      改用 information_schema.column_privileges 等价表达；
--   3) C 段限定「全局配置 '*' + 目标家庭」，不用全库 count 判断目标家庭 claim；
--   4) 补 r5_fragment_claim / r5_fragment_scope_ok / r5_record_anchor_date 的函数体，
--      这几支决定「为什么可以/不可以落库」，比表结构更关键。
--
-- 目标家庭：little-growth-family-001（760 行，其余 family_id 均为自测夹具）
-- 执行角色：cloudbase_postgres_postgres_130fh140（表 owner，relforcerowsecurity=false
--          → owner 绕过 RLS，故计数是全量真值，不是「RLS 过滤后的 0 行」）。
--
-- 本轮（2026-12-11T08:16Z–08:26Z）已全部执行完毕，结果见
-- docs/m80-readonly-verify-20261211.md 与 Issue30 comment 7614568261。
-- 全部为 SELECT / pg_* 只读，不含任何写操作。
-- ============================================================================


-- ── A. 月测行能否落库 ──────────────────────────────────────────────────────

-- A1 守卫函数体：查 record_type 白名单 / learning_day 非空假定
SELECT p.oid::regprocedure::text AS function, p.prosecdef AS security_definer,
       pg_get_functiondef(p.oid) AS body
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname = 'r5_guard_record_write';

-- A1b 锚点函数：决定 monthly-exam（无 completed_at）会不会被日期校验拦住
SELECT p.oid::regprocedure::text AS function, pg_get_functiondef(p.oid) AS body
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('r5_record_anchor_date', 'r5_late_day_evidence');

-- A2 触发器清单（BEFORE INSERT 上有两支：守卫 + attempt 去重）
SELECT t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) AS definition
  FROM pg_trigger t
 WHERE t.tgrelid = 'public.growth_learning_records'::regclass
   AND NOT t.tgisinternal
 ORDER BY t.tgname;

-- A3 attempt 去重函数体：确认它只处理 answer / course-attempt
SELECT p.oid::regprocedure::text AS function, pg_get_functiondef(p.oid) AS body
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname = 'r5_dedupe_by_attempt';

-- A4 约束：应只有 PK(record_id) 与 FK(family_id)，无 record_type CHECK
SELECT c.conname, c.contype, pg_get_constraintdef(c.oid) AS definition
  FROM pg_constraint c
 WHERE c.conrelid = 'public.growth_learning_records'::regclass
 ORDER BY c.contype, c.conname;

-- A5 列形状：learning_day 必须可空
SELECT a.attname, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull,
       pg_get_expr(d.adbin, d.adrelid) AS default_expr
  FROM pg_attribute a
  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
 WHERE a.attrelid = 'public.growth_learning_records'::regclass
   AND a.attnum > 0 AND NOT a.attisdropped
 ORDER BY a.attnum;

-- A6 列级授权（v2 写法）：authenticated 应恰好 7 列可写，且无 UPDATE/DELETE
SELECT grantee, privilege_type, column_name
  FROM information_schema.column_privileges
 WHERE table_schema = 'public' AND table_name = 'growth_learning_records'
 ORDER BY grantee, privilege_type, column_name;

-- A7 RLS 策略：WITH CHECK 应要求 created_by = auth.jwt()->>'sub'
SELECT policyname, cmd, roles::text AS roles, qual, with_check
  FROM pg_policies
 WHERE schemaname = 'public' AND tablename = 'growth_learning_records'
 ORDER BY policyname;

-- A8 目标家庭形状分布：monthly-exam 行数应为 0（链路未上线，非被拒）
SELECT record_type, count(*) AS rows,
       count(*) FILTER (WHERE learning_day IS NULL) AS null_day,
       min(created_at) AS first_seen, max(created_at) AS last_seen
  FROM public.growth_learning_records
 WHERE family_id = 'little-growth-family-001'
 GROUP BY record_type
 ORDER BY rows DESC;

-- A9 owner 是否绕过 RLS（决定「0 行」的判读方式）
SELECT current_user AS session_role, relrowsecurity AS rls_enabled,
       relforcerowsecurity AS rls_forced, pg_get_userbyid(relowner) AS table_owner
  FROM pg_class
 WHERE oid = 'public.growth_learning_records'::regclass;


-- ── B. 跨月补测契约 ────────────────────────────────────────────────────────

-- B1 主键/唯一约束：若存在 (family,learning_day,subject) 唯一键，跨月同日必冲突
SELECT c.conname, c.contype, pg_get_constraintdef(c.oid) AS definition
  FROM pg_constraint c
 WHERE c.conrelid = 'public.growth_learning_records'::regclass
   AND c.contype IN ('p', 'u')
 ORDER BY c.contype, c.conname;

-- B2 既有 course-complete 的 record_id 形状（看是否含月份）
SELECT record_id, learning_day, subject, created_at
  FROM public.growth_learning_records
 WHERE record_type = 'course-complete'
   AND family_id = 'little-growth-family-001'
 ORDER BY created_at DESC
 LIMIT 20;

-- B3 record_data 是否自带 month + 日号范围
SELECT count(*) AS total,
       count(*) FILTER (WHERE record_data ? 'month') AS has_month_key,
       min(learning_day) AS min_day, max(learning_day) AS max_day,
       count(*) FILTER (WHERE learning_day > 30) AS day_gt_30
  FROM public.growth_learning_records
 WHERE record_type = 'course-complete'
   AND family_id = 'little-growth-family-001';


-- ── C. 碎片链路（限定全局配置 + 目标家庭）─────────────────────────────────

-- C1 全局配置 + 该家庭是否有覆盖（应只有 '*'）
SELECT family_id, status, drop_percent, daily_cap, rare_daily_cap, pity_target,
       common_fragment_id, rare_fragment_id, eligible_record_types, rare_record_types,
       updated_at
  FROM public.r5_reward_config
 WHERE family_id IN ('*', 'little-growth-family-001')
 ORDER BY family_id;

-- C2 目标家庭存档（baseline_confirmed 不是 claim 前提，仅记录真相）
SELECT count(*) AS saves_rows,
       count(*) FILTER (WHERE baseline_confirmed) AS baseline_rows,
       max(updated_at) AS last_save_update
  FROM public.r5_racing_saves
 WHERE family_id = 'little-growth-family-001';

-- C3 目标家庭掉落/事件（不得用全库计数推断本家庭 claim）
SELECT (SELECT count(*) FROM public.r5_fragment_drops
         WHERE family_id = 'little-growth-family-001') AS drops_total,
       (SELECT max(created_at) FROM public.r5_fragment_drops
         WHERE family_id = 'little-growth-family-001') AS last_drop_at,
       (SELECT count(*) FROM public.r5_racing_events
         WHERE family_id = 'little-growth-family-001') AS events_total,
       (SELECT max(applied_at) FROM public.r5_racing_events
         WHERE family_id = 'little-growth-family-001') AS last_event_at;

-- C4 设备 scope：scope_ok 对非 privileged 需 r5_device 有效行
SELECT count(*) AS device_rows,
       count(*) FILTER (WHERE revoked_at IS NULL) AS active_rows,
       max(last_seen) AS last_seen
  FROM public.r5_device
 WHERE family_id = 'little-growth-family-001';

-- C5 claim 函数体：注意 `v_day <> v_today → NOT_TODAY` 与 kind 白名单
SELECT p.oid::regprocedure::text AS function, pg_get_functiondef(p.oid) AS body
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('r5_fragment_claim', 'r5_fragment_scope_ok');


-- ============================================================================
-- 判读要点（本轮实测结论，详见 docs/m80-readonly-verify-20261211.md）
--   · A1 无 record_type 白名单 + 对 learning_day 有 IS NOT NULL 保护 → 月测行可落库；
--   · A1b 非 answer 类型取 completed_at，缺失即 NULL → 月测行跳过全部日期校验；
--   · A8 monthly-exam = 0 行 = 链路未上线（客户端行 id 含月与分数、走 pickMonthlyTransport），
--     不是被服务端拒绝；
--   · B2 record_id 形如 v6-<device>-course-<day>-<code>，**不含月份** → 12 月第 5 天与
--     11 月第 5 天同 id，23505 被 push() 当幂等跳过 = 静默丢失；
--   · C1 eligible_record_types={course-complete}，而该家庭 course-complete 末次 11-20，
--     此后只写 course-attempt → 碎片自 11-20 起零掉落（规则与数据流不匹配）。
-- ============================================================================
