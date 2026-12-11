-- 月测记录（record_type='monthly-exam'）正式表契约 —— 只读预检
-- AGO-WB-REAL-002 / CONTRACT-LOCK / 2026-12-11
--
-- 用途：在**有只读权限**的环境（CloudBase `normal-goose-d5g4qyzr8bb389a4a` 的只读成员 /
-- 只读 DB 角色 / service_role 只读会话）里，把「仓库内无法证实」的那部分正式契约取值打印出来。
--
-- 本文件 **在本轮从未执行**：本轮没有任何生产只读凭据（详见交付说明）。执行与否由有权限的人决定。
-- 全部语句只读：`BEGIN READ ONLY` + 仅 SELECT / pg_get_* 系统函数；不含 INSERT/UPDATE/DELETE/DDL。
--
-- 为什么需要它（三个仓库内确实答不出的问题）：
--   Q1 正式表 growth_learning_records 上挂着 BEFORE INSERT 触发器 public.r5_guard_record_write()，
--      其真实函数体**不在仓库内**（仓库只有 tests/auto-day-rollover.test.mjs 的测试桩 RETURN NEW）。
--      若它会按 record_type / learning_day 做白名单或非空判断，月测插入会在服务端被拒。
--   Q2 正式表是否存在 record_type 的 CHECK 白名单或 learning_day 的 NOT NULL（隔离 schema 没有，
--      但正式库可能与仓库不同形）。
--   Q3 正式表是否真的只授了列级 INSERT、没有 UPDATE/DELETE（仓库的授权脚本如此，但是否已执行未知）。
--
-- 判读规则（先看结论再看细项）：
--   · 第 1 段 guard 函数体里出现 record_type 白名单且不含 'monthly-exam' → 需要最小服务端变更（白名单加一项）；
--   · guard 函数体里对 NEW.learning_day 做 NOT NULL 假定且未做 IS NULL 分支 → 需要最小服务端变更；
--   · 第 3 段存在 record_type 的 CHECK 约束 → 必须扩约束；
--   · 第 4 段 authenticated 实际没有 (record_id…created_by) 的列级 INSERT → 授权脚本未执行，属部署步骤缺失；
--   · 第 7 段已有 monthly-exam 行数应为 0（本轮未发布），非 0 说明有人手工写入，需先查来源。

BEGIN READ ONLY;

-- ---------------------------------------------------------------- 1. 未知的插入触发器（Q1）
SELECT p.oid::regprocedure::text        AS function,
       p.prosecdef                      AS security_definer,
       pg_get_functiondef(p.oid)        AS body
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('r5_guard_record_write');

-- ---------------------------------------------------------------- 2. 该表上的所有触发器
SELECT t.tgname,
       t.tgenabled,
       pg_get_triggerdef(t.oid) AS definition
  FROM pg_trigger t
 WHERE t.tgrelid = 'public.growth_learning_records'::regclass
   AND NOT t.tgisinternal
 ORDER BY t.tgname;

-- ---------------------------------------------------------------- 3. 约束与列形状（Q2）
SELECT c.conname,
       c.contype,
       pg_get_constraintdef(c.oid) AS definition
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
   AND a.attnum > 0
   AND NOT a.attisdropped
 ORDER BY a.attnum;

-- ---------------------------------------------------------------- 4. 列级权限实际值（Q3）
-- 用 attacl（任何人可读）而不是 information_schema.column_privileges（只看当前角色可见的授权）。
SELECT a.attname,
       x.grantee::regrole::text AS grantee,
       x.privilege_type,
       x.is_grantable
  FROM pg_attribute a
  CROSS JOIN LATERAL aclexplode(a.attacl) AS x
 WHERE a.attrelid = 'public.growth_learning_records'::regclass
   AND a.attnum > 0
   AND NOT a.attisdropped
 ORDER BY a.attname, 2, 3;

-- 表级授权（含 anon / PUBLIC 是否仍有写权限）
SELECT c.relacl
  FROM pg_class c
 WHERE c.oid = 'public.growth_learning_records'::regclass;

-- 直接问「authenticated 这一列能不能插」：应 7 列全 true、UPDATE/DELETE 全 false
SELECT a.attname,
       has_column_privilege('authenticated', 'public.growth_learning_records', a.attname, 'INSERT') AS can_insert,
       has_column_privilege('authenticated', 'public.growth_learning_records', a.attname, 'UPDATE') AS can_update
  FROM pg_attribute a
 WHERE a.attrelid = 'public.growth_learning_records'::regclass
   AND a.attnum > 0
   AND NOT a.attisdropped
 ORDER BY a.attnum;

SELECT has_table_privilege('authenticated', 'public.growth_learning_records', 'DELETE') AS auth_can_delete,
       has_table_privilege('anon',          'public.growth_learning_records', 'INSERT') AS anon_can_insert;

-- ---------------------------------------------------------------- 5. RLS 策略
SELECT policyname, cmd, roles::text, qual, with_check
  FROM pg_policies
 WHERE schemaname = 'public'
   AND tablename = 'growth_learning_records'
 ORDER BY policyname;

-- ---------------------------------------------------------------- 6. 既有 record_type 分布（不读成绩内容）
SELECT record_type,
       count(*)                                        AS rows,
       count(*) FILTER (WHERE learning_day IS NULL)     AS null_learning_day,
       min(created_at)                                 AS first_seen,
       max(created_at)                                 AS last_seen
  FROM public.growth_learning_records
 GROUP BY record_type
 ORDER BY rows DESC;

-- ---------------------------------------------------------------- 7. 月测行是否已存在（发布前应为 0）
SELECT count(*) AS monthly_exam_rows
  FROM public.growth_learning_records
 WHERE record_type = 'monthly-exam';

COMMIT;

-- 执行后请把第 1/3/4/7 段结论回帖到 Issue30；本文件不含任何家庭 id、账号或成绩内容。
