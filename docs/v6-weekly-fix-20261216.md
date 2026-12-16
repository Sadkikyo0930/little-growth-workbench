# 周测修复候选说明（2026-12-16，Issue30 指令 7758291176 第 1 项）

- 基线：`little-growth-workbench` 正式 main `fc45cb2f5a8325059c28102877c59e7e2a78dacf`（C4 碎片发布后 / Pages run 49715228436）。
- 候选分支：`work/ago-real002-20261216-weekly-fix`（由 fc45cb2f 重建；旧候选 `work/ago-real002-20261215-weekly-round` `72eb77f` 保留不删，已被本候选取代）。
- 本候选**未合并、未部署、零生产写入、零生产 DDL**；新卷 SQL 仅作为隔离候选文件入仓，应用前必须获主管/老板明确授权。

## 1. 修复内容（指令 7758291176 第 1 项逐条对应）

1. **`localRoundOf` 核验考试日/卷本身份（相邻周旧键碰撞）**
   - 碰撞原因：旧代码把 12/13 轮次存在旧键 `weeklyExams['2026-12-13']`；新卷周规则下 12/20 的卷周也恰好是 `'2026-12-13'`，旧代码会直接把 12/13 的旧轮次当作 12/20 轮次返回（且曾给缺失 examDate 的旧对象补写 examDate）。
   - 现在 `localRoundOf(paperWeek, examDate)` 必须通过 `roundBelongsTo`（`round.examDate === examDate` 且 `paperWeek === paperWeekForExam(examDate)`）才命中；不再给旧对象伪造 examDate。
   - 旧对象历史完整保留：旧键不删除、不搬家、不改 `attemptId/examDate/answers/finishedAt`；旧未完成轮次按原逻辑“别名补登记”到不冲突槽位（如 12/13 旧键 -> `2026-12-06`）。
   - 槽位被其它考试占用时，新轮次写入日期限定槽 `paperWeek@examDate`（例：`2026-12-13@2026-12-20`），旧键对象原样保留；上传/查询/再挑战/历史归档也按此身份隔离。
   - 历史成绩桶按 `examDate` 归档；`weeklyAttemptsOf/weeklyBestLocal/weeklyBestView` 带 examDate 过滤，旧 12/13 成绩不会计入 12/20 最佳；同步元数据键改为 `week@examDate`（旧键仅在 examDate 缺失或相等时回读）。
2. **未发布复习卷不得进入 `growth_learning_records`**
   - 新增共享规则文件 `v6/weekly-paper-rules.js`（浏览器/Node 共用唯一事实源）：`paperWeekForExam`（与服务端 `r5_weekly_paper_for_exam` 同规则）、`isSundayDate`、`roundNoForExam`、`PUBLISHED_WEEKLY_PAPERS`、`bankOfPaper`、`officialExamOk(examDate, paperWeek)`。
   - `officialExamOk` 同时校验：正式周日、不早于 2026-11-22、`paperWeek === paperWeekForExam(examDate)`、卷周在已发布可信题库且 bank 非 `none`。
   - 全部入口接入：
     - `v6/weekly-exam.js`：`uploadWeeklyExam`、`refreshWeeklyStatus`（未通过不 POST、不查询云端，只写本机 `PAPER_NOT_PUBLISHED` 状态，保留 attempt_id 与成绩）、`retryWeekly`、`enter`、`open`、题面“本周正式测评/复习卷”标识。
     - `v6/family-auto-sync.js` 的 `build()`：周测记录仅 `officialExamOk(exam.examDate, exam.week)` 通过才生成；规则缺失 fail-closed；按 `record_id` 去重（旧键别名同一对象只算一次）；`record_data` 补充 `exam_date` 与 `attempt_id` 供审计。
     - `v6/family-sync.html` 手动同步 `makeRows()`：同一规则、同一去重（页面新增引入 `weekly-paper-rules.js`）。
   - 原有 80% 闸门、成绩覆盖/取最佳、月测阈值均未改。
