# M80 月测「真实 20 题原卷」整改 — 2026-12-12（隔离候选）

**指令**：`7628710644` / `SUPERVISOR-0121-7625282374-7627117421`（P0 第一项）
**本轮窗口**：`2026-12-12T01:35:15Z` – `2026-12-12T02:0xZ`（北京 09:35 – 10:0x）
**分支**：`work/ago-wb-real-002-monthly-realpaper-20261212`（父 `08c601b`）
**边界**：隔离库（PGlite 内存）/ 只读核对；未连生产、未执行生产 DDL、未合并、未部署、未改两仓 `main`。

---

## 1. 指令判定与本轮纠正

上一轮（`7625282374`）的注册表是「用 `v6/weekly-exam.js` 三份周测卷各抽 6 题拼成 18 题」。
SUPERVISOR-0121 判定为**返工**：真实英语月测页 `v6/english-monthly-assessment.html` 是 **20 题**，
用周测拼出来的 18 题等于「周测冒充月测」。本轮**整体删除**该方案（历史保留在 `08c601b`，未发布、未合并）。

新的取数来源（两份都是**老板已验收、孩子真实做过**的原卷，零创作、零改题、零改朗读）：

| 科目 | 来源 | 题量 | 选项数 |
|---|---|---|---|
| 语文 `cn` | `v6/monthly-assessment-data.js` → `window.V6_MONTHLY_DATA.subjects.cn.questions`（`status = AUTHORED_FROM_REAL_COURSE`） | 20 | 每题 3 |
| 数学 `ma` | 同上 `.subjects.ma.questions` | 20 | 每题 3 |
| 科学 `sc` | 同上 `.subjects.sc.questions` | 20 | 每题 3 |
| 英语 `en` | `v6/english-monthly-assessment.html` 的 `const items=[...]`（分区 6/4/4/4/2，满分 100） | 20 | 每题 **4** |

合计 **4 卷 / 80 题**。生成器 `tools/build-monthly-paper-registry.mjs` 可 `--check` 复算，
注册表 digest = `61076e5b97f8a1ccb1fed4ef734de346eb453e131b1f16aca5e13c9bec512277`。
逐题 `src` 形如 `v6/monthly-assessment-data.js#cn/3`、`v6/english-monthly-assessment.html#14（sentence）`，可逐题回溯到原卷。

## 2. 「含随机顺序映射」——不是说明文字，是两处真缺陷

英语真实页每次开考都跑 `freshQuestions()`：把每题选项做 Fisher–Yates 洗牌，再用
`q.answer = q.choices.indexOf(correct)` 重算下标。于是：

**缺陷 A（判定错）**：只存「原卷下标」的答案键，在洗牌后会把做对的判成错。
孩子点的是他看到的第 j 个选项，那个 j 与原卷下标无关。

**缺陷 B（交不上）**：`v6/r5/assessment-client.mjs` 把 `OPTION_COUNT` 写死为 **3**，
而英语真实卷每题 **4** 个选项 → 下标 3 在客户端即被 `ANSWER_VALUE_INVALID` 拦掉，
**英语月测在任何情况下都交不上**（4 个选项里那个正确项恰好排在第 4 位时，孩子根本选不了）。

### 修法

答案键每题同时存（`db/candidates/20261211_r5_monthly_paper_registry.sql`）：

```json
{"q":14,"src":"v6/english-monthly-assessment.html#14（sentence）","opt":4,"answer":0,
 "choices":["请把红色的书放在桌上。","请把蓝色的书放进包里。","请拿走桌上的书。","请看窗外的红车。"],
 "correct":"请把红色的书放在桌上。",
 "choice_sha256":["<h0>","<h1>","<h2>","<h3>"],
 "stem_sha256":"…","explain_sha256":"…"}
```

- `choices`：选项载荷的**原卷顺序**（字符串；`scene` 题为 `[emoji, 中文]` 二元数组）；
- `answer`：正确项在原卷里的下标；
- `correct`：正确项的**载荷本身**（冗余但便利，且由触发器强制 `correct == choices[answer]`）；
- `choice_sha256`：逐选项指纹（同序）；
- `opt`：**逐题**选项数（2..6），取消「全局三选一」。

RPC `r5_child_record_assessment` 判分接受两形态：

| 提交形态 | 解释 | 谁用 |
|---|---|---|
| 整数（`jsonb_typeof = 'number'`） | 按**原卷下标** | 语数科页面（顺序固定） |
| 载荷本身（字符串 / `[emoji,中文]`） | 与 `correct` 做 jsonb 相等 → **洗牌后仍判对** | 英语页面（洗牌） |

两形态都必须落在该题选项集合内，否则 `BAD_ANSWERS / choice_not_in_paper` **显式拒收**，
不静默按「答错」计分（否则「提交了不存在的选项」看起来像孩子答错，是另一种误导）。

## 3. 生产库不可用的旧前提（本轮一并纠正）

`db/candidates/20261211_r5_monthly_paper_registry.sql` 的触发器新增了真正的逐题结构校验：

