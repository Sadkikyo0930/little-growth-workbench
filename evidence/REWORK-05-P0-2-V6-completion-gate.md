# REWORK-05 / P0-2 V6 隔离候选审计（指令 7338156791）

- 仓库：`Sadkikyo0930/little-growth-workbench`；基线候选 `264744342092dc72de67df2a1c2f09b919e25b1e`；main 未改。
- 只读获取真实 V6 源码（`f6981b0f` tarball via 官方 REST API）确认：`v6MarkSubject` 写 `v6Course.subjects[day][中文科目]=ISO时间`；`weekly-exam.js` 周测自 2026-11-22 起每周日开放；80% 达标（每科 6 题≥5）、取最佳不降低。

## 主管逐点整改
1. **周日周测独立保留**：新增 `weeklyExamAvailable(now)`，与课程完成度无关；`assessmentDayLocked` 返回 `weeklyAvailable` 与月测 `locked` 两个独立字段。
2. **逐课达标核对**：`lessonPassed` 只认可解析 ISO 完成时间或 `passed:true`/`score/total>=0.8` 对象；任意 truthy（true/1/'yes'）与非排课科目（如音乐）不计；`completionBySubject` 逐排课日/科目统计。
3. **11/30 未完锁定 / 12/1 跨月补完立即开放**：`assessmentDayLocked` 在 `nowMonth > 原月份 && 四科达标` 时置 `crossMonthMakeupComplete=true` 并立即解锁原月份月测，不再要求当天必须周日/月末；未补完继续锁定。
4. **hub 可实际进入补课回写**：`crossMonthRemaining` 每项带 `makeupUrl=./index.html#day-N-<subject>`；hub 渲染「进入补课」链接并带 `data-family`/`data-key`，缺家庭身份拒绝加载记录。
5. **阈值输入未认证**：hub 移除「家长设置 · 月测通过阈值」整段与 `save` 处理；core 只接受显式 `parentConfiguredPassGate`，默认 undefined。
6. **家庭+月份隔离**：月测 key 为 `v6-<subject>-monthly-exam-v1:<month>:<familyId>`；缺/非法 familyId 拒绝保存与读取；`readMonthlyScores(storage,familyId,month)` 严格过滤；英语沿用 V6 现有试卷统一适配。
7. **云同步实测**：`createCloudSim()` 真实 push/pull/restoreToStorage 传输载荷（family+month 隔离），三设备换机恢复实测；非仅声明 plan。

## 测试（真实运行）
- `tests/monthly-assessment-rework05.test.mjs`：**12/12 PASS**（达标校验、周日独立、11/30 未完、非排课科目、12/1 跨月立即开放、补课入口、缺身份拒绝、家庭+月份隔离、阈值 undefined、云同步实测与换机恢复、hub 契约、80% 闸门未变）。
- 前轮 `monthly-assessment.test.mjs` 在本候选上于第 77 行失败：该断言要求「12/1 补完仍为 `NOT_ASSESSMENT_DAY`」，正是 REWORK-05 要求改变的契约；属预期变更，非回归。

## 限制（如实）
- 无浏览器自动化/真机环境，三设备与云同步为 Node 隔离模拟；未做 Safari/PWA/CloudBase 真实验收。
- 未写生产数据库/ledger、未合并 main、不扩权付费。