3. **12 月正式新卷（12/20 第 5 次正式周测，卷周 2026-12-13）**
   - 客户端 `v6/weekly-exam.js` 新增 `WEEK4_QUESTIONS`（标记块 `@weekly-dec-paper`），`bankOfPaper('2026-12-13')='week4'`，`build/question/weeklyRounds` 已接入 `week4` 题库。
   - 真实课程依据（`november-subject-schedule.js` 与各科真实课程资料）：
     - 语文：第 18 日《动物的家》借书卡/借书登记表、第 20 日操场影子观察、第 21 日邮局寄信、第 23 日古诗配对复习（`chinese-daily-questions.js`）。
     - 数学：第 17-24 日课 立体方块计数、凑十/拆十巧算、乘法分组、人民币找零、轴对称图形（`math-calendar-preview.html`）。
     - 英语：第 10-14 课拼读 th / sh / ing / ight / ake / at（`english-daily-phonics.js`）。
     - 科学：第 5-7 课 磁铁小实验、天气观察站、漂浮与下沉（`science-classroom.html`）。
   - 隔离候选 SQL：`db/candidates/20261216_r5_weekly_dec_paper_20261213.sql` 仅 `CREATE OR REPLACE FUNCTION public.r5_weekly_answer_key_all()`，在原 3 卷 JSON 基础上增加 `'2026-12-13'` 键；24 题题干、选项顺序、答案索引与客户端 `WEEK4_QUESTIONS` 逐字一致（单测强校验）。不改 `r5_weekly_answer_key`（自动委托 `_all()`）、不改 `r5_weekly_paper_for_exam / r5_weekly_assessment_upload / r5_weekly_assessment_status / r5_weekly_gate_status`，不写任何业务表、不改历史记录。
   - 回滚文件：`db/candidates/20261216_r5_weekly_dec_paper_20261213_rollback.sql`（恢复原 3 卷函数定义快照）。
   - 发布注意：SQL 与客户端必须同批上线——仅上线 SQL 不影响 12/20 前行为；仅上线客户端（未应用 SQL）则 12/20 会被服务端 `R5_WEEKLY_UNKNOWN_PAPER` 拒绝。12/13（卷周 12/06）仍未发布，维持 fail-closed。
   - 缓存：`v6/sw.js` VERSION 升为 `20261216-v6-weekly-fix-1220`，`weekly-paper-rules.js` 进入 CORE 预缓存与网络优先列表；`index.html` 在 `weekly-exam.js` 前引入规则脚本并升版查询串。

## 2. 测试（隔离、零生产）

- 单测（Node，零网络）：`node --test tests/weekly-round-map.test.mjs tests/weekly-dec-paper.test.mjs` → **28/28 通过**。
  - 规则映射/轮次/已发布卷/bank/文案/`officialExamOk` 边界；
  - 候选 SQL 结构（只 1 个函数、不写业务表、保留原 3 卷、回滚恢复 3 卷）；
  - 客户端 24 题 vs 服务端候选答案逐字一致、无重复、不与前三卷重复；
  - 服务端判分镜像：全对 24/24、每科 5/6=83.33% 通过、4/6 不通过（80% 规则不变）、未发布卷/卷周错配/非周日/过期/题干预改均拒绝；
  - 静态契约：身份核验、日期限定槽、三处上传/查询/重试入口、自动+手动同步入口统一调用共享规则。
- 真实 Chromium e2e（本机隔离静态站 + 本机隔离 mock 网关/模拟 RDB，零生产请求）：`node tests/weekly-round-e2e.mjs` → **72/72 ALL_OK**。
  - E1–E3 已发布卷真实日期/第 N 次；E4 12/13 未发布 fail-closed + 旧卷试做；
  - E5 12/20 新卷第 5 次正常开始、全对 24/24/四科 6/6 100%、真实上传载荷 `exam_date=2026-12-20`、`paper_week=2026-12-13`、4 科×6 题题干/索引与可信答案一致、元数据写入 `2026-12-13@2026-12-20`；
  - E7 旧键未完成轮次换键可继续、attempt_id 不变、完成 24 题后零周测上传、状态 `PAPER_NOT_PUBLISHED`；
  - E8 相邻周碰撞：旧 12/13 已完成轮次与 12/20 新轮次共存（旧键原样、新轮次在 `2026-12-13@2026-12-20` 且新 attempt_id），仅上传新轮次；
  - E9 家庭自动同步通道（真实 `family-auto-sync.js` + mock CloudBase/RDB）：合法 12/20 轮次写入 1 条 `weekly-exam`（记录含 exam_date/attempt_id），未发布旧 12/13 轮次与卷周错配轮次 0 条，本机旧轮次未被改动。