- 题号严格 `1..N` 且**规范十进制**（`'01'` 拒）；
- `opt` 在 `2..6`；`choices` 长度 = `opt`；`choice_sha256` 长度 = `opt`；
- `answer` 在 `0..opt-1`；`correct` **必须**等于 `choices[answer]`；
- **同一题内两个选项载荷完全相同 → 拒**（否则「按载荷判分」二义）。

## 4. 度量（全部实跑，不是静态推断）

| 层 | 脚本 | 结果 |
|---|---|---|
| L3 注册表 | `db/isolated/run-monthly-paper-registry.mjs`（PGlite 真跑 DDL + 插入 + 拒收路径） | **26 / 26** |
| L3 成绩 RPC | `db/isolated/run-assessment-rpc.mjs`（PGlite，换角色调用） | **52 / 52** |
| L2 契约 | `node --test tests/assessment-rpc-contract.test.mjs` | **34 / 34** |
| 全量 | `node --test tests/*.test.mjs` | **273 测试 / 267 过 / 6 失败**（失败集合见 `docs/test-failures-map-20261212.md`，本轮新增失败 **0**） |

L3 里的「洗牌」不是测试自写的算法：脚本直接从 `v6/english-monthly-assessment.html`
**抽取真实 `freshQuestions()` 函数体**执行（它只依赖 `items` 与 `Math.random`，不碰 DOM），
把 `Math.random` 换成定种子 PRNG 以便复现。断言摘录：

| 断言 | 内容 | 结果 |
|---|---|---|
| E0 | 真实页面仍含 `freshQuestions()` 与 `items`（不是另写的假算法） | PASS |
| E1 | 洗牌后 20 题，每题**正确项载荷**与 20 题原卷逐题一致 | PASS |
| E2 | 选项顺序**确实被打乱**（20 题里 ≥10 题顺序变化，否则本组无意义） | PASS |
| E3 | 洗牌后按载荷提交 → `RECORDED` 20/20 score=100 passed=true | PASS |
| E4 | 同载荷重放 → `ALREADY_RECORDED` 同 `record_id`（洗牌不影响幂等） | PASS |
| E5 | 洗牌载荷错 1 题 → 19/20 score=95 passed=true | PASS |
| E6 | 伪造选项载荷 → `BAD_ANSWERS / choice_not_in_paper` 且行数不变（零写入） | PASS |
| E7 | **A/B**：把「显示下标」当原卷下标整数提交 → 答对数 = 下标恰好相同的那几题（<16，不达标） | PASS |
| E8 | 科学卷（opt=3）提交下标 3 → `BAD_ANSWERS`（逐题 opt，不是全局 3） | PASS |

E7 是这次最有价值的一条：它把「旧契约在洗牌下会误判」**跑出来了**，而不是靠推理。

RPC 侧另外覆盖（沿用并改到 20 题口径）：20/20、16/20=80.00% 恰好达标、15/20=75% 不达标、
4/5=80% 边界、首次未达标也落库、`best` 取最高分、`'020'` 顶替 `'20'` 被抓、
题号缺失/多出未知题号被拒、W→M 类型绑定、证据按科目、完整课程资格、补测行 id 带原课程日、幂等、权限。

## 5. 限制（如实）

1. **`r5_child_record_assessment` 的答案键仍是「只存哈希 + 载荷」两套并存**：`choice_sha256`
   目前只做「长度/一致性」校验用途，判分走载荷相等，未使用哈希查表。这不是缺陷，但**别误读成「已用指纹判分」**。
2. **页面 → RPC 的接线仍不存在**。本轮验证的是「真实页面的**取题与洗牌代码**」+「隔离 RPC 判分」，
   不是「在浏览器里点完 20 题、成绩进隔离库、另一台设备读回来」。`openProductionAssessment()`
   至今没有页面调用点，英语页也没有跨设备读回路径 → **P0-2 的「真实页面交卷→隔离 RPC→另一设备恢复」仍未完成**，
   这是下一轮第一优先，不能算已交付。
3. **跨月月测**：`month-2026-11` 之外的月份没有真实题卷（12 月无卷，见 `docs/m80-dec-content-gap-20261212.md`），
   L3 里 10 月的 5 题小卷是**隔离夹具**，不是真实卷，不得当跨月证据引用。
4. **生产触发器 `r5_record_write_guard` 对 `monthly-exam` / `makeup-exam` 的行为仍 = null**（本轮无生产只读入口）。
5. 月测通过阈值仍**未定义**（`passGate` 留空），80% 只作为**日闸门/达标提示**，未擅自设月测阈值。

## 6. 与发布范围的关系

- **运行时改动 1 个文件**：`v6/r5/assessment-client.mjs`（已有 33 文件清单内），变更是
  「选项数上限 3 → 逐题 2..6」+「接受载荷形态」。旧版本的这个文件会让英语月测**永远交不上**，
  所以这是**发布必需**项，不是可选优化。
- **服务端改动**：`db/candidates/20261211_r5_monthly_paper_registry.sql` + `20261211_r5_assessment_rpc.sql`
  → 正式发布需 DDL（另批）。注册表用 `ON CONFLICT DO UPDATE` 覆盖，可重复执行（幂等 upsert）。
- 生成器、隔离脚本、测试均属**开发侧**，不进运行时包。
