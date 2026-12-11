# 碎片去重统一 + 跨月月测自动资格 + 补测原课程月（2026-12-11 晚轮）

**对应指令**：SUPERVISOR-2116 `7621624961`（唯一 ACK `7621701813`；本轮为同一指令的续做，不重复发领取回执）
**实际起止**：2026-12-11T14:00:50Z → 2026-12-11T14:2x Z（北京时间 22:00–22:2x）
**范围**：隔离候选；**未执行生产 DDL、未合并、未部署、未写生产数据、未改业务阈值**

---

## 一、指令 → 本轮动作对照

| # | 指令原话（摘要） | 本轮动作 | 证据层级 |
|---|---|---|---|
| 1 | 「碎片补丁仍仅在 `v_kind=course-complete` 时执行同日同科去重，新 `course-attempt` 可重复抽奖，须在家庭锁内统一两种类型的同日同科去重」 | 候选补丁第二处改动：`IF v_kind IN ('course-complete','course-attempt')`；锁序断言锁在 `r5_racing_saves ... FOR UPDATE` 之后 | L3（PGlite 往返 F14a/F14b）+ 静态锁 FR-5 |
| 2 | 「helper `SECURITY DEFINER` 不得直接向 authenticated 暴露任意记录判分」 | 撤回 `GRANT ... TO authenticated`，只授 `service_role`；helper 自查「记录归属家庭」与「类型与声称一致」 | L3（F13 被拒 / F15 归属与类型）+ 静态锁 FR-6 |
| 3 | 「核实生产函数真实签名及原函数完整版本，不能以仓库旧函数覆盖生产新增守卫」 | 生成器仍从仓库原文抽字节、仅两处替换；上一轮已做生产 `prosrc` 剥注释逐字节比对（7629 字符全同） | L1（上轮实测）+ L2（生成器 `--check` 无漂移） |
| 4 | 「跨月月测不得仅允许当前自然月，按已批准历史课程资格自动判断，不新增家长手工审批流程」 | 新增只读函数 `r5_month_course_qualification(family, month)`；月测闸门改为「当月放行 / 历史月自动资格 / 未来月拒」 | L3（A15a/A15b/A15c/A15d）+ 静态锁 RPC-S12 |
| 5 | 「补测归属用原课程月，核对实际记录形状与恢复字段」 | 新增 `resolveCourseMonth()`：排课表 `month` 权威、数据文件 `month` 仅兜底、冲突显式上报；页面 4 处硬写 `D.month\|\|'2026-11'` 全部改掉 | 客户端单测 M13/M14（纯内存）+ 页面接线断言 |
| 6 | 「低分不覆盖高分，四科各 80% 不变」 | 未动：`v_gate := 0.8` 写死、`p_subject NOT IN ('cn','ma','en','sc')` 原样、只写更高分新行 | 静态锁 RPC-S5/S7 继续绿 |
| 7 | 「隔离验证真实页面→RPC→另一设备恢复」 | **未完成**（见 §五 阻塞说明），本轮只做到 L3 函数级往返 | null |
| 8 | 「提交最小发布清单及回滚」 | 回滚同步更新（补 DROP 新资格函数）；最小发布清单本轮增量见 `docs/v6-min-release-diff-20261211.md` 末节 | L2 |

---

## 二、碎片：两处改动（不是策略变更）

### 2.1 同日同科去重扩到两种课程类记录

原函数（生产原文）把去重包在 `IF v_kind = 'course-complete' THEN` 里。生产在 11-23 起不再单独写 `course-complete`（`r5_child_upload_rounds_v2` 函数注释明写完成态由 `course_complete_ok` 派生），于是：

- 打上一轮补丁后 `course-attempt` 能进入奖励判定，但**没有**同日同科去重；
- 同一节课被妈妈手机、外婆手机、iPad 各上传一次 = 三个不同 `record_id`，可抽三次；
  只有 `daily_cap=2` 这一层兜着 —— 上限被放大占用，等于变相放宽。

改法只有一行判定 + 三行注释，去重查询本身（`record_day/record_kind/subject` 三键）没有放宽：

```sql
IF v_kind IN ('course-complete', 'course-attempt') THEN
```

**锁序**：该分支在处理链里位于 `SELECT ... FROM public.r5_racing_saves s WHERE s.family_id = p_family FOR UPDATE` 之后，因此两台设备并发上传时由同一把家庭行锁串行化 —— 这是指令「须在家庭锁内统一」的字面要求，FR-5 用位置断言把它锁住。

### 2.2 判定 helper 收回 authenticated 权限

上一轮把 helper 授给了 `authenticated`，等于任何登录用户都能拿任意 `record_id` 去问「这条算不算达标」—— 虽然没给分数，但把判分口子开在了客户端可及的位置。本轮：

