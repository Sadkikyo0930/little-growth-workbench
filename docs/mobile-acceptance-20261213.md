# 手机（触摸 / 窄屏）验收自检 —— 2026-12-13

响应 SUPERVISOR-0916 `7663481937` 第 1 项「提供手机可访问的隔离候选（不部署正式站）」的**交付前自检**。
本轮**不改运行时**（`git diff` 只涉及 `tools/v6-lan-candidate.mjs` 的注释与新增脚本），目的是把
「老板拿手机走 5 步」从一句话变成可复现断言。

## 1. 形态与链路

| 项 | 值 |
| --- | --- |
| 形态 | iPhone 13（`viewport 390×844`、`isMobile`、`hasTouch`、移动 Safari UA、`deviceScaleFactor 1`、`Asia/Shanghai`） |
| 链路 | Chromium → 隔离网关 `browser-rpc-gateway.mjs`（PGlite 内存库 + 真实 `v6/` 页面）→ 真实 `assessment-page-rpc.mjs` |
| 入口走法 | 首页 art-mode 插画热区「成长中心」→ `#v6MonthlyEntryCard` → hub（**不是** `nav.tabs`，见 §3） |
| 脚本 | `db/isolated/run-browser-mobile-acceptance.mjs`（`--headful` 可看真过程） |
| 证据 | `evidence/browser-mobile-acceptance/result.json` + 7 张 390 宽截图 |

## 2. 结果：32 PASS / 0 FAIL

| 组 | 断言 | 结果 |
| --- | --- | --- |
| P1 | 首页月测入口完成判定（`__V6_M80_ENTRY__` + reason）；art-mode 三个插画热区高 ≥32px；无横向溢出；触摸「成长中心」真的切屏；入口卡片可见、按钮高 ≥40px；触摸卡片真的进 hub | 7/7 |
| P2 | hub 四科卡片全渲染；无横向溢出；卡片按钮触摸区 ≥36px | 2/2 |
| P3 | 补测页三科题量 = 注册表原课程日卷（数学 18 / 语文 10 / 科学 5）；题干无 <13px；**选项按钮触摸区 ≥36px（72/30/15 个）**；图形不越出卡片 | 12/12 |
| P4 | 触摸逐题选中生效（选中态 = 题量）；交卷按钮滚动后可触摸（≥40px 且在视口内）；交卷后服务端算分 18/18 · 100/100；结果区在视口内；走 `day-2026-11-20` / `kind=makeup` / `RECORDED` | 5/5 |
| P5 | DOM 无答案键（无 `data-answer`/`data-correct`/「正确答案是」）；除已知 CloudBase SDK 外零外网；**主动阻断第三方 SDK（模拟手机无外网）后仍完整渲染并完成服务端判分** | 3/3 |
| P6 | 第二台手机（独立 storage）读回补测最佳 100 分 / 18 题；全程无未捕获页面错误 | 2/2 |

回归：`db/isolated/run-browser-makeup-e2e.mjs` 14 PASS / 0 FAIL（同链路功能口径未变）。

## 3. 本轮发现（一处文档缺陷，已按实测更正）

`tools/v6-lan-candidate.mjs` 头注释原写「**不发任何外网请求，页面只有同源相对路径**」。实测：首页与补测页载入时
`v6/r5-bridge.js` / `v6/r5/identity.mjs` 会按序尝试

```
https://static.cloudbase.net/cloudbase-js-sdk/latest/cloudbase.full.js
https://static.cloudbase.net/cloudbase-js-sdk/3.0.1/cloudbase.full.js
https://imgcache.qq.com/qcloud/cloudbase-js-sdk/latest/cloudbase.full.js
```

即**工具本身**不外连、**被服务的页面**会外连（产品既有生产依赖）。手机在纯局域网下这 3 个请求会失败。
本轮已把该条注释更正为实测口径，并用 `route.abort()` 主动阻断这三个域名验证容错：补测页仍渲染、
仍完成服务端判分（P5c）。结论：**没外网也能把补测做完，但首屏会多 3 次失败请求**（不阻塞、不影响判分）。

## 4. 未验（如实填 null）

- 真机 Safari / PWA 三设备（妈妈手机、外婆手机、iPad）：无真机可用，恒 null。
- 生产 RPC 开关、生产 DDL：仍待主管批准，未执行。
- 手机端「真实出声」：headless 只能证调用次数，出声需真机。
