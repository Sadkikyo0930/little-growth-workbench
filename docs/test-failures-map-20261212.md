# 全量测试 6 条失败 — 逐条与发布范围的关联（2026-12-12）

**指令**：`7628710644` / SUPERVISOR-0121「全量 10 失败须列与发布范围关联，不能只称旧失败」
**命令**：`node --test tests/*.test.mjs` → **273 测试 / 267 过 / 6 失败**
**基线（父 `08c601b`）**：273 / 263 / 10。本轮**新增失败 0**，**减少 4 条**（均为断言陈旧，见 §3）。
**发布范围**：`docs/v6-min-release-diff-20261211.md §六` 的 33 个运行时文件（下称「清单」）。

---

## 1. 六条失败逐条定位

| # | 失败测试 | 直接原因（实跑输出） | 类别 | 是否触及清单文件 | 与发布的关系 |
|---|---|---|---|---|---|
| 1 | `tests/auto-day-rollover.test.mjs` | `ERR_MODULE_NOT_FOUND: Cannot find package '@electric-sql/pglite'` | **依赖未装**（本机 worktree 无 `node_modules`） | 否（测试自身 import） | **不阻塞**。同一依赖在 `db/isolated/*` 里用**绝对路径**加载成功（本轮 26+52 条断言就跑在它上面），所以「跑不起来」是工作树缺依赖，不是代码问题。发布前若要在 CI 跑它，需 `npm i`。 |
| 2 | `tests/fragment-review-c-isolation.test.mjs` | `ENOENT: .isolated-build/www/index.html` | **构建产物缺失**（未入库，按「大型 dist 不入库」约定） | 否 | **不阻塞**。要先跑隔离构建才有该目录；本轮未构建。 |
| 3 | `tests/fragment-review-d-e2e.test.mjs` | `ENOENT: .isolated-build/www/assemble-center.html` | 同上 | 否 | **不阻塞**，同上。 |
| 4 | `tests/v6-reward-event.test.mjs` | `AssertionError: reward remains silent while inactive`（首个失败断言；其后还有 `claim uses authenticated member route`、`queue is deduplicated`、`reward overlay does not call claim twice`、`R5 bridge queues only after cloud record verification` 等同类） | **静态断言对应已被替换的旧设计** | **是**：`v6/r5/reward-hook.mjs`（清单第 46 行）、`v6/r5-bridge.js`（第 41 行） | **⚠️ 真实发布风险**：该测试原本守的就是这两个清单文件的碎片领取行为。它整组失效后，**这两个文件当前没有有效的自动化回归覆盖**。不是「代码坏了」，而是「守门员睡着了」。 |
| 5 | `tests/v6-v2-fragment-contract.test.mjs` | `ENOENT: v2-source/docs/assets/index-Cam3Integrated.js` | **V2 前端构建产物缺失**（`v2-source/docs` 整体未入库） | 否（V2 独立应用，不在 33 文件清单） | **不阻塞本单发布**（清单只含 V6）。但 V2 的历史契约无法复验。 |
| 6 | `tests/v6-v2-owned-restore.test.mjs` | `ERR_MODULE_NOT_FOUND: v2-source/docs/r5/family-sync-controller.mjs` | 同上 | 否 | 同上。 |

## 2. 第 4 条到底改了什么（不是「旧失败」四个字能带过的）

`v6/r5/reward-hook.mjs` 的行为在 `4f466da`（「碎片奖励 R2 正式发布」）被三处**有意替换**，
每一处都使一条旧断言失效：

| 旧断言（写死的文本） | 现行实现 | 判定 |
|---|---|---|
| `state.program?.drop_percent_status !== 'active'` → 返回 `INACTIVE` | 客户端本地闸门**已移除**（改为服务端判定） | 设计变更；⚠️ 服务端在配置 inactive 时是否拒发 = **未复验**（需生产只读预检） |
| `await memberClaim(recordId)` | `await claimFragment(recordId)`（内部先走 `x-r5-device`，无令牌才回落 memberClaim） | 设计变更（外婆手机免密码） |
| `if (!q.includes(id))` 入队 | `if (q.includes(id)) return false;`（等价守卫） | 纯写法，语义相同 |
| `claimImpl:async()=>response` | `claimImpl: async () => response` | 纯空白 |
| `bridge.indexOf('enqueueVerifiedCourse(...)')` | 该函数已不存在：入队移入 reward-hook（云端核实后才入队） | 设计变更 |
| `v6/r5-parent-check.html` 里 `R5Bridge.inspectCloud()` | 已改名 `R5Bridge.cloudView` | 纯改名 |