- `REVOKE ALL ... FROM PUBLIC / anon / authenticated`，`GRANT EXECUTE ... TO service_role` 单授；
- helper 内部先做「记录必须属于 `p_family`」「记录类型必须等于调用方声称的 `p_kind`」两项复核，再谈算分；
- `r5_fragment_claim` 是 `SECURITY DEFINER`（属主权限），内部调用不受 ACL 影响 —— 业务路径零变化。

### 2.3 实测（PGlite 真实往返，`db/isolated/run-fragment-derived-claim.mjs`）

**17 PASS / 0 FAIL**（上一轮 13 条 + 本轮 4 条）：

| ID | 断言 | 结果 |
|---|---|---|
| F1/F2 | 基线：白名单可领 / 非白名单不消耗保底 | PASS |
| F4/F5 | 算分函数缺失、`course_complete_ok=false` → fail-closed | PASS |
| F6 | `course_complete_ok=true` → 可领取（pity+1） | PASS |
| F7/F8 | 同 record 重放幂等 / 昨日记录 NOT_TODAY | PASS |
| **F13** | `authenticated` 直接调 helper → **permission denied** | PASS |
| **F14a/F14b** | 同日同科两条 `course-attempt`（不同 record_id）：第一条 CLAIMED、第二条 `duplicate_course` 且 pity 不再增长 | PASS |
| **F15** | helper 复核：记录不存在→false、类型不符→false、真实达标→true | PASS |
| F9/F10 | 配置行补丁前后完全相同；drops 行数 5 = 实际落行次数（不补发） | PASS |
| F11/F12 | 回滚删净 helper，`course-attempt` 回到不产碎片 | PASS |

> 夹具口径修正（如实记录）：F6 原用「英语」第二条 `course-attempt`，统一去重后变成 `duplicate_course` 假失败 —— 这正是新行为生效的证据，故把该夹具科目改为「语文」，而不是放宽断言。

---

## 三、跨月月测：自动资格，不是"放宽月份"

### 3.1 缺陷

原候选只允许「题卷月份 == 北京时间当月」。11 月课程在 12 月才补完、11 月月底测评只能在 12 月做时，会被判 `MONTH_NOT_CURRENT` —— 这不是业务规则，是闸门写窄了（工作单要求「跨月继续上月剩余课程并补测后进入下月」）。

### 3.2 判定口径（全部自动，无人工步骤）

`public.r5_month_course_qualification(p_family, p_month) → jsonb`，`STABLE`、只读、`SECURITY DEFINER`、固定 `search_path`、**不授 `authenticated`/`anon`**：

1. `p_month` 必须是 `YYYY-MM`；
2. `p_month > 当前北京月` → `FUTURE_MONTH`（没有「提前交下月卷」的口子）；
3. 该家庭在该月必须有**真实课程记录**（`course-attempt` / `answer`）→ 这是「已批准历史课程资格」的可验证代理：孩子确实按这份课表学过那个月；
4. 课程归属月解析：记录自带 scope（`YYYY-MM-DD`、跨月键 `YYYY-MM:dd`）优先，退化时才用 `created_at` 北京月 + `learning_day`(1..30)；
5. 返回 `rows / covered_days / subjects` 供主管核对。

**没有**引入任何「家长手工审批」表或字段（`RPC-S12` 显式断言函数体内不含 approval / parent_correction 依赖）。

**明确不做的事（需主管确认，不自作主张）**：
- **不**把「该月 30 天全勤」当资格前置 —— 生产实测一个月的真实作答行只有 ~18 天量级，硬套 30/30 会把合法跨月月测永远拒掉；
- **不**改「月底测评在课程完成后才能进」的时序闸门（仍由前端既有学习闸门控制）；
- **不**因为跨月就放宽 80%、不放宽四科、不放宽答案键/题量/证据校验。

### 3.3 闸门变化（仅一处 if 分支）

```sql
IF v_kind = 'monthly' THEN
  IF v_paper_month <> v_now_month THEN
    IF v_paper_month > v_now_month THEN RETURN 'MONTH_NOT_CURRENT'/FUTURE_MONTH; END IF;
    v_qual := public.r5_month_course_qualification(p_family, v_paper_month);
    IF NOT qualified THEN RETURN 'MONTH_NOT_QUALIFIED' (reason/covered_days); END IF;
  END IF;
```

### 3.4 实测（PGlite，`db/isolated/run-assessment-rpc.mjs`）

**26 PASS / 0 FAIL**（上一轮 23 + 本轮 3，A15 拆为 4 条）：

| ID | 场景 | 结果 |
|---|---|---|
| A15a | 上月题卷 + 该月有真实课程记录 → 自动资格成立 → `RECORDED`，`record_type=monthly-exam`，`month=上月` | PASS |
| A15b | 三个月前、该家庭零课程记录 → `MONTH_NOT_QUALIFIED` / `NO_COURSE_HISTORY` / 零写入 | PASS |
| A15c | 下月题卷 → `MONTH_NOT_CURRENT` / `FUTURE_MONTH` / 零写入 | PASS |
| A15d | `authenticated` 直接调资格函数 → permission denied | PASS |
| A1–A20 | 身份/家庭/答案键/题量/80%/幂等/低分不覆盖/补测授权/零写入/行数有界等原有 22 条 | 全 PASS |

