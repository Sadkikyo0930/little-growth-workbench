# 月测/补测服务端 RPC 候选 + 碎片派生达标（2026-12-11）

**授权**：SUPERVISOR-1915 `7618654023` —— 批准**仅在隔离候选**编写服务端补测通道、月测/补测成绩 RPC、
碎片派生达标来源修复方案；**不批准**生产 DDL/执行/部署，不改变业务规则。

**本轮交付物**（全部为候选，未进 main、未部署、未执行于生产）：

| 文件 | 性质 | 说明 |
|---|---|---|
| `db/candidates/20261211_r5_assessment_rpc.sql` | 候选 DDL/RPC | 两张配置表 + 两个函数（写/读），服务端算分 |
| `db/candidates/20261211_r5_assessment_rpc_rollback.sql` | 回滚 | 第一段（生产也安全）只删函数；第二段删表仅隔离库 |
| `db/candidates/20261211_fragment_derived_claim.sql` | 候选补丁 | 由生成器从仓库原文抽出，**只替换 1 行判定** |
| `db/candidates/20261211_fragment_derived_claim_rollback.sql` | 回滚 | 原文函数逐字节还原 + DROP 判定函数 |
| `v6/r5/assessment-client.mjs` | 前端接线 | 只提交逐题作答；服务端说什么就是什么 |
| `v6/r5/rdb-client.mjs`（改） | 前端接线 | 新增 `rpc()`（`POST /rpc/<name>`，带 Bearer） |
| `v6/r5/monthly-sync-prod.mjs`（改） | 前端接线 | 新增 `openProductionAssessment()`，默认仍关闭 |
| `db/isolated/run-assessment-rpc.mjs` | 隔离验证 | PGlite 真实数据库往返 **22/22** |
| `db/isolated/run-fragment-derived-claim.mjs` | 隔离验证 | PGlite 真实数据库往返 **13/13** |
| `tests/assessment-rpc-contract.test.mjs` | 契约锁 | 静态 + 生成物 + 客户端共 **26/26** |
| `tools/gen-fragment-derived-claim.mjs` | 生成器 | 补丁与回滚的唯一来源，`--check` 防漂移 |

---

## 一、先纠正一个措辞错误（指令明确要求）

上一轮我在多处写「已用生产只读核查证实」。这句话**只能**证明「生产里现在是什么样」，
**不能**证明「候选函数在数据库里能建、能跑、能挡住伪造」。二者是不同层级的证据：

| 层级 | 证据 | 能回答什么 | 不能回答什么 |
|---|---|---|---|
| L1 只读查询 | `queryPgDatabase` 读 `pg_proc.prosrc` | 生产当前函数/权限/数据的事实 | 候选 SQL 语法是否正确、能否写入 |
| L2 文本契约 | 解析 SQL 文本的断言 | 形状是否满足要求 | 函数是否真能执行 |
| L3 数据库往返 | PGlite 建库 → 执行 → 换角色 → 调用 | 能否建、能否跑、边界是否真挡住 | 生产触发器/生产角色是否同样行为 |

本轮把 L3 补齐了（22+13 条），**L1 的事实仍然是员工实测、不是主管直连**；生产侧仍有两个 null（见第四节）。
后续报告统一写「只读核查（L1）」或「隔离数据库往返（L3）」，不再混用。

---

## 二、月测/补测 RPC：为什么必须换路径

生产只读事实（上轮已核）：`authenticated` 对 `growth_learning_records` **只有 SELECT**，`pg_policy` 为空。
因此 `monthly-records-client` / `makeup-records-client` 的「拼行直插」在正式库**一行也写不进去**
（生产 `monthly-exam` = 0 行）。这也解释了为什么客户端测试一直绿、线上一直没有成绩。

RPC 设计对照指令逐条：

| 指令要求 | 实现 | 证据（L3） |
|---|---|---|
| 服务端验证当前身份 | `auth.jwt()->>'sub'`，空即 `UNAUTHENTICATED` | A1 |
| 家庭成员 + 拒绝跨家庭 | 查 `growth_family_members`，未命中即 `FORBIDDEN_FAMILY`（在写之前） | A2 |
| 题卷版本 | 必须命中 `r5_exam_papers(month,subject,version)` → `PAPER_MISMATCH` | A3 |
| 真实答题证据 | 必须存在同日/同历史日的作答行 → `EVIDENCE_MISSING` | A13 / A18 |
| 月份及科目资格 | 月测只收北京时间当月 → `MONTH_NOT_CURRENT`；补测必须有授权行 → `MAKEUP_NOT_GRANTED` | A15 / A11 |
| 题量 | 提交题号集合必须与答案键**完全相等** → `ANSWER_SET_MISMATCH`（不能只交会做的） | A4 / A5 |
| 80% 阈值 | `v_gate numeric := 0.8` 写死在函数内，无入参 | 静态锁 RPC-S5 |
| **不信任客户端 correct/total** | 入参里**没有** correct/total/score；答对数由服务端比对 `answer_key` 得出 | A7（5/6 → 83.33）、A16（直插被拒） |
| 固定 search_path | `SET search_path TO 'public','pg_temp'` + `SECURITY DEFINER` | 静态锁 RPC-S1 |
| 限定 EXECUTE | `REVOKE ... FROM PUBLIC, anon`，只 `GRANT ... TO authenticated` | A19（anon 调用被拒） |
| 重放幂等 | 行 id 由「家庭+月+科+类+答对数 of 总题数」确定，`ON CONFLICT DO NOTHING` | A8（重放 `ALREADY_RECORDED`，行数不增） |
| 首次未达标可存 | 全错也落库（`correct=0`、`passed=false`） | A6 |
| 仅更高分更新 | 写更高分新行 + 读 `max(score)`；**不原地 UPDATE**（见下方取舍） | A9（低分不降级）、A10（best=83.33） |
| 不得靠 NULL 绕过 | `learning_day` 一律 NULL，但月份/资格/证据/题量全部显式校验在前 | A6b + A15/A18 |
| 跨月补测独立授权 | `r5_makeup_grants`（subject + source_month + source_day + 过期/撤销），正常日课规则一行未改 | A12（过期）/ A14（有效） |

