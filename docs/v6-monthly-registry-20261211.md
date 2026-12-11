# 月测独立题库命名空间 + 题号严格化 + 完整课程资格（2026-12-11 第二轮 / 隔离候选）

**对应指令**：`7623200409`（SUPERVISOR-2213，`2026-12-11T14:13:35Z`）→ 唯一 ACK `7623242346`（14:15:04Z）
**候选分支**：`work/ago-wb-real-002-monthly-registry-20261211`
**性质**：全部是**隔离候选**。两仓 main 未改、未合并、未部署、未写生产、未扩权、未关单。

---

## 1. 指令逐条 → 本轮结论

| # | 指令原文要点 | 本轮做了什么 | 证据层级 |
|---|---|---|---|
| 1 | 从**已验收真实原卷**确定性提取答案键、题号、选项顺序；**独立月测命名空间/类型绑定**；不让周测卷当用测卷交；不覆盖既有周测键 | 新增 `db/candidates/20261211_r5_monthly_paper_registry.sql`（由生成器从 `v6/weekly-exam.js` 三份已验收卷确定性推导） | **L3**（PGlite 真跑 18/18）|
| 2 | 题号只查 `safe_int` 范围 → `'1'` 与 `'01'` 可重复计同一题，须严格键集合 = 1..N | 三层：规范化十进制 + 去重计数 = N + 注册表触发器 | **L3**（U6 拒 `'018'`）|
| 3 | 月测证据未按科目、只要求任意一次作答，**不能替代完整历史课程资格** | 证据按科目；资格改为按科目比对**真实排课日全覆盖**；缺计划 fail-closed | **L3**（U15/U16/U17）|
| 4 | 补测记录 ID 缺 `source_day`，不同历史日同科同分互相吞 | 行 id 加 `-d<原课程日>`；并新增入参 `p_source_day` 指定要补哪一天 | **L3**（U19/U21）|
| 5 | 复用生产身份/设备撤销守卫；严格 80% 整数比较 | 身份走 `r5_assert_member()`；设备走 `r5_device`（绑家庭 + `revoked_at IS NULL`）；`correct*100 >= total*80` | **L3**（U2/U3/…/U13）|
| 6 | 继续碎片统一去重/helper 权限、自动跨月资格、真实页面→RPC→另一设备 | 碎片与自动资格沿用上轮已交付件（本轮未改）；真实页面→RPC→另一设备**仍未做**（见 §7）| — |
| 7 | 12-13 周测缺卷：只读核对 + 最小兼容修复，不造题不发布 | 只读核对在仓库侧可完成（§6）；兜底候选已写好，**未发布**，且有规则风险需裁决 | **L3**（兜底 11/11）+ **L1/L2** 事实 |
| 8 | 最小发布清单及回滚；触发器兼容性未验项 | `docs/v6-min-release-diff-20261211.md` §七 新增本轮部署集与回滚；触发器仍列未验 | 文档 |
| 9 | 调度仅员工自报，补实际运行结束凭证 | 见回帖的「实际运行凭证」段（真实起止时间 + 工具精确名）| — |

---

## 2. 为什么「月测卷」不等于「另出一套题」

指令说得很清楚：缺答案键**不是**重新出题的理由。本轮因此**没有创作任何题面**，而是把
「老板已经验收过的三份真实周测卷」按**确定性规则**组合成月度卷：

```
月测卷 month-2026-11（每科 18 题）
  = 2026-11-15 卷（每科 6 题，抽题算法与客户端 build() 逐字一致）
  + 2026-11-22 卷（每科 6 题，题库全取）
  + 2026-11-29 卷（每科 6 题，题库全取）
```

- **抽题算法**：首周题库每科 12 题、考试只取 6 题，客户端 `v6/weekly-exam.js build()` 用的是
  `start=(weekSeed+index*3)%len`、`idx=(start+i*2)%len`。生成器**照抄这段**，否则提取出来的
  就不是老板实际做过那 6 题。第二、三周题库本身就是 6 题，全取。
- **逐题溯源**：每道题在注册表里都带 `src`（原卷日期#原卷题号），例如第 7 题 `2026-11-15#3`。
  任何一条都能回溯到已验收原卷的具体题号，**零新增内容**。
- **题面/选项只存哈希**：`stem_sha256` / `opt_sha256` / `explain_sha256`。
  这样既不把题面写进数据库（避免「内容入库 = 新出题」的误解），又能校验「客户端展示的
  题面与选项顺序」确实还是被验收那一版（选项顺序被改 → 哈希不符）。
- **答案键**：`answer` = 原卷正确选项下标，题号 1..N 由拼接顺序决定。

**可复算**：`node tools/build-monthly-paper-registry.mjs --check` 一致即无手改；
本轮 `source sha256 = e2fc73f24acc…2cd4f`，`registry_digest = d6125a086ee4…3663d`。

---

