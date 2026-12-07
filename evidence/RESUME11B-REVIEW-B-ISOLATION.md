# RESUME-11 REVIEW-B 返工证据（候选，未合并 / 未部署）

- 响应指令：SUPERVISOR RESUME-11 REVIEW-B，评论 **7470807953**（2026-12-07T03:27:53Z）
- 领取回执：**7471352735**（2026-12-07T04:02:30Z，唯一）
- 基线候选：`df464810df87c4d40fadcae694f2ebc3f5bddd5a`（分支 `work/ago-wb-real-002-resume11-review-v6-fragment-20261207`）
- 本轮候选分支：`work/ago-wb-real-002-resume11b-isolation-20261207`（基于 df464810，最小增量，不合并 main）
- 本轮本机执行：node v22.23.4；无真实浏览器 / 截图 / 录屏 / 真机工具（均填 **null**，未安装软件）

## 一、主管指出的缺口与本轮修复

| REVIEW-B 缺口 | 本轮修复 | 证据测试 |
|---|---|---|
| `r5-fragment-isolated.html` 在 `start` 返回 `DISABLED` 后仍无条件 `await refreshGarage()`；按钮可直接 `loadState/enqueuePending`；守门未安装时可能触生产 | HTML `<head>` 增加 **classic inline script**，在任何 module import 之前安装默认拒绝 fetch；`refreshGarage` / study / run / refresh 全部先 `assertIsolatedArmed()`；`v6-fragment-reconciled` 回调先检查 armed；DISABLED 不刷新车库、不派发刷新事件 | 测试 1、2、5 |
| 家庭默认回退 `R5_CONFIG.familyId`（可能正式家庭） | `family` 必须显式 URL 参数；拒绝正式家庭 ID `little-growth-family-001`；不读取 `r5_family` / `r5_device` 本地正式凭证；虚拟设备用 `?d=` 显式给出 | 测试 2 |
| `gateway guarded` 用 `startsWith(base)` 无路径边界；未强制 `redirect:error`，可能跟随跳转 | 严格 `origin + 路径边界`（仅 `/isolated-r5` 或 `/isolated-r5/...`），拒 userinfo/query/hash/编码穿越/非回环；请求前复制 init 并强制 `redirect:error`（不突变调用方对象）；响应 `redirected`/3xx 再拒；底层 TypeError: unexpected redirect 归一为 `ISOLATED_GATEWAY_DENIED` | 测试 4、5 |
| `dispose` 只恢复 fetch 不恢复配置，全局状态泄漏 | `dispose()` 恢复 `R5_CONFIG.base/familyId` 原值、恢复 fetch 到默认拒绝态、disarm 总开关；stop 后所有操作零网络 | 测试 5、6 |
| 测试只测 `start`，未走真实 HTML 启动/按钮/事件 | 测试从真实 HTML 原文提取 classic guard 与 module script（import 改写为真实模块 file URL）实际执行；覆盖 DISABLED、缺参、正式家庭、按钮、事件、stop、重定向、前缀混淆 | 测试 1–8 |
| 换账号只验证 identity 不同，未证明独立队列/凭证/余额 | 两个独立 127.0.0.1 家庭服务（A/B 各自 cloud/archive/claimed/queue）；实证 A 旧档恢复不影响 B、B 结算不改 A、A→B→A 往返切换不串档、`family_id` 不跨服务 | 测试 6、7 |
| 测试服务按科目硬编码掉落，不能宣称验证真实 60% 算法 | 证据明确标注：**STUB_DROP_TABLE 语文/英语=none、数学/科学=+1；REAL_SERVER_60_PERCENT_ALGORITHM=NOT_VALIDATED**。不宣称验证服务端概率 | 测试输出末行 |
| 接入真实首页学习完成与车库生命周期 | 隔离页现调用真实 `enqueuePending`（`family-auto-sync.js` 的 `enqueueVerifiedCourse` 为同一函数别名）→ 真实 `bootstrapWithReconcile` → 真实 `loadState/buildProgress`，并由真实 HTML `run/refresh` 按钮与 `v6-fragment-reconciled` 事件驱动 | 测试 3、4 |

