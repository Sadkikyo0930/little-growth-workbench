# 月测发布前最后两处接线修复 — 会话入口 / 禁旧直写（2026-12-13）

- 指令：`7670120270`（SUPERVISOR-RELEASE-FINAL，`2026-12-13T09:55:50Z`）
- 领取回执：`7670195085`（唯一一次）
- 基线：`80c72d9b`（`work/ago-real002-20261213-release-gate`）
- 本轮：只做两项接线修复 + 一次真实页面会话最小闭环；不重跑隔离数据库全套、不新建试玩、不重跑原 80 题。

## 1. 修的两处硬阻塞

### A. 页面交卷从来没有 auth（生产必 `NO_AUTH`）

现状（生产只读核查结论）：`submitPicks` 不传 auth；`__V6_R5_AUTH__` 全仓**只读未赋值**；
页面在 `__V6_ASSESSMENT_RPC__=true` 时已接管交卷（先 `return`，不回落本地）→ 成绩双丢，提示语却写「只留本机」。

修复：新增 `v6/r5/page-auth.mjs#ensurePageAuth()`，把**既有唯一身份入口**接起来：

```
ensureFamilyIdForPage（CloudBase 会话 → growth_family_members RLS → family_id）
  → identity.mjs#currentAuth（同一个已初始化 app 的 auth 句柄，不新建会话）
  → globalThis.__V6_R5_AUTH__（resolveAuth 本来就认它）
```

- 只有本轮在线验证成功才返回 `ok:true` 并赋值 auth；明确拒绝（NO_SESSION/NO_MEMBER）**不缓存**；
- 离线（本机缓存 uid）返回 `offline:true`，因为离线上传本来就被禁止；
- 三科页 / 英语页 / hub / 首页入口全部改走这同一入口；家庭不一致 → `IDENTITY_MISMATCH`，不提交；
- 失败语义：界面「成绩未保存 / 未上传」+ 按钮恢复为「重试交卷」，作答保留；重试会重新验证身份。
- 本文件不含任何令牌 / 账号 / 环境密钥字面量（静态断言 C4 覆盖）。

### B. hub / 页面初始化仍会建旧直写传输

`__V6_MONTHLY_PROD_SYNC__` 同时打开 hub 的 `openProductionMonthlySync` →
`growth_learning_records` 拼行直插 → 生产 `authenticated` 只有 SELECT → 42501 → hub 锁死。

修复：三科页与 hub **不再调用** `openProductionMonthlySync`（静态断言 C1）；生产成绩只走月测 RPC，
隔离轨传输保留；页面暴露 `window.__V6_MONTHLY_TRANSPORT__ = {directWriteDisabled:true, useRpc:true, ...}`。

### C. 闭环里才暴露的第三处：设备标识恒为空

页面读 `v6-device-id`，而**全仓从未有代码写这个键**；V6 真实设备键是
`v6-family-sync-device-id`（`r5-bridge.js#deviceId()` 写的 16 位十六进制）。
空串在客户端就被 `validateSubmission` 拦成「提交内容不完整」（服务端也会 `BAD_DEVICE` 零写入）。

修复：`page-auth.mjs#ensureDeviceId()` —— 既有键优先，缺失时生成 16 位十六进制并沿用既有键名。
**限制（如实）**：服务端 `r5_device` 是否已登记这台设备，客户端无法判断；未登记时 RPC 返回
`DEVICE_REVOKED`（零写入），页面照实显示「未保存」。生产登记状态本轮 **null**（未做生产只读查询）。

## 2. 最小闭环（真实 Chromium，一次）

`node db/isolated/run-page-session-closure.mjs` → **16/16 PASS**

| # | 断言 | 结果 |
|---|---|---|
| A1 | 跨月补完 → 原月份月测开放（真实锁判定） | PASS |
| A2 | 交卷显示服务端分数 20/20 = 100/100 | PASS |
| A3 | 网关收到 1 次 RPC 交卷且带 `Bearer`（非匿名、非 `__V6_R5_TOKEN__`） | PASS |
| A4 | `POST/PATCH growth_learning_records` 直写次数 = **0** | PASS |
| A5 | 页面确实写入 `__V6_R5_AUTH__` | PASS |
| A6 | hub：`directWriteDisabled=true`、无生产直写传输 | PASS |
| A7 | hub 从云端读回 best（同一条 auth 入口，restored=4） | PASS |
| A8 | 首页 `bestRestore.attempted && ok` | PASS |
| B1–B3 | 无会话：如实「未保存」+ 按钮「重试交卷」+ 网关**零**交卷请求 | PASS |
| B4 | 恢复会话后重试 → 服务端判分保存成功 | PASS |
| C1–C4 | 三页无 `openProductionMonthlySync`、交卷仍走同一 `submitPicks`、三页都用 `ensurePageAuth`、RPC 模块无令牌字面量 | PASS |

**测试替身边界**：本机没有老板登录凭据，CloudBase 会话用 `window.cloudbase` 替身注入；
网关是脚本内内存 stub（按 PostgREST/RPC 契约应答，按真实题库答案键算分）。
因此本轮证明的是**接线、失败语义、无直写**；**不**证明真实账号端到端（需老板真机登录）。

观察（只报未改）：hub 打开时会调用 `r5_fragment_member_weekly_claim`（碎片周领写 RPC）。
该路径属既有碎片模块（`r5/member-fragments.mjs`），不在本次两项范围；本轮未改，请主管决定是否单列。

## 3. 一次正式上线授权清单（需要老板**一次**明确授权）

| # | 操作 | 现状 | 说明 |
|---|---|---|---|
| O1 | 执行 3 份月测 DDL（注册表 / legacy 覆盖 / RPC） | 生产 9 对象 + 触发器**全部不存在**（只读实测） | 首次创建；顺序 registry → legacy → RPC |
| O2 | 置 `__V6_ASSESSMENT_RPC_ENABLED__=true` | 未开 | 传输闸门 1/2 |
| O3 | 置 `__V6_MONTHLY_PROD_SYNC__=true` | 未开 | 传输闸门 2/2；**本轮起不再触发任何直写** |
| O4 | 置 `__V6_ASSESSMENT_RPC__=true` | 未开 | 页面接管交卷 + hub/首页 best 读回 |
| O5 | O2–O4 **同一次**注入并发布页面 | — | 只开一个会：页面接管却无端点，或 hub 锁死（旧版） |
| O6 | 发布 32 文件增量 + SW `20261213-v6-session-closure` | 候选分支，未合并 | 含 3 页、entry、rpc、page-auth、sw |
| O7 | 设备登记确认（可选但建议） | **null** | 生产 `r5_device` 是否含目标设备未查；缺登记会 `DEVICE_REVOKED` 零写入 |

回退口径（不变）：**同关三个开关 + 前端回退 + 保留数据**；禁止直接 DROP。
`r5.allow_drop` 默认 false；上线后若已产生成绩，只关闭开关/回前端，表与函数 ACL 保留。

## 4. 仍然阻塞 / 未做（不谎报）

1. 生产 DDL / 三开关 / 合并部署 — 全部**未执行**，等老板一次授权。
2. 真实账号端到端（老板真机 Safari/PWA 三设备）— **null**，本轮用替身会话。
3. 生产 `r5_device` 设备登记状态 — **null**。
4. 碎片周领 RPC 在 hub 初始化时的写行为 — 只报未改。