**「仅更高分更新」的取舍（需要主管知晓）**：正式表对 `authenticated` 无 UPDATE 授权，且
`r5_record_write_guard` 对不可变行的 UPDATE 行为仓库不可证。因此候选**不做原地 UPDATE**，
而是「更高分写新行、读取取最大」。效果等价（best 只升不降），行数上界 = 总题数+1/科/月/类（A20 验证 ≤7）。
若主管要求真正的原地更新，需要先只读确认触发器行为，再改函数 —— 本轮不擅自假设。

---

## 三、碎片：只修「达标来源」这一处，规则一律不动

### 3.1 先分清两个概念（指令要求）

| 概念 | 来源 | 含义 | 能否当达标 |
|---|---|---|---|
| `r5_round_verify_v5` → `OK` | 整轮**核验通过**（题目版本、答案轮次一致） | 「这一轮数据没毛病」 | **不能**：32/36 条 OK 里包含 4/5 这类未达 80% 的轮次 |
| `r5_round_score_v5` → `course_complete_ok` | 由核验通过的整轮**派生** | 「这一轮达到课程完成标准」 | **能**：`r5_day_passed` 已在用同一口径 |

上一轮我把「32 条 OK」写成了「达标证据是齐的」，措辞过宽：OK 只说明数据可信，不说明达标。
本轮结论收窄为：**达标证据应由 `course_complete_ok` 派生，而不是由 OK 派生、更不是把 attempt 全量纳入**。

### 3.2 补丁做了什么

- 新增 `r5_record_reward_eligible(family, record_id, kind, cfg)`：
  ① 白名单命中 → 达标（原样）；② `course-attempt` → 只有 `course_complete_ok='true'` 才达标；
  ③ 其它 → false；算分函数不存在 / 抛错 / 返回形状不符 → **fail-closed**（不放行）。
- `r5_fragment_claim` 只把
  `IF NOT (v_kind = ANY (v_cfg.eligible_record_types))`
  换成
  `IF NOT public.r5_record_reward_eligible(...)`，
  **其余 240 行逐字节相同**（`FR-2` 用「还原替换块后与原文逐字节相等」验证，不是数行数）。

### 3.3 保留项（L3 实测，不是口头承诺）

| 规则 | 实测 |
|---|---|
| 白名单 course-complete 仍可领取 | F1（pity+1） |
| `NOT_TODAY` 仍拦昨天的记录 | F8 |
| 同 record_id 去重 `ALREADY_CLAIMED` | F7 |
| 60% / cap2 / pity5 / 白名单 | F9（补丁前后配置行完全相同） |
| 不补发 | F10（drops 行数 == 实际领取次数） |
| 回滚后行为回到原文 | F12 |

**桩的边界**：`r5_round_score_unified` 是生产函数，仓库没有定义，隔离库里用桩按 `true/false` 二分验证
「分支选择是否正确」。**桩证明补丁的分支对，不证明生产算分口径对** —— 后者需要签名与函数体的只读确认（第四节）。

---

## 四、仍未证实（如实 null，不要当已验证）

| 项 | 状态 | 原因 / 需要的动作 |
|---|---|---|
| 生产 `r5_record_write_guard` 对 `record_type IN ('monthly-exam','makeup-exam')` 且 `learning_day IS NULL` 的插入行为 | **null** | 仓库只有测试桩；需执行只读预检 A 段 |
| `r5_round_score_unified` / `r5_round_score_v5` 的**真实签名** | **null** | 仓库无定义；补丁用 `to_regprocedure` 探测，签名不符即 fail-closed。需只读打印 `pg_get_function_identity_arguments` |
| 补测授权行的写入路径（谁在哪个界面点「授权」） | **null** | 候选未提供写 RPC，属产品决策 |
| 真实题卷答案键 | **null** | 仓库无题卷内容，本轮不造题、不猜答案 |
| 生产 owner 是否 `relforcerowsecurity=false` | **null（本轮未复测）** | 上轮实测为 false |
| 真机 Safari / PWA 三设备 | **null** | 本机无真机，未安装浏览器自动化 |