## 3. 限制 / 未做

- 2026-12-16 预检收尾（指令 7760575183）已用本机既有 PGlite 真 PostgreSQL 引擎在隔离库实跑候选 SQL 与回滚（33/33 ALL_OK，见第 4 节与 `evidence/WEEKLY-PG-20261216.json`）；此前“无 PG 未实跑”的限制已解除。生产库仍未应用，服务端真实函数仍为 3 卷。
- 未做真实三设备/真机验收；12/13 卷周 12/06 未准备新卷（12/13 已过，需主管决定是否补卷）。
- 未合并、未部署、未改 main、未写生产库/历史记录。
- 与指令 7758291176 第 2 项（家长换地图）相关核查未在本轮展开，待下一轮执行。


## 4. 2026-12-16 发布前收尾（指令 `7760575183`，SUPERVISOR-WEEKLY-FIX-PREFLIGHT-20261216）

### 4.1 修复/加强内容（仅增量，不重复已通过项）

1. **旧卷周桶历史兼容合并**（`weeklyAttemptsOf` / `attemptBelongsToExam` / `weeklyAmbiguousAttempts`）
   - 读取历史时同时合并新日期桶 `h[examDate]` 与旧卷周桶 `h[exam.week]`；条目必须 `examDate` 精确相等、卷周等于本次正式卷周、归档题目（若带）属于该卷周正式题库；按 `attemptId` 去重；不删除/不改写旧记录；相邻周与旧键复习卷不串入正式最佳成绩。
   - 缺 `examDate` 或同日期错题库的旧条目进入 `weeklyAmbiguousAttempts()`：结果页 `#weeklyLegacyNote` 只读展示条数与分数，**保留可查但不计入正式最佳/次数**；不补写 `examDate`。
   - `weeklyMeta` 旧键回读收紧：仅 `legacy.examDate === examDate && (!legacy.paperWeek || legacy.paperWeek === week)` 才采用；缺 `examDate` 的旧云端元数据不再赋给任意考试。
2. **未知身份旧槽保护**（`roundSlotOf`）
   - 待写入对象缺 `examDate` 时：只有它本来就是该槽对象才返回原槽，否则返回 `null` 不落盘；
   - 占位对象缺 `examDate`（未知身份旧槽）或属于其它 `examDate` 时，一律写入日期限定槽 `paperWeek@examDate`，原槽对象原样保留。
3. **`roundBelongsTo` 区分真实卷身份与兼容复习卷**（`questionsMatchPaper` / `reviewRoundCompatible`）
   - 真实正式卷归属必须同时满足：`round.examDate === examDate`、`round.week === paperWeek`、`paperWeek === paperWeekForExam(examDate)`、`officialExamOk`（正式周日 + 已发布可信题库）、24 题题库身份匹配（四科各 6 题、bank 标记与题库分派一致、idx 范围合法）。
   - 同日期但用错题库（如 12/20 用 week3 题）既不算正式卷，也不降级为兼容复习卷；原槽保留、新开正式卷写入新槽。
   - 兼容复习卷（旧键未完成、未发布周旧题）仅在 `examDate` 一致且不冒充正式身份时允许本机续做/别名补登记，仍 zero upload、不计正式成绩（E7 保留）。
4. **共享规则 UTC getter**（`v6/weekly-paper-rules.js`）
   - `dayString()` 改用 `getUTCFullYear/getUTCMonth/getUTCDate`，避免与 `Date.parse('...T12:00:00Z')` 混用后在 UTC+13/+14 时区偏移一天；新增 `vm` 注入 UTC+14 本地 getter 的跨时区回归测试（W10，旧实现会返回 12-14）。
