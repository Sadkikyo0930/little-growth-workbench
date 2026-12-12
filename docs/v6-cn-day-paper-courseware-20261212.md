# 语文日卷改用「当天真实课件 10 题」（D1/D2 修复）· 2026-12-12

**指令**：SUPERVISOR-1921 `7650656741` 第 ① 条（领取回执 `7651200088`）
**授权原文**：「语文补测原课 10 题是老板既定要求，不是新规则，批准修复 D1/D2：按真实课件运行时 10 题生成日卷，8/10 达标，月测 80 题原卷不动；数学科学按真实课件核对并仅修错源，英语既有政策不变。旧已发成绩不重判不覆盖，题卷版本区分；仅隔离生成答案键。」

## 1. 原缺陷（上一轮 COVERAGE-AUDIT `7650498058` 的 D1/D2）

日卷注册表 `r5_day_papers` 的 cn 题取自 `v6/monthly-assessment-data.js` 按 `q.day` 过滤
（再叠加 `v6/cn-daily-supplement.js`）。而孩子当天在课件里看到的是**另一套题**：

| 路径 | 真实取题 |
| --- | --- |
| `v6/index.html` 第 2 天（`novQuizRender`） | `NOV_STORIES[story].slice(3)` 的 **4 题** + `additions[2]` 前 `10-4` 题 |
| `v6/chinese-day*-preview.html` 其余 16 天 | 页面自带 **3~4 题** + `V6ChineseDailyQuestions.extend(learningDay, base)` 用 `additions[learningDay]` 补到 **10 题** |

于是日卷出现「2~7 题、题干与当天课程不同源」。在既有 80% 闸门（`correct*100 >= total*80`）下，
**2 题卷必须两题全对**才算达标——这不是难度问题，是题卷错卷。

A/B 实测（`tests/cn-day-paper-courseware.test.mjs` 的 CN-A1/A2，`db/isolated/run-subject-coverage-audit.mjs` 的 `legacy` 字段）：

| 日 | 旧日卷题量 | 与当天课件重合 |
| --- | --- | --- |
| 2 | 4 | 1 |
| 4 | 4 | 1 |
| 6 | 3 | 1 |
| 7 | 2 | **0** |
| 9 | 2 | **0** |
| 11 | 3 | **0** |
| 13 | 2 | **0** |
| 14/16/18/20/21 | 7 | 7 |
| 23/25/27/28/30 | 6 | 6 |

> 注：day 2 上一轮审计按 `chinese-classroom.js` 的 `lessons[0]` 口径算成「2 题」，
> 这是错的：`chinese-classroom.js` 的 `show()` 明确排除第 2 天（`Number(novSelected)!==2`），
> 第 2 天由 `v6/index.html` 的旧版 `novQuizRender` 出题。本轮已按真实入口改正。

## 2. 修法（零创作、零改题）

新增 `tools/cn-courseware-day-questions.mjs`：**直接执行真实课件源码**取当天 10 题。

- 扫 `v6/chinese-day*-preview.html` 里的 `V6ChineseDailyQuestions.extend|extendFlat(<learningDay>, ...)`，
  支持三种基础题写法：字面量数组、`LESSON_DATA.questions`、`extendFlat` 扁平行；
- 第 2 天按 `v6/index.html` 的 `NOV_PLAN[2].story` → `NOV_STORIES[story].slice(3)`（4 题）+ `additions[2]` 前 6 题；
- 其余天数：基础题 + `additions[learningDay]` **全量**（与 `extend()` 同集合；`extend()` 在浏览器里会洗牌选项，
  洗牌只改选项顺序、不改题集与正确选项文本，判分按选项文本比对，因此这里保留**未洗牌**确定性顺序）。

生成器 `tools/build-day-paper-registry.mjs` 改为：

- cn 走课件取题器（取不到/题量≠10/答案越界/选项重复 → 直接抛错，**不退回月测题库**）；
- ma / sc 题源本轮不动（见 §4，已核对出结论，修法需先报差异）；
- **每题新增 `stem`（题干）**：题卷从此自解释——页面渲染、判分、版本区分共用注册表一份数据；
- digest 把 `stem` 算进去（改题干也会让 `--check` 报漂移）；
- SQL 触发器新增 `stem` 必填非空校验；
- 新增 `r5_day_paper_items(p_paper, p_subject)`：只返回 `q(题干)/choices/opt/point/source`，
  **不含 `answer`/`correct`/`choice_sha256`**，授 `anon, authenticated`；答案键 `r5_day_paper_key` 仍只授属主。

