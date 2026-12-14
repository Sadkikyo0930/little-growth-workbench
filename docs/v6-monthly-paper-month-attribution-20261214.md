# 月卷归属范围调查与建议（2026-12-14）

> 指令：`7694467436` `SUPERVISOR-FOLLOWUP-FRONTEND-AND-EXAM-SCOPE-20261214` **B 段**
> 「核实现有月卷数据、历史月测记录、孩子实际学习周期，说明：完成 30/30 后究竟应该开放哪一个月的四科月卷？
> 当前月与 30/30 完成当月不一致时如何处理？是否应该只开放当前可用的一套月卷？不存在月卷/月份未准备时界面应如何提示？
> 先提交简明建议和具体例子，标明涉及的 SQL/函数/前端位置；若需改变老板此前没有明确裁决的月卷归属规则，等待老板确认，不要擅自发布。」
>
> 本文**只出证据与建议**：零生产写入、零规则改动、零合并、零部署。规则变更等老板裁决。

## 1｜一句话结论

按 `ae381b30` 现在的护栏（只允许「当前月」或「30/30 完成当月」的月卷），孩子完成 30/30 之后**拿不到任何一套可用月卷**：
届时（2026-12）允许的月份只有 `2026-12`，而生产里**根本不存在的 2026-12 卷**；唯一真实存在的 `2026-11` 卷会被自己的护栏拒掉。
⇒ 建议改为「**以唯一已发布月卷为准**」：资格通过后开放「最新已发布的那一套月卷」（当前就是 `2026-11`），
而不是用日历月份硬绑定；该改动需要老板裁决后由我改 SQL 与前端，本轮不擅自实施。

## 2｜生产只读事实（2026-12-14 18:0x 上海，写入 0 行 0 对象）

| 事实 | 实测值 | 取证方式 |
| --- | --- | --- |
| 月卷套数 | **1 套**：`paper_id='month-2026-11'`，`month='2026-11'`，4 科（cn/ma/en/sc）各 **20** 题，`created_at=2026-12-14 08:16:04+08` | `SELECT month,count(*),min/max(item_count) FROM r5_exam_papers WHERE kind='monthly'` |
| 是否有 2026-12 / 2027-01 月卷 | **无**（只有 2026-11 一行 group） | 同上 |
| 历史月测记录 | **0 条**：`growth_learning_records` 里 exam/assessment 类 225 行全部是周测（`weekly-assessment-answer` 216 + `weekly-assessment` 9，最后 12-06 20:27），**没有任何 `monthly-exam`/月测记录** | `record_type` 分组 + `ILIKE '%exam%' OR '%assessment%'` |
| 月计划只覆盖哪个月 | **只有 2026-11**（60 行，四科 17/17/17/9，`day` 1..30） | `SELECT month,count(*) FROM r5_course_month_plan GROUP BY 1` |
| 孩子实际学习周期 | 本题家庭 `authoritative_day=18`、`last_advanced_on=2026-12-13`（= 前端「学习第 18/30 天」），起点 2026-11-08 | `SELECT * FROM r5_family_progress WHERE family_id='little-growth-family-001'` |
| 30/30 预计时间 | 按「每天推进 1 天」的实测节奏：**2026-12-25 完成第 30 天**（模板 day30 = 语文+数学）→ **2026-12-26 开放**（估，非承诺；取决于孩子是否每天完成当日课程） | 18 → 30 需 12 天，自 12-13 起算 |
| 题卷按月取用的实现 | `r5_child_record_assessment` 里 `v_paper_month := substr(p_paper, 7)`（`paper_id` 形如 `month-YYYY-MM`），再用 `r5_exam_paper_key(paper, subject)` 按 `paper_id + subject + kind='monthly'` 查答案键；查不到即 `UNKNOWN_PAPER`（不按 0 分记） | 生产函数体 position 命中：`substr`@4440、`UNKNOWN_PAPER`@4484、`r5_exam_paper_key`@4525 |

## 3｜冲突是怎么产生的（具体例子）