5. **出题范围核对与修正**（12/20 正式卷，按真实课程；学习日 24 = 12/20 周日为周测日、日常课锁定，只取学习日 17-23 及更早已学）
   - 语文：学习日 18/20/21/23（语文第 10-13 课）《动物的家》借书卡/借书登记表、操场影子观察、邮局寄信、古诗复习（《画》）——与 `chinese-daily-questions.js` 对应日一致，保留。
   - 数学：原含数学第 17-24 课未学内容（立体方块计数、人民币购物找零、轴对称），已替换 3 题：
     - Q1 立体方块计数 → 4×4 数独缺数（数学第 11 课 / 学习日 19，12/15 已学）；
     - Q5 10 元找零 → 2 排赛车每排 5 辆（数学第 12/13 课 认识乘法/积木阵列/2 和 5 的乘法启蒙，学习日 20/23）；
     - Q6 轴对称/对折 → 15 张贴纸送出 7 张又得 3 张（20 以内混合加减，数学第 8 课学习日 13，更早已学）；
     - 保留 Q2 8+7 凑十、Q3 15-8 破十/拆十、Q4 每排 4 辆 3 排（数学第 10-13 课已学内容）。
   - 英语：第 1-13 课已学拼读 th(L10)、sh(L11)、ing(L12/L4/5)、ight(L6/7/12)、ake(L13/L8)、at(L1)；未使用学习日 24（第 14 课 at 混合复习）新内容，答案词均在已学第 1-13 课例词中。
   - 科学：学习日 15/19/22（科学第 5-7 课）磁铁小实验（含同极排斥）、天气观察站、漂浮与下沉；未含第 8 课昆虫内容。
   - 同步更新客户端 `WEEK4_QUESTIONS` 与服务端候选 SQL `'2026-12-13'` 答案键（24 题逐字一致，仍不含未学内容）；单测 P8 固化课程范围校验。
6. **发布顺序与回滚保护**
   - 必须先应用 SQL 候选（服务端出现 `'2026-12-13'` 可信题库）再发布前端；隔离 PG 证明应用前 12/20 合法上传被 `R5_WEEKLY_UNKNOWN_PAPER` 拒绝、应用前零记录写入。
   - 回滚 SQL 恢复 3 卷原函数定义与生产快照逐字一致（`pg_get_functiondef` 字符串相等）；回滚不删除已上传业务记录，回滚后新 12/20 上传被 `R5_WEEKLY_UNKNOWN_PAPER` 拒绝。
   - 12/13（卷周 12/06）不补卷；月测、碎片、80% 规则均未改。

### 4.2 新增/更新测试（全部隔离、零生产写入）

- 单测：`node --test tests/weekly-round-map.test.mjs tests/weekly-dec-paper.test.mjs` → **31/31 通过**（W9a/W9b 适配新实现 + W9e 历史兼容契约 + W10 UTC+14 跨时区 + P8 课程范围）。
- 真实 Chromium e2e：`node tests/weekly-round-e2e.mjs` → **96/96 ALL_OK**（新增 E11 旧卷周桶历史合并与缺身份旧记录可查、E12 未知身份旧槽保护、E13 同日期错题库不冒充正式卷/不计最佳）。
- 隔离 PG（PGlite 真引擎，`db/isolated/run-weekly-paper.mjs`）→ **33/33 ALL_OK**，证据 `evidence/WEEKLY-PG-20261216.json`：
  - 应用前 3 卷；未应用 SQL 时 12/20 合法上传 `R5_WEEKLY_UNKNOWN_PAPER` 且零记录；
  - 应用后 4 卷，原 3 卷 JSON 深比较未变，服务端 24 题与客户端逐字一致；
  - 12/20 真实上传判分 24/24 PASSED；每科 5/6 判 83.3% 通过（客户端谎报 `declared_correct=true` 不采信）；4/6=66.7% 判 BELOW_THRESHOLD；
  - 同 attempt 幂等 duplicate、内容冲突 `R5_WEEKLY_ATTEMPT_CONFLICT`、题干篡改 `R5_WEEKLY_QUESTION_MISMATCH`、卷周错配 `R5_WEEKLY_PAPER_DATE_MISMATCH`、未发布 12/13 `R5_WEEKLY_UNKNOWN_PAPER`；
  - 周日闸门：未测评 `WEEKLY_ASSESSMENT_NOT_STARTED` 不放行 → 66.7% `WEEKLY_ASSESSMENT_BELOW_THRESHOLD` 不放行 → 提升 83.3% 后按四科最佳 `WEEKLY_ASSESSMENT_PASSED` 放行，低分旧记录保留；非周日不附加周测分支；
  - 回滚定义逐字一致、3 卷恢复、已上传记录保留、回滚后新上传被拒绝、可再次前滚。
  - 隔离夹具声明：仅隔离库覆盖 `pg_catalog.clock_timestamp()` 模拟 12/13 与 12/20 上海日期；`r5_gate_status_core` 为非周测核心最小桩；周测相关函数均为生产 `pg_get_functiondef` 原定义（`db/isolated/weekly_fixtures/`）。

