# 月测 / 跨月补测 / 碎片 —— 生产只读核查结论（2026-12-11）

- 授权：老板会话指令（本轮在场完成设备码授权）＋ SUPERVISOR `7614318192`
- 执行窗口：`2026-12-11T08:16:35Z` → `2026-12-11T08:26:07Z`（北京 16:16 → 16:26）
- 环境：`normal-goose-d5g4qyzr8bb389a4a`（alias normal-goose / ap-shanghai）
- 工具：`mcp__cloudbase__auth`、`mcp__cloudbase__queryPgDatabase`（全部单条 SELECT）
- 写入：**零**。无 INSERT / UPDATE / DELETE / DDL；未合并、未部署、未扩权、未改调度
- Issue30：领取回执 `7614534400`，结论贴 `7614568261`

## 0. 一句话结论

| 问题 | 结论 |
|---|---|
| 月测成绩能否落库 | **能，且不需要任何服务端变更**（表/触发器/授权/RLS 四项全部就绪） |
| 为什么生产 0 行 monthly-exam | 链路未上线，不是被服务端拒绝 |
| 跨月补测能否同步 | **不能**，两处真缺陷：客户端把跨月键丢掉 + `record_id` 不含月份会撞主键 |
| 碎片为什么停了 | 规则只认 `course-complete`，而该家庭 `course-complete` 自 11-20 起停止写入 |

## 1. 登录与通道（独立证据）

| 项 | 实测 |
|---|---|
| `start_auth(device, site=domestic, envId=…)` | 08:16:56Z 发起，设备码 `ZP5D-8GNU`（600s） |
| `auth status` | 08:22:59Z → `READY`、`credential_scope=account`、`credential_source=global` |
| 环境绑定 | `env_status=READY`、`env_setup_status=AUTO_BOUND`、候选 1 个 |
| PG 上下文 | `instanceId=cloudbase-pg`、`defaultSchema=public`、`role=cloudbase_postgres` |

轮询 5 次（08:17:40 / 08:18:44 / 08:19:51 / 08:21:25 / 08:22:59Z），`start_auth` 仅 1 次。
未新建 Token、未申请授权、未付费、未安装软件、未改安全配置。

## 2. 执行口径（两个必须记住的坑）

1. **只读校验器只看关键字不看上下文**：`has_column_privilege('authenticated', …, 'INSERT')` 会被判为写操作并返回
   `READ_ONLY_SQL_REQUIRED`。不能用 `managePgDatabase(confirm=true)` 绕过（那是写通道），
   等价改成 `information_schema.column_privileges`。
2. **owner 绕过 RLS**：`current_user = cloudbase_postgres_postgres_130fh140` = 表 owner，
   `relrowsecurity=true` 但 `relforcerowsecurity=false`。
   因此本轮计数是**全量真值**，不存在「被 RLS 过滤成 0 行」的误判空间；
   C 段仍按口径只查 `'*'` 全局配置 + 目标家庭，不用全库计数推断本家庭 claim。

## 3. 目标家庭形状（`little-growth-family-001`，760 行）

| record_type | 行数 | `learning_day` 空 | 末次写入 |
|---|---|---|---|
| answer | 485 | 0 | 2026-12-10 18:03 |
| weekly-assessment-answer | 216 | 216 | 2026-12-06 20:27 |
| course-attempt | 36 | 0 | 2026-12-10 18:03 |
| course-complete | 11 | 0 | **2026-11-20 21:18** |
| weekly-assessment | 9 | 9 | 2026-12-06 20:27 |
| sync-test | 3 | 3 | 2026-11-09 11:55 |
| **monthly-exam** | **0** | — | — |

## 4. 月测：契约已就绪（7 条证据）

1. `r5_guard_record_write()` 函数体逐字核对：**无 `record_type` 白名单**。
2. 守卫只在 `NEW.learning_day IS NOT NULL` 时比日号/进度 → 月测行（NULL 日）不被 `R5_RECORD_DAY_MISMATCH` 拒。
3. `r5_record_anchor_date` 通用实现：非 `answer` 取 `record_data->>'completed_at'`，缺失返回 NULL，且有 `EXCEPTION → NULL`。
   月测行 `record_data` 只有 `savedAt` → anchor=NULL → 日期校验与「同科同日去重」整体跳过。
   **这解释了为什么同日二次交卷不会被静默吞掉**（若 anchor 非空则同科同日会被 `RETURN NULL`）。
4. 表形状：`learning_day integer` 可空、`record_type text`、`record_data jsonb NOT NULL DEFAULT '{}'`；
   约束只有 `PK(record_id)` 与 `FK(family_id→growth_families)`，**无 CHECK、无 (family,day,subject) 唯一键**。
