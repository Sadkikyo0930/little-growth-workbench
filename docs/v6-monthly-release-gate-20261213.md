# 月测发布闸门 · 生产只读核查与最小上线清单（2026-12-13）

- **授权/指令**：`7668852345`（SUPERVISOR-MONTHLY-RELEASE-GATE-20261213，2026-12-13T08:19:50Z）
- **领取回执**：`7669493461`（唯一一次，2026-12-13T09:07Z）
- **基线候选**：`c3164fac`（分支 `work/ago-real002-20261213-monthly-min`，发布集 30 个 v6 文件 + 5 份 SQL）
- **本轮性质**：只读核查 + 清单裁定。**未写任何生产数据、未执行 DDL/DML、未合并、未部署、未改开关、未申请新权限。**
- **只读通道**：CloudBase MCP（本机 npx 缓存 `@cloudbase/cloudbase-mcp`，stdio JSON-RPC）→ `auth(action=status)` = READY（account 级、device 模式、ap-shanghai、env `normal-goose-d5g4qyzr8bb389a4a`）；`queryPgDatabase(action=sql)`，该工具**只接受只读 SQL**，DDL/DML 由工具侧直接拒绝。
- **证据文件**：`evidence/MONTHLY-RELEASE-GATE-20261213.json`（仅结构、定义长度与聚合计数，无凭据、无家庭/孩子标识、无逐行数据）

---

## 0. 裁定（一句话）

**当前候选不可直接上线。** 数据库侧已证明兼容（对象全缺 → 首次创建；`monthly-exam` + `learning_day NULL` 放行；RPC 权限模型成立），
但有 **2 处代码/开关层面的硬阻塞** 会让功能在真机上「看起来开启了、实际不工作」甚至**丢成绩**，必须先解决；
另有 1 项回滚口径必须在授权时一并明确（上线后禁止 DROP）。

---

## 1. 生产只读预检（现跑，非引用历史）

来源：`db/candidates/20261213_r5_monthly_preflight_ro.sql` A 段（等价 SELECT 实跑）。

| 对象 | 生产是否存在 |
|---|---|
| `public.r5_exam_papers`（表） | **false** |
| `public.r5_course_month_plan`（表） | **false** |
| `r5_exam_papers_validate()` | **false** |
| `r5_exam_paper_key(text,text)` | **false** |
| `r5_course_day_covered_basis(text,text,text,int)` | **false** |
| `r5_course_day_covered(text,text,text,int)` | **false** |
| `r5_month_course_qualification(text,text,text)` | **false** |
| `r5_child_record_assessment(...)` | **false** |
| `r5_child_assessment_best(...)` | **false** |
| 触发器 `r5_exam_papers_validate_tg` | **false** |
| 范围外：`r5_day_papers` / `r5_makeup_grants` / `r5_makeup_qualified` | 全 **false**（撤出范围的对象确实不存在，本批次可证明「一行不动」） |

**结论**：这是**首次创建**，不是替换既有实现。跨 schema 复核（`pg_class` / `pg_proc` 全 schema 扫描）也只在 `public` 与 `r5iso` 找到 `growth_learning_records`、`r5_assert_member`，无上述任一月测对象 → 不存在「另一套生产同义对象」。
既有月测成绩行：`record_id LIKE 'v6-assess-monthly-%' OR record_type='monthly-exam'` = **0 行**（上线后无历史口径冲突）。

---

## 2. `growth_learning_records` 实际形状

- 列：`record_id`(text, NOT NULL, PK)、`family_id`(text, NOT NULL, FK→growth_families)、`record_type`(text, NOT NULL)、
  `subject`(text, **NULL 允许**)、`learning_day`(integer, **NULL 允许**)、`record_data`(jsonb, NOT NULL, 默认 `{}`)、
  `created_by`(text, NULL)、`created_at`/`updated_at`(timestamptz, NOT NULL, 默认 now())。