### 4.3 发布清单（最小增量，待主管授权后执行；本轮未合并/未部署/未写生产）

- 基线：`little-growth-workbench` main `fc45cb2f5a8325059c28102877c59e7e2a78dacf`；候选分支 `work/ago-real002-20261216-weekly-fix`（新 HEAD 见交付回执）。
- 步骤 1（服务端先）：在隔离快照备份后应用 `db/candidates/20261216_r5_weekly_dec_paper_20261213.sql`（仅重定义 `r5_weekly_answer_key_all()`，不改 ACL/其它函数/数据），只读复核 4 卷与 24 题。
- 步骤 2（前端后，5 个运行时文件同批）：`v6/weekly-paper-rules.js`、`v6/weekly-exam.js`、`v6/family-auto-sync.js`、`v6/family-sync.html`、`v6/index.html`、`v6/sw.js`（缓存版本已在候选分支更新）+ 新增 `v6/weekly-paper-rules.js` 预缓存；合并 main 后等待 Pages 成功并核对线上文件 SHA 与 main blob 一致。
- 回滚：`db/candidates/20261216_r5_weekly_dec_paper_20261213_rollback.sql` 恢复原 3 卷函数；前端 git revert 候选合并提交；回滚不清除已上传 12/20 记录。
- 验收只读检查：`SELECT jsonb_object_keys(public.r5_weekly_answer_key_all()) ORDER BY 1;` 期望 4 行；`2026-12-13` 四科各 6；`r5_weekly_paper_for_exam(DATE '2026-12-20')='2026-12-13'`；未发布 12/13 维持 `R5_WEEKLY_UNKNOWN_PAPER`。

## 5. 最终复审收尾（指令 7761876330，SUPERVISOR-WEEKLY-FINAL-REVIEW-20261216）

仅做两处必要收尾；题库/SQL 未改（`db/candidates/20261216_r5_weekly_dec_paper_20261213.sql` 与回滚 SQL 字节不变，已通过 PG 证据 `evidence/WEEKLY-PG-20261216.json` 保留有效，未重跑整套 PG）。

1. **`roundSlotOf` 槽位保护**（`v6/weekly-exam.js`）
   - 旧实现 `s[wk].examDate===ed` 直接返回普通槽，会把同 `examDate` 的错题库/无效对象覆盖；`return dk` 也会覆盖日期限定槽中的无效对象。
   - 新实现：`exam` 自身所在槽优先；已存**同一合法轮次**（`roundBelongsTo` 通过：日期/卷周/已发布/24 题身份）的槽优先（合法重考由 `retryWeekly` 先归档再原地替换）；否则普通槽空用普通槽，普通槽被其它身份/错题库/未知对象占用则仅当日期限定槽空时用它；**两槽都被非本合法轮次占用时返回 `null`，不覆盖任何原对象**（本轮仅在内存进行）。
   - 回归：E14 反向占用（普通槽被同日期 week3 错题库占据 → 原对象保留、新轮次写入日期限定槽）；E15 双占用（启动与作答落盘后两槽原对象均未改动、无第三槽污染）；E16 合法重考（同一合法轮次归档后原地替换、其它身份槽位不动、24 题作答完整归档）。
