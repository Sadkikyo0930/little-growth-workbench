# 碎片 C2 发布前最小核验（SUPERVISOR-SHARDS-C2-REVIEW / 指令 7757043562）

- 审核对象：候选分支 `work/ago-real002-20261214-shard-nonblock`，C2 `7ac7e49d32fc389eb7393845da678b1683dc54e4`（代码提交 C1 `475c922f` + 证据提交 C2）。
- 本轮只做发布前三项最小核验；发现问题仅做最小修复并补测试。未改奖励规则（60% / 每日 2 / 保底 5 / 不补往日）、未改月测文件；未合并、未部署、未写生产；正式发布仍需老板授权。

## 三项核验结论

### 1) 旧成功节流时间戳是否阻挡新领取失败重试 —— 确认缺陷，已最小修复

- 缺陷：`v6/r5-bridge.js` 的 `r5AutoRecover()` 只在成功（`status === 'OK'`）后写入 `v6-fragment-reconcile-at`，但**失败/异常时不会清除上一次成功留下的时间戳**。场景：启动成功领取（写入 T）→ 新完成态由交卷派生直连结算但领取失败 → 之后 60 秒定时 / 联网 / 前台 / 重开页面在 `T+10分钟` 内进入 `r5AutoRecover()` 会因旧时间戳直接返回，无法重试。
- 修复：`r5KickSettlement()` 在每次结算结果非 `OK`（或链路异常）时调用 `r5ClearReconcileThrottle()` 清除 `v6-fragment-reconcile-at`；下一次 `online` / `visibilitychange` / 60s 定时 / 启动入口可立即重试。
- 测试 N13（真实 Chromium，假时钟推进真实 `setInterval(60000)`；失败后把 `v6-r5-bridge-off=yes` 隔离掉 `run(false)` 的自动上传派生旁路，确保只经 `r5AutoRecover('timer')` 重试）：
  - 候选：失败后 `key=null`、`status=RETRY_LATER`；+60s 定时自动恢复，`reason=timer`、`status=OK`、余额 1→2、claim 3 次。
  - C2 基线：失败后旧 `key` 保留；+60s 被旧时间戳挡住，`drops` 仍 1、claim 仍 2、超时 → FAIL。

### 2) 12 次循环上限不得误报 OK —— 未发现严格误报，但状态含混，已显式化并补测

- C2 现状：`settlePending()` 在 `i === 11` 且该步为已处理状态时置 `failed = true`，返回值取最后一步 `resume.status`（例如 `CLAIMED`），**严格不等于 `OK`**，不会写节流；但 `CLAIMED` 与单条成功状态同名，调用方/日志容易误以为是正常成功。
- 最小修复：新增 `capped` 标记，12 轮用尽仍未排空时返回显式 `CAPPED_PENDING`（非 `OK`），其余状态语义不变。
- 测试 N14（13 条服务端当天未领取完成态）：
  - 候选首轮：claim 12 次、余 1 条队列、`status=CAPPED_PENDING`、不写节流；重开页面第 2 轮领完第 13 条才 `status=OK` 并写节流（余额仍受每日上限 2 约束，共 2 片）。
  - C2 基线：首轮 `status=CLAIMED`（非显式上限状态）→ 断言 FAIL。

### 3) 混合缓存旧模块 fallback 不得误报 OK —— 确认缺陷，已最小修复

- 缺陷：`r5SettleFragmentRewards()` 先把 `out.status` 初始化为 `'OK'`。当缓存中仍是旧版 `reward-hook.mjs`（有 `reconcileToday` / `resumeRewardQueue`，没有 `settlePending`）时走 `else` 兼容分支调用旧 API，**从未根据返回结果更新 `out.status`**。即使旧 `reconcileToday()` 返回 `LIST_FAILED`，`lastSettlement.status` 仍为 `OK`，`r5AutoRecover()` 因此错误写入 10 分钟节流时间戳（误报成功）。
- 修复：用 `typeof m.settlePending === 'function'` 判定新模块；旧模块 fallback 分别 try/catch 调用旧 API 并记录结果，但状态固定返回 `LEGACY_MODULE_FALLBACK`（绝不等于 `OK`），不写节流、下次继续重试。无任何函数时仍为 `MODULE_UNAVAILABLE`/`FAILED`。
- 测试 N15（路由注入旧模块契约夹具：`reconcileToday → LIST_FAILED`、`resumeRewardQueue → EMPTY`、无 `settlePending`）：
  - 候选：`status=LEGACY_MODULE_FALLBACK`、`key=null`、0 次 pending-list/claim、0 掉落。
  - C2 基线：`status=OK` 且写入节流时间戳（正是误报）→ FAIL。

## 实测

- 命令：`node db/isolated/run-device-fragment-e2e.mjs`（候选工作树）→ **26/26 PASS**（E1–E11、N1–N12、N13–N15 全绿）。
- A/B 基线：`V6_DIR=<C2 基线 v6 副本> node db/isolated/run-device-fragment-e2e.mjs` → **23/26**，失败项恰为 N13、N14、N15；证明三条新增用例能抓住对应缺陷且未依赖测试自身旁路。
- 既有碎片单测结果与 main 既有失败一致（未改其测试/夹具）；月测文件/matrix 未动。
- 证据 JSON：`evidence/DEVICE-FRAGMENT-E2E-20261216.json`（真实 Chromium；隔离网关镜像不触网、不写生产）。

## 变更文件

- `v6/r5-bridge.js`：节流清理 + 旧模块 fallback 不报 OK。
- `v6/r5/reward-hook.mjs`：12 轮上限显式 `CAPPED_PENDING`。
- `db/isolated/run-device-fragment-e2e.mjs`：新增 N13/N14/N15 与隔离夹具（`extraRecords` / `legacyRewardHook`）。
- `evidence/DEVICE-FRAGMENT-E2E-20261216.json`：26/26 实际运行输出。
- 本说明文档。

限制：隔离网关镜像依据生产只读契约，不等于线上真实写入；正式合并部署与生产写入待老板授权后按集中流程执行。
