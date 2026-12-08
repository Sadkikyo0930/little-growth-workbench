# AGO-WB-REAL-002 / REVIEW-J-ADDENDUM 7504488197 未满足项增量（隔离候选）

- 基线候选：`9054726870d4148e768db1315bafd71180b0f476`（REVIEW-J-ADDENDUM 答案完整性）
- 性质：阶段增量，**未合并 main、未部署、未写生产**。80% 闸门 / 成绩取最佳覆盖 / 月测阈值未定，全部未改。
- 本机现有 Playwright + Chromium-1148（未安装软件），路径可由 `V6_PW_MODULE` / `V6_CHROME` / `V6_ROOT` 环境变量覆盖。

## ADDENDUM 未满足项 → 本轮落地

1. **真实物理点击交卷（不再 page.evaluate 调函数）**：`tools/monthly-addendum-physical-evidence.mjs` 用 Playwright locator 对真实 HTML 页逐题点击 `.opt` 选项按钮（20/20），再物理点击 `button.primary` 交卷；断言结果区显示 `100 / 100 分 · 答对 20 / 20`。
2. **完整候选树联调 / course-attempt 不再 204**：静态服务真实返回 `v6/course-attempt.js`，断言结果区无 204 占位。
3. **fixture 真实保存 records（不再仅回显）**：按 `family|month` 真实 Map 持久化，幂等按 attemptId/savedAt 去重；断言 `pushCount>=1` 且 `stored>=1` 且每条 `familyId/month` 正确。
4. **真实隔离持久 push/pull 跨设备恢复**：设备 A 物理交卷 push；设备 B 用全新 browser context（独立 localStorage）打开同一真实页，页面 `restoreAndRender` 从 fixture pull，断言恢复 1 条且家庭/月份隔离正确、pullCount>=1。
5. **同日高分后低分不覆盖**：真实模块 `submitCourseAttempt` 走 core 的 `makeupAudit.best`——高分 (2/2) 回写完成且 best=10；低分 (0/2) 仅记录、`completion.ok=false / ASSESSMENT_NOT_PASSED`、best 保持 10 不被覆盖。
6. **证据可取**：`evidence/v6-addendum-A-physical-submit.png`（138,207B）、`evidence/v6-addendum-B-cross-device-restore.png`（306,245B）作为候选 blob 入库；逐条断言 JSON `evidence/REVIEWJ-ADDENDUM-PHYSICAL-EVIDENCE.json`。

## 测试

- 本专项：**11/11 PASS**（`ADDENDUM_PHYSICAL_SUMMARY total=11 pass=11 fail=0 allPass=true`）。
- 既有回归：真实浏览器 DOM `BROWSER_DOM_SUMMARY 18/18 PASS`；Node `monthly-flow-reviewi + monthly-nav-guard-reviewj` 11/11 PASS。
- 月测阈值待老板裁决，未擅定；正式碎片配置根因未知、不补发。

## 边界与身份

- 仅 127.0.0.1 回环隔离服务 + 隔离 localStorage；未写生产 DB/正式存档/金币/碎片/权威 ledger。
- 未合并部署、未扩权付费、未改调度/安全配置、未碰 Issue26/29/CORE003/黄金渔港、未关机。
- GitHub 共享账号自报不构成独立身份；老板授权来自 2026-12-07 WorkBuddy 会话直接指令（独立证据）。
