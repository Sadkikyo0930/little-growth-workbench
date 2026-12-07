# RESUME-11 REVIEW-C 返工 — 隔离存储命名空间 / 在途取消 / 真实页面接线

- 指令：SUPERVISOR REVIEW-C，评论 **7471523954**（2026-12-07T04:12:52Z）；领取回执 **7472312538**。
- 基线：候选 3ec9b49b（REVIEW-B）；两仓 main 未改（racing 3b57b7ec / V6 f6981b0f）。
- 性质：隔离候选，未合并、未部署、未写生产、未扩权、未改调度。

## REVIEW-C 逐项整改

1. **恒真断言 → 真实断言**：删除 `hookIds.every(x => x.includes('iso-dev-a') === false || x.includes('iso-dev-a'))`（恒真）。新增 C1：预置 A 未消费队列 + 正式存储哨兵（r5_family/r5_device/正式 QUEUE/SEEN），B 启动后逐字节比对 A 队列未变、B 队列/seen 不含 A record_id、正式存储快照零改动。
2. **A→B 在途并发**：旧测试先 await A 两请求再 stop 才切 B，非真并发。新增 C2/C3：A 服务端注入 400–600ms 延迟，A 请求真实在途（`inflightCount()>=1`），在途期间切 B；断言 A/B 请求 family_id 身份、余额只来自各自云、迟到 A 响应不重绘车库、stop 后 `inflightCount()==0`。
3. **stop 取消在途**：网关新增 AbortController 登记 + generation 世代；dispose 时统一 abort、generation++、迟到响应抛 `STALE_RESPONSE_DISCARDED`，不更新 R5_CONFIG/UI/队列。
4. **独立存储命名空间/独立 origin**：新增 `fragment-isolated-storage.mjs`（`iso:<family>:` 前缀 + 独立 Map backing）；classic inline guard 在任何 module import 之前替换 localStorage（防 config.mjs 导入期写正式 r5_family）；正式引用存 `__v6FormalLocalStorage`，stop 幂等恢复。C4 断言隔离页全生命周期正式 localStorage 零写入零删除。
5. **真实页面接线（非独立按钮页）**：新增 `build-isolated-real-pages.mjs`，从真实 `v6/index.html` + `v6/assemble-center.html` 原文注入默认拒绝 guard + 隔离存储，产出可运行隔离副本 + manifest（大文件不入 git）。C5 验证真实 family-auto-sync 的 `enqueueVerifiedCourse`+`resumeRewardQueue` 与真实 assemble-center 的 `loadState`+`buildProgress` 均调用同一批真实模块函数；C7 验证生成物 guard 在所有页面脚本之前、原文回调保留。
6. **服务端掉落规则可获取性**：仓库 db/20261114_fragment_server_authority.sql 明确 `drop_percent=60/daily_cap=2/pity_target=5`；scope_guard.sql 明确 `eligible_record_types` 白名单、`REWARD_NOT_ACTIVE` 硬门槛、`duplicate_course` 同日同学科去重。C6 从原文断言这些规则存在。**诚实声明**：本地隔离服务按科目硬编码掉落，仅验证接线/幂等，**不把桩当 60% 概率算法验证**；真实算法需服务端环境，本机无权限执行 → 明确边界。

## 测试结果

- REVIEW-C 新测试 **7/7 PASS**；回归：REVIEW-B 11/11、real-modules 11/11、reconcile 12/12、study-to-garage 10/10，合计 **50/50 PASS**。
- 真实浏览器/截图/视频/真机：null（本机无 Chrome/Edge/playwright/puppeteer/ffmpeg，未安装）。

## 变更文件（最小增量）

- 新增：`v6/r5/fragment-isolated-storage.mjs`、`v6/r5/build-isolated-real-pages.mjs`、`tests/fragment-review-c-isolation.test.mjs`、本 evidence。
- 修改：`v6/r5/fragment-isolated-gateway.mjs`（in-flight 取消 + 世代）、`v6/r5/fragment-isolated-entry.mjs`（独立存储安装/恢复 + 迟到结果拦截）、`v6/r5-fragment-isolated.html`（classic guard 加独立存储）、`tests/fragment-review-b-isolation.test.mjs`（适配新 guard，保留 11/11）。
- 参考文件（只读，未改真实源）：`.real-pages/`（index/assemble-center/family-auto-sync 来自 real main）、`db/` 两份 SQL 原文。

## 待主管审核

- `bootstrapWithReconcile()` 正式接线与否；真实整页联调需隔离 fixture 网关持续运行，生产写入禁令不放宽。
- 赛车同步 P0 / V6 月测 P0（月测阈值待老板裁决）/ 冰川 3D P1 仍在各自候选，未因本轮停止。