- 约束：**只有主键 + 外键**，`record_type` / `learning_day` 上**没有 CHECK**。
- 索引：`growth_learning_records_pkey`、`growth_learning_family_idx`、`growth_learning_attempt_idx`（部分索引，`record_data->>'attempt_id'`）。
- 触发器（各 1 条，`tgenabled='O'`）：
  - `r5_dedupe_by_attempt` → `r5_dedupe_by_attempt()`（SECURITY DEFINER）
  - `r5_record_write_guard` → **`r5_guard_record_write()`**（注意：触发器名与函数名不同名，此前措辞需更正）
- 事实更正：本轮实测每个触发器只有 **1 条**同名实例（历史记录里「各 2 条同名触发器」在当前生产不成立，仅记录，未改）。

### `r5_guard_record_write()` 对月测插入的判定链

1. `UPDATE`：`answer` / `course-attempt` / `course-complete` 一律 `R5_RECORD_IMMUTABLE`；身份字段（record_id/family_id/record_type/subject/learning_day）与 `answer.correct`、`completed_at` 不可改。
2. `anchor := r5_record_anchor_date(record_type, record_data)`；`p_type='answer'` 取 `{answer,date}`，**其余类型取 `record_data->>'completed_at'`**，非法/缺失 → `NULL`。
3. `anchor IS NULL` → **整段日归属校验全部跳过**（`prog_day` 比较、当天计划日比较、`r5_late_day_evidence`）。
4. `record_type='course-attempt'` 去重 → 月测不走。
5. `subject IS NOT NULL AND anchor IS NOT NULL` 时才做科目级去重 → 月测不走。
6. 最后 `RETURN NEW`（无「未知类型拒绝」分支）。

**因此 `monthly-exam` 的放行条件是：明细里不得出现 `completed_at`。**

### 月测写入与校验对照

RPC 写入（`db/candidates/20261213_r5_monthly_assessment_rpc.sql`）：

```sql
INSERT INTO public.growth_learning_records
  (record_id, family_id, record_type, subject, learning_day, record_data, created_by, created_at)
VALUES (v_record_id, p_family, 'monthly-exam', p_subject, NULL, v_detail, v_uid, now())
ON CONFLICT (record_id) DO NOTHING;
```

`v_detail` 的键：`version/source/kind/month/paper_kind/paper/subject/correct/total/score/ratio/gate/passed/familyId/member_role/source_month/source_day/grant_id/paper_digest/recorded_at/note`
→ **全仓 grep `completed_at` 在该 SQL 中 0 命中** ⇒ `anchor = NULL` ⇒ 守卫放行。

**判定：`monthly-exam` + `learning_day NULL` 在生产放行 —— PASS。**
旁证：生产已有 `weekly-assessment`(9 行) 与 `weekly-assessment-answer`(216 行) 全部 `learning_day IS NULL`，说明「评估类行不占课次」是本库既有惯例，不是新特例。

**风险提示（不阻塞，但必须在回滚时记住）**：若将来给月测明细补 `completed_at` 且日期=当天，守卫会走「当天计划日」分支，`learning_day IS NULL` 与 `plan_day` 不相等 → `r5_late_day_evidence` 返回 `MISSING_INPUT` → **`R5_RECORD_DAY_MISMATCH` 拒绝写入**。即：明细键集是兼容性的一部分，不是纯展示字段。

---

## 3. 真实成员/设备权限与 RPC 兼容

- `r5_assert_member(p_family_id text, p_parent boolean DEFAULT false)`，SECURITY DEFINER，`search_path=pg_catalog, public`，
  ACL：`authenticated=X`、`service_role=X`（**无 anon**）。
  - 分支 (a)：`growth_family_members` 中 `member_role IN ('owner','parent','grandparent')`；`p_parent=true` 时只认 owner/parent。
  - 分支 (b)：`r5_device` 中 `device_uid=uid AND family_id=p_family_id AND revoked_at IS NULL` → 仅 `p_parent=false` 可用（孩子设备只能做孩子操作），并刷新 `last_seen`。
  - 都不命中 → `R5_MEMBER_DENIED`(42501)；未登录 → `R5_AUTH_REQUIRED`(28000)。
