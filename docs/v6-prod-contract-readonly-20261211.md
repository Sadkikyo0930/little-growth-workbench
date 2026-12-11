# V6 生产契约只读核查（2026-12-11，SUPERVISOR-1717 `7615812740`）

**核查方式**：CloudBase MCP v2.37.6 `queryPgDatabase`（`action=sql`，只读执行器，仅 SELECT），
针对环境 `normal-goose`（ap-shanghai）。**全程零写入**：没有 INSERT / UPDATE / DDL / 配置变更 / 生产部署。
**核查时间窗**（UTC）：`2026-12-11T10:01Z – 10:14Z`。
**凭据/认证码**：本文件不记录任何设备码、Token、连接串（按指令第 7 项脱敏）。

> 与以往报告的**方法学区别**：此前多轮结论来自「仓库里的 schema.sql / 测试桩推断」。
> 本轮全部关键结论来自**生产 `pg_proc.prosrc` 原文 + 生产数据实测**，凡只能由仓库推断的一律标注为推断。

---

## 一、真实约束（逐字取自生产函数体，非推测）

### 1.1 `r5_guard_record_write`（INSERT 分支）

| 约束 | 原文行为 | 后果 |
|---|---|---|
| anchor 取值 | `r5_record_anchor_date(type, data)`：`'answer'` 取 `answer.date`，**其它类型一律取 `completed_at`** | 记录带 `completed_at` ⇒ anchor = 该日期 |
| 进度校验 | `IF NEW.learning_day > prog_day THEN RAISE 'R5_RECORD_DAY_MISMATCH'` | 学习日不得超前于家庭权威进度 |
| 当日归属 | anchor = 今天 且当日计划日已知 且 `learning_day ≠ plan_day` ⇒ 要求 `parent_correction_advance` 审计；缺失即 `R5_RECORD_DAY_MISMATCH` | 实测 `r5_late_day_evidence` 返回 `NOT_SUPERSEDED_DAY` / `NO_CORRECTION_AUDIT` |
| 同日同科去重 | `learning_day` 相同 + anchor 相同 + 同 subject + 同 type ⇒ `RETURN NULL`（静默跳过，不报错） | 同日二次提交**不报错也不落行** |
| 不可变 | 对 `answer/course-attempt/course-complete` 的 UPDATE 直接抛 `R5_RECORD_IMMUTABLE` | 历史成绩 append-only |
| attempt 去重 | 同 `record_id` 或同 `attempt_id` ⇒ `RETURN NULL` | 幂等靠触发器，不靠 PK |

### 1.2 表约束与权限（否定两个此前假设）

- 约束只有 `PRIMARY KEY (record_id)`（+ 外键 `family_id`）。**没有** `(family, type, day, subject)` 唯一约束。
  ⇒ 「record_id 前五段不变所以安全」这一判断**不成立**，去重全靠触发器条件分支。
- `information_schema.role_table_grants`：`authenticated` 对 `growth_learning_records` **只有 SELECT**。
  `relrowsecurity=true`，`pg_policy` **为空**（无任何策略）。
  ⇒ **客户端无法直插该表**，一切写入必须走 SECURITY DEFINER 的 RPC。
  （此前"authenticated 恰 7 列 INSERT"的说法来自仓库 schema.sql 推断，**与生产不符，予以纠正**。）
- `r5_fragment_member_claim` 只是转发到 `r5_fragment_claim`，本身不改规则。

### 1.3 `r5_child_complete_course`（完成态派生）

- `p_day` 合法区间 **1..60**（不是 1..30）；`p_attempt_id` 必填，缺则 `R5_ATTEMPT_REQUIRED`。
- 校验 `r5_round_verify_v5`，并要求 verify 返回的 subject/day 与入参一致，否则 `ATTEMPT_SUBJECT_DAY_MISMATCH`。
- **record_id 不含月份**：`format('v6c-%s-complete-%s-d%s', device, subject, p_day)`。
- `INSERT … ON CONFLICT (record_id) DO NOTHING`。

### 1.4 `r5_round_verify_v5` 的「当前进度」含义

```
IF NOT (v_att.subject = ANY (r5_plan_subjects(family, v_att.learning_day, v_at_date)))
   THEN RETURN SUBJECT_NOT_SCHEDULED
```
而 `r5_plan_subjects` **第一分支只看「作答日当天的已发布计划」，完全忽略 p_day**。
实测：`r5_plan_subjects(family-001, 24, 今天)` → `{数学,英语}`（即今天第 17 天的计划科目），
不是第 24 天的科目。⇒ **能答什么科目，由「作答那一天的计划」决定，与学习日无关。**

### 1.5 课程表只有 1..30 天，且无月份维度

