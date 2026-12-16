# 碎片结算返工（SUPERVISOR-SHARDS-REVIEW-20261216 / 指令 7755547874）

- 审核对象：交付 `7703682040` / 候选 `47658e90d3d00540f8aeccb4bb1dd83a19435459`
- 范围：仅碎片设备通道结算与隔离测试；**不合并、不部署、不写生产**；月测（含历史 manifest）保持不动；旧候选 `4de4335f` 不合并；服务端 60% / 每日 2 / 保底 5 / 不补往日规则不变。

## 四条返工对应的最小修正

1. **统一结算入口 + 跨页并发**
   - `v6/r5/reward-hook.mjs` 新增 `settlePending(reason)`（对账 + 顺序逐条领取，一次只弹一个奖励），并让 `resumeRewardQueue()` / `reconcileToday()` 全部经同一门（本页 Promise 链串行 + 跨标签页 `navigator.locks` 互斥）。
   - `v6/r5-bridge.js` 启动不再直接调用 `resumeRewardQueue`；所有结算（启动 / 交卷派生 / 定时 / 联网 / 前台 / pageshow）统一经 `r5KickSettlement → settlePending`。
   - 明确边界：无 Web Locks 的旧浏览器无法强制跨页互斥，此时显式依赖服务端幂等（`ALREADY_CLAIMED` / `duplicate_course`），客户端不写余额、不自行发奖。
2. **节流时间只在成功后落盘 + 真实入口自动恢复**
   - `v6-fragment-reconcile-at` 从「请求前写」改为「结算 `status === 'OK'` 后才写」；断网/500 不写，下一次定时（60s）、`online`、`visibilitychange` 前台事件立即重试。
   - 定时器、联网、前台、启动四条真实入口均接入 `r5AutoRecover`；不再依赖测试手动 drain。
3. **测试可移植 + N4 断言**
   - `db/isolated/run-device-fragment-e2e.mjs` 移除固定盘符/用户名/缓存路径：`createRequire(import.meta.url)`、`PLAYWRIGHT_PATH` / `require('playwright')` / 动态 npx 缓存查找、`CHROMIUM_PATH` / 动态浏览器目录查找、`V6_DIR` A/B。
   - N4 断言 `settlementRuns` 增量 = 2、`pending-list` 增量 = 2、最大并发 = 1（两个真实触发：联网恢复 + 交卷派生）。
   - 新增 N7–N12：启动失败不写节流→重开自动恢复；online / 前台 / 60s 定时器自动恢复；双页面并发（Web Locks 串行）与无 Web Locks 回退（服务端幂等不重复发奖）。
   - 输出 JSON 带 `generated_at/node/platform/playwright/tested_commit/total/pass/results`，不含私有绝对路径。
4. **移除无关月测 manifest 修改**
   - `docs/v6-monthly-release-manifest-20261213.json` 已还原为与 `origin/main` 完全一致（累计 diff 0 行）。

## 可移植运行方式

```bash
# 在仓库根目录；Node >= 20；本机有 Playwright（可 require 或设 PLAYWRIGHT_PATH）
node db/isolated/run-device-fragment-e2e.mjs --json evidence/DEVICE-FRAGMENT-E2E-20261216.json
# 可选：PLAYWRIGHT_PATH=<playwright 模块目录>  CHROMIUM_PATH=<chromium 可执行文件>  V6_DIR=<另一份 v6 目录>
```

## 实测结果（真实 Chromium，隔离网关镜像，不触网/不写生产）

- `DEVICE-FRAGMENT-E2E 23/23`（E1–E11、N1–N6 回归 + N7–N12 新增）；连续 3 次运行均 23/23。
- 实际测试 JSON：`evidence/DEVICE-FRAGMENT-E2E-20261216.json`。
- 既有碎片单测：`family-fragment-client-flow`、`fragment-reward-status`、`fragment-rpc-compat`、`reward-approval-boundary` 4 项通过；`v6-reward-event`（正则字面量断言）与 `v6-v2-fragment-contract`（缺 v2-source 夹具）为 main 既有失败，本轮未改其测试/夹具。

## 限制

- 跨标签页互斥依赖浏览器 Web Locks；不支持时靠服务端幂等兜底（N12 已实测：并发 pending-list=2、claim 3 次、最终仍 2 片/2 掉落）。
- 隔离网关为生产契约镜像，不代表真实线上写入；正式合并/部署/生产写入仍待主管审核后集中授权。
- 真机三设备（妈妈手机/外婆手机/iPad）未纳入本轮，仍为 null。
