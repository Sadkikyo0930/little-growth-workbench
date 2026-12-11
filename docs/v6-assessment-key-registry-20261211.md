# V6 月测/补测「服务端算分」的答案键现实（2026-12-11 生产只读实测）

**性质**：本文件只记录**只读**实测事实（SELECT / `pg_proc.prosrc`），不含任何写操作。
**证据层级**（沿用 `docs/v6-prod-contract-readonly-20261211.md` 的分层）：
- **L1 静态**：仓库文本里能看到的东西（不能证明生产行为）；
- **L2 只读实测**：连生产库执行只读 SQL 得到的事实；
- **L3 数据库往返**：在真实 PG 引擎里建对象、换角色、跑函数（本轮 PGlite，隔离库）。

本轮结论全部是 **L2** 或 **L3**，没有任何一条是从仓库文本推出来的。

---

## 1. 结论（先看这个）

| # | 上一轮的说法 | 本轮 L2 实测 | 性质 |
|---|---|---|---|
| 1 | 月测答案键在表 `r5_exam_papers(month, subject, version, total, answer_key)` | `to_regclass('public.r5_exam_papers')` = **NULL**（表不存在） | **上轮前提错误** |
| 2 | 生产没有服务端算分通道，需要新写 RPC | 生产**已有** `r5_weekly_assessment_upload(p_family_id, p_payload)`：身份/设备/周日/题卷绑定/逐题答案键/每科 80%/幂等/冲突检测 | **上轮遗漏** |
| 3 | 答案键需要新表承载 | 生产**已有**注册表函数 `r5_weekly_answer_key_all()` 与 `r5_weekly_answer_key(paper_week)`，键只授属主 | 已有机制 |
| 4 | 月测可直接上线 | 答案键注册表只有 `2026-11-15 / 2026-11-22 / 2026-11-29` **三份周测卷**，**没有任何月底卷，也没有 12 月卷** | **发布阻塞（内容侧）** |
| 5 | — | 周测 `exam_date` 必须是**周日**且落在 `[today-7, today]`；`paper_week` 必须等于 `r5_weekly_paper_for_exam(exam_date)` | 周测无法承接「月底非周日」 |

结论一句话：**月测 RPC 的代码可以做到「不需要新表」，但它现在没有可用的月底题卷答案键 —— 这不是代码问题，是内容/产品决策问题，必须老板批准。**

---

## 2. 实测明细（可复核的 SQL 与结果）

### 2.1 生产表清单（`information_schema.tables`, schema=public）

`growth_families, growth_family_members, growth_learning_records, growth_racing_rewards,
r5_acl_baseline, r5_answer_dedupe, r5_backend_role, r5_birthday_claims, r5_credential_snapshot,
r5_daily_plan, r5_daily_usage, r5_day_confirmation, r5_device, r5_family_progress, r5_fragment_drops,
r5_fragment_state, r5_game_override, r5_parent_audit, r5_parent_settings, r5_parent_waiver,
r5_plan_audit, r5_racing_events, r5_racing_fix_v51_backup, r5_racing_migration_backups,
r5_racing_saves, r5_release_v5_backup, r5_release_v5_backup_20261118_2027, r5_reward_config,
r5_subject_template, r5_usage_session, r5_vehicle_recipe`

→ 其中没有 `r5_exam_papers`、也没有 `r5_learning_papers` 一类题卷表。

### 2.2 测评相关的生产函数（`pg_proc`）

```
r5_weekly_assessment_status(p_family_id text, p_exam_date date DEFAULT NULL) -> jsonb  [SECURITY DEFINER, 2691B]
r5_weekly_assessment_upload(p_family_id text, p_payload jsonb) -> jsonb                [SECURITY DEFINER, 9293B]
r5_weekly_paper_for_exam(p_exam_date date) -> text                                     [61B]
r5_weekly_answer_key(paper_week text) -> jsonb                                         [61B]
r5_weekly_answer_key_all() -> jsonb                                                    [5736B]
```

`r5_weekly_paper_for_exam` 的正文是硬编码的「考试日 → 题卷版本」映射：

```
SELECT CASE p_exam_date::text
  WHEN '2026-11-22' THEN '2026-11-15'
  WHEN '2026-11-29' THEN '2026-11-22'
  WHEN '2026-12-06' THEN '2026-11-29'
  ELSE to_char(p_exam_date - 7, 'YYYY-MM-DD')
END;
```

即：**12-06 的周测仍能映射到 11-29 的卷；12-13 起的周测会映射到不存在的 12-06 卷。**

### 2.3 答案键注册表的实际内容

```
SELECT string_agg(k, ', ') FROM jsonb_object_keys(public.r5_weekly_answer_key_all()) k;
=> 2026-11-15, 2026-11-22, 2026-11-29
```

三份卷、没有 12 月、没有月底卷。

### 2.4 答案键的权限（决定「谁能算分」）

| 函数 | prosecdef | has_function_privilege('authenticated') | anon |
|---|---|---|---|
| `r5_weekly_answer_key(text)` | false（INVOKER） | **false** | false |
| `r5_weekly_answer_key_all()` | false（INVOKER） | **false** | false |
| `r5_weekly_assessment_status` | true | true（内部先 `r5_assert_member`） | — |

