# 发布准备核验报告（SUPERVISOR-0916 `7663481937`）

- **续接基线**：候选 `3560b8e`（代码 `7adf792`，父 `b162b86`）；本轮**未重开发**、未重跑已通过的 80 题原卷与既有 E2E 全量，只做指令要求的六项收尾。
- **环境**：Windows / Node `22.23.4` / Chromium `1148`（playwright-core，本机既有）/ PGlite WASM PG17（一次性内存库）。
- **本轮新增/修改**：`v6/makeup-assessment.html`（题型媒体渲染 + LAN 审阅分支）、`tools/v6-lan-candidate.mjs`（新增）、`tools/v6-tts-media-probe.mjs`（新增）、`tools/v6-lan-shot.mjs`（新增）、`tools/build-rollback-manifest.mjs`（新增）、`v6/sw.js`（VERSION）。
- **未执行**：任何生产 DDL、任何部署、任何生产写入、任何授权/付费动作。

---

## ① 手机可访问的隔离候选（不部署正式站）

启动方式（老板/主管可随时重启，一条命令）：

```
node tools/v6-lan-candidate.mjs --port 8088
```

本轮实测地址：**http://192.168.10.2:8088/**（同一 Wi-Fi 手机可直接打开；`http://127.0.0.1:8088/` 是本机回环）。

- 入口：`/`（首页）、`/monthly-assessment-hub.html`（月测中心）、`/monthly-assessment.html`（月测页）。
- 补测审阅页（**带 `lan=1`** 才是原课程日卷）：
  - 数学 `18 题`：`/makeup-assessment.html?day=20&subject=ma&lan=1`
  - 数学数独日：`/makeup-assessment.html?day=16&subject=ma&lan=1`
  - 语文 `10 题`：`/makeup-assessment.html?day=20&subject=cn&lan=1`
  - 科学 `5 题`：`/makeup-assessment.html?day=15&subject=sc&lan=1`
- 元信息：`/__candidate` 返回候选 SHA、分支、模式、入口清单。

**边界（逐条实测）**：

| 请求 | 结果 |
| --- | --- |
| `/`、`/makeup-assessment.html?...`、`/sw.js` | `200` |
| `/.git/config` | `403`（点段拒绝） |
| `/package.json` | `403`（配置文件名拒绝） |
| `/tools/v6-lan-candidate.mjs` | `404`（未挂载目录） |
| 非 GET/HEAD | `405` |
| 目录请求 | `404`（不列目录） |

**设计取舍（必须让主管知道）**：隔离 RPC 网关 `db/isolated/browser-rpc-gateway.mjs` **只监听回环并校验 Host**（这是此前评审要求的安全边界），因此手机端**不挂网关**。
为让手机上能看到**对的原课程日卷**（18/10/5 题），LAN 服务新增了只读路由 `/__day-paper/2026-11/<科目>/<日>`，从注册表产物生成**答案键已剥离**的题卷（只出 `q/stem/choices/opt/kind/visual/point/source`；服务端出网前再自检 `"answer"/"correct"/"tip"` 三个键，命中即 `500 ANSWER_KEY_LEAK_BLOCKED`）。
页面侧该模式由 `?lan=1` 开启，**默认关闭**：生产没有 `/__day-paper`，取不到就回落到原本地路径（fail-closed，行为与过去一致）。**该模式不判分、不写记录**，点「交卷」会明确提示「审阅模式不判分」。

**手机截图取证**（430×932 手机视口、2x，经 LAN 地址实际加载）：`evidence/lan-candidate/*.png`
实测渲染结果：数学 11-20 = **18 题 / 6 个图形**，数学 11-16 = **18 题 / 15 个图形**（含 9 个数独盘面），语文 = **10 题 / 0 图形**，科学 = **5 题 / 0 图形**。

---

## ② 三科题目与选项「逐项朗读」核对（真实 Chromium，25 项全过）