### 额外发现并修复（本轮必要最小改动）
- `fragment-client.mjs` 在模块顶部捕获 `R5_CONFIG.base/familyId`。ES module import 是 hoisted，真实 HTML 的 import 会在 `start()` arm 网关之前执行，导致顶部捕获到**正式网关地址**，隔离放行永远不可能命中。改为调用时读取 `baseOf()/familyOf()`；生产路径配置不变时行为等价。该文件为最小增量修改，未改概率、闸门、成绩覆盖或任何规则。

## 二、实际测试输出（本机实跑）

```
PASS HTML DISABLED path: zero network, zero queue writes, all buttons inert
PASS production family and prefix-confused gateway are denied before any request
PASS real isolated HTML startup: ARMED, real gateway config, only family A requests
PASS strict path boundary: /isolated-r5-evil/ prefix confusion denied, target zero hits
PASS forced redirect:error: caller init untouched, 302 target endpoint zero requests
PASS real lifecycle: enqueueVerifiedCourse -> HTML run button -> reconcile -> garage refresh
PASS old-archive restore in isolated family A via guarded fetch + real refresh button
PASS stop via real button: disarmed, config restored, subsequent events/buttons zero network
PASS independent family B: separate queue/cloud/archive, no cross-family leakage
PASS rapid switch A->B->A: identity and queue do not cross families
STUB_DROP_TABLE: 语文/英语=none, 数学/科学=+1; REAL_SERVER_60_PERCENT_ALGORITHM=NOT_VALIDATED
PASS all observed network stayed on strict isolated path for correct family
ALL 11 REVIEW-B ISOLATION CHECKS PASSED
```

既有回归（同一候选源码，均实跑）：
- `fragment-real-modules-isolated.test.mjs`：11/11 PASS
- `fragment-reconcile-bootstrap.test.mjs`：12/12 PASS
- `fragment-study-to-garage-e2e.test.mjs`：10/10 PASS
- 合计 **44/44 PASS**

## 三、限制与未决事项（如实）

1. **真实浏览器 / 截图 / 视频 / 真机 = null**：本机无可获取浏览器工具（Chrome/Edge/Firefox/playwright/puppeteer/ffmpeg 均未安装），未安装软件。测试用 Node 22 + 本机 DOM 桩执行真实 HTML 源码，不等同真实浏览器渲染。
2. **服务端真实 60% 掉落算法未验证**：隔离服务按科目硬编码；真实算法需主管/老板在受控环境另行验收。
3. **真实 `v6/index.html` + `v6/assemble-center.html` 整页联调仍开放**：真实首页完成路径 `family-auto-sync.js` 会写生产 `growth_learning_records`，本轮安全边界禁止写生产数据库，因此未在该路径上运行；本轮以真实隔离页调用同一入队函数与真实车库读取模块替代。是否放宽该边界须主管明确指令。
4. `bootstrapWithReconcile()` 仍为候选接线，是否接入生产首页由主管审核决定；未合并、未部署、未写生产存档/金币/碎片/权威 ledger。
5. 历史漏领按 REVIEW-B 要求仅只读评估、未补发。
6. 赛车 P0 跨设备同步、V6 四科月底测评与跨月补测、冰雪 3D 赛道 P1、月测阈值（待老板裁决）均未在轮次内推进；本轮优先处理 REVIEW-B「必须先修」的安全阻断，未声称完成。

## 四、安全边界确认

- 两仓 main 未改；候选仅为新分支最小增量；未合并、未部署、未开 PR。
- 未新增授权 / Token / 软件 / 额度；未改安全配置；未改调度；未碰 Issue26/29、CORE003、黄金渔港；未关机。
- 隔离服务仅监听 127.0.0.1；生产网关与 RDB 端点在守门层默认拒绝。
