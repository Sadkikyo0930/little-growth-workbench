# REWORK-03 / P0-2：little-growth-workbench 隔离月测候选

响应主管指令 7334088427。基于 V6 main `f6981b0fa083522bb6aa753ce9f266124997e213` 创建独立候选分支，不改 main、不部署。

## 实际取得并核对的 V6 真实来源（GitHub REST API 只读）
- `v6/november-subject-schedule.js`：11 月 30 天、每天两科；语文17/数学17/英语17/科学9，共 60 课次。
- `v6/chinese-classroom.js`、`v6/chinese-daily-questions.js`：语文课文与知识点（水循环、蚂蚁、影子、借阅、种子、磁铁、购物、ai/ao、《画》）。
- `v6/math-calendar-preview.html`：30 条数学课程计划（凑十/破十/平十、数独、方块计数、乘法启蒙、购物找零）。
- `v6/science-classroom.html`、`v6/science-course-quiz.js`：科学九课（水、种子、影子、声音、磁铁、天气、浮沉、昆虫、科学探究）。
- `v6/english-monthly-assessment.html`：现有 20 题/100 分英语月测、独立成绩键 `v6-english-monthly-exam-v1`。
- `v6/weekly-exam.js`：`monthlyExamDay()` = 明天中午跨月；`officialAllowed()` = 周日且 `shToday>=2026-11-22`；四科周测每科 6 题 ≥5（80%），再挑战取最佳、不降低。

## 隔离候选内容
- 新增 `v6/monthly-assessment-data.js`：语/数/科各 20 道**按真实课程新创作**月测题，逐题标注课程日、课次、知识点、正确答案与解析；英语保留现有试卷引用，不复制题目。
- 新增 `v6/monthly-assessment-core.js`：月末/周日优先调度、独立成绩键、可配置 `passGate`（默认 undefined，**不自行决定 90 分**）、跨月补课清单、周测 80% 取最佳视图（原样保留）。
- 新增 `v6/monthly-assessment.html`（语数科答题/解析/独立存档）、`v6/monthly-assessment-hub.html`（四科入口/成绩/跨月补课/家长阈值配置）。
- 修改 `index.html`（首页新增「月末测评」导航）、`v6/november-subject-calendar.html`（课程日历入口）、`v6/weekly-exam.js`（仅月末测评日显示月测中心入口，不改闸门与周测规则）。

## 测试（实际运行）
`tests/monthly-assessment.test.mjs` **6/6 PASS**：
1. 语数科 60 题逐题课程日/课次与 V6 11 月真实排课一致，知识点与解析齐全；
2. 英语沿用现有试卷；
3. 月末=明天中午跨月、周日优先 11/22、评测日锁定两科学习；
4. 独立月测成绩、默认阈值留空不判定、可配置阈值、预览不保存、不碰周测/学习记录；
5. 跨月保留旧月未完成 58 课次；
6. 80% 周测闸门与取最佳/不降低规则未改。

## 限制
- 未创建真实 CloudBase 成绩记录；成绩只写候选页本机独立 localStorage 键。
- 未改变 V6 既有 80% 日闸门、周测成绩覆盖/取最佳规则；月测通过阈值仍留空，待主管裁决。
- 真机 Safari/PWA 与云端成绩合并需后续隔离验收；本轮不部署、不改 main。