`r5_round_expected_total` 是 `VALUES(subject, day, total)` 常量表，最大 day = 30；
`r5_subject_qty` 是每科固定题量兜底。实测 `r5_round_expected_total('语文', 24)` = **null**（第 24 天不排语文），
`('语文', 31)` = **null** → 落到每科固定题量（语文 10）。

---

## 二、跨月补测：**目前不能落库**（结论与上一轮不同，必须纠正）

上一轮我按「月份后缀 + 前五段不变」提交了客户端修复，并**只**基于 record_id 形状判断"降低风险"。
按指令要求用生产函数体核对后，结论是**跨月补测在现有生产契约下无法完成落库**：

| # | 阻塞点 | 证据 |
|---|---|---|
| B1 | 完成态 RPC 生成的 record_id `v6c-<dev>-complete-<subject>-d<day>` **无月份**，主键冲突 ⇒ `ON CONFLICT DO NOTHING` 静默丢弃 | `r5_child_complete_course` 函数体 |
| B2 | 完成态写入时 anchor=`completed_at`=当天，`learning_day`（上月剩余日）≠ 当天计划日 ⇒ 需父辈纠正审计，缺失即 `R5_RECORD_DAY_MISMATCH` | `r5_guard_record_write` + 实测 `r5_late_day_evidence` |
| B3 | 补测当天作答，科目必须出现在**当天计划**里；上月剩余科目不在当天计划 ⇒ `SUBJECT_NOT_SCHEDULED` | `r5_round_verify_v5` + `r5_plan_subjects` 第一分支 |
| B4 | 第 31..60 天无课程表 → 题量只能落每科固定值，无法表达"上月第 31 天" | `r5_round_expected_total` 常量表 |

⇒ 客户端把键写成 `2026-12:5`、id 加 `-m202612` 只解决**本机记录不再互相覆盖 / 能被上传**，
**不能**让服务端接受"今天补上月的课"。真正的跨月补测需要服务端口径变更（计划日语义或
`r5_child_upload_rounds_v2` 增加"补测轮次"通道），**需主管/老板裁决，本轮不擅自改**。

---

## 三、碎片归因：停写是**服务端有意为之**，断点在消费端

### 3.1 生产数据（family-001）

| 写入者 | 行数 | 时间窗 | 载荷特征 |
|---|---|---|---|
| `source=v6-attempt-history-v1` | 7 | 11-18 → 11-20 | 带 `passed`/`lesson`，`version=1` |
| `source=device-upload` | 29 | 11-23 → 12-10 | 带 `date`，**无 `passed`/`lesson`**，`version=2` |
| `course-complete` 行 | 11 | 11-11 → 11-20 | `record_id` = `v6-<dev>-course-<day>-<code>`，**最大 learning_day = 6** |

### 3.2 36 次真实轮次的复现判定

直接以只读方式调用**生产** `r5_round_verify_v5` 逐条复算：

- **32/36 = OK**（含 11-23 之后全部 29 轮：第 7..16 天，含 4/5、5/6 等）
- **4/36 = ANSWER_ROUND_MISMATCH**（均在 11-18/11-20，旧 `v6-attempt-history-v1` 写入期）

⇒ **达标证据是齐的**，问题不在"孩子没做对"，也不在"验证被拒"。

### 3.3 根因（生产函数注释原文）

`r5_child_upload_rounds_v2` 体内明确写着：

> `/* —— 不再单独写 course-complete ——`
> `生产触发器 r5_record_write_guard 对 course-complete 有「同一学科/学习日/日期只留一条」的既有约束`
> `（第二次静默跳过）。V5 的完成态由「核验通过的整轮」直接派生（r5_round_score_v5 里的`
> `course_complete_ok=true），不需要额外标记行 */`

即 11-23 客户端切到 RPC v2 后，**course-complete 行按设计不再产生**（原因：客户端已无表写入权限，
且该行与触发器去重/不可变规则相冲）。

而奖励配置仍然指向它：

| family_id | eligible_record_types | rare_record_types | drop | daily_cap | pity | status |
|---|---|---|---|---|---|---|
| `*` | `{course-complete}` | `{weekly-goal}` | 60 | 2 | 5 | active |