## 3. 独立命名空间 + 类型绑定（两个方向都堵住）

| 方向 | 怎么堵 | 证据 |
|---|---|---|
| 周测卷 → 当用测卷交 | 月测 RPC 只认 `^month-\d{4}-\d{2}$`；`2026-11-15` 这种日期 id 直接 `BAD_PAPER(not_monthly_namespace)`；即使绕过命名空间，月测注册表里也查不到该 id → `UNKNOWN_PAPER` | U4 / U5 |
| 月测卷 → 当周测卷交 | 周测 RPC（生产既有 `r5_weekly_assessment_upload`）只按 `r5_weekly_paper_for_exam(exam_date)` 映射取卷，且必须等于客户端提交的 `paper_week`；月测 id `month-2026-11` 永远不可能被该映射产出。**本轮没有改周测任何一行** | 静态：注册表 SQL 代码段不含 `r5_weekly_answer_key` |
| 两套键互相覆盖 | 两套键物理隔离：周测键在既有函数 `r5_weekly_answer_key_all()`，月测键在新表 `r5_exam_papers`；`kind` 列 CHECK 只能是 `'monthly'` | RPC-S13 |

注册表结构约束（`r5_exam_papers`）：

- `PRIMARY KEY (paper_id, subject)`；
- `CHECK (paper_id ~ '^month-\d{4}-\d{2}$')`、`CHECK (paper_id = 'month-' || month)`；
- `CHECK (kind = 'monthly')`、`CHECK (subject IN ('cn','ma','en','sc'))`、`item_count 1..60`；
- `jsonb_array_length(answer_key) = item_count`；
- 逐题结构（题号规范十进制 1..N 且不重复、`0 <= answer < opt`）放在 **BEFORE INSERT/UPDATE 触发器**
  里 —— PostgreSQL 的 `CHECK` **不允许子查询**，这里没有硬写不合法的 DDL。

权限：表开 RLS 且**不建策略**，anon/authenticated 全收权（只 `service_role` 有 SELECT）；
取值只经 `r5_exam_paper_key(text,text)`（SECURITY DEFINER + 固定 search_path，**EXECUTE 不授任何人**），
与生产 `r5_weekly_answer_key` 的口径一致（U26/U28）。

---

## 4. 题号严格化：`'01'` 不再是合法题号

原实现只判断 `r5_safe_int(k) BETWEEN 1 AND v_total`。于是 `{'1':…,'01':…}` 会被当成
**两个不同题号**：数量凑够 N、其中一题被重复计、另一题缺失 —— 而且 `'01'` 与 `'1'` 取的是
同一道题的同一个答案键下标，等于**同一题被算两次**。

现在三层：

1. `k IS DISTINCT FROM (r5_safe_int(k))::text` → `'01'`、`' 1'`、`'+1'` 一律 `ANSWER_SET_MISMATCH(non_canonical_…)`；
2. `count(DISTINCT r5_safe_int(k)) = v_total` → 去重后必须正好 N（无重复、无空洞）；
3. 注册表触发器在入库时就要求题号是规范十进制 1..N（源数据层面就干净）。

---

## 5. 完整历史课程资格（按科目，按真实排课日）

### 5.1 口径

`r5_month_course_qualification(p_family, p_month, p_subject)`（只读、SECURITY DEFINER、不授客户端）：

1. 月份格式/未来月 → `BAD_MONTH` / `FUTURE_MONTH`；
2. 该月该科**排课日**（`r5_course_month_plan`：由 `v6/november-subject-schedule.js` 确定性提取）为空 →
   `PLAN_MISSING`；
3. 该月该科**真实课程记录**覆盖到的排课日必须**全部覆盖**，否则 `COURSE_INCOMPLETE`
   并回 `missing_days`；
4. 记录归属月/日解析顺序：`record_data.date`（`YYYY-MM-DD` 与跨月键 `YYYY-MM:dd` 都认）→ 退化
   用 `created_at` 北京月 + `learning_day`；解析不出来**不计入**（不猜）。

2026-11 的真实排课日数：语文 17 / 数学 17 / 英语 17 / 科学 9（与课表 `counts` 一致，U/R7）。

### 5.2 这不是「新加一道闸门」，而是把前端闸门搬到服务端

既有业务规则本来就是「**课程全部完成才进入月底测评**」（前端学习闸门）。之前服务端只要求
「该月有过任意一次作答」，于是绕开前端就能交卷。本轮把同一条规则落到服务端，因此：

- **当月**也要求覆盖完整（`U15`：少一天就 `COURSE_INCOMPLETE`）；
- 跨月（11 月课 12 月才学完）自动按历史数据判定，**不新增家长手工审批**（延续 SUPERVISOR-2116）；
- **12 月课表尚未批准 → `PLAN_MISSING`**：12 月月测现在会明确拒绝，而不是悄悄放行或悄悄算 0 分。
  这是「缺内容」的诚实表达，等老板批准 12 月课表/题卷后自然解除。