探针：`node tools/v6-tts-media-probe.mjs`；证据：`evidence/tts-media/result.json`。
口径：把 `window.V6Voice.tts`（朗读模块唯一出口）换成记录桩，**逐个点真实按钮**，一次点击必须产生**恰好 1 次** tts 调用，且文本非空。

| 断言 | 数学 11-20 | 语文 11-20 | 科学 11-15 |
| --- | --- | --- | --- |
| 题干朗读按钮数 = 题数 | 18 = 18 ✅ | 10 = 10 ✅ | 5 = 5 ✅ |
| 选项朗读按钮数 = 页面选项数 | 72 = 72 ✅ | 30 = 30 ✅ | 15 = 15 ✅ |
| 每次点击 = 1 次朗读调用、文本非空 | ✅ | ✅ | ✅ |
| 题目朗读文本两两对应（不同题干 ↔ 不同朗读文本） | ✅（14 个不同题干 ↔ 14 段不同朗读文本） | — | — |
| 同题内各选项朗读文本两两不同 | ✅ | ✅ | ✅ |
| 无按钮被标 `data-voice-unavailable`（不静默失败） | ✅ | ✅ | ✅ |
| 页面无 JS 运行时错误 | ✅ | ✅ | ✅ |

**如实限制**：headless 只能证明「按钮 → 文本归一化（数字转中文）→ tts 调用」这一段，**不能证明扬声器真的出声**；出声与音色需老板真机验收。

---

## ③ 数学媒体 / 科学图示「实际渲染」核对

**先说结论：候选 `3560b8e` 原本没有渲染器**——注册表把 `visual`（立体方块 `2|2|1|3`、数独缺格 `0|1`、分组 `2|4` 等）带到了页面，但页面只渲染题干和选项，`kind/visual` 被丢掉；数学 7 类可视化题型（calc 190 / cube3d 76 / group 45 / pattern 90 / sudoku 26 / cube 20 / clock 5 …）在手机上是**纯文字、无法作答**的。本轮按 `math-calendar-preview.html` 的 `drawVisual()` 口径补了渲染器（只画图形，不含答案）：

| kind | 渲染物 | 实测（对应真实排课日） |
| --- | --- | --- |
| `calc` | 十格观察盘（橙格=第一个数） | 11-20：4/4 ✅ |
| `cube` | 叠块柱（每列 unitCube） | 11-17：5/5 ✅ |
| `cube3d` | 立体方块 SVG（三面着色 + 左右转） | 11-20：2/2 ✅ |
| `group` | 分组示意（每组 N 个 🏎️） | 11-10：9/9 ✅ |
| `sudoku` | 4×4 盘面，缺格显示 `?` | 11-16：9/9 ✅（缺格数=9，均为 `?`） |
| 纯文字题型（pattern/story/shape/money/clock/logic） | 不出现任何图形占位 | 11-20：18 = 12 图形 + 6 纯文字，无空占位 ✅ |

**科学图示：没有逐题图示数据**。注册表 45 道科学题 `visual` 全为 `null`（科学课件 `lessons[lesson-1]` 只有题干+选项），页面实测 **0 个图形节点**。这条按「未实现」如实记录，不是「已验证有图」。

---

## ④ 旧成绩不重判 / 低分不覆盖 / 跨月解锁 / 英语原路径（引用既有证据，未重跑整套）

| 项 | 证据 | 结果 |
| --- | --- | --- |
| 旧成绩不重判 | `db/isolated/run-legacy-answer-preserve.mjs`（本轮实跑） | **8 PASS / 0 FAIL**：整轮 30 条 `answer` 不算完成（L3）；`course-complete` 与 `answer` 并存时 `basis=course-complete`（L4）；低分 `course-attempt` 仍算完成（L5）；已达标补测 `basis=makeup-exam`（L6）；无记录日不放行（L7）；11 月完成、12 月才上传仍归 11-08（L8） |
| 低分不覆盖 | 真实流程 E2E `F5b/F5c/F5d`、`F7g0/F7g1`（本轮回归仍 **28/0**） | 20/20 后交 5/20 → 页面照实显示 25 分，云端 best 仍 100，尝试数 +1；同分重放 `ALREADY_RECORDED` |
| 跨月解锁 | `F7f1/F7f2`（同上） | 四科 ≥80% → 首页放行 2026-12 并生成下月入口；再低分不被打回（`F7g1`） |
| 英语原路径兼容 | `F7a`（英语 13/20 = 65 → `passed=false`，仍按原政策），英语页不经 `paper_digest`（仅 `kind=makeup` 且非 `en` 走封套） | 未改英语任何判分/记录路径 |

