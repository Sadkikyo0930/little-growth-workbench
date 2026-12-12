# V6 月测镜像 + 日课覆盖口径（SUPERVISOR-1419 `7646214181` 第 1/2 项）

生成时间：`2026-12-12T07:00Z` 起本轮（北京 `15:00` 起）。基线：`2359376`（父 `c508b93`）。

## 1. 问题（旧 F7e 把「缺陷存在」当 PASS）

`r5_child_record_assessment`（四科真实页面交卷）只写正式表，**不写**本机月测键
`v6-<科>-monthly-exam-v1:<月>:<家庭>`。而首页/月测入口的 80% 判定
（`evaluatePapers → core.readMonthlyScores`）读的是本机键。结果：

* 云端已确认 100 分；
* 同机（或另一台设备）首页仍显示「未交卷 / 未达标」；
* 旧 `F7e` 断言写成「本机键确实缺失 → PASS」，等于**把缺陷当验收**（主管点名要求改）。

## 2. 本轮实现（新增 `v6/r5/monthly-best-mirror.mjs`）

| 环节 | 行为 | 失败时 |
|---|---|---|
| 交卷后 | 服务端 `RECORDED/ALREADY_RECORDED` 返回体 → 按 `core.mergePaperRecord` 写本机月测键 | 状态不是确认态 → 零写入，返回 `NOT_CONFIRMED:*` |
| 合并规则 | 首次写入 / **仅更高分覆盖** / 同分保留首次 / 低分不降级（**沿用 core 既有契约，不复制规则**） | core 未装载 → `CORE_MISSING`，零写入 |
| 分数来源 | 一律 `correct/total` 重算；服务端自报 `score/passed` 与计数冲突时以计数为准 | 计数非法 → `BAD_COUNTS`，零写入 |
| 首页恢复 | `monthly-assessment-hub.html` 载入后逐科读 `r5_child_assessment_best` → 镜像 → 再判 80% | 某科读取失败 → 该科零写入，整体 `ok=false`，判定继续用本机既有成绩 |
| 边界 | 只写月测键；**补测（kind=makeup）不镜像**；不碰 `v6Course.subjects`、旧英语键、游戏存档 | — |

默认态不变：`__V6_ASSESSMENT_RPC__` 未注入 → 首页恢复零请求（生产/离线行为不变）。

## 3. 真实两设备验证（`db/isolated/run-browser-realflow-e2e.mjs`）

旧 `aggOf()` 手工聚合**已删除**。F7 改为「先低分 → 达标 → 再低分」，判定输入全部来自
真实首页自己的 `evaluatePapers` + `monthly80Decision`：

| 断言 | 内容 | 结果 |
|---|---|---|
| F7a | 语/数/科 20/20；英语**先** 13/20=65（passed=false） | PASS |
| F7e1 | 设备 B（全新 context、零本机成绩）首页恢复后四科月测键齐全 | PASS |
| F7e2 | 设备 B 判定 `allowed=false / MONTHLY_SUBJECT_BELOW_80 / below=[en]` | PASS |
| F7e3 | 设备 B 文案「暂不可进入下月…未达 80%」，无下月入口链接 | PASS |
| F7b | 英语重考 20/20 → best=100 | PASS |
| F7f1/F7f2 | 设备 B 再进首页 → `allowed=true`、`nextMonth=2026-12`、生成下月入口、英语 20/20 | PASS |
| F7g0 | 再考 13/20 → best 仍 100（同分重放 `ALREADY_RECORDED` 幂等） | PASS |
| F7g1/F7g2 | 再低分后首页**仍解锁**；本机英语仍 2 条（65、100） | PASS |

汇总：**28 PASS / 0 FAIL**（`F1a…F7g2`，含补测/跨月/幂等/12 月 UNKNOWN_PAPER 全链）。

## 4. 日课覆盖口径（第 2 项：只认原有真实完成凭证）

`r5_course_day_covered`（月测资格与补测派生**共用**的唯一单日判定）原口径是
`record_type IN ('course-attempt','answer')` 且按日期匹配 —— **存在即覆盖**。三个真问题：

1. `answer` 是**逐题**记录（一行一题，`r5-bridge.js`）。一条 answer 就把整日算完成
   = 「孩子只答一题退出也算那天学完了」，比原规则宽（主管：单条 answer 不得算整课）。
2. `course-complete` 才是在 `v6Course.subjects` 真实完成后上传的正式完成凭证，**原口径里根本没有它**。
3. `course-attempt` 没有题量要求：`{date,subject}` 这类残缺行（练几题就退出）也算整课。

本轮候选口径（`db/candidates/20261211_r5_assessment_rpc.sql`）：

* `course-complete` → 覆盖。月份归属：跨月显式 `month` > `completed_at` 年月前缀 > `created_at`；
  日号取 `learning_day`(1..31)。**为什么不能只用 `created_at`**：11 月的课 12 月才补传时，
  `created_at` 已是 12 月，会把真实的 11 月完成判成缺课。
* `course-attempt` → 仅当**整轮计数证据**成立（`total>=5` 且 `correct` 在 `0..total`）才覆盖，
  与 `attempt-upload-policy.legacyVerifiedBest` 的 `MIN_ROUND_TOTAL` 同口径。
* `answer` → **移出覆盖集合**（单条逐题记录不是完成凭证）。
* `makeup-exam passed=true` → 覆盖（MAKEUP-DAYPAPER 的死锁修复，未改）。

证据：`db/isolated/run-course-day-covered.mjs` **10 PASS / 0 FAIL**
（C1 整轮低分仍覆盖、C2 单条 answer 不覆盖、C2b 30 条 answer 仍不覆盖、C2c course-complete 覆盖、
C2d 残缺 attempt 不覆盖、C3/C4 未达标/达标补测、C5 跨月隔离、C6 无 EXECUTE）。

## 5. 需要主管/老板裁决的点（未擅自发布）

1. **口径收紧的存量影响**：生产 11 月历史里若有「只有 answer、没有 course-complete」的日子，
   按新口径会显示为**缺课** → 孩子需补测该日（走既有派生补测，不新增人工审批）。
   本轮无法读生产行级数据（会话内只读入口仅覆盖函数体/表存在性），**影响面 = null（未验）**。
   如需保守，可改为「answer 整轮 + 同日 course-complete 成对才算」（等价于只认 course-complete）。
2. **镜像写本机键**是否与「本机只读云端」预期一致（本轮按主管指令：服务端确认后镜像，失败不伪成功）。
3. 未做：赛车返工 6 项（`7646214181` 后半）、12 月卷/课表（已裁决不造不复用）。
