-- ============================================================================
-- 发布三阻塞项 —— 一次性只读预检（合并版）
-- AGO-WB-REAL-002 / M80-PRIORITY-CORRECTION / 2026-12-11（响应 7614017595 第 5 条）
--
-- 本文件把「月测成绩存储 / 跨月补课契约 / 碎片配置共享」三项阻塞合并成**一次**执行，
-- 只读、只 SELECT 与 pg_* 系统函数，不含 INSERT / UPDATE / DELETE / DDL。
-- **本轮（2026-12-11T08:xxZ）从未执行**：本机没有任何生产只读凭据（无 tcb CLI、无 CloudBase 登录态、
-- 仓库内无密钥），详见 docs/m80-release-blockers-20261211.md。
--
-- 执行位置：CloudBase 控制台 → 数据库 → SQL 编辑器（用表属主/迁移账号）。
--   为什么不能给「普通只读成员」：r5_reward_config 的权限是
--   `REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT SELECT TO service_role;` 且 RLS 无策略
--   （db/20261114_fragment_server_authority.sql:96-99）→ 非 service_role 查它只会得到 0 行，
--   不是报错。所以第 C 段必须用属主/service_role 账号执行。
--
-- 执行后请把 A1 / A4 / A6 / B2 / B3 / C1 / C2 这 7 个结果贴回 Issue30（不要贴成绩内容）。
-- 判读规则写在每段上方，先看结论再看细项。
-- ============================================================================

BEGIN READ ONLY;

-- ############################################################################
-- A. 月测成绩存储契约（record_type='monthly-exam'，learning_day 为 NULL）
--
-- 待答问题（仓库内答不出）：
--   A1 正式表上的 BEFORE INSERT 守卫 r5_guard_record_write() 的真实函数体
--      —— 若它按 record_type 白名单或 learning_day 非空做判断，月测插入会在服务端被拒；
--   A2 该表的触发器清单与启用状态；
--   A3 是否存在 record_type 的 CHECK 白名单 / learning_day 的 NOT NULL（正式库可能与隔离 schema 不同形）；
--   A4 authenticated 的列级 INSERT 是否真的只有 7 列、且没有 UPDATE/DELETE；
--   A5 RLS 策略（是否 WITH CHECK 要求 created_by = auth.jwt()->>'sub'）；
--   A6 现有 record_type 分布与 monthly-exam 行数（发布前应为 0）。
-- ############################################################################

-- A1 守卫函数体 ---------------------------------------------------------------
SELECT p.oid::regprocedure::text AS function,
       p.prosecdef              AS security_definer,
       pg_get_functiondef(p.oid) AS body
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('r5_guard_record_write');

-- A2 触发器 -------------------------------------------------------------------
SELECT t.tgname,
       t.tgenabled,
       pg_get_triggerdef(t.oid) AS definition
  FROM pg_trigger t
 WHERE t.tgrelid = 'public.growth_learning_records'::regclass
   AND NOT t.tgisinternal
 ORDER BY t.tgname;

-- A3 约束与列形状 -------------------------------------------------------------
SELECT c.conname, c.contype, pg_get_constraintdef(c.oid) AS definition
  FROM pg_constraint c
 WHERE c.conrelid = 'public.growth_learning_records'::regclass
 ORDER BY c.contype, c.conname;

SELECT a.attname,
       format_type(a.atttypid, a.atttypmod) AS type,
       a.attnotnull,
       pg_get_expr(d.adbin, d.adrelid)      AS default_expr
  FROM pg_attribute a
  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
 WHERE a.attrelid = 'public.growth_learning_records'::regclass
   AND a.attnum > 0 AND NOT a.attisdropped
 ORDER BY a.attnum;

-- A4 列级权限实际值（应：INSERT 7 列 true、UPDATE 全 false、表级 DELETE false）----
SELECT a.attname,
       has_column_privilege('authenticated', 'public.growth_learning_records', a.attname, 'INSERT') AS can_insert,
       has_column_privilege('authenticated', 'public.growth_learning_records', a.attname, 'UPDATE') AS can_update
  FROM pg_attribute a
 WHERE a.attrelid = 'public.growth_learning_records'::regclass
   AND a.attnum > 0 AND NOT a.attisdropped
 ORDER BY a.attnum;

SELECT has_table_privilege('authenticated', 'public.growth_learning_records', 'DELETE') AS auth_can_delete,
       has_table_privilege('anon',          'public.growth_learning_records', 'INSERT') AS anon_can_insert,
       (SELECT relacl::text FROM pg_class WHERE oid = 'public.growth_learning_records'::regclass) AS table_acl;

-- A5 RLS 策略 -----------------------------------------------------------------
SELECT policyname, cmd, roles::text, qual, with_check
  FROM pg_policies
 WHERE schemaname = 'public' AND tablename = 'growth_learning_records'
 ORDER BY policyname;

-- A6 分布（不读成绩内容，只读类型与形状）--------------------------------------
SELECT record_type,
       count(*)                                     AS rows,
       count(*) FILTER (WHERE learning_day IS NULL)  AS null_learning_day,
       count(*) FILTER (WHERE subject IS NOT NULL)   AS with_subject,
       min(created_at) AS first_seen,
       max(created_at) AS last_seen
  FROM public.growth_learning_records
 GROUP BY record_type
 ORDER BY rows DESC;