补测页新增的 `lan=1` 与题型渲染都**不触碰**上述判定链：`renderVisual()` 只读 `kind/visual` 画图，`lanReview` 只在 `?lan=1` 且拿到 `/__day-paper` 时为真，交卷时直接返回「不判分」。

---

## ⑤ 全量 5 项失败：父版 / 候选「同机同 Node 同命令」对照

同一台机器、同一 Node `22.23.4`、同一命令 `node --test tests/*.test.mjs`，分别在本轮主工作树与 `git worktree` 检出父版 `b162b86` 上跑：

| 版本 | 用例数 | PASS | FAIL | 失败集 |
| --- | --- | --- | --- | --- |
| 父版 `b162b86` | 306 | 299 | 7 | 5 项共享 + `RPC-S13` + `DP-1` |
| 候选 `3560b8e` | 313 | 308 | 5 | 5 项共享（新增 7 项 MSC 全过） |

**5 项共享失败逐条根因（两版完全一致，与本轮改动无关）**：

| 用例 | 根因（实测报错） | 本轮是否触及 |
| --- | --- | --- |
| `auto-day-rollover` | `ERR_MODULE_NOT_FOUND: Cannot find package '@electric-sql/pglite'` —— 该用例直接 import 这个包，环境未安装 | 否 |
| `fragment-review-c-isolation` | `ENOENT: .isolated-build/www/index.html` —— 碎片模块的隔离构建产物不在检出里 | 否 |
| `fragment-review-d-e2e` | 同因（依赖 `.isolated-build/` 产物） | 否 |
| `v6-v2-fragment-contract` | 依赖 v2 合约检出/构建产物（同族） | 否 |
| `v6-v2-owned-restore` | `Cannot find module 'v2-source/docs/r5/family-sync-controller.mjs'` —— 本工作树没有 v2-source 检出 | 否 |

**影响说明（尤其碎片与旧档）**：这 5 项全部落在**碎片车库 / 赛车 v2** 目录（`.isolated-build` 构建产物、`v2-source` 检出、`pglite` 依赖），本轮 `git diff b162b86..HEAD` 对 `v2-source/`、`.isolated-build/` 的改动行数 = **0**，对 V6 月测/补测判定链的改动只在新题卷与页面渲染/审阅分支。因此：

- 对**碎片**：不改变任何碎片判定、掉落、车库与领奖逻辑；失败是「构建产物/依赖不在检出里」，不是逻辑退化。
- 对**旧档**：旧成绩按 `basis` 优先级读取（`course-complete` > `course-attempt` > `makeup-exam` > `answer`），本轮无一条 SQL 触碰这些列的写入路径；`legacy-answer-preserve` 8/0 复证。
- **不要求无关重构**：按主管要求未去修这 5 项（修它们需要装依赖/生成 v2 构建产物，属环境治理，不是本单范围）。

**父版多出的 2 项（RPC-S13 / DP-1）是真实漂移，本轮已转绿**：两条都是「生成器 `--check` 产物漂移」——父版提交时 `db/candidates/*.sql` 与当前生成器输出不一致；本轮重新生成注册表产物后 `RPC-S13`、`DP-1` 均通过（候选侧 `assessment-rpc-contract` 34/34、`day-paper-registry` 5/5）。
补充一个必须说明的观察差异：父版工作树首次直接跑时另有 `FR-1`/`FR-5` 两条失败，根因是**该工作树被签出为 CRLF、生成器按 LF 比较**；把 SQL 重新签出为 LF 后这两条转绿（才暴露出上面两条真实漂移）。也就是说 `FR-1/FR-5` 是签出环境差异，不是产品差异。

