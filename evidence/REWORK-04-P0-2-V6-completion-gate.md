# REWORK-04 / P0-2 隔离候选审计（指令 7335700216）

- 仓库：`Sadkikyo0930/little-growth-workbench`；基线候选 `114ee9ff`；本候选分支 `work/ago-wb-real-002-rework04-p0-2-completion-gate-20261202`。
- 性质：隔离研发候选，未合并 main、未部署、未写生产数据。

## 针对主管指出的实际修复
1. **assessmentDayLocked 未检查课程完成**：改为基于真实 V6 完成记录（`growth-workbench-v6-adaptive-2` → `v6Course.subjects[day][中文科目]`）判定——四科全部完成 AND 日历规则成立才解锁；未完成（即使周日/月末）保持锁定继续学习。返回对象含 `locked/calendar/completion/reason`。
2. **crossMonthRemaining 仅计算传入列表**：改为读取真实 V6 完成记录驱动补课清单，英语既有中文科目记录被识别；无状态时回落传入列表并标注 `source`。
3. **四科完成状态统一 / 英语适配**：`SUBJECT_IDS` + `SUBJECT_CN` 统一映射；英语沿用现有 V6 试卷，不复制改写。
4. **禁止 URL passGate 作家长授权**：入口 HTML 移除 `?passGate`，仅从本地家长配置键读取；无配置时阈值 undefined、不判定。
5. **成绩月份/家庭隔离/云同步适配**：月测记录带 `month`、`familyId`、`familyScope`，并声明追加式 `cloudSyncPlan`（additive、不覆盖、不写生产 ledger）；读成绩按家庭过滤。
6. 80% 日闸门、周测每科 6 题≥5、取最佳不降低规则均未改。

## 测试（真实运行）
- `tests/monthly-assessment.test.mjs`：**11/11 PASS**（逐题对齐真实排课、周日/月末规则、11/30 未完成仍锁定、四科完成后开放、12/1 继续学习、跨月补课读真实记录与英语适配、月份/家庭/云同步适配、阈值留空、禁 URL passGate、换设备不串档、周测闸门未变）。

## 限制（如实）
- 完成记录读取基于 V6 既有存储结构，未做真机浏览器/云端联调。
- 云同步为候选中的追加式声明，不在本函数写生产云或权威 ledger。