- 表现状（聚合，无标识）：家庭 10、成员 17（owner/parent 14）、设备 35（未撤销 33）。
- 表 ACL：`growth_learning_records` = `authenticated=r`（**只读**）+ RLS；`growth_family_members` = `authenticated=r` + RLS；`r5_device` = **无 authenticated 授权**（仅 service_role/owner）+ RLS。
  - 这不影响 `r5_assert_member`（SECURITY DEFINER 以 owner 身份读 `r5_device`）。
  - **但直接影响客户端直写**：`growth_learning_records` 上存在 `growth_learning_member_insert`（authenticated, INSERT, WITH CHECK），可是**表级 GRANT 只给了 SELECT** → 任何 authenticated 直写必然 `42501 permission denied`。RLS 策略不会补授权。
- 新表不会被默认权限放开：`pg_default_acl` 显示 public 下新表默认给 `authenticated=arwdDxtm`，但注册表迁移已显式
  `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` + `REVOKE ALL ... FROM anon, authenticated` + `GRANT SELECT ... TO service_role`（两表均是）。
  ⇒ 答案键表不会因默认权限被客户端写入。
- `pg_class.relforcerowsecurity=false`（REPLICA/owner 不受 RLS 限制，历史值一致）。

**判定：RPC 侧权限模型成立（authenticated EXECUTE + SECURITY DEFINER 写行）；客户端直写模型不成立（缺 INSERT 授权）。**

---

## 4. 三个开关：位置、生效链、发布顺序

三个开关**都不在仓库里赋值**（全仓只有「读」没有「写」），必须由发布时的页面注入提供：

| 开关 | 读取位置 | 作用 |
|---|---|---|
| `__V6_ASSESSMENT_RPC_ENABLED__` | `v6/r5/assessment-page-rpc.mjs#prodBase` | 生产轨闸门 1/2，缺 → `prodBase=null` |
| `__V6_MONTHLY_PROD_SYNC__` | `assessment-page-rpc.mjs#prodBase`；`monthly-assessment.html:112`；`monthly-assessment-hub.html:73` | 生产轨闸门 2/2；**同时**决定 hub 是否建生产 transport，以及 core 的月测上传 |
| `__V6_ASSESSMENT_RPC__` | `monthly-assessment.html:51`、`english-monthly-assessment.html:97`、`hub:92`、`v6-monthly-hub-entry.mjs:79` | 页面是否**接管交卷**（改用 RPC 判分）；hub 是否先读云端 best |

生效链：`页面 RPC 闸门` → `assessment-page-rpc.submitPicks` → `resolveEndpoint`（隔离轨优先；否则 `prodBase` 需**两闸门同时 true** 且 host 匹配 `*.api.tcloudbasegateway.com`）→ `resolveAuth` → `rdb.rpc('r5_child_record_assessment', ...)` → 服务端判分 → 回写。

**顺序结论（必须同批，且页面闸门最后生效）：**

1. 数据库对象先到位（3 份迁移），否则 RPC 必然 `PLAN_MISSING`/`UNDEFINED_FUNCTION`。
2. 两个传输闸门（`__V6_ASSESSMENT_RPC_ENABLED__` + `__V6_MONTHLY_PROD_SYNC__`）可先开：只开它们时页面尚未接管，交卷仍走本地，**无副作用**（但见 §5-B 的 hub 例外）。
3. `__V6_ASSESSMENT_RPC__` **最后开**，且必须与上两个在**同一次页面发布**里一起注入。

**只开 `__V6_ASSESSMENT_RPC__` 的后果（已实测代码路径）**：`monthly-assessment.html:51` 是「接管并 `return`」——先置 `done=true`、禁用交卷按钮、`return`，**不再执行本地 `C.submitAndSync`**；此时 `resolveEndpoint` 为 null → `submitPicks` 返回 `RPC_DISABLED`（文案「成绩只留本机」）→ `renderResult` 走 `!r.ok` 分支显示「成绩未保存」。
⇒ **成绩既没上云、也没落本机，而提示语说「只留本机」。这是半开态才会出现的真实缺陷（丢分 + 文案不实）。**

---

## 5. 两处硬阻塞（真机上线前必须解决）