---

## 五、26 文件发布清单：传递依赖与新增文件回滚（指令要求）

上一轮的 26 文件清单**仍然有效**（`docs/v6-min-release-diff-20261211.md`，1,663,878 B）。
本轮核对结果：

1. **本轮改的两个运行时文件已在清单内**：`v6/r5/rdb-client.mjs`（+`rpc()`）、`v6/r5/monthly-sync-prod.mjs`（+`openProductionAssessment`）。
   两个改动都是**新增导出**，不改变原有导出行为；未开 `__V6_MONTHLY_PROD_SYNC__` 时路径不可达。
2. **本轮新增的唯一运行时文件 `v6/r5/assessment-client.mjs` 不在清单内，且当前不应加入**：
   它只在 RPC 已部署且显式开启时才被 `import`。RPC 未上生产 → 它不参与本次发布。
3. **新增文件回滚删除清单**（万一误入发布包，删除即可，无数据后果）：

   ```
   v6/r5/assessment-client.mjs
   db/candidates/20261211_r5_assessment_rpc.sql
   db/candidates/20261211_r5_assessment_rpc_rollback.sql
   db/candidates/20261211_fragment_derived_claim.sql
   db/candidates/20261211_fragment_derived_claim_rollback.sql
   db/isolated/run-assessment-rpc.mjs
   db/isolated/run-fragment-derived-claim.mjs
   tools/gen-fragment-derived-claim.mjs
   tests/assessment-rpc-contract.test.mjs
   ```

4. **不能承诺「无数据后果」的地方**：若有人擅自执行候选 SQL 的**第二段回滚**（删表），
   `r5_makeup_grants` 里已发出的补测授权会一并丢失；成绩行不在任何回滚里删除。
5. 传递依赖未变：清单里 26 个文件的 `import` 关系本轮未新增（`assessment-client` 只被
   `monthly-sync-prod` 动态 `import`，而该分支默认不可达）。

---

## 六、11 条历史失败：区分「缺 fixture」与「真实失败」

全量 `node --test tests/*.test.mjs`：**257 测试 / 246 通过 / 11 失败**（父版 231/220/11，
失败集合与父版**逐条相同**，本轮 26 条新增测试全绿）。

| # | 测试 | 失败形态 | 归类 | 依据 |
|---|---|---|---|---|
| 1 | `auto-day-rollover` | `ERR_MODULE_NOT_FOUND @electric-sql/pglite` | **缺依赖** | 本机无 `db/isolated/node_modules`，不安装软件 |
| 2 | `fragment-review-c-isolation` | `ENOENT .isolated-build/www/index.html` | **缺 fixture** | 构建产物不入库（大 dist） |
| 3 | `fragment-review-d-e2e` | `ENOENT .isolated-build/www/assemble-center.html` | **缺 fixture** | 同上 |
| 4 | `v6-v2-fragment-contract` | `ENOENT v2-source/docs/assets/...` | **缺 fixture** | v2 源未入库（大文件排除） |
| 5 | `v6-v2-owned-restore` | `ERR_MODULE_NOT_FOUND v2-source/docs/r5/...` | **缺 fixture** | 同上 |
| 6 | `cloud-day-alignment` | 断言 `cloud_day 3` 实得 `1` | **疑似真实失败（未定位）** | 行为断言，不是字面量；需单独立项排查，本轮不动 |
| 7 | `garage-device-fallback` | 字面量 `fallback reads authenticated member identity` | **陈旧断言** | 断言依赖旧字符串，功能已按新契约改写 |
| 8 | `v6-candidate-smoke` | 字面量「恰好三个受信 gateway POST」 | **陈旧断言** | 统计口径未随新增通道更新 |
| 9 | `v6-crossday-readonly-fallback` | 期望 `auto-next-day-c01-7` 缓存串 | **陈旧断言** | SW 已升版到 `20261212-*` |
| 10 | `v6-parent-check-chinese` | 期望页面含 `R5Bridge.inspectCloud()` | **陈旧断言** | 页面已换成只读状态接口 |
| 11 | `v6-reward-event` | 期望 `const RECORD=/^v6-` | **陈旧断言** | 跨月改动后正则接受可选月份段，字面量变 |

⇒ **5 缺 fixture/依赖 + 5 陈旧字面量断言 + 1 疑似真实失败（未定位）**。
第 6 条不在本工单范围内擅自改测试或改产品代码；如需处理，请主管指定优先级。

---

## 七、下一步（等裁决，不擅自推进）

1. 生产只读预检：`r5_record_write_guard` 对新 record_type 的行为 + 算分函数真实签名 → 决定补丁是否可直接用。
2. RPC 上生产需老板另行批准（本候选**不申请**执行）。
3. 碎片补丁中「达标来源」是否算奖励规则变更 —— 若主管认定是，则仍需老板裁决；本轮按「只修兼容性」实现。
4. `cloud-day-alignment` 疑似真失败是否立项排查。
