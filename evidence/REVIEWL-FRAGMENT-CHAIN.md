# REVIEW-L 第2项 · V6 碎片真实链路（3 → 4 片，真实浏览器）

响应 SUPERVISOR REVIEW-L **7510791476** 第 2 项。基线候选 `6124dbdac85f4a79311696f3e111817a93dce566`（父候选，未合并 main）。

## 追踪到的真实链路（代码位置，只读核对）

| 环节 | 生产实现 | 证据 |
| --- | --- | --- |
| 学习完成入口 | `v6/course-attempt.js` `finish()` → 写 `v6-course-attempt-history-v1` / `v6-course-attempt-status-v1`，随后 `notifyParent` | 本仓原文，本轮真实浏览器实际调用 |
| 上传 + 派生完成态 | `v6/r5-bridge.js:2189-2209`：`r5_child_upload_rounds_v2` → `rpc('r5_child_complete_course')` → `r5SpoolFragmentRecord(comp.record_id)` → `r5KickFragmentRewards()` | 原文 2195–2203 |
| 入队与结算 | `v6/r5/reward-hook.mjs` `enqueuePending` / `resumeRewardQueue` / `reconcileToday` | 本仓原文，本轮真实执行 |
| 领取资格 | `v6/r5/fragment-client.mjs` `POST /v1/racing/fragment/claim` | 本仓原文，本轮真实执行 |
| 车库刷新 | 赛车仓 `docs/r5/r5-family-sync.mjs` `readLocalSave` / `writeLocalSave`（`lrv2.garage.fragments`）→ 车库 `碎片 i/n` | 逐字节复制，未修改 |

## 本轮实测（真实浏览器 / 本机既有 Playwright + Chromium-1148，未安装软件）

`node tools/fragment-real-chain-browser.mjs` → **8/8 PASS**：

- L-CHAIN-1 隔离入口启动，车库读服务端权威 **3 片**（复现「固定 3 片」现场）
- L-CHAIN-2/3 真实 `V6CourseAttempt.finish`（6 题 5 对）落真实本机成绩键；服务端派生 `record_id=v6c-r5dev_chain_001-complete-语文-d9-…`（客户端不自造）
- L-CHAIN-4 服务端判定：`roll=8 < 60` → drop，`frag_common 3→4`，`daily.normal=1`
- L-CHAIN-5 我的车库经赛车仓真实 `readLocalSave` 读到 **4 / 12**
- L-CHAIN-6 同一条记录重复结算 → 余额仍 4（幂等）
- L-CHAIN-7 fixture 进程重启 + 全新浏览器上下文 → 车库仍 **4 片**（服务端文件持久化 6,082 B）
- L-CHAIN-8a 缺 durable → `DISABLED / DURABLE_REQUIRED_BOOT_BLOCKED`（既有契约）
- L-CHAIN-8b 无隔离参数 → `DISABLED`，生产请求 0、fixture 生产路径命中 0

碎片测试目录：`node --test tests/fragment*.test.mjs` → **13/13 PASS**（原 6/7 文件通过）。

## 既有「6/7」失败分流（非削弱）

`tests/fragment-real-modules-isolated.test.mjs` 的 `real isolated entry` 用例在 REVIEW-J 加固（真实入口强制 durable，缺则失败关闭）之后未注入 durable 介质，因此在基线上失败。本轮处理：

1. 新增**更严格**的负向用例：删除 `__v6IsoDurable` → 必须 `DISABLED / DURABLE_REQUIRED_BOOT_BLOCKED`；
2. 原正向用例注入测试用 durable 介质后再断言 `OK`。

生产语义未变，测试断言由弱变强。

## 边界与 truthful 标注

- 服务端是**隔离 fixture**（`v6/r5/fragment-real-chain-fixture.mjs`）：实现的是仓库已批准参数语义（普通 60% / 每日上限 2 / 保底 5），随机源由 `--seed` 注入以便边界复现。生产 `r5_reward_config` 取值与云函数实现本机不可见 = **null**，不对生产算法宣称等价。
- 生产 `r5_child_complete_course` 未被调用（写生产禁止）；隔离中等价调用由 fixture 承担，客户端仍不自造 `record_id`。
- 正式根因仍未知（=null），不补发历史漏领、不改概率/闸门/成绩覆盖、不擅定月测阈值。
- 「我的车库」用赛车仓真实读取函数与真实存档键；正式游戏页需生产设备授权（r5 gate）才能启动，本轮不触生产，故 UI 容器为验收页内面板（清晰标注）。
- 真机 Safari/PWA = null。

## 可复跑

```bash
cd <工作树>
node --test tests/fragment*.test.mjs
node tools/fragment-real-chain-browser.mjs        # 需 V6_CHROME / V6_PW_MODULE / --racing 可覆盖
node v6/r5/fragment-real-chain-fixture.mjs --www .isolated-chain/www --state-file evidence/REVIEWL-fragment-chain-state.json --seed iso-seed-2 --day 9 --binding iso-chain-fam-001:r5dev_chain_001
```

截图：`evidence/REVIEWL-fragment-chain-3to4.png`、`evidence/REVIEWL-fragment-chain-after-restart.png`；
断言 JSON：`evidence/REVIEWL-fragment-chain.json`。
