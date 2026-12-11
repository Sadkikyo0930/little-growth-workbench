# V6 最小发布差异与回滚清单（2026-12-11）

**用途**：SUPERVISOR-1717 `7615812740` 第 6 项——月测候选累积 173 个文件，交付**最小发布差异 + 回滚清单**。
**基线**：`origin/main` = `f6981b0fa0`（V6）；候选分支 `work/ago-wb-real-002-prod-contract-20261211`。
**口径**：只列**运行时真的会被加载**的文件；测试 / 报告 / 证据 / 隔离预览 / 复现种子全部排除。
**本轮未合并、未部署、未改正式站**。

---

## 一、为什么 173 → 26

| 类别 | 数量 | 处置 |
|---|---|---|
| 候选与 main 的全部差异 | 173 | 参考 |
| 运行时（本清单） | **26** | 发布时只带这 26 个 |
| 测试 `tests/**` | 变化若干 | 排除（不进运行时） |
| 文档 `docs/**` / `evidence/**` | 变化若干 | 排除 |
| 隔离 / 预览 / 验收页：`monthly80-isolated.html`、`r5-fragment-isolated.html`、`review*-acceptance-entry.html`、`r5/*isolated*`、`monthly-flow-*.mjs`、`monthly-entry-gate.mjs`、`monthly-nav-guard.mjs`、`november-subject-calendar.html`、`build-isolated-real-pages.mjs`、`isolated-fixture-server.mjs` | 20 | 排除（隔离研发用，老板不需要） |

判定规则：**`sw.js` 的 `CORE_FILES`（PWA 实际预缓存清单）∩ 变更文件**，再并上**入口页面**
（导航请求）与**真实页面直接 `src`/`import()` 引用的变更模块**。隔离/预览页不在这两条路径上。

---

## 二、最小发布清单（26 个文件 / 1,663,878 B）

| 文件 | 字节 | sha256(前12) |
|---|---|---|
| `v6/cn-daily-supplement.js` | 25359 | `bd877af50d75` |
| `v6/english-day-bank.js` | 46939 | `eb8384dfbcd8` |
| `v6/english-monthly-assessment.html` | 21262 | `4622a1304e3b` |
| `v6/family-auto-sync.js` | 25494 | `5e438497356e` |
| `v6/family-progress-merge.mjs` | 5331 | `33334d04e574` |
| `v6/index.html` | 1152416 | `05cc583de7fb` |
| `v6/makeup-assessment.html` | 16709 | `580d465e20eb` |
| `v6/monthly-80-gate.mjs` | 14967 | `f93af919d3d2` |
| `v6/monthly-assessment-core.js` | 37604 | `bfb1d7274317` |
| `v6/monthly-assessment-data.js` | 15311 | `85462e7bc715` |
| `v6/monthly-assessment-hub.html` | 17460 | `a0628cc07b31` |
| `v6/monthly-assessment.html` | 13720 | `a6f6a07f6e6a` |
| `v6/r5-bridge.js` | 130065 | `151ada5b2dfc` |
| `v6/r5/fragment-client.mjs` | 8458 | `8baf43acaceb` |
| `v6/r5/monthly-records-client.mjs` | 15816 | `a9375c9275ac` |
| `v6/r5/monthly-sync-prod.mjs` | 2367 | `7fd36119c65a` |
| `v6/r5/rdb-client.mjs` | 7702 | `9e124973d34f` |
| `v6/r5/reward-hook.mjs` | 6691 | `cd76a3756977` |
| `v6/r5/transport-registry.mjs` | 2403 | `7abc72f6f35f` |
| `v6/real-course-coverage.js` | 8632 | `2e2a5f6a0bcb` |
| `v6/sw.js` | 8091 | `fa9b73187eea` |
| `v6/v6-family-boot.js` | 4305 | `fb647968e6a3` |
| `v6/v6-family-identity.mjs` | 12294 | `50ac50201ea8` |
| `v6/v6-monthly-audio.js` | 10473 | `0c07673510b0` |
| `v6/v6-monthly-hub-entry.mjs` | 11972 | `c695d670cb47` |
| `v6/weekly-exam.js` | 42037 | `e2fc73f24acc` |

`index.html` 占 1.15 MB（单文件内联页），其余 25 个合计 411 KB。

---

## 三、发布前必须满足的前置条件（缺一不可）

1. **月测正式传输默认仍关闭**：`monthly-sync-prod.mjs` 只在 `__V6_MONTHLY_PROD_SYNC__===true` 时装配；
   发布不得顺手打开。
2. **生产 `growth_learning_records` 对 `authenticated` 只有 SELECT**（本轮只读实测）→ 月测行**直插会被 RLS 拒绝**。
   在拿到服务端 RPC 之前，月测成绩只能留在本机。发布此项不改变该事实，**不得宣称"已上线"**。
3. **`r5_child_complete_course` 仍未被 RPC v2 路径调用**（见只读核查文档 §3）：碎片掉落仍为 0。
   发布本清单**不会**恢复碎片，需另按奖励口径裁决。
4. `sw.js` VERSION 必须与本次发布同时生效（本清单已是 `20261212-v6-cross-month`）。

## 四、回滚清单（逐条可执行，均为"无数据后果"）

| # | 场景 | 动作 | 风险 |
|---|---|---|---|
| R1 | 整包回退 | 正式站恢复 `f6981b0f` 的 26 个文件（同清单覆盖） | 无 DB 变更，纯静态 |
| R2 | SW 单独回退 | `sw.js` VERSION 改回 `20261211-v6-upload-gate` 并发布 | 旧 `RUNTIME` 缓存会被 `activate` 清掉；若只回 VERSION 不改内容，设备会重新拉取网络优先模块 |
| R3 | 跨月上传出问题 | 回退 `family-auto-sync.js` + `r5-bridge.js` 到 `f6981b0f` 版本 | 本机已有 `2026-12:*` 键不会被删除；恢复侧会忽略它们（回到旧行为），**不造成数据丢失** |
| R4 | 身份闸门误拦 | 回退 `v6-family-boot.js` + `v6-family-identity.mjs` + `r5/transport-registry.mjs` | 三者同源，必须一起回退 |
| R5 | 月测页异常 | 回退 `monthly-assessment*.html/js` + `monthly-80-gate.mjs` + `v6-monthly-audio.js` | 本机月测记录仍在 localStorage，不清空 |
| R6 | 数据库侧 | **无需回滚** | 本轮零写入；无迁移、无 DDL、无数据修补 |

**不会发生的副作用**：本清单不含任何写生产库的代码路径开关，回滚不会改动 `growth_learning_records` /
`r5_racing_saves` / `r5_reward_config`；碎片与金币计数不受发布/回滚影响。

---

## 五、与「166 文件」口径的差异说明

上一轮报告用「候选相对 main ahead=39 / 166 files」描述累积差异；本轮实测 `origin/main...HEAD` = **173**。
差异来自本轮新增（`sw.js` 改动 + 2 个测试 + 2 份文档）。
发布口径应以**本清单 26 个运行时文件**为准，其余均为开发侧资产。