2. **卷题身份 + 已完成 24 题统一校验**（`v6/weekly-paper-rules.js` 新增 `paperIdentityOk` / `answersCompleteOk` / `weeklyExamValid`）
   - `paperIdentityOk`：24 题、按 `[cn,ma,en,sc]` 逐轮顺序；`week4/week2/week3` 每科 `idx` 0..5 各一次且顺序与 `build()` 一致、bank 标记匹配；旧 `base` 卷保留历史周种子 idx 兼容（无 bank 标记、每科 6 个不重复合法 idx）；空题/错题库/重复题/乱序/越界/未发布卷一律拒绝。
   - `answersCompleteOk`：0..23 每格均有作答且答案科目与题目位置一致。
   - 接入点：`weeklyExamUploadable`（`uploadWeeklyExam` / `refreshWeeklyStatus`）、`family-auto-sync.js`、`family-sync.html` 手动入口、`attemptBelongsToExam`（最佳成绩与挑战历史）。`weekly-exam.js` 的 `questionsMatchPaper` 委托共享规则并保留题库池边界核验。
   - 回归：W11a–d、E9/E9-N、E17/E17-N（真实完整 week4 新卷正例通过；同日期 week3 错题库、仅 1 题作答/不足 24 题、重复 idx、空题全部零上传/零待同步；旧 11/29 week2 合法卷仍兼容）；E13 错题库历史不计最佳保持通过。
3. **缓存版本**：`v6/sw.js` `VERSION='20261216-v6-weekly-final-1220'`；`v6/index.html` 三个脚本查询参数更新为 `?v=20261216-weekly-final1`。

### 5.1 本轮实测（零生产写入）

- 单测：`node --test tests/weekly-round-map.test.mjs tests/weekly-dec-paper.test.mjs` → **35/35 通过**。
- 真实 Chromium e2e：`node tests/weekly-round-e2e.mjs` → **119/119 ALL_OK**（隔离静态站 + mock RDB/网关，无生产请求）。
- A/B 基线（父提交 `6f663a58`）：单测 21/27（6 项新/改契约失败）；e2e 112/119（失败恰为 E9-N 两项、E14 两项、E15 两项、E17-N 一项）。
- SQL 未变，PG 隔离证据沿用 `evidence/WEEKLY-PG-20261216.json`（33/33），未重跑。

## 6. 2026-12-16 指令 7763224522（双占用持久化收尾，候选 `04677c67`）

- 问题（主管复审）：`roundSlotOf` 双槽均被非本合法对象占用时返回 `null`，`saveExam` 继续但未落盘，孩子做到一半刷新即丢进度；E15 只证明不覆盖未验证持久化。
- 修复（仅 `v6/weekly-exam.js` + 版本号 + 回归用例，SQL 字节未变）：
  - 新增额外稳定槽 `卷周@考试日#attempt_id`：普通槽与日期限定槽均被非本合法轮次占用时使用（仅空或同一 attempt 才复用），两个旧槽原对象一律保留；
  - `localRoundOf` 按卷周 + 考试日 + 题目身份读回额外稳定槽（正式卷严格身份优先于复习卷；多轮时优先未完成，其次最近完成）；
  - `sw.js` 版本 `20261216-v6-weekly-slot3-1220`，`index.html` 查询版本化 `weekly-exam.js?v=20261216-weekly-slot3`；
  - 测试：E15 更新为旧槽保留 + 新轮次落入稳定槽；新增 E18「双占用下答 2 题→刷新恢复同一 attempt 第 3/24 题→答完交卷持久化→上传 attempt_id 与稳定槽一致→再刷新可见成绩」。
- 实测：
  - 单测 `node --test tests/weekly-round-map.test.mjs tests/weekly-dec-paper.test.mjs` → **35/35**；
  - 真实 Chromium 隔离 e2e `node tests/weekly-round-e2e.mjs` → **131/131 ALL_OK**；
  - A/B 基线 `45870c7` 同套用例 → **122/131 FAILED**（失败恰为 E15×2、E18×7）；证据 `evidence/WEEKLY-SLOT3-20261216.json`。
- 发布前课程进度只读确认（2026-12-16 16:08 北京）：`authoritative_day=20`（prev 19，last_advanced_on 12-16，周三）；12-15 完成科学/数学 d19；预计 12-20 周日为 d24（<30）正常周测日，第 5 次正式周测（卷周 2026-12-13 新卷）适用；12/13 不补卷。
- 限制：未合并/未部署/未写生产；真实三设备 null；SQL 不改字节故不重跑 PG（沿用 33/33）。
