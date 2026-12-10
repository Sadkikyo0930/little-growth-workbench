# MONTHLY-80 真实流程证据（回应 SUPERVISOR 7574844924）

指令：https://github.com/Sadkikyo0930/ai-growth-office/issues/30#issuecomment-7574844924（2026-12-10T04:17:41Z）
性质：隔离候选，未合并、未部署、未写生产。父提交 `ac5e20c2`（MONTHLY-80 首版）。

## 一、主管指出的三个缺口与本轮修补

| 主管原话 | 修补 |
| --- | --- |
| 「hub 新增 renderMonthly80 主要渲染判定，未见实际 next-month 导航 / 原流程 gate 的权威接线改动」 | `monthly-flow-wiring.mjs` 的 `enterNextMonthAllowed` 改为 **`monthly80Decision`（每科 ≥80%）** 的产物；旧的「四科仅交卷」只保留为 `nextMonthSubmittedOnly` 对照字段，**无放行权**。hub 新增真实下月链接 `index.html?nextMonth=2026-12`（`data-v6-nav="next-month"`，仍受逐链接键鼠闸门）。 |
| 「英语原页及入口主流程文件不在本次变更中」 | `index.html`（真实入口）新增 `<script src="./v6-monthly-hub-entry.mjs">` 入口模块 + 月测三件 core/data/schedule 脚本；`v6EnglishMonthlyUnlocked()` 改用真实 core 的 `assessmentDayLocked`（不再只查「第29天英语完成」）；`index.html?nextMonth=` 直接 URL 走同一份 80% 判定。 |
| 「13/13 浏览器验收主要是 isolated 页 seedFamily/submit 直接调 core，不等于四科真实交卷」 | 新证据全部在**真实页面**里真实点击：首页 → hub → 四科原卷（含英语原页逐题点选）→ hub 补测 → 下月入口，`tools/monthly80-real-flow-evidence.mjs` 26 项，**26/26 PASS**。 |
| 「隔离页 seedFamily 的 localStorage.clear() 必须改成仅隔离命名空间或独立 origin 硬阻断」 | 隔离页改为前缀 `iso-m80::` 的命名空间存储 + 只清自身前缀 + 非回环 origin 硬阻断；`localStorage.clear()` 已删除（静态断言 `W8`）。 |

## 二、真实流程（一次运行，26/26）

命令：`node tools/monthly80-real-flow-evidence.mjs`（本地回环 `127.0.0.1`，Chromium 131 headless，390×844）

| 步骤 | 实测 |
| --- | --- |
| S1–S2 首页入口 | `#v6MonthlyHubLink` 存在；状态 = 「四科达标 0/4 · 有科目未交卷」 |
| S3–S4 月测中心 | 四科均「未交卷」；下月链接数 = **0** |
| S5 语文原卷 | 真实点 20 题 + 真实交卷 → 16/20 = **80%**（整数边界达标），保存键 `v6-cn-monthly-exam-v1:2026-11:…` |
| S6 数学原卷 | 15/20 = 75%（未达标） |
| S7 科学原卷 | 12/20 = 60%（未达标） |
| S8 英语原页 | 逐题「点选 → 确认本题选择 → 下一题」20 题，18/20=90%，`saveStatus` 含「已写入四科统一月测记录」 |
| S9–S12 | hub 读到 16/15/18/12；「暂不可进入下月：有科目未达 80%（ma、sc）」；补测链接 2 条，月份 `2026-11`；下月链接仍 0 |
| S13–S14 补测 | 从 hub 链接进入数学重考 17/20=85%、科学重考 16/20=80%，均写入 |
| S15–S16 | 「可以进入下月（2026-12）」，下月链接 = `./index.html?nextMonth=2026-12&from=monthly80` |
| S17–S18 低分重考 | 科学 5/20 被拒（`saved=false`, `keptHigher=true`），hub 仍显示 16/20 |
| S19–S20 点下月入口 | 落在真实 `index.html`，横幅「已通过四科 80% 闸门 · 2026-12」；并如实说明「V6 当前只配置了 2026-11 课表，下月课表尚未提供」 |
| S21 直接 URL 错月份 | `?nextMonth=2027-01` → `MONTH_NOT_ALLOWED`，拦截 |
| S22 直接 URL 无成绩家庭 | `MONTHLY_PAPER_MISSING`，拦截（不是「交卷即放行」） |
| S23 补测月份归属 | 全部 4 个科目的记录 month 均为 `2026-11`，无 `2026-12` 误写 |
| S24–S25 隔离页 | `realKeysUntouched=true`，旧档标记 `iso-real-marker` 保留，只清 14 个 `iso-m80::` 键；原 13 项判定仍全通过 |
| S26 零生产外发 | 外部请求 **abort 12 次**（`static.cloudbase.net`、`imgcache.qq.com` 的 cloudbase SDK），成功 0、数据外发 0 |

## 三、回归

