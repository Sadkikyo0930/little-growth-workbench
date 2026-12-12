# V6 RPC 接线的「正式安全候选」（2026-12-12）

**指令**：M80-NO-REPEAT-OWNER `7643389344`
「把目前回环专用且默认关闭的 RPC 接线整理成安全的正式候选（不实际启用生产、不把测试身份或网关注入正式版），
提交最小发布清单、准确 SHA、SQL 顺序与回滚方案、生产只读兼容性及 6 项失败的真实发布影响」
**本轮窗口**：`2026-12-12T04:00:16Z` → 见回帖（北京 12:00 → ）
**性质**：隔离研发。未合并、未部署、未写生产、未执行任何 DDL、未改调度、未关单。

---

## 1. 改了什么（源码只动 1 个模块 + 1 个 SW 清单）

### 1.1 `v6/r5/assessment-page-rpc.mjs` —— 从「回环专用」变成「双轨 + 零内置身份」

| 维度 | 上一版（回环专用） | 本候选（正式安全） |
|---|---|---|
| 端点 | `isolatedBase()` 只认 `http` + 回环 + `/isolated-r5` 前缀，生产永远 `ISOLATED_BASE_REQUIRED` | `resolveEndpoint()` 双轨：**隔离轨**（回环 + 该前缀）／**生产轨**（`https` + `*.api.tcloudbasegateway.com` + **双闸门** `__V6_ASSESSMENT_RPC_ENABLED__` 与 `__V6_MONTHLY_PROD_SYNC__` 同时为 true）；都不满足 → 不发请求 |
| 身份 | 文件内写死 `'isolated:' + familyId` | **零内置身份**：只接受宿主注入（生产传真实 `auth`，隔离由网关注入 `__V6_R5_TOKEN__`）；都没有 → `NO_AUTH`，绝不匿名发送 |
| 默认态 | `ISOLATED_BASE_REQUIRED`（像是配置错误） | **`RPC_DISABLED`**（默认关闭是正常态）；只有「显式给了基址却过不了白名单」才报 `ENDPOINT_NOT_ALLOWED` |
| 地址来源 | 基址变量 ≈ 实际地址 | 基址变量只是**准入判定**；真正地址永远来自 `rdb-client.mjs` 的 `RDB_BASE`（隔离时由网关在响应里改写），页面无法把请求指向别处 |

> 关键设计：**端点白名单只回答「允不允许发」，不回答「发到哪」**。这样即使有人篡改页面全局变量，
> 也改不了请求目标（对手方只能是 `rdb-client` 里那一个地址）。

### 1.2 `v6/sw.js` —— 一个真实发布阻塞（不是可选项）

`r5/assessment-page-rpc.mjs` 被三个测评页以 `<script type="module" src>` 直接引用，
但它**既不在 `CORE_FILES` 也不在 `freshSync`**（与上一轮 `assessment-client.mjs` 同类缺陷）：

* 不在 `CORE_FILES` → 首次离线打开测评页时模块 404/503；
* 不在 `freshSync`（默认 cache-first）→ **已装设备永远拿旧版**，而旧版是「回环专用 + 内置测试身份」，
  正式轨在新代码里也永远不会生效。

已修：`CORE_FILES` 增 `./r5/assessment-page-rpc.mjs`、`freshSync` 正则增 `assessment-page-rpc`、
`VERSION` 升 `20261212-v6-release-safe`（`tests/prod-contract-20261211.test.mjs` PC-7 的「必须相对上一版升过」通过）。

### 1.3 隔离侧同步改造（`db/isolated/browser-rpc-gateway.mjs`，**不入发布**）

测试身份从「页面模块内置」搬到「网关注入」：

```js
globalThis.__V6_R5_TOKEN__ = function (fid) { return fid ? 'isolated:' + String(fid) : null; };
```

于是「正式包不含测试身份」与「隔离 E2E 仍能跑」同时成立（见 §2 的 E2E 全绿）。

---

## 2. 实际验证（全部本轮实跑，非推断）