**规则未改**：8/10 达标就是既有 `correct*100 >= total*80`，没有新定阈值；月测 80 题原卷未动；
旧已发成绩不重判、不覆盖（本轮未触碰任何历史成绩行）。

## 3. 度量（全部实跑）

| 项 | 结果 |
| --- | --- |
| 注册表 | 43 卷 / **210 题**（cn 17×10=170，ma+sc 40）；digest `bc5d1dca1d76…`；`--check` 无漂移 |
| 语文日卷 vs 课件 | **17/17 逐题同序**（两套独立实现互证：取题器 vs 审计自带提取） |
| 覆盖审计 | **24 PASS / 0 FAIL**（父版 22/2，D1/D2 转绿） |
| `tests/cn-day-paper-courseware.test.mjs` | **7/7**（CN-A1/A2 证明旧缺陷存在；CN-B1/B2 证明新卷=课件） |
| `tests/day-paper-registry.test.mjs` | **5/5**（DP-2 规模断言随题源更新为 210 / cn=17×10） |
| RPC 契约 `run-assessment-rpc.mjs` | **59/59**（含触发器逐题结构校验仍生效） |
| 日卷回滚 `run-day-paper-rollback.mjs` | **7/7**（前滚/回滚/再前滚幂等） |
| 补测页浏览器 E2E（ma 11-20） | **13/13** |
| 全量 `node --test tests/*.test.mjs` | **306 / 301 pass / 5 fail**，失败集合与父版**逐条相同**（0 新增） |

5 条失败仍是历史遗留（`auto-day-rollover`、`fragment-review-c-isolation`、`fragment-review-d-e2e`、
`v6-v2-fragment-contract`、`v6-v2-owned-restore`，均为依赖/构建产物缺失，非本轮引入）。

## 4. 数学 / 科学：已核对，**题源同样不同源**（只报不改）

`tools/check-ma-sc-day-paper-source.mjs`（只读）对「日卷题干」与「当天课件题」逐日比对：

| 科 | 排课日 | 日卷题 | 课件题 | 重合 | 零重合日 | 逐题同序 |
| --- | --- | --- | --- | --- | --- | --- |
| 数学 | 17 | 20 | 306（课件 30 天 × 18 题） | **0** | **17** | 0 |
| 科学 | 9 | 20 | 45（9 课 × 5 题） | 5 | 4 | 0 |

即：**数学日卷与数学课件完全无交集**（数学课件 `v6/math-calendar-preview.html` 每日 18 题，
日卷每日仅 1~2 题）；科学仅 5/20 偶然重合。

按主管①「仅修错源」的授权，这两科**属于错源**，但修法会改变题量（数学 18 题/天、科学 5 题/天）
与达标题数，属于题卷结构变更 —— 本轮**只出差异清单，不动**，请裁决「日卷题量口径」
（例如：数学取课件当天全部 18 题？还是取前 N 题？科学取 5 题？）。证据：
`evidence/MA-SC-DAY-PAPER-SOURCE-20261212.json`。

## 5. 本轮**未**做（发布阻塞，如实列出）

1. **补测页仍按本机月测题库渲染**：`v6/makeup-assessment.html` 的 cn/ma/sc 分支取
   `C.makeupQuestionsForDay(...)`（2~7 题），而服务端日卷现在是 10 题 —— 隔离 RPC 模式下
   cn/ma/sc 交卷会因题量/载荷不匹配被拒（**可见报错，不静默**）。要打通需三处一起改：
   ① 页面改读 `r5_day_paper_items`；② `monthly-flow-wiring.mjs` 的 `questionsForWiring` 题数闸
   当前以本机题库为真，需改为以题卷为准；③ 本机 attempt 缓存需用服务端 `correct/total`。
   这是下一轮的**第一优先级**，本轮没有半改（半改会让 ma/sc 现有 13/13 的补测链路一起红）。
2. 生产 `r5_day_papers` 从未执行 DDL（候选 SQL 只在 PGlite 验过）。
3. 真机 Safari/PWA 三设备同步、生产网关 CAS/patch 持久化合同：仍为 null。

## 6. 边界

未合并 main、未部署、未写生产库/正式存档、未改 main、未扩权、未改调度、未关单。
候选分支仅含本次增量源码/脚本/manifest（无 dist）。
