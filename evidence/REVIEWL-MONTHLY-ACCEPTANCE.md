# REVIEW-L 第 1 项 · V6 四科月测收尾 — 隔离验收包

**响应**：SUPERVISOR REVIEW-L（Issue30 评论 7510791476）第 1 项。
**性质**：隔离候选，未合并 main、未部署、未写生产数据库/正式存档/权威 ledger。
**基线**：候选 `6245d2d57b1d6b6a211e5d7068902684380667bd`（REVIEW-K），本次为最小增量。
**候选分支**：`work/ago-wb-real-002-reviewl-v6-monthly-20261208`（commit SHA 见回报帖）。

---

## 1. 本次实际产品变更（3 处 + 2 个新增文件）

| 文件 | 变更 | 说明 |
|---|---|---|
| `v6/monthly-flow-browser.mjs` | **修复** | `submitCourseAttempt` 原只回传 `{ok,reason,saved}`，丢掉真实 core 的完成标识 `key/already/iso/completedAt/best`，页面渲染成「已回写指定日完成：**undefined**。」且永不显示「该课次已完成，保留最佳成绩」。现按 real core 原样透传，不自造标识、不改闸门。 |
| `v6/makeup-assessment.html` | **修复** | 补课结果文案改用真实 `gate.key` / `gate.already`；失败原因兜底 `UNKNOWN`，杜绝 `undefined` / `null` 直出。 |
| `v6/english-monthly-assessment.html` | 新增（原文照搬） | 英语四科之一沿用 V6 现有 20 题原卷。与 main 原文逐字节一致（SHA256 `e267d778f48b4e505b9e1b9d1e3c17e22c980bfcefa2e028085d1bd741ea225a`），**未修改一个字节**。 |
| `v6/reviewl-acceptance-entry.html` | 新增 | 隔离验收入口页：显示本机隔离状态、四科月底卷/补课直链、一键重置本机记录、阈值决策点说明。 |
| `tools/monthly-reviewl-acceptance.mjs` | 新增 | `--serve` 起隔离夹具（静态页 + 夹具网关 + 原子文件持久化）；无参数跑 Playwright 真实点击证据。 |
| `tests/monthly-reviewl-completion-marker.test.mjs` | 新增 | 完成标识透传 4 项单测（真实 core + 真实题库）。 |

**未改**：`PASS_RATIO=0.8` 日闸门、最佳成绩覆盖规则、月测阈值（保持 `undefined`）、任何生产网关地址与生产写入路径。

---

## 2. 一键启动隔离验收（可操作入口）

```bash
cd <本包根目录>
node tools/monthly-reviewl-acceptance.mjs --serve
# 输出：REVIEWL_ACCEPTANCE_ENTRY=http://127.0.0.1:PORT/reviewl-acceptance-entry.html
```

- 只监听 `127.0.0.1`；夹具网关只接受本机回环地址，`normal-goose` / `tcloudbase` / `/v1/ledger` 等生产路径一律 403。
- 入口页 → 「① 月测中心」可看锁态、逐日覆盖、跨月补课清单；「② 补课测评」逐课真实作答；「③ 四科月底卷」在 60 课次完成后解锁。
- 需要换家庭身份：`…/reviewl-acceptance-entry.html?family=<4-60位字母数字>`；重置本机记录：入口页第 4 区块。

### 验收顺序（约 3–5 分钟人工）

1. **未完成态**：打开「语文 20 题」→ 应显示「四科课程尚未全部完成，请继续学习」，20 题不出现。
2. **补课**：从月测中心逐条点「进入补课」，答对 ≥80% 交卷 → 结果文案必须出现真实键如「已回写指定日完成：2026-11-02-cn」，**不得出现 undefined**。
3. **重复交卷**：同一课次再做一次 → 显示「该课次已完成，保留最佳成绩（2026-11-02-cn）」，完成时间不变。
4. **低分**：故意答错到 <80% → 显示「未达既有 80%：已按既有规则单独记录本次…」，课次不标完成。
5. **60 课次补完后**：四科月底卷各 20 题可进入并交卷，成绩分别写入 `v6-cn|ma|sc-monthly-exam-v1:*`（英语 `v6-english-monthly-exam-v1`），**与补课记录分键、互不覆盖**。
6. **下月解锁**：月测中心应显示「已完成，可进入下月月测」，剩余课次 0。

