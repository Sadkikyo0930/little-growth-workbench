# 原月测最小发布差异（MONTHLY-MIN）— 2026-12-13

**授权**：`SUPERVISOR-SCOPE-CORRECTION-20261213`（issue#30 comment `7667662145`，老板最新明确范围）。
本文件只说明「**原四科月底测评 80 题**」上线所需的最小差异；**独立日课补测不在本次发布范围**。

- 基线：`main = 080a180b`（含 english-rescue/index.html，保留不动）
- 候选分支：`work/ago-real002-20261213-monthly-min`
- 生成器：`tools/build-monthly-release-manifest.mjs`（清单与自检一体，`--write` / `--check`）

---

## 1. 发布内容（30 个 v6 运行时文件 + 6 个 SQL）

运行时（增量清单，含 bytes/sha256 见 `docs/v6-monthly-release-manifest-20261213.json`）：

| 组 | 文件 |
| --- | --- |
| 月测页面 | `monthly-assessment.html`、`monthly-assessment-hub.html`、`english-monthly-assessment.html`、`november-subject-calendar.html`（未改） |
| 月测内核 | `monthly-assessment-core.js`、`monthly-assessment-data.js`（**原 80 题，未重写**）、`monthly-80-gate.mjs`、`monthly-entry-gate.mjs`、`monthly-nav-guard.mjs`、`monthly-flow-browser/render/wiring.mjs` |
| 朗读/题面（已验收） | `v6-monthly-audio.js`（逐题/逐选项朗读，未改口径） |
| 身份与入口 | `v6-family-boot.js`、`v6-family-identity.mjs`、`v6-monthly-hub-entry.mjs`、`index.html`（首页月测入口） |
| 成绩通道 | `r5/monthly-records-client.mjs`、`r5/monthly-best-mirror.mjs`、`r5/monthly-sync-prod.mjs`、`r5/assessment-client.mjs`、`r5/assessment-page-rpc.mjs`、`r5/transport-registry.mjs`、`r5/rdb-client.mjs` |
| 家庭/同步共用 | `family-auto-sync.js`、`family-progress-merge.mjs`、`r5/fragment-client.mjs`、`r5/reward-hook.mjs`、`weekly-exam.js`（仅 +10 行月末入口，80% 周测闸门与取最佳规则未动） |
| PWA | `sw.js`（预缓存清单已剔除补测相关 4 项，`VERSION=20261213-v6-monthly-min`） |
| 只读展示 | `real-course-coverage.js`（逐日覆盖只读展示，不产生题库、不写记录） |

SQL（3 前滚 + 1 预检 + 1 快照 + 1 受控回滚，顺序固定，**不得反序**）：

| 顺序 | 文件 | 作用 |
| --- | --- | --- |
| 0（只读） | `20261213_r5_monthly_preflight_ro.sql` | 只读预检：对象是否存在、既有行计数、既有函数签名（空库安全） |
| 0b | `20261213_r5_monthly_presnapshot.sql` | **前滚前**快照：既有行原文 / 函数原文 / 表与触发器 `existed`（空库安全，`existed` 如实为 false） |
| 1 | `20261211_r5_monthly_paper_registry.sql` | `r5_exam_papers`、`r5_course_month_plan` + 答案键函数 + 试卷种子 |
| 2 | `20261212_r5_course_day_covered_legacy.sql` | 课程日覆盖 `basis`（历史已完成日不被误判缺课） |
| 3 | `20261213_r5_monthly_assessment_rpc.sql` | **纯 monthly** 服务端判分 RPC（逐题作答、80% 服务端判定、`kind` 只接受 monthly） |
| R | `20261213_r5_monthly_restore_guarded.sql` | 受控回滚：按 `run_id` 还原既有行/函数，**仅当快照证明原本不存在才 DROP** |

