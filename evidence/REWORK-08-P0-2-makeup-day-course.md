# REWORK-08 / P0-2 evidence（V6 隔离候选，未合并未部署）

响应指令 7345274180（REWORK-08）。三项阻断逐项修复：

1. **补课页拿整月月测卷当补课卷** -> 新增 `makeupQuestionsForDay(subject, day)`，严格按题库逐题 day 字段筛指定日课程题；某日无该科题返回空并拒绝，不用整月卷替代、不虚构。语/数/科 day 选题数量与题库按日筛选完全一致；科学 day2 无题 -> 空拒绝。
2. **英语跳月测且无法回写指定日** -> 英语分支指向 V6 真实测评页 `english-monthly-assessment.html?learningDay=N&subject=英语&lesson=N`，走原 `course-attempt.finish({subject:'英语', learningDay, assessmentOnly:true})` 提交路径回写指定日；候选页不复制英语题目。
3. **transport push 未带 day/attempt 类型混入月测** -> 新增 `recordMakeupAttempt`（独立 key `v6-makeup-attempt-v1:<月>:<家庭>:<日>:<科目>`，与月测 `-monthly-exam-v1` 物理分离），记录带 `kind=makeup-attempt`、`day`、`attemptId`（家庭|月|日|科目|提交时间，幂等）、`pass`；`classifySyncRecords(records, kind)` 月测/补课互不混装，补课 push 仅发 kind=makeup-attempt。

其他：
- 低分：`recordMakeupAttempt` 按既有规则单独记录（pass:false）并可供上传，但不标达标、不回写 v6Course；高分（>=80%）才由 `recordMakeupCompletion` 回写指定日完成（幂等保留最佳）。
- 退出/点击构造：`makeup-assessment.html` 无 beforeunload/pagehide 写入；core 对 `passed:true`/非 `assessment-submit` 一律 NOT_ASSESSMENT_SUBMIT 零写入。
- 四科覆盖：语/数/科按指定日课程题，英语走原测评路径。
- 既有 80% 闸门、周测取最佳、成绩覆盖规则未改。

测试：`monthly-assessment-rework08.test.mjs` 9/9 PASS；REWORK-07 回归 9/9 PASS。真实设备/浏览器证据=null（本环境无浏览器）。未写生产数据、未合并 main、未部署。