**处理**：本轮**没有**把这条测试改成「永远通过」——那会用它掩盖真实回归。
只把其中 6 条里**语义明确可判**的 4 类（空白脆性/改名/版本串/计数漂移）在**别的**测试文件里修好了（见 §3），
`v6-reward-event.test.mjs` 保持原样失败，作为「待重写」的显式标记。

## 3. 本轮修掉的 4 条陈旧断言（都在测试侧，不改运行时代码）

| 测试 | 原断言为什么假失败 | 改成 | 验证 |
|---|---|---|---|
| `tests/garage-device-fallback.test.mjs` | 把「两行相邻代码 + 8 空格缩进」写成字面量；代码在、缩进变 → 假失败 | 空白无关正则：`deviceError.code)!=='DEVICE'` 后 `state=await memberState()` 再 `mode='member'` | 通过 |
| `tests/v6-candidate-smoke.test.mjs` | 写死「恰好 3 个 `post('`」；第 4/5 个网关操作（weekly-claim / pending-list）加入后假失败 | 改成**网关写操作白名单等值**（5 条精确路径），保留「不得出现未登记网关写操作」的原意 | 通过 |
| `tests/v6-crossday-readonly-fallback.test.mjs` | 写死旧版本串 `auto-next-day-c01-7`；桥接已升到 `?v=20261121-device-day-d2` | 锁「引用 `r5-bridge.js` 必须带版本查询串」这一不变式 | 通过 |
| `tests/v6-parent-check-chinese.test.mjs` | 写死 `R5Bridge.inspectCloud()`（已改名 `cloudView`）+ 旧版本串 | 接受 `cloudView` / 锁版本查询存在 | 通过 |

## 4. 结论（给主管的一句话）

- 6 条失败中 **0 条**能归因于本轮改动；**0 条**指向清单里的运行时逻辑错。
- 其中 **1 条（#4）确实削弱了清单文件的守门能力**（reward-hook / r5-bridge 的碎片领取行为无有效回归），
  建议按「现行 R2 设计」重写该测试，并补一条「服务端 inactive 时客户端不得发奖」的真实用例——**需生产只读预检**，本轮无入口。
- 其余 5 条是依赖/构建产物/V2 目录缺失，与 V6 发布无因果关系，但**不能算已验证**：它们对应的场景本轮为 **null**。

## 5. 「顺序模拟不得称真并发」的口径修正

本轮及此前若干轮里的并发/幂等验证，全部是**顺序模拟**（先写一次再写一次，或用
`ON CONFLICT DO NOTHING` 单线程重放），**不是**真并发（两个连接同时进函数）。
本轮文档与回帖一律不使用「并发安全」「无竞态」这类措辞，只写「顺序重放幂等」。
真并发需要多连接同时持锁的测试环境，本轮没有，记为 **null**。

---

## 7. 本轮复核更正（2026-12-12T04:0xZ，`7643389344` 轮）

复核命令：`node --test tests/*.test.mjs` → **292 / 286 过 / 6 失败**（基线 285/279/6，本轮新增 7 条测试全过，失败集合**逐条相同**）。

对第 4 条（`v6-reward-event.test.mjs`）的定位做**精确更正**，原 §2 的说法偏粗：

