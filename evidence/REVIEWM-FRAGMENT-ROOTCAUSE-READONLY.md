# REVIEW-M 7513762717 · V6 碎片「固定 3 片」正式根因：只读核对结论与最小导出清单

**性质**：只读核对（仓库迁移 + 真实 `r5-bridge` 调用面）。**未连接生产库、未执行任何写语句、未申请新权限/Token、未补发碎片、未改任何概率/闸门/配置**。
**结论可信度**：代码层证据＝仓库原文可复现（强）；云端实际行值＝**null**（本机无正式只读凭据，未获取）。

---

## 一、真实运行时调用链（逐跳有源码依据）

| # | 位置 | 实际行为 | 证据 |
|---|---|---|---|
| 1 | `v6/r5-bridge.js:2200-2209` | 上传学习记录后，仅对**当天**轮次调用 `rpc('r5_child_complete_course', {p_family_id, p_subject, p_day: cloudDay, p_attempt_id})`；往日补传**不补发**完成态/碎片 | 原文：`完成态仍由服务端派生……只对「今天」的轮次派生；往日补传不补发完成态 / 碎片奖励` |
| 2 | 同上 `:2201-2204` | 只有 `comp.ok && comp.completed && comp.record_id` 且 `r5SpoolFragmentRecord(record_id)` 返回 true 才 `r5KickFragmentRewards()` | 同上 |
| 3 | `v6/r5-bridge.js:42-55` | `r5SpoolFragmentRecord` 用 `v6-fragment-claim-seen-v2` + `R5_FRAGMENT_QUEUE_KEY` 去重后入队（上限 160） | 原文 |
| 4 | `v6/r5-bridge.js:56-60` → `r5/reward` 模块 | `resumeRewardQueue()` 消费队列并发起领取 | 原文 |
| 5 | `r5/member-fragments.mjs:167` | 真实领取入口：`rpc('r5_fragment_member_claim', {p_record_id})` | 原文 |
| 6 | `db/20261114_fragment_member_scope.sql:142-169` | `r5_fragment_member_claim` → 先 `r5_fragment_member_snapshot()` 校验会员身份 → 再调 `r5_fragment_claim(v_family, 'v6:'||uid, p_record_id, '{}')` | 原文 |
| 7 | `db/20261114_fragment_scope_guard.sql:268-289` | `r5_fragment_claim` 读 `r5_reward_config`：先取该家庭行，**取不到回退 `'*'` 行**；取不到任何行 → `CONFIG_MISSING`；**`status IS DISTINCT FROM 'active'` → `REWARD_NOT_ACTIVE`（zero_write）** | 原文 |
| 8 | `db/20261114_fragment_scope_guard.sql:295-298` | `status='active'` 之后仍要求 `r5_racing_saves` 存在该 family 行，否则 `SAVE_NOT_INITIALIZED`（zero_write） | 原文 |
| 9 | `db/20261114_fragment_server_authority.sql:66-93` | `r5_reward_config` 默认 `drop_percent=60 / daily_cap=2 / pity_target=5`，`status` 默认 **`pending-parent-confirmation`**，迁移只 `INSERT ('*')` 一行 | 原文 |

## 二、代码层根因判定（强证据，无需云端也能成立）

**主因（A）**：迁移只写入 `family_id='*'` 一行，其 `status` 取默认值 `pending-parent-confirmation`；而领取函数把
`status IS DISTINCT FROM 'active'` 当作硬授权闸门，**在任何 claim 行 / 保底计数 / 碎片事件 / save revision 写入之前**直接返回
`REWARD_NOT_ACTIVE` + `zero_write`。

→ 与老板实机现象「连续两周始终 3 片、金币正常增长」完全一致：学习/金币链路正常，**碎片领取每次都被服务端拒绝且零写入**，所以余额停在某个历史值（3 片），既不增长也不报错。这不是随机 60% 概率问题，也不是前端显示问题。

**次因（B，并列候选，尚未排除）**：即使 `status` 已被人工改为 `active`，只要 `r5_racing_saves` 没有该 family 行，
领取仍返回 `SAVE_NOT_INITIALIZED`（zero_write）。两者都属于「静默零写入」，从现象上不可区分，必须用只读查询区分。

**已排除**：`drop_percent` 不是 0（默认 60）；`daily_cap` 不是 0（默认 2）；不是「概率太低恰好两周不出」——因为闸门在概率之前。

## 三、最小只读导出清单（字段 + 入口）

**入口（唯一，不新增接口）**：`db/preflight/reviewm-fragment-rootcause-readonly.sql`（本轮新增，`BEGIN READ ONLY … COMMIT`，纯 SELECT）。
执行者＝持正式只读凭据的主管/运维；本机无该凭据 → 本轮执行结果 **null**。

| 段 | 对象 | 导出字段 | 判读 |
|---|---|---|---|
| 1 | `r5_reward_config`（`'*'` 与该家庭行） | `family_id, drop_percent, daily_cap, rare_daily_cap, pity_target, eligible_record_types, rare_record_types, status, updated_at` | `status<>'active'` → 命中主因 A |
| 2 | `r5_fragment_state` | `family_id, device_id, fragment_id, qty, updated_at` | 余额是否停在 3；按设备是否分裂 |
| 3 | `r5_fragment_drops`（近 20 条） | `family_id, record_id, fragment_id, outcome, created_at` | 最后一条掉落时间 vs 最近完成时间 |
| 4 | `growth_learning_records`（近 14 天） | `record_id, subject, sh_day, created_at` | 是否存在可领取的当日 record |
| 5 | `pg_proc` 摘要（3 个函数） | `signature, owner, security_definer, reads_config_table, has_active_gate` | 线上函数是否仍是「读表 + active 闸门」版本（防线上与仓库不一致） |

判读分三种，互斥：A＝配置未激活；B＝配置已激活但完成态/入队/领取触发断链；C＝有掉落但余额读取口径不一致（设备/成员快照）。

## 四、本轮明确不做 / 无法获取（如实）

- **未执行**上述任何 SQL（无正式只读凭据），云端实际 `status`、余额、掉落时间＝**null**；不推测为「已确认修复」。
- **未改** `drop_percent=60 / daily_cap=2 / pity_target=5 / eligible_record_types`，**未补发**任何碎片，**未把 60% 定成正式规则**（迁移注释本身写着 `status 仍写 pending-parent-confirmation`）。
- **未改**仓库任何迁移文件；只新增一份只读 preflight SQL 与本文档。
- 结论属**代码层**，仍需主管决定是否授权执行只读查询，以及是否批准把配置置为 `active`（属业务裁决，超出本工单授权）。