→ 答案键**不会**通过任何客户端路径泄露；但这也意味着：要用它算分，调用方必须**以属主身份**运行
（`SECURITY DEFINER` 函数由该属主创建）。这是候选 SQL 的**部署前置条件 C1**。

### 2.5 生产周测 RPC 实际做了什么（`r5_weekly_assessment_upload` 正文要点）

1. `r5_assert_member(p_family_id, false)` 取 `v_uid` → 身份来自会话，不来自入参；
2. `candidate_role` 必须 `child`；`device_id` 必须等于 `v_uid`；设备必须未撤销；
3. `attempt_id` 满足 `^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$`；
4. `exam_date` 必须**周日**、`<= today`、`>= today - 7`；
5. `paper_week` 必须等于 `r5_weekly_paper_for_exam(exam_date)`（客户端不得换卷）；
6. `v_key := r5_weekly_answer_key(paper_week)`，为 NULL → `R5_WEEKLY_UNKNOWN_PAPER`；
7. 4 科 × 6 题，题号必须连续 `0..5`，选项 `0..2`；**客户端自报的 `correct/answer/chosen` 一律不采信**，只留 `declared_correct` 供审计；
8. `v_is_correct := selected = key.answer`；每科 `correct*100 >= 80*total` → 全科达标才算 `passed`；
9. 幂等：同 `attempt_id` 已存在 → 先做**内容级冲突**检查（任一题的科目/题号/选择不同 → `R5_WEEKLY_ATTEMPT_CONFLICT`），再返回 `duplicate:true`；
10. 落库两族行：`weekly-assessment:<family>:<attempt>` 与
    `weekly-assessment-answer:<family>:<attempt>:<code>:<idx>`，`learning_day = NULL`；
11. 回读 `r5_weekly_assessment_status` 聚合 **max(correct)/科**（=「只保留更高分」）。

**这与 SUPERVISOR-1915 要求的每一条完全同构** —— 我的候选因此改为「同一口径的月测/补测版本」，
而不是另造一套规则。

---

## 3. 候选因此做的改动（本轮）

`db/candidates/20261211_r5_assessment_rpc.sql`

| 项 | 上一版（12:11Z 提交） | 本版 |
|---|---|---|
| 答案键来源 | 新建表 `r5_exam_papers` | 生产既有 `r5_weekly_answer_key(p_paper)`，**不建表** |
| 入参 | `p_month, p_paper_version` | `p_paper`（日期 id）；月份由题卷推导 |
| 题量 | 取题卷表 `total` | 由答案键**数组长度**推导 |
| 题号 | `q1..qN` 文本键 | `1..N` 整数键（与生产 `index 0..N-1` 同口径） |
| 题卷未登记 | `PAPER_MISMATCH` | `UNKNOWN_PAPER`（fail-closed，绝不按 0 分记） |
| 补测授权 | 有授权即可 | **授权月份必须等于题卷月份**，否则 `MAKEUP_GRANT_MONTH_MISMATCH` |
| 新表数量 | 2（答案键 + 授权） | 1（仅 `r5_makeup_grants`） |

回滚同步改为只删函数 + 一张表，并显式声明「生产既有答案键函数一个字节未改」。

验证（**L3**，PGlite 真实 PG17 引擎，`db/isolated/run-assessment-rpc.mjs`）：**23/23 PASS**
（含新增 A13b 授权月份绑定、A3 未登记题卷 fail-closed、A17 authenticated 调答案键函数被拒）。
契约测试 `tests/assessment-rpc-contract.test.mjs`：**26/26 PASS**。

---

## 4. 仍然阻塞、必须由人决定的事

1. **月底题卷内容与答案键**（阻塞上线）：注册表里没有月底卷。补卷 = 内容生产 + 修改
   `r5_weekly_answer_key_all()`（属主 DDL）→ 需老板批准，候选不造题、不猜答案。
2. **12 月周测的断点**：`2026-12-13` 起的周测会因缺 `2026-12-06` 卷而 `R5_WEEKLY_UNKNOWN_PAPER`。
   现在补 12 月卷，才能让孩子下周日照常周测。
3. **生产触发器行为**：`r5_record_write_guard` 对 `record_type IN ('monthly-exam','makeup-exam')`
   且 `learning_day IS NULL` 的插入是否放行 —— 仍为 **null**（本轮只读入口只能读 `pg_proc`，
   读不到触发器对特定 record_type 的运行结果；需执行预检 SQL 或一次受控探针）。
4. **补测授权写入路径**：谁在哪个界面点「授权」——产品决定，候选只提供读取与校验。
5. **部署属主**：候选函数必须由 `r5_weekly_answer_key_all()` 的属主创建（C1），否则读不到键。

---

## 5. 本轮没有做的事（避免误读）

- 没有执行任何 DDL/DML（全部 `SELECT`）；
- 没有改 `r5_weekly_*` 任何函数，没有往注册表加卷；
- 没有把 `monthly-exam` 写进生产；
- 没有合并、没有部署、没有改 main。
