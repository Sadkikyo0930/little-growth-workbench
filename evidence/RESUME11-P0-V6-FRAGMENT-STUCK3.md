# RESUME-11 P0 — V6「我的车库」碎片固定 3 片：隔离排查证据

- 指令链：7468256922 → 7468266069 → 7468275577 → **7468292928（最终澄清，以此为准）**
- 领取回执：7469731615（唯一）
- 基线：V6 候选 `8d8c4257b5cf69f6c5b30862a400664b9677262d`（RESUME-09-D），main `f6981b0fa083`（未改）
- 日期：2026-12-07

## 实机现象（按最终澄清）
- 过去两周：孩子正常完成学习、赛车金币正常增长；唯 **V6 学习平台「我的车库」碎片始终 3 片**。
- 赛车游戏车库是否显示碎片——老板尚未检查，不假定异常；赛车端仅后续联动核验。
- 碎片不是赛车比赛奖励，是 V6 学习完成后随机掉落（7468275577 纠正）。

## 端到端链路隔离核查结论（tests/fragment-study-to-garage-e2e.test.mjs，10/10 PASS）
下列节点用可注入桩真实运行，均正常：
1. 初始 3 片基线可复现；
2. 学习完成首片掉落 → 车库 3→4；
3. 概率 60% 未命中 → 不发放、保底 +1、余额不变；
4. 保底 5 次必出；
5. 重复结算/断线重试 → ALREADY_CLAIMED，幂等不重复发；
6. 每日上限 2 片，第三科 capped；
7. 跨设备旧档覆盖不回退余额；
8. 跨日记录被拒（LEARNING_RECORD_NOT_TODAY，不跨日补发）；
9. course-attempt 等非 course-complete 记录不发碎片；
10. 刷新重启后车库读云端真值（无本地副本漂移）。

服务端配置核对（db/20261114_fragment_server_authority.sql）：drop_percent=60、daily_cap=2、
pity_target=5、eligible_record_types=['course-complete']、rare_daily_cap=1——与历史批准一致，未擅改。

## 根因定位（最可能）
问题不在「结算/概率/车库显示」，而在「入队触发」缺口：
- `reward-hook.bootstrap()` 只 `resumeRewardQueue()`（消费本地待处理队列）。
- 入队只发生在两个瞬间：`family-auto-sync.js` 首次 insert course-complete 成功、
  `r5-bridge.js` 服务端派生 `r5_child_complete_course` 成功（r5SpoolFragmentRecord）。
- 若学习记录由其他授权路径落库（另一设备先传、往日补传、恢复导入），或入队那一刻
  页面被关闭/离线导致 localStorage 未写成，则本地队列为空，bootstrap 永远无任务可结算
  → 学习照常完成、金币照常增长，但碎片不增 → 表现为「固定 3 片」。
- 现有 `reconcileToday()`（按服务端 pending_list 把真实未领取记录入队）已具备补领能力，
  但只在 `fragment-reward.html?reconcile=1` 和 r5-bridge 往日补传确认路径被调用，
  不在常规页面启动链路中。

## 候选修复（最小增量，未合并、未部署）
新增 `v6/r5/fragment-reconcile-bootstrap.mjs`：启动阶段先 `reconcileToday()` 对账补领，
有新入队再 `resumeRewardQueue()`。只把服务端确认存在且未领取的 record_id 入队；
不改概率/每日上限/保底/80% 闸门/成绩覆盖规则，不本地发奖、不写生产数据；幂等、fail-closed。
- 需在页面启动脚本接线 `bootstrapWithReconcile()`（本次候选未改任何现有文件，接线待主管审核决定）。
- 隔离测试 `tests/fragment-reconcile-bootstrap.test.mjs` 6/6 PASS（含幂等、fail-closed、零新增不重复结算、规则未改断言）。

## 限制（如实）
- 真实浏览器截图/录屏/真机 = **null**：本机无可用 Chrome/Edge/Firefox/playwright/puppeteer/ffmpeg，未安装软件。
- 生产数据库/正式存档/权威 ledger 只读未写；真实云端 pending_list 与真实 r5_child_complete_course
  派生记录属云函数，不在本仓库，无法在本机独立验证真实生产数据是否落入上述缺口。
- 根因为「静态代码路径 + 隔离端到端测试」推断的最可能项，非生产日志实证；需主管在隔离页面
  用真实 `?reconcile=1` 对账复核后再判定性。
- 两个既有测试 `v6-reward-event`、`v6-v2-fragment-contract` 在**基线即失败**（文本断言过时、
  缺 v2-source 目录），与本轮改动无关；本轮未改动任何现有源文件（reward-hook/family-auto-sync/r5-bridge 与基线逐字节一致）。