| 项目 | 命令 | 结果 | 对比基线 |
|---|---|---|---|
| 门禁单测（新增） | `node --test tests/release-safe-wiring.test.mjs` | **7 / 7** | 新增 |
| 全量单测 | `node --test tests/*.test.mjs` | **292 测试 / 286 过 / 6 失败** | 285/279/6 → 新增 7 条全过，**失败集合逐条相同** |
| 四科真实页面 E2E | `node db/isolated/run-browser-assessment-e2e.mjs` | **22 / 22** | 与上轮相同 |
| 补测页 E2E | `node db/isolated/run-browser-makeup-e2e.mjs` | **13 / 13** | 上轮 12/1 → 本轮修 M6a |
| 最小真实流程 E2E | `node db/isolated/run-browser-realflow-e2e.mjs` | **19 / 19** | 上轮 **13 / 6** → 本轮 19/0 |
| 成绩 RPC L3（PGlite 真库往返） | `node db/isolated/run-assessment-rpc.mjs` | **59 / 59** | 与上轮相同 |
| 日卷注册表回滚 L3 | `node db/isolated/run-day-paper-rollback.mjs` | **7 / 7** | 本轮新增（见 §4） |

### 2.1 「13/6 → 19/0」不是靠放宽断言，而是三个**夹具缺陷**被找到

上一轮把 `F4b`（两节都补完仍锁）当成**产品新缺陷**（「两个补测页互相覆盖本机完成键」）。本轮实测推翻，逐条更正：

| # | 夹具缺陷 | 症状 | 证据 |
|---|---|---|---|
| 1 | `addInitScript` 在**每次导航**都把 localStorage 重置成初始存档 | 页面刚写的完成键在下一次 `goto` 被抹掉 → 看起来像页面互相覆盖 | 加 `__v6_e2e_seeded` 只种一次后，`subjects['15']` 与 `subjects['20']` 同时存在 |
| 2 | 种子映射把 **语文写成了 `ma`**（`{语文:'ma', 数学:'ma'}`） | 11-20 是「语文+数学」双科，两科都被「缺 ma」规则跳过 → **语文恒 16/17** → 月测死锁 | 诊断打印 `counts={cn:16,ma:16,en:17,sc:9}`，`reason=COURSE_NOT_COMPLETE` |
| 3 | F7 造的月测记录**没有 `familyId`** | `readMonthlyScores` 按 `r.familyId === fid` 过滤 → 四科评分恒读不到 → 100 分也判「未达标」 | 两种情况都返回 `2026-11` |
| 4 | `F3b` 断言写成 `... \|\| true`（**恒真**） | 该条一直「通过」但什么都没验 | 改为真断言：月测行 `paper=month-2026-11`、`source_day=null` |

→ 产品代码在这条链上**不需要为 F4b 改一行**。这比「改产品去迎合测试」重要：如果按上一轮的归因去改，
会去动 `initHub`/`resolveCourseMonth` 这些本来正确的模块。

### 2.2 唯一真产品缺陷（本轮修）：补测**重放**被报成「未达标资格」

补测达标后，该日该科**就不再是缺课**，`r5_makeup_qualified` 转为 `COURSE_NOT_MISSED`。
原实现把资格判定放在幂等写入之前 → **同一份卷的网络重试返回 `MAKEUP_NOT_QUALIFIED`**，
页面显示「未保存」——而它其实早就落库了。这正是「断网不假成功」的**反面**：已保存却报失败。

修（`db/candidates/20261211_r5_assessment_rpc.sql`，只加不删）：资格不通过的**返回之前**，
先按「同家庭 / 同 `paper` / 同科目 / 同 `source_day`」查一次既有行，命中即返回
`ALREADY_RECORDED`（带 `idempotent_replay=true`、原 `record_id`、`zero_write=true`）。
证据：补测页 E2E `M6a 同一天同分重放 → ALREADY_RECORDED`（本轮从 FAIL 转 PASS），且 `M4a`
（那天真的上过课 → `COURSE_NOT_MISSED`）仍然正确拒绝，没有被这次改动放宽。

---

## 3. 最小发布清单（准确 SHA 见 `docs/v6-release-manifest-20261212.json`）

生成器：`tools/build-release-manifest.mjs`（可复算，`--check` 防漂移）

