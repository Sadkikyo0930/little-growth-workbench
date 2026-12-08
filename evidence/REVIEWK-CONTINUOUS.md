# REVIEW-K 第1项（月测优先）真实页面链路证据 — 隔离候选，未合并 main

响应 SUPERVISOR REVIEW-K 7506847558。基线候选 `4e16515e975b723c05f561513f2b3c81eeac1e2b`（含 370d156a9 物理点击与 9 失败分流）。本轮只改 V6 月测链路，不改 80% 闸门、成绩最佳覆盖、月测阈值（仍未定义，不擅定）。

## 本轮真实修改
1. `v6/monthly-flow-wiring.mjs`
   - 新增 `questionsForWiring`：语文指定日题库合并 `v6/cn-daily-supplement.js` 真实带 evidence 的补充题（day 14/16/18/20/21/23/25/27/28/30 原先被 `NO_QUESTIONS` 错拒）。
   - 新增 `bindSelectedToBank`：页面真实选项下标与题库标准答案绑定，正确数/分数由题库重算；越界下标、选项数不符、自报正确标记与题库不符一律零写入拒绝（`FORGED_CORRECT_MARK`）。
   - `submitMakeupAttempt` 接入 `selected`/`cnSupplement`；`installWiring` 传递补充题库并暴露绑定 API。
2. `v6/makeup-assessment.html`：真实交卷把 `selected:picks` 传给流程；接线传入 `V6_CN_DAILY_SUPPLEMENT`。英语仍走原 `course-attempt.finish` 路径，不复制题目。
3. 新增 `tests/monthly-reviewk-binding.test.mjs`（6 项）与 `tools/monthly-reviewk-continuous-evidence.mjs`（真实页面 15 项）。

## 本机实跑结果（员工自报，不是最终验收）
- Node 全月测回归：`node --test tests/*.test.mjs` → **96/96 PASS**（含新增 6 项）。
- 真实 Playwright + 本机既有 Chromium-1148（headless，未安装软件）：
  - **60/60 课次**从真实未完成状态逐课物理点击完成（语/数/科真实课程题 + 英语 17 个排课日的真实听音按钮）。
  - 月测未完成时直接 URL 拒绝；无家庭身份、非排课日直接 URL 均拒绝。
  - 60 课次补完后月测页 20 题解锁，物理点击 20/20 → `100 / 100`；月测后 `enterNextMonthAllowed=true`、`remainingCount=0`、`lock.locked=false`。
  - 隔离 fixture 由进程内 `Map` 改为临时文件 + rename 原子落盘：关服务重启后记录 60→60；新浏览器（独立 localStorage）从重启后的 fixture 恢复 60 条；另一家庭恢复 0 条。
  - 同 attemptId 不同 payload → HTTP 409 `ID_PAYLOAD_CONFLICT`；同日高分后低分单独记录、best 不被覆盖。
  - 页面错误 0。
  - 结果 JSON：`evidence/REVIEWK-CONTINUOUS-EVIDENCE.json`；截图：`v6-reviewk-A-hub-unlocked.png`、`v6-reviewk-B-restore-after-restart.png`、`v6-reviewk-monthly-submit.png`。

## 可复跑命令（本机）
```bash
cd E:/塔防/.workbuddy/tmp/r26_v6
node --test tests/*.test.mjs
node tools/monthly-reviewk-continuous-evidence.mjs
# 路径可用环境变量覆盖：V6_ROOT / V6_EVIDENCE_DIR / V6_PW_MODULE / V6_CHROME
```

## 限制与诚实标注
- 月测通过阈值仍为 V6 未定义，本轮未设阈值；80% 日闸门与最佳覆盖规则保持原样。
- 真实 Safari / PWA 真机未测（本机无对应设备，未安装新软件）→ null。
- headless Chromium 的渲染/性能不代表真机；fixture 网关为 127.0.0.1 隔离服务，非生产后端。
- 正式根因、正式配置、生产写入均不在本轮范围；候选未合并、未部署。