## 安全边界
仅隔离研发；未合并 main、未部署、未写生产数据、未补发碎片、未改概率/闸门/覆盖规则、未扩权付费、未碰 Issue26/29、未关机。
月测阈值仍待老板裁决，未擅定。

---

## RESUME-11 REVIEW 返工（指令 7470013459，领取回执 7470392358）

### 相对上一候选的实际源码差异（仅候选分支，未合并）
1. `v6/r5/fragment-reconcile-bootstrap.mjs`（重写）：
   - 删除「请求前置 `started=true` 永久锁」；改为按家庭身份 `Map` 的**并发 single-flight**，
     同身份并发只跑一次并回 `IN_FLIGHT`，失败后同页可再次调用/在线重试。
   - **先无条件 drain 本机已有队列**，再调用真实 `reconcileToday()`；`added=0`、对账失败、
     离线重试均不再阻断原有安全消费。有新入队再 drain，逐条结算并带上限 24 防死锁。
   - 按真实返回结构聚合 `before/after`：reconcile `{status,added,unclaimed,weekly,error}`、
     resume `{status,recordId}`；`CLAIMED/ALREADY_CLAIMED/EXPIRED_OR_INVALID` 分别计数，
     `RETRY_LATER/OFFLINE_OR_BUSY/RESUME_ERROR/NOT_CONFIRMED` 标 `retryable`。
     跨日 `EXPIRED_OR_INVALID` 只计数，历史补偿 `TODAY_ONLY_READONLY_HISTORY`，不补发。
   - `attachRetryHooks()` 注册 online / visibilitychange 重试，可 dispose。
2. 新增 `v6/r5/fragment-isolated-gateway.mjs`：默认拒绝；只允许
   `http://127.0.0.1|localhost(:port)/isolated-r5/...`，其余 URL（含正式 r5 网关与 RDB）
   在 fetch 入口抛 `ISOLATED_GATEWAY_DENIED`，不改安全配置。
3. 新增 `v6/r5/fragment-isolated-entry.mjs`：无 `?isolated=1` 或网关非法时直接 `DISABLED`
   且零请求；合法时打开隔离网关、调真实 bootstrap、注册重试，并派发
   `v6-fragment-reconciled` 让车库重新 `loadState` 刷新；暴露 `window.__v6FragmentIsolation` 供复核。
4. 新增 `v6/r5-fragment-isolated.html`：隔离试玩页，按钮走**真实** `enqueuePending`
   （`family-auto-sync` 落库后同一入队入口）与 `loadState`/`buildProgress` 车库读取。
   真实 `v6MarkSubject` 是 index.html 内联函数，无浏览器环境不可直接执行 → 记录为 `null`。

### 测试（本机 node v22.23.4；仅隔离，无生产写入）
- `tests/fragment-reconcile-bootstrap.test.mjs`：**12/12 PASS**（编排层：已有队列先消费、
  对账失败仍消费、多条排空、single-flight、可恢复重试、家庭身份隔离、离线、跨日、上限、钩子、规则未改）。
- `tests/fragment-real-modules-isolated.test.mjs`：**11/11 PASS**（真实 reward-hook /
  fragment-client / fragment-contract / gateway / entry + 127.0.0.1 隔离 HTTP 服务；
  覆盖四科真实 pending→claim→云端余额→车库读取、重复运行幂等、真实 `reconcileToday` 返回结构、
  并发去重、离线保留队列、认证未就绪保留队列、换账号独立、默认拒绝、零生产请求）。
- 既有 `tests/fragment-study-to-garage-e2e.test.mjs` 10/10 PASS（桩级，保留作历史基线）。
- `tests/v6-reward-event.test.mjs` 在 main 全树上同样失败（过时文本断言），非本轮回归。

### 限制与未证实项（如实）
- 根因**仍为假设**：生产侧真实 pending_list / 是否内部已消费 / 历史两周漏领量均无法在本机独立核验；
  本轮只证明「入队缺口路径可复现且候选在隔离环境闭环」，不宣称已证实生产根因。
- 真实浏览器渲染/截图/录屏/真机 = **null**：本机无可用浏览器与录屏工具，未安装、未扩权。
- 队列键仍是现有 `v6-fragment-pending-v2`（设备本地），未擅自改存储结构；
  single-flight 与重试状态按家庭身份隔离，跨设备旧档保护仍由服务端权威余额负责。
- 生产网关零请求已由 fetch 守门 + 请求日志双重断言；候选未合并、未部署、未写生产数据。