口径（本轮踩过两次坑，故写死）：
1. **入口集** = `sw.js` 的 `CORE_FILES` ∪ 6 个页面的 `<script src>`；
2. **闭包** = 递归静态 `import` **+ 动态 `import()`** **+ 页面内联 `<script type="module">` 里的 import**；
   —— 后两条是本轮补的：`monthly-flow-*.mjs` 只在 HTML 内联模块里被 import，只按外部 `src` 收集会**漏发**；
3. **排除**：`db/isolated/`、`tests/`、`docs/`、`tools/`、`evidence/`、`art-preview/`；
4. **增量清单** = 运行时闭包 ∩ `git diff main...HEAD`（线上已有且未变的文件不需要重传）。

结果：**33 个文件 / 1,639,040 字节**，逐文件 `bytes + sha256`，敏感扫描 **0 命中**
（`isolated:<id>`、`gho_/ghp_`、`Bearer ey…`、`password/secret = …`）。

其中**（判定为必须随本次一起上）**：

```
v6/sw.js                                （预缓存/网络优先/版本号）
v6/r5/assessment-page-rpc.mjs           （双轨 + 零身份）
v6/r5/assessment-client.mjs             （服务端算分客户端）
v6/monthly-assessment.html / english-… / makeup-…
v6/monthly-flow-{browser,wiring,render}.mjs, monthly-entry-gate.mjs, monthly-nav-guard.mjs
v6/monthly-assessment-core.js / -data.js / monthly-80-gate.mjs
v6/family-auto-sync.js / family-progress-merge.mjs / v6-family-boot.js / v6-family-identity.mjs
v6/r5/{monthly-records-client,makeup-records-client,monthly-sync-prod,transport-registry,rdb-client,
       fragment-client,reward-hook}.mjs
v6/{index.html, weekly-exam.js, cn-daily-supplement.js, english-day-bank.js, real-course-coverage.js,
     v6-monthly-audio.js, v6-monthly-hub-entry.mjs, monthly-assessment-hub.html}
```

**明确不上线**（但会出现在工作树里，别误打包）：`db/isolated/**`（含网关、E2E 脚本、PGlite 夹具）、
`tests/**`、`tools/**`、`docs/**`、`evidence/**`、`art-preview/**`。

### 3.1 已装设备的生效条件（如实写明）

SW `VERSION` 已升 → 已装设备需要**一次联网**触发 SW 更新；
`assessment-page-rpc` 已进 `freshSync`（网络优先），否则旧模块会一直压在 RUNTIME 缓存里。

---

## 4. SQL 执行顺序与回滚（本轮补上唯一缺失的回滚）

顺序**显式写死**，不按文件名排序（文件名排序恰好把「成绩 RPC」排在「日卷注册表」前面，
而 RPC 的 makeup 分支调用 `r5_day_paper_key(...)`，先建 RPC 会在调用期报 `undefined_function`）：

| # | 前滚 | 回滚 | 依赖 |
|---|---|---|---|
| 1 | `20261211_r5_monthly_paper_registry.sql` | `…_rollback.sql` | 无（表 `r5_exam_papers` / `r5_course_month_plan` + `r5_exam_paper_key`） |
| 2 | `20261212_r5_day_paper_registry.sql` | **`20261212_r5_day_paper_registry_rollback.sql`（本轮新增）** | 无（表 `r5_day_papers` + `r5_day_paper_key`） |
| 3 | `20261211_weekly_paper_fallback.sql` | `…_rollback.sql` | 独立（只替换周测取卷函数） |
| 4 | `20261211_r5_assessment_rpc.sql` | `…_rollback.sql` | **依赖 1 + 2 的密钥函数** |
| 5 | `20261211_fragment_derived_claim.sql` | `…_rollback.sql` | 独立（碎片达标派生，只换 1 行判定） |

回滚 = **严格逆序**（5→4→3→2→1）；先回滚 RPC 再回滚日卷函数，否则 RPC 运行期缺函数。

上一轮的清单是 5 个前滚 / **4 个回滚**——日卷注册表「只能前进不能后退」。本轮补齐并**实跑验证**：
`node db/isolated/run-day-paper-rollback.mjs` → **7/7 PASS**（前滚 → 对象存在 → 密钥函数可调用 →
回滚 → 表/函数/触发器全消失 → 再次前滚仍成功 = 可重复发布）。