| 时点 | 资格函数（`ae381b30` 口径） | 卷是否存在 | 结果 |
| --- | --- | --- | --- |
| 今天 12-14（第 18/30 天） | `PROGRESS_NOT_30`，`remaining_days=12` | — | 界面：「目前学习第 18/30 天，还差 12 天 · 月测已锁定」 |
| 12-25 完成第 30 天当天课程 | `DAY30_DONE_UNLOCK_NEXT_DAY`，`unlock_on=2026-12-26` | — | 界面：「第 30/30 天已完成 · 2026-12-26 开放四科月测」 |
| 12-26 起，`p_month='2026-12'` | `qualified=true`（`PROGRAM_30DAY_COMPLETE`） | **不存在**（只有 2026-11） | `r5_exam_paper_key('month-2026-12',*)` = NULL → **`UNKNOWN_PAPER`**，无法开卷 |
| 12-26 起，`p_month='2026-11'` | 护栏拦：`p_month ≠ now_month(2026-12)` 且 `≠ completion_month(2026-12)` → `HISTORY_MONTH_CLOSED` / `sub_reason=PAPER_MONTH_NOT_COMPLETION_MONTH` | 存在 | **被自己的护栏拒掉** |

⇒ 两个月份都被堵住，孩子完成 30/30 后无卷可考。这不是前端文案问题，是**月卷归属规则与内容供给不一致**。

## 4｜建议（三个选项，推荐 R1）

### R1（推荐）以「唯一已发布月卷」为准
- **规则**：资格（30/30 + 第 30 天真实完成 + 次日）通过后，可参加的月卷 = `r5_exam_papers` 里 `kind='monthly'` **最新已发布的那一套**（当前 `2026-11`）；成绩与记录都归到**该卷自己的 month**；同一时刻只开放一套，不并列多套、不回头补考更早的卷。
- **改动位置**（待裁决后实施）：
  - SQL：`public.r5_month_course_qualification` 的 ⑥ 段（当前是 `p_month <> v_now_month AND p_month <> completion_month → HISTORY_MONTH_CLOSED`）→ 换成「`p_month` 必须等于 `(SELECT max(month) FROM r5_exam_papers WHERE kind='monthly')`」；`r5_child_record_assessment` 的 `v_paper_month := substr(p_paper,7)` 建议改用 `r5_exam_papers.month`（列已存在，比字符串切片稳）。
  - 前端：`v6/monthly-30day-lock.mjs`（本轮新增，已有 `PAPER_MONTH_NOT_COMPLETION_MONTH` 文案）+ `v6/monthly-30day-lock.mjs` 里新增「该月卷未准备」分支；入口卡 `v6/v6-monthly-hub-entry.mjs` 的 `#v6MonthlyEntryStatus`。
- **代价/风险**：11 月卷的题目对应 11 月课程，而孩子 11 月只覆盖了 41 天缺口中的一部分（cn 5/17、ma 5/17、en 7/17、sc 2/9）；题目本身来自真实 11 月课，但会有「没学过的课文里出题」的观感。**这是内容供给问题，不是规则问题**，需要老板知情。
- **不动**：每科 20 题、80% 达标线、未达标重考/更高分覆盖、周测取最佳、日课内容、12 月冻结令。

### R2 等 2027-01 内容解冻后再开同月卷
- 30/30 完成后资格通过但**无卷** → 界面「本月月卷尚未准备」，等主管发布新月卷。
- 代价：孩子完成 30/30 后至少半个月无测评，体验断裂；收益：避免用 11 月卷考 12 月进度。

### R3 允许「完成当月及以前任意已发布月卷」
- 不推荐：等价于放开历史月补考；现在只有一套卷，实际收益为 0，却把「只能开一套」的护栏拆掉，未来多套卷时会出现反复刷旧卷的风险。

## 5｜「不存在月卷 / 月份未准备」时界面应怎么提示（建议文案，待裁决后实施）

- 标题：「本月月卷尚未准备 · 四科月测暂不可进入」
- 正文：「资格已满足（已完成 30/30，2026-12-26 起开放），但服务端还没有这个月的四科月卷。
  不会编造题目，也不会复用被冻结的 12 月月课程计划。主管发布月卷后本页会自动显示可进入。」
- 下一步：「继续原日课」（`./index.html`）；不放行、不显示任何题。
- 硬约束：`UNKNOWN_PAPER` / 无卷时**一律不得**渲染题目、不得按 0 分记录、不得把「不可进入」写成「已达标」。

## 6｜本轮已做 / 未做

- 已做（A 段）：新增 `db/candidates/20261214_r5_monthly_qual_notice.sql`（把资格回执的 12 个字段原样透出给前端，
  静态门禁 19/19）、`v6/monthly-30day-lock.mjs`（三个 reason 文案 + 未知兜底，单测 15/15，真实 Chromium 20/20）。
- 未做（等裁决）：**月卷归属规则本身**。`ae381b30` 的 ⑥ 段护栏一字未改；无卷提示文案也未接入实际判定。
- 边界：两仓 `main` 未改（`b55cf18f` / `3b57b7ec`），生产写入 0，未合并、未部署。
