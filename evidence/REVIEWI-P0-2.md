# REVIEW-I 阶段证据 — V6 月测 P0-2 唯一渲染入口与真实 DOM 链路

工单：Issue30；指令评论 ID：7483217015（SUPERVISOR REVIEW-I）；领取回执：7501719360。
安全边界：仅隔离候选，未合并 main、未部署、未写生产 DB；80% 闸门、成绩覆盖规则未改；
月测阈值仍待老板裁决，未擅定。

## 根因与修复

根因（REVIEW-I 指出）：
1. hub 的 classic IIFE 在 module 初始化完成前就渲染锁状态与补课链接 → 显示的是未恢复的旧状态；
2. module 只把 `initHub()` 的 Promise 挂在 `wiring.hubInit`，没有任何"初始化完成后再渲染"的入口；
3. 补课页交卷存在回退旧逻辑路径，可在闸门未就绪时绕过 init 校验直接交卷。

修复：
- 新增 `v6/monthly-flow-render.mjs`：`renderHubAfterInit()` 作为唯一渲染入口——
  等待 `initPromise`，失败即 fail-closed 锁定（拒绝导航/不渲染补课链接），
  成功才按真实 `init.mode/coverage/reconcile` 一次性渲染；
  `guardedSubmit()` 等待 init 并调用 `submitMakeupAttempt`，未就绪直接拒绝交卷。
- `monthly-assessment-hub.html`：IIFE 改为只显示"等待初始化完成"占位；module 在
  `initHub` 完成后调用唯一渲染入口；补课链接渲染由 `renderMakeup` 回调在成功分支内执行，
  保留 `link.href=row.makeupUrl` 既有回归断言（点击仍只导航，完成记录只能由交卷回写）。
- `monthly-assessment.html`：交卷按钮在补课科目先经过 `window.__V6_GUARDED_SUBMIT__`，
  闸门未就绪/被拒即显示拒绝原因并禁用，不再回退旧逻辑；模块脚本将 `__V6_INIT_READY__`
  绑定到真实 init 结果。

## 可复跑命令与结果

```
cd <候选工作树>
node --test tests/monthly-flow-reviewi.test.mjs tests/monthly-assessment-rework07.test.mjs   # 14/14 PASS
node --test tests/monthly-*.mjs                                                              # 与本轮前基线同为 9 个既有失败
```

REVIEW-I 专项 5 项（RI-1~RI-5）：真实 DOM 桩链路下验证 init 前不渲染锁/补课链接、
init 成功后一次性渲染、init 失败 fail-closed 锁定、guardSubmit 等待并拒绝未就绪交卷、
两页 HTML 原文确实调用唯一渲染入口与 guardedSubmit（非仅挂 window）。
失败反例：把 `renderHubAfterInit` 调用改为直接同步渲染 → RI-1/RI-3 立即失败；
去掉 guardedSubmit → RI-4 失败（证明测试有效）。

既有月测套件失败数保持基线 9（在干净树 r19_v6 同命令同为 9，均为最小验证树依赖缺失），
REWORK-07 回归 9/9 通过；无新增回归。
