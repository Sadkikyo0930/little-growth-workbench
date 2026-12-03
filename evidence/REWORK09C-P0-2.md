# RESUME-09-C / P0-2 — V6 英语补课混写与题型阻断整改（隔离候选）

主管指令：SUPERVISOR REVIEW RESUME-09-C（评论 7375828792，2026-12-03T10:49:54Z）
基线：REWORK-09-A 候选 `f17d382ec699eab988cc6a142a67ec67753ca847`（分支 work/ago-wb-real-002-resume09-p0-2-20261203）。
本轮为最小增量候选，**未合并 main、未部署、未写生产数据/存档/ledger、未扩权付费、未碰 Issue26**。

## 主管阻断逐项整改（均为实际源码/测试证据，非模拟替代）

### C-1 删除英语补课混写月测 key `v6-english-monthly-exam-v1`
- 真相：`makeup-assessment.html` 旧版在英语分支向 `v6-english-monthly-exam-v1`（真实英语月测成绩键）push 补课记录，与「补课/月测分离」冲突。
- 修复：删除该 localStorage.setItem 整段。补课结果只由 `recordMakeupAttempt` 独立记录（kind=makeup-attempt，key=`v6-makeup-attempt-v1:月:家庭:日:科目`）承载；交卷只推送 kind=makeup-attempt 的隔离载荷（classifySyncRecords 拒月测记录）。
- 证据：R9C-1 断言 `doesNotMatch(localStorage.setItem('v6-english-monthly-exam-v1'))`；R9C-4 断言换设备恢复后月测 key 仍为 null。

### C-2 核实 assessmentOnly day=0 及不上传语义
- 真实源码 `v6/course-attempt.js` 逐字核实：`var assessmentOnly = o.assessmentOnly === true || o.learningDay === 0`；`var day = assessmentOnly ? 0 : ...`；`if (assessmentOnly) return true; // 测评只留本机，不进入每日成绩/上传闸门`；`if (!assessmentOnly) notifyParent(record)`。
- 页面仍调用真实 `V6CourseAttempt.finish({...,learningDay:day,assessmentOnly:true,...})`，并在说明中如实标注「day=0、只留本机、不进上传闸门、不通知家长」，不用 learningDay=0 伪装成真上课。
- `finish` 仅作测评留痕；达标完成由独立补课记录 + `recordMakeupCompletion` 回写 v6Course 指定日（幂等保留最佳），与月测物理分离。
- 证据：R9C-2 对真实 course-attempt.js 逐条正则核验 + 页面语义文本断言。

### C-3 真实独立补课记录的隔离上传/恢复
- 页面初始化新增 `restoreMakeup()`：隔离网关可用时调用真实 `V6MonthlyAssessment.restoreAndRender`，按 kind 分流恢复补课记录（换设备不串月测 key）；无网关 fail-closed。
- 测试：R9C-4 用真实 core + 内存存储，5/6 高分（≥80%）→ 独立 attempt pass=true → classifySyncRecords 隔离月测 → createCloudSim.push → restoreToStorage 换设备恢复 → readMakeupAttempts 可读、月测 key 为 null。

### C-4 题目改真实课程题型 + 随机选项 + 听音 + 复用题量
- 旧缺陷：3 题固定答案位置 2/0/1、第 2 题仅大小写区分（AT vs at）、无听音，且 3 题 80% 实际需全对。
- 新题库 `v6/english-day-bank.js` 由真实 `english-daily-phonics.js` 17 课程序化生成（生成脚本逐题标注 source=lesson-N）：
  - 题型为真实课程三步：`listen-chunk`（听组合音辨块，audioKey 来自真实 `english-phonics-audio.js`）/ `listen-word`（听例词辨块，无 audio key 用 speechSynthesis en-US）/ `transfer`（听迁移词辨块）。
  - 干扰项为其它真实拼读块/迁移词（不同字母组合，非大小写变体），按 day 确定性洗牌，答案位置每天分布 ≥2 种（实测 day1=[0,1,2,2,0,2]）。
  - 题量 6 题/日（复用 V6 周测每科 6 题既有题量），80% 达标线不变：需答对 5/6，不再 3 题全对。
- 页面渲染为每题加「🔊 播放」按钮（真实 audioKey 优先、否则朗读），如实提示无音频设备。
- 证据：R9C-3 逐日逐题核验 mode 三类齐全、听音字段、选项无重复、干扰项非大小写、答案位置分布、题量=6、core PASS_RATIO=0.8 未改。

### C-5 语/数/科真实来源
- `monthly-assessment-data.js`（r8work 基线）逐题标注 day/lesson/point/explain 与 sources（chinese-classroom.js / chinese-daily-questions.js / math-calendar-preview.html / science-classroom.html / november-subject-schedule.js），本轮未改这些来源数据；`makeupQuestionsForDay` 按 day 精确筛选真实课程题，无题则返回空拒绝，不拿月测卷替代。

## 实测结果
- `tests/monthly-assessment-rework09.test.mjs`：**11/11 PASS**（含 R9C-1~4 新增阻断 + R9V-1~7）。
- 基线回归：`monthly-assessment-rework08.test.mjs` **9/9 PASS**；`monthly-assessment-rework07.test.mjs` **9/9 PASS**。
- 真实浏览器 DOM 点击流/交卷回放：**null**（本机无浏览器自动化工具，未安装软件、未扩权；以真实 core + 真实源文件解析 + 页面契约组合替代并如实标注，不以模拟冒充浏览器证据）。
- 真机 Safari/PWA/CloudBase 验收：null。

## 无法获取（如实填 null）
- 浏览器端到端截图/录屏/真机性能：null。
- 月测独立阈值：待老板裁决（不阻塞本轮整改，未擅改）。
