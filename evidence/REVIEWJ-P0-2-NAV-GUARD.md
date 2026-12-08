# REVIEW-J V6 月测逐链接键鼠导航闸门（候选，未合并 main）

响应 SUPERVISOR REVIEW-J 7503080900 第 2 项（「a.disabled 非原生禁用，pointerEvents 不能防键盘，成功释放也不能等同业务解锁；按 mode/lock/enterNextMonthAllowed 逐链接授权」）。基线候选 322beabb（REVIEW-J DOM 候选），最小增量 5 文件。

## 修复的真实缺口
1. **release≠业务解锁**：原 `gate.release()` 无条件放行所有 `.primary`。新增 `monthly-nav-guard.mjs` 逐链接授权：按 `data-v6-nav` 标记（makeup/monthly/weekly/next-month/learning）与真实 init 的 mode/lock/enterNextMonthAllowed 判定，未知标记 fail-closed。
2. **键盘绕过**：`<a disabled>` 非原生禁用、`pointer-events:none` 只挡鼠标。闸门在 document 捕获期同时监听 click 与 keydown（Enter/Space），禁止时 preventDefault+stopImmediatePropagation，键盘无法绕过。
3. **真实接线**：hub HTML 静态月测链接加 `data-v6-nav="monthly"`、补课链接加 `data-v6-nav="makeup"`；module import installNavGuard，renderHubAfterInit 成功后用其返回的真实 `navContext` 授权（失败/无家庭 authorize(fail) 全拦截）。render 模块新增 navContext 输出，来自真实 initHub，不重算规则。
4. **不变量**：80% 日闸门、最佳成绩覆盖、月测阈值（未定）全部沿用真实 core，未改。

## 测试结果（本机 node v22.23.4 + 本机既有 Playwright/Chromium-1148，实跑）
- 真实浏览器键鼠/直接 URL 证据 `tools/monthly-nav-evidence.mjs`：**6/6 PASS**（N1 LEARNING_DAY 月测链接键盘 Enter 不导航；N2 鼠标 click 被拦；N3 补课链接键盘 Enter 可导航；N4 直接 URL 课程未完→fail-closed 锁定；N5 无家庭全链接 fail-closed；NO-PAGE-ERRORS）。证据 JSON：`evidence/REVIEWJ-P0-2-nav-keyboard-evidence.json`。
- Node 闸门专项 `tests/monthly-nav-guard-reviewj.test.mjs`：**6/6 PASS**（逐链接授权/鼠标/键盘/失败锁定/跨月开放/契约）。
- 真实浏览器 DOM 回归 `tools/monthly-browser-dom-evidence.mjs`：**17/17 PASS**（含 B2-PER-LINK-AUTH 新断言）。
- REVIEW-F/G/H/I 月测回归：**24/24 PASS**。

## 失败反例与修复（诚实记录）
- 初跑 N3/N5 makeup 链接 `data-v6-nav-allowed=null`：fixture 网关 push 响应缺 family_id/month → core 抛 MONTHLY_PUSH_RESPONSE_MISMATCH → init 失败不渲染补课链接。修复=网关从请求体回显 family_id/month，与 B2 一致。
- N4 初判 `INIT_READY===true` 失败：课程未完成时月测页本就锁定，断言写反。修复=改断言「直接 URL 未解锁→fail-closed」，符合真实业务。
- B2-NAV-RELEASED 旧断言（所有 .primary 均 enabled）在加键鼠闸门后失败：该断言即 REVIEW-J 指出的错误语义（release≠解锁）。修复=拆为 B2-NAV-GATE-RELEASED（闸门清除）+ B2-PER-LINK-AUTH（逐链接业务授权）。

## 边界
全程 127.0.0.1 回环 + 隔离 localStorage + 隔离家庭；未合并 main、未写生产 DB/正式存档/金币/碎片/权威 ledger、未扩权付费、未改调度、未碰 Issue26/29/CORE003/黄金渔港、未关机。9FPS/真机 Safari/PWA=null。员工测试自报，主管未独立复跑。
