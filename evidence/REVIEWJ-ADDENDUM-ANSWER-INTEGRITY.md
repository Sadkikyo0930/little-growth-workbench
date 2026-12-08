# REVIEW-J-ADDENDUM 答案计数完整性修复（候选，未合并 main）

响应 SUPERVISOR REVIEW-J-ADDENDUM 7504488197（03:14:29Z，主管明示"继续已领取 REVIEW-J、不另起任务、不等待本补充指令另行领取"，故纳入同一 REVIEW-J 回执下执行，不单独领取）。

## 修复的真实缺陷（主管指出）
`submitMakeupAttempt` 此前只把 `requireSubjectQuestions` 算出的真实题数 `gate.count` 作为返回值 `questionCount`，**未校验 submission 的答案数量**。核心缺陷：core 的 `recordMakeupAttempt` 只校验 `answers.length === submission.total`（二者均由调用方自报），因此测试里传 6 个答案、真实题数却只有 2 时，仍能按 5/6=83.33% 达标——伪造题数与分数。

修复：交卷前强制 `answers.length === gate.count && Number(submission.total) === gate.count`，否则 `ANSWER_COUNT_MISMATCH` 零写入。80% 日闸门、最佳成绩覆盖、月测阈值（未定）全部不变。

## 测试更新（旧测试的伪造题数口径随修复纠正）
- `tests/monthly-flow-reviewi.test.mjs`、`tests/monthly-flow-reviewh.test.mjs`：原用 6 答案硬编码（真实题数 2），新增 `submitReal` 按真实题库题数构造答案；低分反例改用真实题数>=2 的日期。断言语义（80% 闸门/覆盖/英语原卷）不变。
- 真实浏览器 DOM 证据 `tools/monthly-browser-dom-evidence.mjs`：B4 改用真实题数全对达标 + 1/count 低分，新增 `B4-FORGED-ANSWER-COUNT-REJECT`（6 答案/2 题被拒）。

## 测试结果（本机实跑）
- 真实浏览器 DOM：**18/18 PASS**（含 B4-READY-SCI-REAL-COUNT count===realCount=2、B4-FORGED-ANSWER-COUNT-REJECT reason=ANSWER_COUNT_MISMATCH、B4-LOW-SCORE-NO-PASS）。
- 真实浏览器键鼠/URL 导航证据：6/6 PASS。
- Node 回归：nav 6/6 + reviewi 5/5 + reviewh 6/6 + reviewg 7/7 + reviewf 6/6 = **30/30 PASS**。

## 主管补充指令其余项状态（本轮未完全满足，诚实标注）
- B4 改真实点击交卷：本轮仍用 page.evaluate 调用 __V6_GUARDED_SUBMIT__（同一真实页面模块），未做物理鼠标点击按钮；列入待办。
- 完整候选树联调 / course-attempt.js 返回 204 / fixture 仅回显不保存 records / 真实隔离持久 push-pull 跨设备恢复：本轮最小验证树 fixture 仍简化，未满足完整联调；列入待办。
- 脚本硬编码本机 Playwright/Chromium 路径：本轮脚本仍硬编码，改可配置列入待办。
- 截图入候选：导航证据本轮仅 JSON 无新增 PNG；冰川 PNG/WebM 已入候选 blob。
- 同日高分后低分不覆盖 / 全部补课后解锁：B4 已验证低分不达标，完整跨月解锁链路仍待完整树联调。

## 边界
保持 80% 与月测阈值未定；禁止正式发布/生产写入/调度修改，均遵守。未合并 main、未扩权付费、未碰其他项目。员工测试自报，主管未独立复跑。