---

## 5. 生产只读兼容性（能确认的 / 不能确认的，分开写）

**本轮未挂载 CloudBase MCP / 无生产只读入口 → 以下标注 null 的项本轮没有实测，不能算已验证。**

| 项 | 结论 | 依据 |
|---|---|---|
| `authenticated` / `anon` / `service_role` 角色存在 | 上一轮只读已确认（`information_schema.role_table_grants`） | 上一轮 `docs/v6-prod-contract-readonly-20261211.md` |
| `growth_learning_records` 上 `authenticated` 只有 SELECT、`pg_policy` 为空 | 上一轮只读确认 → 写入必须走 SECURITY DEFINER RPC | 同上 |
| `r5_record_anchor_date` 对非 `answer` 类型取 `completed_at` | 上一轮只读确认 → 测评行必须 `learning_day=NULL` 且**不带 `completed_at`** | 同上；`tests/prod-contract-20261211.test.mjs` PC-1 已锁 |
| 生产是否已存在 `r5_day_papers` / `r5_exam_papers` | **null（本轮未查）** | 需 `to_regclass` 只读预检；未建则第 1、2 步 DDL 是**新增对象** |
| `r5_record_write_guard` 对 `record_type='makeup-exam'` 的行为 | **null（本轮未查）** | 上轮已列为阻塞项；未知即按「可能拦截」处理 |
| `r5_assert_member` / `r5_device` 函数原文 | **null（本轮未查）** | 候选 RPC 依赖其存在与语义 |
| `r5_makeup_qualified` / `r5_course_day_covered` 在生产是否存在 | **null** | 候选里是新建（`20261211_r5_assessment_rpc.sql` 内） |

→ **发布前置（需老板授权后才做）**：① 上述 4 项只读预检；② 5 个 DDL 按 §4 顺序执行；
③ 生产 `weekly-exam` 卷缺失（`2026-12-13` 无卷）仍需先补卷，否则下周日周测 `UNKNOWN_PAPER`。

---

## 6. 6 项失败的真实发布影响

详见 `docs/test-failures-map-20261212.md` §1/§2 + 本轮新增 **§7 更正**。摘要：

| 测试 | 直接原因 | 触及清单文件 | 发布影响 |
|---|---|---|---|
| `auto-day-rollover` | 缺 `@electric-sql/pglite`（测试自身 import） | 否 | 不阻塞；CI 需 `npm i` |
| `fragment-review-c-isolation` | 缺 `.isolated-build/www/index.html` | 否 | 不阻塞（构建产物不入库） |
| `fragment-review-d-e2e` | 缺 `.isolated-build/www/assemble-center.html` | 否 | 不阻塞 |
| `v6-reward-event` | **源码字面量漂移**（13 条断言 7 条因改名/设计变更失配） | **是**：`r5/reward-hook.mjs`、`r5-bridge.js` | **⚠️ 真实风险**：这两文件缺有效行为回归，仅 `reward-hook-concurrency.test.mjs`（7/7）覆盖并发/让位/队列键 |
| `v6-v2-fragment-contract` | 缺 `v2-source/docs/assets/index-Cam3Integrated.js` | 否（V2 不在清单） | 不阻塞本单 |
| `v6-v2-owned-restore` | 缺 `v2-source/docs/r5/family-sync-controller.mjs` | 否 | 不阻塞 |

**没有把任何一条改成永远通过**，也没有为了让总数好看去删断言。

---

## 7. 本轮未做 / 做不到（如实）

* 未启用生产 RPC（双闸门默认关闭，本轮**没有**任何指向生产的请求）；
* 未合并、未部署、未执行生产 DDL、未写任何正式存档/金币/碎片；
* 真机 Safari/PWA 三设备同步 = **null**（无真机通道；本轮全部证据来自 Chromium 1148 + PGlite 内存库）；
* 生产只读预检 4 项 = **null**（本会话无只读入口）；
* 12 月课表/周测卷 = 仓库零资产，按 `7642469953` **不找、不造、不阻塞 11 月**；
* 碎片 `outcome='none'` 审计行「可重放 vs 60% 没中」不可区分 → 仍**等裁决**，未动规则。