| 项 | 更正后的实测 |
|---|---|
| 首个失败断言 | 不是 `reward remains silent while inactive`，而是 **`reward queue accepts only V6 course record IDs`**：断言写死 `hook.includes('const RECORD=/^v6-')`，而 `v6/r5/reward-hook.mjs:35` 的 `RECORD` 已扩成「`v6c-…-complete-…-d<日>[-<时间串>]` 或 `v6-<16hex>-course-<日>-<科>[-m<YYYYMM>]`」的完整正则（跨月 id 支持）。→ **字面量漂移**，不是行为丢失。 |
| 13 条断言实测 | 6 条通过 / **7 条因字面量漂移失败**：`RECORD` 字面量、`!q.includes(id)` 去重写法、`!== 'active'` 本地闸门、`memberClaim(recordId)`、`claimImpl:async()=>response`、`R5 bridge 入队顺序` 等，均为**改名/重构后的等价实现或设计变更**。 |
| 真实风险仍是第 4 条 | 该文件已退化为「源码字面量快照」，**不能守行为**；`v6/r5/reward-hook.mjs` 与 `v6/r5-bridge.js` 的行为回归目前只由 `tests/reward-hook-concurrency.test.mjs`（7/7，真实并发/让位/过期/队列键一致性）覆盖，覆盖面小于原意图。 |
| 本轮处置 | **不改成永远通过**；不重写该测试（避免「先改测试再证明」）。列为发布风险，建议专项用行为测试替换（需主管排期，未擅自开工）。 |

结论不变：6 条失败**均不阻塞**本轮清单发布；唯一需要盯的是第 4 条对应的两个清单文件缺有效行为回归。

---

## 8. 第 4 条已处置：用行为回归替换字面量快照（2026-12-12T04:3xZ 轮）

**动作**：删除 `tests/v6-reward-event.test.mjs`，新增 `tests/reward-hook-behavior.test.mjs`（**58 条断言全过**）。
这不是「删掉失败用例」，而是把**同一批守门意图**从「源码字面量 includes()」换成「把模块真跑起来看副作用」。
被替换的 13 条旧断言逐条对照见 `docs/reward-behavior-regression-20261212.md §2`。

| 度量 | 替换前 | 替换后 |
|---|---|---|
| 全量 | 292 测试 / **286 过 / 6 失败** | 292 测试 / **287 过 / 5 失败** |
| 失败集合 | auto-day-rollover、fragment-review-c-isolation、fragment-review-d-e2e、**v6-reward-event**、v6-v2-fragment-contract、v6-v2-owned-restore | 同上**去掉 v6-reward-event**，其余 5 条逐条不变（依赖/构建产物/`v2-source` 缺失，与本清单无因果） |
| 清单文件 `v6/r5/reward-hook.mjs` 行为覆盖 | 无（守门员失效） | 队列幂等/上限/账本、CLAIMED、ALREADY_CLAIMED、INELIGIBLE 让位与丢弃、过期丢弃、REWARD_NOT_ACTIVE 保留、断网重试、并发重入、reconcileToday —— 全部为真实调用链 |

**仍然留白（不假报）**：`v6/r5-bridge.js` 的**云端核实判定**本身（`cloudView` 的 known/missing/confirmed 计算）
仍无行为用例——bridge 是老式 IIFE，跑起来需要整套 window/CFG/REST 假环境，本轮只加了
「不得自己发奖 / 不得自己调领取接口 / 记录形状必须与 hook 逐字符同源」三条可执行不变量。
该函数级行为回归记为 **null**，需专项排期。

## 5. 2026-12-12 15:00 轮复跑（MIRROR + 日课覆盖口径）

- 全量 **301 测试 / 296 过 / 5 失败**（父版 292/287/5）。
- 失败集合与上轮**逐条相同**：`auto-day-rollover`（缺 `@electric-sql/pglite` 依赖）、`fragment-review-c-isolation` / `fragment-review-d-e2e`（缺 `.isolated-build` 构建产物）、`v6-v2-fragment-contract` / `v6-v2-owned-restore`（缺 `v2-source`）。
- 本轮新增 9 条 `tests/monthly-best-mirror.test.mjs` 全绿，**新增失败 0**。
- 环境侧另跑：`db/isolated/run-course-day-covered.mjs` 10/10、`run-assessment-rpc.mjs` 59/59、`run-browser-realflow-e2e.mjs` 28/28。
