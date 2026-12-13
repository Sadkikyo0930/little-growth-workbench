# 原四科 11 月月测 · 有条件正式发布（2026-12-13）

- 指令：`7671702940`（`SUPERVISOR-MONTHLY-CONDITIONAL-RELEASE-20261213-7670332116`，`2026-12-13T11:53:21Z`）
- 领取回执：`7671821099`（唯一一次）
- 候选基线：`6b60125df72dfcd8ce1f37d292baeae27a32a789`（`work/ago-real002-20261213-session-closure`）
- 发布范围：V6 原四科月测（不含独立日课补测页/日卷题库/周测兜底/碎片 DDL/赛车/冰川），不改 80 题与 80% 闸门

## 1. 发布前两项核实

### A. 正式家庭设备登记与可用会话（只读）

生产 `queryPgDatabase`（只读 SQL）实测：

| 项 | 结果 |
|---|---|
| `r5_device` 总行数 | 35 |
| 正式家庭 `little-growth-family-001` | 7 台设备（1 台已撤销 probe），3 名成员（`growth_family_members`） |
| 活跃设备 | 「妈妈的手机」`last_seen=2026-12-13 20:01:24+08`（≤2 分钟）｜「妈妈手机」19:59:43｜「外婆的手机」19:44:58 |
| 「生日赛车 iPad」 | `last_seen=2026-11-22`（当前不在线，登记仍有效） |
| 最近真实学习写入 | `answer` 506 条 / 最近 2026-12-12 19:13+08；`course-complete` 11 条 |

结论：设备登记**存在且在线心跳活跃**（会话可用性的间接证据）；账号会话本身不可代表（不索取凭据），
因此「可用会话」按**设备心跳 + 最近真实写入**判定为可用，真机登录仍由老板验收。

### B. 英语上传失败是否保留原作答并可重试（独立核实，先复现后修）

新脚本 `db/isolated/run-en-upload-retry.mjs`（真实页面 + 真实 `assessment-page-rpc.mjs` + 内存网关，
首次提交注入 HTTP 500，CloudBase 会话用 `window.cloudbase` 替身）。

**修复前 5/7 失败 2 项**：

| 断言 | 结果 |
|---|---|
| E1 本机成绩已保留（`v6-english-monthly-exam-v1` 1 条） | PASS |
| E2 失败时如实说「云端未保存」 | PASS（但文案又写「可重新交卷」——却没有该控件） |
| E2b 网关收到 1 次失败提交 | PASS |
| E2c 失败时持久化「题目+选项」 | **FAIL（null）** |
| E3 结果页有「重新交卷」控件 | **FAIL（唯一按钮是「重新测试（新一轮）」＝重答整卷）** |

判定：确属缺陷 —— 上传失败后只能重答整卷，且提示语谎称「可重新交卷」。

**修复（仅此一处）**：`v6/english-monthly-assessment.html`
1. 交卷时**先**把「题目 + 每题选择」写入 `v6-en-monthly-pending-upload-v1:2026-11`，再调既有
   `ensurePageAuth → submitPicks` 链路；
2. 失败时结果页出现「重新交卷（无需重答）」，重试**复用已存作答**，不回题目页、不重答；
3. 重开页面若仍有 pending → 首页显示「上次的成绩还没上传」卡片 + 同一按钮；
4. 上传成功清除 pending；本机成绩记录、题库、阈值、80% 闸门、成绩覆盖规则**一律未改**。

**修复后 15/15**：E0–E6d 全绿（含「重开页面仍可重试」「重试不回题目页」「成功后清 pending」）。

## 2. 三个开关的同一次启用方式

新增唯一开关文件 `v6/r5/release-flags.js`（三科页 / 英语页 / 月测中心 / 首页各一行 `<script>` 引入）：

```
__V6_ASSESSMENT_RPC__ = __V6_ASSESSMENT_RPC_ENABLED__ = __V6_MONTHLY_PROD_SYNC__ = ON
```

- 三开关**只允许整体切换**：半开态＝页面接管但无端点（丢分）或 hub 锁死（已实测过的故障）。
- 回退：把 `ON` 改 `false` 重传本文件（三开关同关）→ 前端回退上一版 → 保留数据库与已有成绩，禁止 DROP。
- `v6/sw.js` 升版 `20261213-v6-session-closure` → `20261213-v6-monthly-release`，并把开关文件加入预缓存
  （`CORE_FILES` 用 `Promise.allSettled` + `response.ok` 判定，缺文件不阻断安装）。

## 3. 发布清单

`node tools/build-monthly-release-manifest.mjs`：**33 文件**（原 32 + 开关文件 1），字节与 sha256 逐项记录于
`docs/v6-monthly-release-manifest-20261213.json`；`--check` 通过（无漂移）。

SQL 顺序（既有授权，未改文件内容）：`20261211_r5_monthly_paper_registry.sql` →
`20261212_r5_course_day_covered_legacy.sql` → `20261213_r5_monthly_assessment_rpc.sql`；
发布前 `20261213_r5_monthly_presnapshot.sql` 安全快照，回滚用 `20261213_r5_monthly_restore_guarded.sql`（按 run_id 还原 + 条件 DROP）。

## 4. 边界

只发布原月测；不混入日课补测 DDL、赛车同步/碎片/冰川候选；不改 80 题口径、不重跑全量、不新建试玩、不伪造孩子成绩。