- 新增 `tests/monthly-80-real-flow-wiring.test.mjs`：**9/9 PASS**（W1 交卷但 75% 不放行、W2 80% 整数边界放行、W3 课程未完成不放行、W4 英语同一 key、W5 低分不覆盖/高分覆盖/同分保留、W6 月份归属、W7 直接 URL fail-closed、W8 静态事实、W9 12→次年 1 月进位）。
- `tests/monthly-reviewm-entry-gate.test.mjs` 的 **M5** 按新裁决更新：原断言「四科交卷即放行」→ 改为「未交卷 = `MONTHLY_PAPER_MISSING`；四科全对 = 放行；四科都交卷但数学 75% = 不放行」，并显式断言旧口径 `nextMonthSubmittedOnly.allowed === true` 与新口径 `enterNextMonthAllowed === false` 的差异。12/12 PASS。
- 整包 `node --test tests/*.test.mjs`：**166 项 / 155 pass / 11 fail**，11 项与父提交 `ac5e20c2` 完全同名同集合（详见下节），**本轮零新增失败**。

## 四、11 项基线失败逐项与发布安全相关性（7574844924 第 5 项）

| # | 失败项 | 直接原因（实测） | 与本次 MONTHLY-80 发布安全 | 处置 |
| --- | --- | --- | --- | --- |
| 1 | `auto-day-rollover.test.mjs` | 并行整包运行时触发；单跑 **PASS** | 无关（日期/端口抖动） | 不修，非本单 |
| 2 | `cloud-day-alignment.test.mjs` | `1 !== 3`：真实云日对齐断言依赖生产/固定云日 | 无关（云日对齐，非月测闸门） | 需真实后端才能验，本轮不猜 |
| 3 | `fragment-review-c-isolation.test.mjs` | `.isolated-build/www/...` 不存在（未构建产物） | 无关（碎片构建目录缺失） | 环境性，不修 |
| 4 | `fragment-review-d-e2e.test.mjs` | 同上 `ENOENT .isolated-build` | 无关 | 环境性，不修 |
| 5 | `rdb-client-contract: the service worker ships the new module` | `sw.js` VERSION 已是 `20261127-v6four-backfill-score-v2`，测试仍期望 `20261115-rdb-identity-v1` | 无关（断言过期，SW 实际更新过） | 不修（改断言需主管裁定） |
| 6 | `v6-candidate-smoke.test.mjs` | 「client has exactly three trusted gateway POST operations」——客户端网关调用点已变化 | **弱相关**：涉及同步请求数，但属赛车/家庭同步客户端，不是月测写入路径 | 不修，报主管 |
| 7 | `v6-crossday-readonly-fallback.test.mjs` | 「parent page busts bridge script cache」——index.html 的 `r5-bridge.js?v=` 版本串与断言不同 | **弱相关**：本轮改动 index.html，但只追加尾部脚本、未动 bridge 版本串；提交前后该断言同样失败 | 不修；本轮已实测首页可正常加载（S1/S2） |
| 8 | `v6-parent-check-chinese.test.mjs` | 「live cloud read-only check」需要真实云端凭据 | 无关（缺只读凭据入口） | 不修 |
| 9 | `v6-reward-event.test.mjs` | 「reward queue accepts only V6 course record IDs」 | 无关（碎片奖励队列） | 不修 |
| 10 | `v6-v2-fragment-contract.test.mjs` | 需 `v2-source/docs/assets/index-Cam3Integrated.js`（赛车仓快照） | 无关（fixture 缺失） | 不修 |
| 11 | `v6-v2-owned-restore.test.mjs` | 需 `v2-source/docs/r5/family-sync-controller.mjs` | 无关（fixture 缺失） | 不修 |

结论：11 项中 **0 项** 会因本次发布（月测 80% 闸门 + 下月入口 + 首页入口）而在线上产生错误放行或丢分；其中 #6/#7 涉及同步/入口页面但失败原因与本次改动无因果（#7 在父提交同样失败）。

## 五、未验 / 限制（不假报）

- 课程完成度是**测试前置**（一次性把 2026-11 排课全部标为完成），不是本轮验证对象。
- 答题者为脚本，按题库答案**真实点选**（不是直接调 core），但不是真人学习者数据。
- 2026-12 课表在 V6 **不存在**：下月入口只验证准入判定，不渲染任何 12 月课程内容，需主管/内容侧裁定课表。
- 云端是**本地回环隔离网关**（`127.0.0.1`），不是生产后端；真机 Safari/PWA 仍未验。
- `index.html` 会尝试加载 cloudbase CDN SDK，隔离下被硬阻断（abort 12 次），因此页面同步一律走本地隔离网关。
- 首页入口按「固定右下角胶囊 + 状态行」呈现，是否要并入正式导航（tab/按钮）待主管裁定。
- 月测阈值仍按老板裁决 80%，本轮未做任何阈值调整；日常 80% 闸门、周测取最佳、成绩覆盖规则均未改。
