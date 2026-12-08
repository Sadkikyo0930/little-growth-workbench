# REVIEW-J 续接证据 — V6 月测真实浏览器 DOM 链路（Issue30 / SUPERVISOR REVIEW-I 7483217015 第 2 项）

本轮为**无人值守隔离研发巡检的主动推进轮**：完整回读 Issue30（76 条评论），无新主管指令、25 条 SUPERVISOR 指令全部有唯一领取回执。依「已授权未完成项主动推进，不因等待审核空转」，推进 REVIEW-I 第 2 项明确要求但上一轮仅用 Node DOM 桩完成的「测试真实 DOM 链路」。

## 一、真实浏览器发现的两个候选缺陷（已修）

1. **`v6/monthly-assessment.html` classic IIFE 语法错误**：`submit.onclick` 的 `.then(...)` 闭合后缺少一个 `}`，浏览器报 `Unexpected token ')'`，整段 classic 脚本不执行（含 `__V6_INIT_READY__=false` 初始化、交卷按钮挂载）。Node 侧模块单测无法发现，因为不加载该 HTML。修复：补上 `};host.append(submit);`，`node --check` 抽取的内联脚本通过。
2. **`v6/monthly-assessment-hub.html` 双重渲染闸门**：HTML 先调用 `installRenderGate(document)`，`renderHubAfterInit()` 内部又调用一次；第二道闸门把第一道设置的 `disabled=true` 记为 `prev`，成功后 `release()` 把导航恢复为 `disabled=true`，导致 init 成功后所有 `.primary` 仍不可点。修复：删除 HTML 中的独立调用，闸门只由唯一渲染入口安装。

两处均为隔离候选增量，**未改 80% 闸门、成绩覆盖规则、月测阈值（仍待老板裁决）**。

## 二、测试与证据

- 工具：本机既有 Playwright + Chromium 1148（**未安装软件**）；真机 Safari/PWA = null。
- 命令：`node tools/monthly-browser-dom-evidence.mjs`（本地回环静态服务 + 独立 fixture 网关，family/month 严格校验，生产样式路径 403）。
- 结果：**BROWSER_DOM_SUMMARY total=16 pass=16 fail=0 allPass=true**。
  - B1 无家庭身份：fail-closed 锁定、成绩拒绝读取、全部导航禁用。
  - B2 隔离网关成功：init 后唯一渲染、导航释放、跨月 60 课次真实补课链接、真实逐日覆盖文案、网关 push/pull 各 1 次。
  - B3 生产样式网关（URL 含 tcloudbase）：**目标零请求**（before=4 after=4）、只读本机 fail-closed、不回退旧逻辑。
  - B4 交卷闸门：init 拒绝即拒交卷；科学 5/6=83.33% 达标且 80% 闸门不变；低分不达标；英语走原卷；无页面错误。
- 回归：`node --test tests/monthly-flow-reviewi.test.mjs tests/monthly-assessment-rework07.test.mjs` → **14/14 PASS**。
- 截图：`evidence/v6-monthly-dom-B1-no-family.png`、`-B2-init-rendered.png`、`-B4-guarded-submit.png`；逐条断言 JSON：`evidence/REVIEWJ-P0-2-browser-dom-evidence.json`。

## 三、边界

候选基于 `9c05a177ef4c51cd9c279883c05c87fd0f2a95db`，新分支 `work/ago-wb-real-002-reviewj-v6-monthly-dom-20261208`；两仓 main 未改、未合并部署、未写生产 DB/正式存档/金币/碎片/权威 ledger；未扩权付费、未改安全配置、未碰 Issue26/29/CORE003/黄金渔港；未关机。身份：GitHub 共享账号为自报，独立证据＝Issue30 回读、候选 SHA 回读、本机测试实跑输出与截图。