> **2026-12-13 SUPERVISOR-1516 `7668048453` 的两处修复**：
> 1. 成绩 RPC 从 `20261211_r5_assessment_rpc.sql` 换为 `20261213_r5_monthly_assessment_rpc.sql` —— 不再
>    `CREATE TABLE r5_makeup_grants`、不再引用 `r5_day_papers` / `r5_day_paper_key`，`kind='makeup'` 返回
>    `KIND_NOT_IN_THIS_RELEASE`（零写入）；`r5_course_day_covered` 只调用不重定义（否则执行顺序一反就会把
>    第 2 份迁移的 `basis` 版本覆盖掉）。
> 2. 回滚不再是无条件 `DROP TABLE / DROP FUNCTION`：旧的三份 `*_rollback.sql` 已加横幅标注「已被取代、仅供档案」，
>    发布回滚改用「预检 + 快照 + 条件 DROP」；空库缺表（D12/D13）与 `existed` 恒 true（D14）已修。
>    闭环证据：`evidence/MONTHLY-CLOSED-LOOP-20261213.json`（PGlite 真引擎 **18/18**，含四科真实交卷）。

## 2. 明确排除（已撤出发布，不入包、不入清单，有自检拦截）

| 排除项 | 原因 |
| --- | --- |
| `v6/makeup-assessment.html` | 独立日课补测页（老板已撤销该方向） |
| `v6/r5/makeup-records-client.mjs` | 补测记录客户端 |
| `v6/cn-daily-supplement.js`、`v6/english-day-bank.js` | 新增独立日课补测题库 |
| `20261212_r5_day_paper_registry.sql`（+回滚） | 日卷注册表迁移（42 万字节、含 `r5_day_papers` 种子） |
| `20261211_weekly_paper_fallback.sql`（+回滚） | 周测兜底；原周测逻辑在 main 已存在，本次不需要 |
| `20261211_fragment_derived_claim.sql`（+回滚） | 碎片派生达标，独立任务，不属月测发布 |

`tools/build-monthly-release-manifest.mjs` 会在三种情况下直接 **FAIL**：闭包里混入上述文件、增量里混入上述文件、已交付文件仍存在可执行引用指向上述文件。

## 3. 为使「最小集可独立上线」做的 3 处最小改动

| 文件 | 改动 | 为什么必须改 |
| --- | --- | --- |
| `v6/monthly-assessment-core.js` | 未完成课次的 `makeupUrl: null` + `entryHint`（原为 `./makeup-assessment.html?...`） | 该页不发布；保留链接即死链 |
| `v6/monthly-assessment-hub.html` | 无 `makeupUrl` 时渲染 `span` 而非 `<a>`；区块标题改为「跨月未完成课次（只读；入口为原课程流程）」 | 同上；且纠正后入口应回到**原课程流程** |
| `v6/sw.js` | 预缓存剔除 4 项 + `VERSION` 升级 | `addAll` 遇 404 会让 **Service Worker 安装失败**，PWA 全站离线能力一起坏 |
| `v6/r5/monthly-sync-prod.mjs` | 补测通道改为**可选模块**（非字面量导入 + try/catch → `MAKEUP_PAGE_NOT_IN_THIS_RELEASE`） | 不让未发布文件成为硬依赖，同时不静默、不抛 404 |

未动：80 题题面与答案、朗读、80% 闸门（`correct*100 >= total*80`）、成绩覆盖（更高分覆盖、低分不覆盖已达标）、周测取最佳、学习记录与金币/碎片权威、`owned` 只认服务端。

## 4. 本轮定向验收（`db/isolated/run-monthly-min-acceptance.mjs`）：**10/10**

