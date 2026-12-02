# REWORK-06 / P0-2 V6 补课回写 + 真实适配核查（指令 7339929495）

- 仓库：`Sadkikyo0930/little-growth-workbench`，基线 REWORK-05 候选 `973ec7a1…`（本地 v6work 工作树），未合并 main、未部署、未写生产数据。

## 一、主管三质疑点核查结论（真实代码，不臆测）

| 质疑点 | 核查结论（基于 973ec7a1 实际代码） | 本轮整改 |
|---|---|---|
| 补课入口实际回写原月份学习记录 | **原候选未实现**：hub 的"进入补课"仅 `link.href=row.makeupUrl`，无任何写函数调用；core 只有注释与 URL 字符串声明；唯一写 `v6Course.subjects` 的代码在云端恢复路径 `family-progress-merge.mjs`。 | 新增 `recordMakeupCompletion(storage, familyId, day, subject, schedule, opts)`：点击补课时把完成写回 `growth-workbench-v6-adaptive-2` 的 `v6Course.subjects[2026-11-DD][中文科目]=ISO时间`，带家庭作用域校验、排课科目校验、达标校验、幂等与 makeupAudit 审计键；hub 点击处理器真实调用之。 |
| 月测真实同步适配是否仅模拟 | **原候选仅内存模拟**：`createCloudSim()` 用 `new Map()`，换设备在同一进程共享内存对象，无 fetch/网络层。 | 新增 `createCloudTransport({baseUrl, fetchImpl, allowedBases, familyId})`：未配置/生产网关/缺家庭一律 fail-closed；配置隔离网关后 push/pull 真实发送家庭+月份载荷并校验响应契约签名（`v6_monthly_sync_push/pull`）。默认仍不启用，绝不写生产。 |
| 四科成绩与现有闸门兼容 | 80% 周测规则未改（每科 6 题≥5、取最佳），但发现 **`passGate` 参数名不匹配缺陷**：提交页 `monthly-assessment.html:34` 传 `passGate`，core `monthlyRecord` 只读 `parentConfiguredPassGate`，导致家长配置即使存在也不生效。 | 修复为兼容两者（优先 `passGate`）；阈值未配置仍保持 `undefined` 并标 `conflict`，不自定 90 分、不改 80% 闸门、不改成绩覆盖规则。 |

## 二、真实入口可执行隔离测试

`tests/monthly-assessment-rework06.test.mjs`（Node vm sandbox + 内存 storage + 模拟隔离网关）：**8/8 PASS**
- R6-1 补课真实回写 v6Course.subjects[原月][科目]（不是只有 URL）；
- R6-2 补课幂等、不覆盖原完成时间；
- R6-3 缺家庭/家庭不匹配/非排课科目/未达标 一律拒绝回写且零写入；
- R6-4 hub 页面真实调用回写函数（源码契约断言）；
- R6-5 passGate 参数名修复、未配置保持 undefined 不自定阈值；
- R6-6 真实传输适配未配置 fail-closed、生产网关被拒；
- R6-7 隔离网关 push/pull 实际发送家庭+月份载荷并校验签名；
- R6-8 80% 闸门规则未改（6题≥5、取最佳）。

回归：原 `tests/monthly-assessment-rework05.test.mjs` 仍 PASS；`node --check v6/monthly-assessment-core.js` 通过。

## 三、未通过项与限制（如实）

- 真实 CloudBase/服务端适配端点在本隔离环境不可得（无网络写权限、未授权），`createCloudTransport` 仅以模拟隔离网关验证载荷契约；真实服务端同步验收结果=null。
- 候选树中 `./index.html`（补课链接目标）不存在于隔离候选工作树（属于真实 V6 主应用），无法在候选内验证跳转后的 DOM 端到端行为；仅验证回写函数与 hub 调用接线。
- 无浏览器工具，DOM 事件为源码契约断言 + js-free 静态检查，未做真机点击回归。
- 阈值仍 undefined（V6 规范未定义），未自定放行线；80%/周测/成绩覆盖规则未改。
- 不写生产数据、不合并 main、不扩权付费、不碰 Issue26/ledger。