### A. 生产页面没有注入任何真实会话 → 一定 `NO_AUTH`

- `submitPicks(...)` 在 `v6/monthly-assessment.html:51` / `english-monthly-assessment.html:97` 调用时**不传 `auth`**。
- `resolveAuth`（`assessment-page-rpc.mjs`）只认三种来源：显式 `auth` 参数、`globalThis.__V6_R5_TOKEN__`（隔离网关注入）、`globalThis.__V6_R5_AUTH__`。
- 全仓 grep：`__V6_R5_AUTH__` **只被读、从未被赋值**；`__V6_R5_TOKEN__` 只由 `db/isolated/browser-rpc-gateway.mjs` 注入（不在发布集）。
- 结果：生产真机上 `resolveAuth → null` → `{ok:false,status:'NO_AUTH',message:'没有可用的登录身份，成绩未提交'}`。叠加 §4 的「接管后不回落本地」⇒ **孩子答完 20 题，成绩不落库且本机也不保存**。
- 同因影响读回：hub 的 `restoreMonthlyBest` 也走 `resolveAuth`，`NO_AUTH` 时**静默不恢复**（`hub:92` 的 catch 只吞异常），跨设备「另一台看到最好成绩」不会发生。

**最小修法（1 处，需授权后实施）**：在两个月测页把 CloudBase 会话接进 RPC，例如在模块加载后注入
`globalThis.__V6_R5_AUTH__ = window.cloudbase.init({env: ENV_ID, region: REGION}).auth`
（与 `r5/monthly-sync-prod.mjs#connect` 同一套 `getSession` 判定），或在 `submitPicks` 调用处显式传 `auth`。**不得内置任何账号/令牌。**

### B. `__V6_MONTHLY_PROD_SYNC__` 同时打开 hub 的「直写」路径 → 42501 → hub 被锁死

- `monthly-assessment-hub.html:73-80`：`prodOn = __V6_MONTHLY_PROD_SYNC__===true && !base && canUpload` → `openProductionMonthlySync(...)` 建生产 transport。
- :211 把 transport 交给 `installWiring` → `monthly-flow-browser.mjs:73` `transport.push(rows, ...)` → `monthly-records-client.mjs:179` **`rdb.from('growth_learning_records').insert(row)` 直写**。
- 生产 `authenticated` 只有 SELECT（§3）⇒ 必然 `42501` ⇒ `throw MONTHLY_ROW_INSERT_FAILED` ⇒ `hub:216` `initPromise.catch(...)` 得 `{ok:false}` ⇒ **hub 按 fail-closed 锁定**（四科入口被闸门禁用）。
- 也就是说：**为了让页面 RPC 走生产轨而打开的双闸门，会顺手把 hub 锁死**（有 11 月课程记录的家庭必然触发 push 非空）。
- 生产现有 10 个家庭中只有 2 个有 `course-complete` 行（各 10–29 天），其余 8 个 push 为空不会触发；但**恰好是「学到一半」的家庭会中招**。

**三条出路（择一，均需老板/主管明确批准，本轮未实施）：**

1. **解耦（推荐，1 处最小改动）**：hub 的上传分支改由独立开关（如 `__V6_MONTHLY_HUB_UPLOAD__`，默认 false）或直接复用 RPC，不再 `insert` 表。发布集不变，仓库内 1 个文件。
2. **只开页面轨道**：给 `prodBase` 增加「页面轨道」独立闸门，使页面 RPC 不依赖 `__V6_MONTHLY_PROD_SYNC__`（同样是 1 处代码改动）。
3. **扩权**：给 `authenticated` 加 `INSERT`（配合已有 `growth_learning_member_insert` 策略）——**属权限扩张，不建议，且与最小权限原则冲突**。

---

## 6. 回滚口径（必须按此执行，现状会 DROP）