`r5_racing_events` 实测：`fragment_change` 只在 11-12(24 条)/11-15/11-16/**11-20(1 条)** 出现，**其后 0 条**。
⇒ **可领取记录类型自 11-23 起长期为空 → 命中率 60% 再好也无可领取对象 → 掉落恒 0**。

### 3.4 为什么不能"直接恢复停写"

- 回写 `course-complete` 对**新的一天**确实能落（去重只拦同日同科同 anchor），但：
  - 会重新引入"双通道"（RPC 派生 + 显式行），与 `r5_round_score_v5` 的派生结果可能不一致；
  - 对 11-23 以来 29 轮**补写**等于"补发"，指令明令禁止；
  - 客户端已无 INSERT 权限，必须再加一个 SECURITY DEFINER RPC。
- 把 `course-attempt` 直接塞进 `eligible_record_types` 会把**未达 80% 的轮次也算达标**，
  指令明令禁止"把所有 attempt 纳入奖励"。

⇒ 正确修法是让"达标"取服务端派生口径（`r5_round_score_unified(...)->>'course_complete_ok'`，
`r5_day_passed` 已在用同一口径），例如给 `r5_fragment_claim` 增加派生达标来源。
**这是奖励规则变更 → 按指令第 5 项，停在此处请老板裁决**；60% / 上限 2 / pity 5 / `NOT_TODAY` 本轮**均未改动**。

### 3.5 顺带纠正一个旧假设

"course-complete 末次 11-20"此前被理解为"停写故障"。真实情况是：**末次 11-20 是设计切换时点**，
且该家庭 course-complete 只到第 6 天（11 行），第 7 天起从未有过完成行 —— 因为从第 7 天起走的是 RPC v2。

---

## 四、补测分数明细跨设备可见：**被权限挡住，需服务端变更**

- 目标：补测（含未达标）明细跨设备可见，仅更高分覆盖，80% 不变，不改旧档。
- 现状阻碍：`authenticated` 对该表**只有 SELECT**（§1.2），且 `pg_policy` 为空；
  客户端拼出来的行**根本无法插入**。月测那条路能成立，是因为它走的是表直插（`monthly-records-client`
  → PostgREST），这在生产上会被 RLS 拒绝 —— 与 `docs/m80-release-blockers-20261211.md` 记录的
  "月测链路未上线（生产 monthly-exam=0 行）"互为印证。
- ⇒ 需新增一个 `SECURITY DEFINER` RPC（形如 `r5_child_record_assessment(subject, month, day, correct, total, savedAt)`，
  `learning_day=NULL` 且**不带 `completed_at`** 以避开 §1.1 的 anchor 分支），或对表开一条最小策略。
- **本轮不实现**：涉及生产 DDL/RPC 与奖励口径，属"需裁决"范围。

---

## 五、SW 缓存与页面接线（指令第 2 项）

| 检查 | 结果 |
|---|---|
| `sw.js` VERSION（候选 318c317） | `20261211-v6-upload-gate` —— **未随跨月改动升版（缺陷）** |
| `family-auto-sync.js` 缓存策略 | 在 `freshSync`（network-first + `cache:'no-store'`）→ 跨月上传修复能到达已装设备 |
| `family-progress-merge.mjs` 缓存策略 | **既不在 `CORE_FILES` 预缓存，也不在 `freshSync`** → 走 cache-first |
| 真实接线 | `family-auto-sync.js:303` `await import("./family-progress-merge.mjs")`；`family-dashboard.html:247` 同 |
| 后果 | 已安装设备首次取到旧版后，**恢复侧修复永远不生效**（跨月行仍被塞回当月同号日），且离线首屏缺该模块 |

**本轮最小修复**：`VERSION` → `20261212-v6-cross-month`；`family-progress-merge.mjs` 加入 `CORE_FILES`
与 `freshSync`。升版同时触发 `activate` 清掉旧 `RUNTIME` 缓存，等于一次性拂掉旧恢复逻辑。

---

## 六、仍未证实（如实列 null）

| 项 | 状态 | 原因 |
|---|---|---|
| 服务端 RPC **拒绝日志**（函数在 11-23 之后是否被调用过、报什么错） | **null** | 生产日志/审计未接入本工单；本轮只有数据与函数体，不做日志臆测 |
| `r5_child_upload_rounds_v2` 当时是否报错回滚 | **null** | 同上（现存行均是成功落库的，失败批次无残留痕迹可读） |
| 补测分数明细的最终落库方案 | **待裁决** | 需生产 RPC/DDL |
| 真机 Safari / PWA 三设备 | **null** | 本机无真机、未安装任何浏览器自动化 |
| 12 月真实课表 | **缺** | 仓库内 `month` 仍硬编码 `2026-11` |

## 七、方法学教训（写给下一轮）

1. **"客户端能写出这个形状" ≠ "服务端收得下"**：本轮把判断依据从 record_id 形状换成生产函数体，
   立刻推翻了上一轮的"可落库"结论。
2. **`pg_policy` 为空 + `authenticated` 只有 SELECT** 是一条极强的信息：任何"客户端直插"方案都不成立，
   与仓库 schema.sql 的推断相反 —— 仓库的 GRANT 语句不等于生产的 GRANT 状态。
3. **"某类记录停写"要先问"是不是被有意关掉"**：函数注释已写明是设计决策，按"故障"去修会修错方向。
4. `Number(day)` 之类的窄解析器与写侧的宽键形状长期并存时，两侧各自测试都会绿 —— 必须做**跨侧**契约锁。
