# REVIEW-J item 2 — 月测 9 个「依赖失败」根因分流与补齐（AGO-WB-REAL-002）

## 结论
主管 REVIEW-J（评论 7503080900）第 2 项要求「补齐 9 个依赖失败，不改 80% 或自定月测阈值」。
本轮完整回读候选树（370d156a9 tree 6367520db865，584 blob）并对 14 个月测测试文件逐个实跑，确认 9 个失败分两类：

- **A 类 2 个（真·依赖缺失，精简验证树假象）**：`chinese-day15/16-no-leak-20261115.html`、`course-attempt.js`。
  权威候选树实际含这 4 个文件（blob SHA 与本地逐字节一致），精简树遗漏才报 ENOENT。
- **B 类 7 个（陈旧测试断言 vs 已批准的强化契约）**：断言写的是被后续主管批准候选刻意替换掉的旧行为。
  若回退生产代码去迁就它们，等于撤销安全强化（弱构造体放行、假 learningDay 冒充、不存在的 #day- 锚点、裸 key 串档、无家庭身份可写），属于**安全回归**，不得做。

## 逐条分流

| # | 测试/断言 | 类别 | 根因 | 处理 |
|---|---|---|---|---|
| 1 | R10-V2 语文补足到 10 题 | A | 精简树缺 chinese-day15/16 课程 HTML | 新增依赖清单测试 DEPS-3，显式校验 LESSON_DATA；完整树下原测试通过 |
| 2 | R9C-2 assessmentOnly day=0 | A | 精简树缺 course-attempt.js | 新增 DEPS-2 校验 assessmentOnly 语义；完整树下原测试通过 |
| 3 | R6-1 弱 completion 回写 | B | RESUME-18/REVIEW-I：只接受真实 assessment-submit、correct 由 answers 重算 | 改用真实答卷触发回写；**新增负向断言**弱构造体必须被拒 |
| 4 | R6-2 幂等 | B | 同 3 | 用真实答卷验证幂等，不覆盖原时间 |
| 5 | R6-3 未达标 reason | B | 旧 COMPLETION_NOT_VERIFIED → 新 ASSESSMENT_NOT_PASSED / NOT_ASSESSMENT_SUBMIT | 对齐新 reason；**新增** correct 篡改 CORRECT_MISMATCH 负向断言 |
| 6 | R6-4 hub 内联回写 | B | REWORK-07：hub 点击只导航，真实回写在补课页真实作答后 | 断言 hub 不写记录 + 补课页真实调用回写（更强） |
| 7 | R8-3 英语 ?learningDay= 冒充 | B | RESUME-09-A：禁止月测卷加 learningDay 冒充指定日课程 | 断言 english-day-bank 真实题 + assessmentOnly:true；**新增负向断言**无 ?learningDay= |
| 8 | rework05 #day- 锚点 | B | REWORK-07：锚点不存在，改为真实 makeup URL | 断言 makeup-assessment.html?day=N&subject=X |
| 9 | 主测试裸 key / 无家庭 / cloudSyncPlan / 12/1 锁 | B | 家庭+月份命名空间、真实传输、跨月补完即开放 | 对齐命名空间 key/FAMILY_ID_REQUIRED/createCloudTransport/UNLOCKED，**新增**负向断言 |

## 安全性质（本轮全部保持）
- 80% 闸门：`PASS_RATIO = 0.8` 未改，字节级比对通过。
- 阈值：默认 undefined、不自定（90 分仅在测试显式家长配置下生效）。
- 成绩覆盖：取最佳、高低分不覆盖既有最佳，未改。
- 生产源码 24 个 js/mjs/html 文件 SHA256 前后逐字节一致（无生产改动）。
- 未合并、未部署、未写生产 DB / 正式存档 / 权威 ledger、未扩权付费、未改调度。

## 测试
- 完整月测套件 `node --test tests/monthly-*.test.mjs`：**90/90 PASS**（原 86 + 新增依赖清单 4）。
- 新增 `tests/monthly-deps-manifest.test.mjs`：DEPS-1/2/3/4 全过，精简树缺依赖时会明确报出缺失路径而非静默跳过。

## 证据可取
候选分支 commit 与 blob 通过 GitHub REST 回读一致；本文件与测试文件随候选提交入树，API 可取。