SELECT count(*) AS monthly_exam_rows
  FROM public.growth_learning_records
 WHERE record_type = 'monthly-exam';

-- ############################################################################
-- B. 跨月补课契约（同一 learning_day 在不同月份是否会撞车）
--
-- 背景：本地把 12 月补课写成作用域键 `2026-12:5`（不覆盖 11 月 `5`），因为本地 subjects 只有 1..30。
-- 正式表只有 `learning_day integer`，**没有 month 列** → 跨月补课能不能落库，取决于
-- record_id 这个 text 主键是否已被用来编码月份，以及守卫函数对这些行的容忍度。
--
-- 待答问题：
--   B1 record_id 是否为唯一主键、是否有额外唯一约束（family_id, learning_day, subject）
--      —— 若有，12 月 day=5 与 11 月 day=5 直接冲突，必须改契约；
--   B2 现有 course-complete 行的 record_id 形状（近 10 条），看月份是否已在 id 里；
--   B3 record_data 里是否带 month 字段、以及 learning_day 取值分布（>30 的值是否存在）。
-- ############################################################################

-- B1 主键/唯一约束 -------------------------------------------------------------
SELECT c.conname, c.contype, pg_get_constraintdef(c.oid) AS definition
  FROM pg_constraint c
 WHERE c.conrelid = 'public.growth_learning_records'::regclass
   AND c.contype IN ('p', 'u')
 ORDER BY c.contype, c.conname;

-- B2 既有 course-complete 行的 id 形状（只看 id 与日号，不看分数）-------------
SELECT record_id, learning_day, subject, created_at
  FROM public.growth_learning_records
 WHERE record_type = 'course-complete'
 ORDER BY created_at DESC
 LIMIT 10;

-- B3 record_data 是否自带月份 + 日号分布 ---------------------------------------
SELECT count(*)                                              AS total,
       count(*) FILTER (WHERE record_data ? 'month')          AS has_month_key,
       min(learning_day)                                      AS min_day,
       max(learning_day)                                      AS max_day,
       count(*) FILTER (WHERE learning_day > 30)              AS day_gt_30,
       count(*) FILTER (WHERE learning_day < 1)               AS day_lt_1
  FROM public.growth_learning_records
 WHERE record_type = 'course-complete';

-- ############################################################################
-- C. 碎片配置共享（家长端与孩子端是否读到同一份配置）
--
-- 待答问题：
--   C1 `r5_reward_config` 的 `*` 行是否真的存在、status 是什么
--      —— status 默认 'pending-parent-confirmation'，而 r5_fragment_claim 只在 status='active' 时记账
--      （db/20261114_fragment_server_authority.sql:64 注释 + 函数体 `IS DISTINCT FROM 'active'`）；
--   C2 目标家庭是否已有 r5_racing_saves 行（缺行时 claim 直接 SAVE_NOT_INITIALIZED）；
--   C3 最近的 drop 记录（判断「claim 到底有没有被调用过」，而不是只看掉了几片）。
-- ############################################################################

-- C1 全局配置行（service_role/属主才能看到内容）--------------------------------
SELECT family_id, status, drop_percent, daily_cap, rare_daily_cap, pity_target,
       eligible_record_types, rare_record_types, updated_at
  FROM public.r5_reward_config
 ORDER BY (family_id = '*') DESC, family_id
 LIMIT 20;

-- C2 存档行是否存在（不读存档内容）--------------------------------------------
SELECT count(*) AS saves_rows,
       count(*) FILTER (WHERE baseline_confirmed) AS baseline_confirmed_rows
  FROM public.r5_racing_saves;

-- C3 最近的碎片掉落（只计数与时间，不读家庭 id）--------------------------------
SELECT count(*) AS drops_total,
       max(created_at) AS last_drop_at
  FROM public.r5_fragment_drops;

SELECT count(*) AS events_total,
       max(applied_at) AS last_event_at
  FROM public.r5_racing_events;

COMMIT;

-- ============================================================================
-- 结果怎么用（对应交付清单里的「发布必需 / 独立功能」分层）
--   · A1 出现 record_type 白名单且不含 'monthly-exam' → 发布必需：白名单加一项（一行 SQL，需授权）；
--   · A1 对 NEW.learning_day 做非空假定且无 IS NULL 分支 → 发布必需：加 IS NULL 分支；
--   · A3 存在 record_type CHECK → 发布必需：扩约束；
--   · A4 列级 INSERT 不全 → 授权脚本没执行（部署步骤缺失），不是代码问题；
--   · B1 存在 (family_id, learning_day, subject) 唯一约束 → 跨月补课必须走新契约（独立功能，可后置）；
--   · C1 `*` 行 status != 'active' → 碎片链路是**独立功能**，不阻塞月测发布；
--   · C2 saves_rows = 0 → 碎片是独立功能缺失，同样不阻塞月测发布。
-- ============================================================================