5. 授权：`authenticated` 恰 7 列 INSERT（record_id / family_id / record_type / subject / learning_day / record_data / created_by），
   **无 UPDATE / DELETE**，`anon` 零权限 → 与代码 `CREATED_BY_REQUIRED` 前置判断一致。
6. RLS：`growth_learning_member_insert` 的 WITH CHECK =
   `family_id IS NOT NULL AND growth_is_family_member(family_id) AND created_by = auth.jwt()->>'sub' AND sub IS NOT NULL`。
7. 旁证：同形的「同日型」记录 `weekly-assessment`（9 行，`learning_day` 全 NULL）长期落库成功。

**0 行 `monthly-exam` 的真实原因**：客户端行 id 为
`v6-monthly-<家庭>-<月>-<科>-<答对>of<总题>`（月与分数都在 id 里，每科每月 ≤ total+1 行，有界），
只经 `pickMonthlyTransport`；生产传输需显式 `prodEnabled + uploadAllowed`，页面尚未上线 → 天然 0 行。

## 5. 跨月补测：两处真缺陷（不降级，按 P0 待修）

1. **客户端写库前就丢弃**
   `v6/family-auto-sync.js:72`：
   `Object.keys(subjs).forEach(day => { const n = Number(day); if (!Number.isInteger(n) || n<1 || n>30) return; … })`
   实跑：`Number('2026-12:5') = NaN`、`Number('2026-12-05') = NaN`。
   → 跨月作用域键与 ISO 键**在写库前被 return 掉**，12 月补课完成标记永不上传。
2. **即便上传也撞主键**
   `course-complete` 的 `record_id = v6-<deviceId>-course-<day>-<科目码>`，**不含月份**。
   生产已有 `v6-c042151a05e177f3-course-5-sc`（11 月第 5 天）→ 12 月第 5 天生成同一 id → 23505；
   而 `push()` 把 23505 当「已上传，幂等跳过」→ **12 月补课被当成 11 月重复静默跳过**。
3. 补测独立成绩（`kind='makeup-attempt'`）只走 `createCloudTransport`（隔离网关），
   未配 base 时 fail-closed 仅存本机 → 目前**没有生产落库路径**。

**最小修复方向（待授权后做候选分支）**：
`record_id` 与读回逻辑加月份作用域（或改用 `v6-makeup-<家庭>-<月>-<日>-<科>`），
同步器接受非纯数字日键，并同步扩 `r5-bridge.js` / `r5/reward-hook.mjs` 的 `RECORD` 正则（否则碎片桥会丢行）。

## 6. 碎片：配置齐全，但自 11-20 起零掉落

| 检查 | 实测 |
|---|---|
| 全局配置 `'*'` | `status=active`、`drop_percent=60`、`daily_cap=2`、`rare_daily_cap=1`、`pity_target=5`、`common_fragment_id=frag_common`、`rare_fragment_id=frag_scholar` |
| 家庭级覆盖 | 无（仅 `'*'`） |
| 存档 | `r5_racing_saves` 1 行，`baseline_confirmed=false` |
| 设备 scope | `r5_device` 7 台 / 6 台未撤销，`last_seen` 2026-12-11 08:56 → `r5_fragment_scope_ok` 可过 |
| 掉落/事件 | 6 次 drop、3 次 event，**末次均 2026-11-20 21:18** |

**修正一个旧假设**：`baseline_confirmed` **不是** claim 前提。
`r5_fragment_claim` 只 `SELECT revision … IF NOT FOUND → SAVE_NOT_INITIALIZED`，有行即可。

**真实停摆原因**：配置 `eligible_record_types = {course-complete}`，而该家庭 `course-complete`
末次写入 2026-11-20 21:18，此后学习只写 `course-attempt`（36 行，到 12-10）。
→ **孩子在学，但碎片从 11-20 起不再掉落**。

**另一条硬规则**：claim 里 `IF v_day <> v_today THEN NOT_TODAY` ——
记录 `created_at`（Asia/Shanghai）必须是当天才可领取；离线完成、次日补同步 = 永久领不到。

这两条是「规则与真实数据流不匹配」，不是配置缺失。可选修法（**需裁决，本轮未改**）：
① `eligible_record_types` 扩到含 `course-attempt`；② 修 `course-complete` 停写；
③ 放宽 `NOT_TODAY` 为「同一天或补课窗口内」。

## 7. 未做 / 待裁决

- 未改任何生产数据（配置行也未改）。
- 跨月补测修复需授权后建候选分支（含正则耦合点）。
- 碎片规则三选一需主管/老板裁决。
- 真机 Safari/PWA 三设备同步仍为空（本机无浏览器，未安装）。