---

## 3. 本次实测结果（本机实跑，非主管独立复跑）

- `node tools/monthly-reviewl-acceptance.mjs`：**11/11 PASS**
  - L1 完成标识真实 key、无 undefined
  - L2 11-23 语文 5/6=83.33% 达标后 6/6 重做 → `already=true`、`completedAt` 不变、审计 best 升到 30/30
  - L3 11-04 语文 1/4 → 未达 80%，零完成写入
  - L4 **60 课次补课全部真实页面点击**（语/数/科真实课程题 + 英语听音题），60/60
  - L5 **四科月底卷各自真实点击交卷**：cn/ma/sc/en 各 20 题全部 100/100，各 1 条独立记录
  - L5b 计数分离：`v6Course` 完成 60、补课 attempt 62（60 完成 + 1 低分 + 1 重复）、月底卷 3 键 + 英语 1 条
  - L6 下月解锁：`enterNextMonthAllowed=true`、`remainingCount=0`、`locked=false`
  - L7 80% 边界：11-25 语文 4/6=66.7% 拒绝；20 题满分 100 分口径不变
  - L8 阈值未定义：`pass=undefined`、`conflict=PASS_GATE_UNDEFINED_IN_V6`、无 `v6-monthly-pass-gate` 键
  - L9 无页面脚本错误
- `node --test tests/monthly-*.test.mjs`：**100/100 PASS**（含本次新增 4 项）
- 证据：`evidence/REVIEWL-MONTHLY-EVIDENCE.json`、`evidence/reviewl-hub-unlocked.png`

---

## 4. 月测通过阈值 —— 唯一待老板决策点（研发不擅定）

- 现状：V6 规范**未定义**月测通过阈值，代码保持 `passGate = undefined`，成绩记录带 `conflict: PASS_GATE_UNDEFINED_IN_V6`，页面只显示分数、不判定通过/不通过。
- 不受影响且本次实测未变：日课 80% 闸门（`PASS_RATIO=0.8`）、成绩取最佳覆盖规则、60 课次补完才开放月底卷的解锁条件。
- 待决策（老板）：月测是否设通过线；若设，取值（如 80 / 90）与是否只影响展示、不影响下月解锁。
- 研发侧不预置默认值、不加隐藏配置项、不从 URL 读取阈值。

---

## 5. 未验项目 / 已知限制（如实标注）

1. **真机 Safari / PWA = null**：本机无 iPhone/iPad 真机，全部证据为 Chromium 1148 + 移动视口模拟（390×844、touch、iPhone UA）。真机音频播放（`speechSynthesis` / `Audio`）与 PWA 缓存未验。
2. **英语原卷无「60 课次补完」闸门**：`english-monthly-assessment.html` 是 V6 既有原卷，任何时间可直接进入（原实现如此）。本次**未擅自加闸门**，是否要给英语也加跨月补完限制属规则决策，需主管/老板确认。
3. **60 课次补课为逐页真实点击**，但每课只点「正确选项」路径；未覆盖错误选项 UI 的高亮/解析展示差异。
4. 夹具网关是**模拟服务端**（本机回环 + 原子 JSON 文件），不等于生产服务端；生产侧资格判定/持久化未触碰。
5. 英语成绩键为既有 `v6-english-monthly-exam-v1`（数组，非按月分键），与 cn/ma/sc 的 `v6-<科>-monthly-exam-v1:<月>:<家庭>` 结构不同 —— 沿用原实现，未改。