> ⚠️ 待确认：如果主管认为「当月月测不要求 100% 覆盖」（例如允许 17 天里完成 16 天也放行），
> 那属于**阈值裁决**，本轮不擅自定；当前实现是「全部覆盖」，与既有前端闸门一致。

---

## 6. 12-13 周测缺卷：只读核对 + 兜底候选（未发布）

### 6.1 事实（可复核）

- 生产答案键注册表实际只有三份卷：`2026-11-15, 2026-11-22, 2026-11-29`（L2，前轮实测）。
- 生产映射函数正文：`2026-12-06 → 2026-11-29`，**其余一律** `exam_date - 7`。
- 代入：`2026-12-13` → `2026-12-06` → **该日期未登记** → 周测 RPC `R5_WEEKLY_UNKNOWN_PAPER`。
  （本轮 L3 用同一份原函数复现：`F1`/`F2`）
- 仓库里没有任何 12 月卷内容 → 补卷必须内容侧产出 + 老板批准，**候选不造题**。

### 6.2 兜底候选 `db/candidates/20261211_weekly_paper_fallback.sql`

只替换 `r5_weekly_paper_for_exam` 一个函数：

1. 原有三条显式映射**逐字保留**；
2. 目标卷**已登记** → 原样返回（绝大多数情况，行为与生产完全一致）；
3. 目标卷**未登记** → 退回「日期 ≤ 目标的最新一份已登记卷」；
4. 一份都没有 → 返回 `NULL`（fail-closed，调用方照旧 `UNKNOWN_PAPER`，不静默换卷）。

L3：`F1–F9` **11/11**；回滚脚本可把函数还原成生产原行为（`F9`）。

### 6.3 为什么只准备、不发布

复用 `2026-11-29` 那份卷意味着**连续几周考同一套题**：
好处是下周日照常能考、成绩能落库；代价是「每周独立成绩」的语义被削弱，且同一份卷重考会撞
`R5_WEEKLY_ATTEMPT_CONFLICT`（内容级冲突）。这是**规则层决策**，不是技术细节 → 等主管裁决。

---

## 7. 本轮**没有**做成的事（如实列 null）

| 项 | 状态 | 原因 |
|---|---|---|
| 真实页面 → RPC → 另一台设备恢复 | **null（未做）** | 缺 `POST /v1/rdb/rest/rpc/<name>` 的 PGlite 兼容层；本轮时间用于指令第 1–5 项 |
| 生产触发器 `r5_record_write_guard` 对 `monthly-exam/makeup-exam` + `learning_day IS NULL` 是否放行 | **null** | 本轮会话内无 CloudBase 只读入口；只能靠预检 SQL 或一次受控探针 |
| 生产 `r5_assert_member` / `r5_device` 函数原文 | **null** | 同上；本轮只按「调用契约」复用，函数体未复验（隔离库里是**桩**，不等于生产原文）|
| 真机 Safari / PWA 三设备 | **null** | 无真机、无浏览器驱动，不安装软件 |
| 12 月课表 / 月底题卷内容 | **缺** | 内容决策，需老板批准 |
| 补测授权的写入路径（谁点「授权」） | **null** | 产品决策，候选只提供读取与校验 |

---

## 8. 度量（本轮实测）

| 层 | 脚本 | 结果 |
|---|---|---|
| L3 月测注册表 | `db/isolated/run-monthly-paper-registry.mjs` | **18 / 18 PASS** |
| L3 成绩 RPC（含本轮 5 条新要求） | `db/isolated/run-assessment-rpc.mjs` | **37 / 37 PASS** |
| L3 12-13 缺卷兜底 | `db/isolated/run-weekly-paper-fallback.mjs` | **11 / 11 PASS** |
| L1/L2 契约锁 | `tests/assessment-rpc-contract.test.mjs` | **33 / 33 PASS** |
| 全量 | `node --test tests/*.test.mjs` | **269 测试 / 259 过 / 10 失败**（失败集合与上轮逐条相同，0 新增）|

生成器可复算：`node tools/build-monthly-paper-registry.mjs --check` → `OK`。

---

## 9. 部署顺序与回滚

**部署顺序（若获批准）**：
1. `20261211_r5_monthly_paper_registry.sql`（题库 + 排课日 + 取值函数）；
2. `20261211_r5_assessment_rpc.sql`（成绩 RPC + 授权表）；
3. （可选、需裁决）`20261211_weekly_paper_fallback.sql`。

**回滚顺序**：先 `20261211_r5_assessment_rpc_rollback.sql`，再
`20261211_r5_monthly_paper_registry_rollback.sql`；周测兜底单独回滚。

回滚影响：月测/补测成绩行**不由回滚删除**（那是孩子的成绩）；注册表两张表只有题库/课表元数据，
删掉不丢成绩；补测授权行在第一段回滚保留。