- 现状：`20261213_r5_monthly_restore_guarded.sql` 对「快照显示原本不存在」的对象**执行 DROP**。
- 预检证明本次全部对象 `existed=false` ⇒ **回滚会把 `r5_exam_papers` / `r5_course_month_plan` 连同答案键一起 DROP**（上线后它们一定有种子行）。
- 月测成绩行不在这 6 个对象的 DROP 范围内（写入既有 `growth_learning_records`），所以**回滚不会删成绩**；但会让历史成绩无法再判分/重考。
- 按主管本轮口径，**上线后禁止直接 DROP**，正确顺序是：
  1. **先关开关**（三个一起置 false / 移除注入）→ 页面回落本地交卷；
  2. **再回前端**（回滚到上一版 v6 页面与 `sw.js` 版本）；
  3. **保留表与数据**（不 DROP、不 DELETE），函数如需回退只做 `CREATE OR REPLACE` 还原 or 保留新定义；
  4. 只有「确认表内 0 行 + 老板单独批准」才允许 DROP。
- 若要现在就做到位，需在回滚脚本上加 `current_setting('r5.allow_drop', true) = 'true'` 前置（默认 false）——**本轮未改**，按 §7 一并请批。

---

## 7. 最小上线操作清单（需老板**一次**授权；每步都可停）

> 发布集：30 个 `v6/` 文件（清单 `docs/v6-monthly-release-manifest-20261213.json`，`--check` 通过、`30 files`）+ 5 份 SQL；`sw.js` 版本 `20261213-v6-monthly-min`。

| # | 操作 | 说明 / 风险 |
|---|---|---|
| O0 | **先修 §5-A 与 §5-B（各 1 处代码）**，出新的候选 commit 并重跑隔离闭环 | 不修则上线即 `NO_AUTH`，且 hub 被锁 |
| O1 | 生产只读预检（本轮已做，可复跑确认） | 零风险；结果应为「全部 false」 |
| O2 | 前滚前快照 `20261213_r5_monthly_presnapshot.sql`（`run_id=monthly-20261213-01`） | 全为 absent，快照只记「原本不存在」 |
| O3 | `20261211_r5_monthly_paper_registry.sql`（2 表 + 1 触发器 + 2 函数 + 答案键种子） | 首次创建；自带 BEGIN/COMMIT |
| O4 | `20261212_r5_course_day_covered_legacy.sql`（covered / basis） | 首次创建；历史日保留 legacy 覆盖 |
| O5 | `20261213_r5_monthly_assessment_rpc.sql`（纯 monthly，`kind` 只接受 monthly） | 建函数前断言前置对象，缺一即 RAISE |
| O6 | 发布 30 个 v6 文件（不改 `main`，走发布分支/托管上传） | SW `addAll` 遇 404 会让 PWA 装不上，需整套一致 |
| O7 | **同一次**注入三开关：`__V6_ASSESSMENT_RPC_ENABLED__=true`、`__V6_MONTHLY_PROD_SYNC__=true`、`__V6_ASSESSMENT_RPC__=true` | 顺序见 §4；**不可只开一个** |
| O8 | 真机抽验：1 个家庭答 1 科 20 题 → 另一台设备进 hub 看最佳 | 需真实家长会话；本轮无法代跑 |
| R | 回滚：开关先关 → 前端回退 → 数据保留（§6） | 禁止直接 DROP |

**需要老板一次授权的具体内容**：O2–O5（生产 DDL 四份）+ O6（发布 30 个前端文件与 SW 版本切换）+ O7（三开关同时开启）。
O0 是代码修复，需先批准「改 1 处会话注入 + 1 处 hub 上传解耦」这两处最小改动。

---

## 8. 未证实 / 限制（如实列 null）

| 项 | 状态 |
|---|---|
| RPC 在生产真实家庭的端到端交卷 | **null**（未注入会话、未写入生产，本轮禁止） |
| 三开关真实注入后的真机表现 | **null**（本轮未开任何开关） |
| 真机 Safari / PWA 三设备同步 | **null**（延续既有未验项） |
| 生产月度资格可达性 | 只能给结构结论：10 家庭中 2 家有 `course-complete`（10–29 天），其余 8 家上线后会得到 `COURSE_INCOMPLETE`（既定闸门，非缺陷） |
| 月测阈值口径 | 仍按既有「四科分别 ≥80%」；**本轮未改任何阈值** |