| ID | 断言 | 结果 |
| --- | --- | --- |
| A1 | 237 个交付文件中，**0** 处可执行引用指向已撤出文件 | PASS |
| A2 | Service Worker 预缓存 58 项全部存在、0 项为已撤出文件 | PASS |
| C1 | 16/20=**80%** 达标、15/20=**75%** 不达标（纠正「5/6=83.33%」误导口径沿用整数比较） | PASS |
| C2 | 更高分 → `replace`；低分 → `keep_higher / LOWER_SCORE_REJECTED`（不覆盖已达标） | PASS |
| C3 | 仅交卷不放行：四科有低于 80% → `MONTHLY_SUBJECT_BELOW_80`；四科全达标 → `ALLOWED`；课程未完 → `PREV_MONTH_COURSE_REMAINING` | PASS |
| B1 | 真实 Chromium（iPhone 形态 390×844）：月测中心渲染 **4 科**试卷卡（语文/数学/英语/科学） | PASS |
| B2 | 80% 规则文案在位（来源=老板 2026-12-10 裁决 `7571170481`） | PASS |
| B3 | 无家庭身份时**锁定**并说明原因（`NO_SDK` / 月测尚未解锁），控件 0 个 → fail-closed | PASS |
| B4b | 题量：语/数/科各 **20 题自建** + 英语沿用 V6 现有 20 题页 = **80 题**，满分 100 | PASS |
| B5 | 页面本地 404 = 0、对已撤出文件的请求 = 0（外网请求被主动阻断，仅 CloudBase CDN 命中阻断） | PASS |

证据：`evidence/MONTHLY-MIN-ACCEPTANCE-20261213.json`。
**未做**（按指令）：未重跑全量套件、未重验 80 题原题内容、未改动题面。

## 5. 仍需授权才能执行的操作（本轮一律未执行）

| # | 操作 | 现状 | 需要的授权 |
| --- | --- | --- | --- |
| O1 | 生产执行 3 份 DDL（月测注册表 → 覆盖 basis → 成绩 RPC） | **未执行**；本机无生产只读凭据，`r5_exam_papers` 等是否已存在 = **null** | 老板正式发布授权 + 只读 `to_regclass` 预检结果 |
| O2 | 开启生产服务端判分开关 `__V6_ASSESSMENT_RPC__` | **未开启**（默认 fail-closed） | 同 O1；建议在 O1 后单独放行 |
| O3 | 开启生产月测同步 `__V6_MONTHLY_PROD_SYNC__` / 首页云端 best 读回 | **未开启** | 明确授权（涉及读生产成绩） |
| O4 | 正式发布（合并 main / 部署 / PWA 缓存切换 `20261213-v6-monthly-min`） | **未合并、未部署**；main 仍为 `080a180b` | 主管审核候选后授权 |

## 6. 回滚事实（静态核对，非演练结论）

- 前滚含种子数据：`monthly_paper_registry` **2 张 CREATE TABLE + 5 处 INSERT**；回滚为 `DROP TABLE IF EXISTS r5_exam_papers / r5_course_month_plan` → **若生产已有同名表，回滚会连迁移后新增行一起删**。执行前必须 `to_regclass` 预检并按快照恢复（不要在无快照时回滚）。
- `assessment_rpc` 为 5 处 `CREATE OR REPLACE FUNCTION` + 1 张表 + 1 处 INSERT；回滚为 `DROP FUNCTION`，若生产同名函数已存在则回滚会丢原定义 → 需先取函数定义快照。
- 上轮 PGlite 实演 19 项（16 PASS / 3 FAIL）覆盖的是**超集**（含日卷/碎片表）；月测相关项结论可用，但空库场景 `D12/D13`（preflight/presnapshot 直接 `FROM` 缺表）与 `D14`（`existed` 恒 true）**仍未修、仍待裁**，本轮不扩大改动。
- 生产回滚执行：**未执行**。

## 7. 限制与 null 字段

- 生产只读确认（表/函数/权限是否已存在）= **null**（无只读凭据，不拿 PGlite 冒充生产）。
- 真机 Safari / PWA 三设备验收 = **null**（本轮仅 iPhone 形态 Chromium）。
- 补测通道在生产是否可用 = **不适用**（该通道已撤出发布，调用即 `MAKEUP_PAGE_NOT_IN_THIS_RELEASE`）。
- 冰川/赛车相关：按指令未动，优先级不变。
