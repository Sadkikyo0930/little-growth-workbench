# RESUME-09-A / P0-2 — 英语指定日真实题目 + 端到端证据（V6 隔离候选）

## 主管阻断（评论 7353520044）
> V6 1c110928 的 R8-1 只对照同一 monthly-assessment-data 题库，R8-3 仅正则检查 HTML（包括注释），R8-4 仅内存记录，不证明真实课程、英语交卷或上传。按 RESUME-09 补真实课程来源映射及端到端隔离证据，不能以这些 PASS 替代。

## 核验结论（真实 V6 源码，未虚构）
- 真实 `v6/english-monthly-assessment.html` 的题库是固定 20 题（`freshQuestions()` 仅打乱选项），无按日题目；`course-attempt.finish()` 在 `assessmentOnly=true` 时把 day 置 0、不进上传闸门。因此 REWORK-08 的「英语 = 月测 URL + learningDay 参数」确属冒充指定日。
- 真实按日英语课程来源存在：`v6/english-daily-phonics.js` 的 `lessons[0..16]`（17 课拼读，含 chunk/例词/迁移词/讲解）与 `v6/november-subject-schedule.js` 排课英语 `lesson 1..17`，与 17 个英语上课日一一对应（day 1,3,4,7,8,10,11,14,15,17,18,21,22,24,25,28,29）。

## 实际修复（V6 隔离候选）
1. 新增 `v6/english-day-bank.js`：从上述真实课程逐日生成 3 题（拼读块识别/拼读/迁移），逐题标注 `source='v6/english-daily-phonics.js#lesson-N'`、day、lesson、point、explain。17 天全覆盖；无真实课程源的日子不生成。
2. `v6/makeup-assessment.html` 英语分支：由「跳 english-monthly-assessment.html?learningDay=N」改为加载真实按日题库、真实作答；交卷后除独立补课记录外，真实调用 `V6CourseAttempt.finish({subject:'英语',learningDay:day,assessmentOnly:true,...})` 并写回 V6 既有成绩键 `v6-english-monthly-exam-v1`。`assessmentOnly` 语义与 80% 闸门、成绩覆盖规则保持不变。
3. `v6/monthly-assessment-core.js` 修复 R8 真实缺陷：`createCloudSim.restoreToStorage` 与 `createCloudTransport.restoreToStorage` 原先所有记录都写进月测 key（`-monthly-exam-v1`），导致 `makeup-attempt` 换设备后 `readMakeupAttempts` 读不到（串档）。新增 `recordStorageKey(r)` 按 kind 分流，并以 `attemptId || savedAt` 做幂等签名。

## 端到端测试（tests/monthly-assessment-rework09.test.mjs，7/7 PASS）
- R9V-1：直接解析真实 `english-daily-phonics.js` 17 课，逐日逐题比对题库引用的拼读块/迁移词/讲解确实来自真实课程（非仅正则 HTML）。
- R9V-2：题库 day↔lesson 与真实排课 17 天一一对应。
- R9V-3：补课页真实调用 course-attempt.finish、写成绩键、不再有月测 URL 加参数。
- R9V-4：首次低分 → 独立记录(pass:false)上传、不回写 v6Course、不标达标。
- R9V-5：高分回写指定日、保留最佳成绩（覆盖规则不变）。
- R9V-6：跨月补完四科立即开放原月月测；周日周测独立（未补完仍 available）；80% 闸门未变。
- R9V-7：补课/月测记录类型隔离、换设备经隔离云恢复不串档（修复后可恢复）。

## 限制（如实）
- 无浏览器/真机工具：真实页面端到端 DOM 点击流未实测；测试用真实 core + 真实来源解析 + 页面契约静态核验组合，截图/视频/真机性能 = null。
- 未自定月测阈值（保持 undefined）、未改 80% 日闸门与周测取最佳规则、未写生产云/ledger。