---

## ⑥ 生产只读兼容核查 + 可回滚发布清单（不执行）

**只读核查能力**：本环境**没有生产库只读通道凭据**（`tools/` 下只有静态检查脚本 `test-v6-cloud-verdict-readonly.cjs`，不连库），因此「生产实际对象是否兼容」= **null（未验）**，不拿 PGlite 结果冒充生产。以下为**基于仓库对象的静态兼容性判断**：

| 兼容点 | 判断 | 依据 |
| --- | --- | --- |
| `r5_child_record_assessment` 函数签名 | 不变（`text,text,text,text,text,jsonb`），仅函数体新增封套解包 | 候选 SQL 与父版签名逐字相同 |
| 返回体 | 纯增量：新增 `paper_digest` 键，旧键均在 | RPC 契约测试 34/34 |
| 旧客户端（不带 `paper_digest`） | `kind=monthly` 不受影响；`kind=makeup` 会被拒 `PAPER_VERSION_REQUIRED` | `U19g` 实测 |
| 旧作答形态 `{题号:下标}` | 仍被接受（判别键用 `picks`） | `U19`/契约测试 |
| 新对象 | `r5_day_papers`（前一单已建）+ `r5_day_paper_public` + `r5_day_paper_items` | 注册表 SQL、回滚 SQL 均含 |
| 生产 RPC 开关 | 页面走服务端判分需注入 `__V6_ASSESSMENT_RPC__`，**生产未开**（默认为本机判分） | 页面源码；本轮未改开关 |

**可回滚发布清单**：`node tools/build-rollback-manifest.mjs --write` → `docs/v6-rollback-manifest-20261213.json`

```
forward 5 files; missing_forward 0 missing_rollback 0
created_but_not_dropped 0
ROLLBACK_MANIFEST_OK
```

清单逐文件记录 `bytes / sha256 / 创建对象 / 回滚文件 / 回滚删除或恢复的对象`；顺序显式写死（月测注册表 → 日卷注册表 → 周测兜底 → 成绩 RPC → 碎片派生达标），回滚为严格逆序。`executed: false` —— **本轮未连生产、未执行任何 DDL**。

---

## ⑦ 交接老板真机验收清单（手机上逐条勾）

1. 同一 Wi-Fi 打开 `http://192.168.10.2:8088/makeup-assessment.html?day=20&subject=ma&lan=1` → 应见 **18 题**，题干有 🔊、每个选项有 🔊，**点 🔊 要听到声音**（这一条 headless 证不了）。
2. 往下滑：十格盘、立体积木（可左右转）、数独 4×4（黄格是 `?`）应能看清、无空白块。
3. 语文 `day=20&subject=cn&lan=1` → **10 题**；科学 `day=15&subject=sc&lan=1` → **5 题**（科学**没有**图示，是数据里就没有）。
4. 点「交卷并提交补课结果」→ 应弹出「审阅模式不判分」而不是成绩（审阅模式不写任何记录）。
5. 页面顶部标题应含「LAN 审阅」字样，说明看到的是隔离候选、不是正式站。

## ⑧ 限制（不隐瞒）

1. 生产 DDL 与生产 RPC 开关：**未执行、未开**；生产对象兼容性 = **null（无只读通道）**。
2. 朗读「真的出声」：headless 不可证，需真机；本轮只证到 tts 调用。
3. 科学逐题图示：**数据不存在**，未新增（不虚构图形）。
4. 5 项全量失败：**未修**（环境缺依赖/构建产物/v2 检出），按主管要求不要求无关重构。
5. 真机三设备（Safari/PWA）：仍 **null**。
6. LAN 服务绑定 `0.0.0.0:8088`（手机访问所必需），只挂 `v6/` 一个目录、扩展名白名单、无网关、无写接口；用完 `Ctrl+C` 或结束进程即关闭。