---

## 四、补测归属：原课程月（前端）

**缺陷**：`v6/makeup-assessment.html` 有 4 处 `D.month || '2026-11'` 写库归属，`D` 是 `monthly-assessment-data.js`。数据文件随月份升级到 `2026-12` 后，12 月补 11 月 21 日的课会被写成 **12 月**：

- 服务端补测授权是按 11 月发的 → `MAKEUP_GRANT_MONTH_MISMATCH`；
- 换设备按 11 月恢复 → 读不到；
- 12 月月度统计被塞进一条 11 月补课。

**改法**：`v6/r5/makeup-records-client.mjs` 新增 `resolveCourseMonth({schedule, data})`，判据顺序

1. 排课表 `month`（`november-subject-schedule.js` 的 `'2026-11'`）—— **权威**；
2. 排课表 `days[].date` 前缀；
3. 数据文件 `courseMonth`（显式原课程月字段）；
4. 数据文件 `month`（旧行为兜底）。

返回 `{ month, source, conflict }`；`month` 非法 → `null` → 页面 `COURSE_MONTH_UNRESOLVED` **fail-closed 拒绝读写**（不按旧默认月静默写入）；`conflict=true`（课表月 ≠ 数据文件月）→ 页面把提示写进 `#mode`，不静默二选一。页面 4 处硬写全部替换为 `courseMonth()`，模块块用 `resolveCourseMonth` 解析并挂到 `globalThis.__V6_MAKEUP_MONTH__`。

**测试**：`tests/makeup-detail-sync.test.mjs` **14 PASS / 0 FAIL**（新增 M13 五组解析用例 + M14 页面接线断言）。

---

## 五、未完成与阻塞（如实列 null）

| 项 | 状态 | 原因 / 下一步 |
|---|---|---|
| 真实页面 → RPC → **另一设备恢复** | **null（未验）** | 候选 RPC 只存在于 PGlite 内存库；生产网关域名固定（`normal-goose-…api.tcloudbasegateway.com`），本机没有该环境的家长 JWT，也无法把浏览器指到内存库。**真实浏览器与 playwright-core 本机可用**（`ms-playwright/chromium-1148`），缺的是一层 `POST /v1/rdb/rest/rpc/<name>` → PGlite 的本地兼容层；建这个层需要把 RPC/读回两张表在 Node 侧桥接，属下一轮独立增量（约需新建 1 个 shim + 1 个 playwright 脚本）。本轮**未**用假 rdb 冒充"真实页面"。 |
| 生产只读入口 | null | 本轮 CloudBase MCP 不在会话内；未做任何生产查询。上一轮实测事实（函数体、ACL、`to_regclass`）仍为最近一次真值。 |
| 真机 Safari/PWA 三设备 | null | 无真机。 |
| 12 月真实课表 / 月底题卷 | 缺 | 需老板批准内容；候选不造题。 |
| 碎片「派生达标」是否算规则变更 | 待裁决 | 仍等主管；候选只做兼容，不补发。 |
| `cloud-day-alignment` device_ahead 语义 | 待裁决 | 不影响发布（上一轮已定位为陈旧断言）。 |

---

## 六、回滚

| 补丁 | 回滚 | 边界 |
|---|---|---|
| `db/candidates/20261211_fragment_derived_claim.sql` | `..._rollback.sql`：原函数逐字节还原 + `DROP FUNCTION r5_record_reward_eligible` | 不触碰表/数据/配置；`CREATE OR REPLACE` 保留既有 ACL |
| `db/candidates/20261211_r5_assessment_rpc.sql` | `..._rollback.sql`：`DROP r5_child_assessment_best` / `r5_child_record_assessment` / **`r5_month_course_qualification`** | 行数据默认保留（第二段 DROP TABLE 仅隔离库） |
| `v6/makeup-assessment.html` + `v6/r5/makeup-records-client.mjs` | 回退这两文件 + SW `VERSION` 回 `20261211-v6-assessment-key` | 已装机设备靠 SW 版本变化重新取脚本 |

**回滚不涉及**：生产答案键函数（一个字节未改）、`r5_reward_config` 配置行、`growth_learning_records` 历史行。

---

## 七、本轮未做的事（避免误读）

- 未执行任何生产 DDL、未建表、未写任何生产行、未改 main、未合并、未部署；
- 未新增家长手工审批流程，未改 80%/四科阈值，未改「低分不覆盖高分」；
- 未补发历史碎片，未把 32 条 `verify OK` 当达标；
- 未动冰川冻结范围、未动赛车候选、未碰 Issue26/29。
