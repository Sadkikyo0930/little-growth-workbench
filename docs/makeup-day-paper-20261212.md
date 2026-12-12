# MAKEUP-DAYPAPER-20261212 — 补测改为「原课程日题卷 + 服务端算分 + 自动资格」

指令：SUPERVISOR-1017 `7642193418` 第 2 点
> 「补测必须原课程日题目及自动资格，不用月测替代。」

阶段：仅隔离候选（不合并、不部署、不写生产、不改 main）。

---

## 一、本轮查证到的真实缺陷（都不是「说明」问题，是行为问题）

### 缺陷 1 — 服务端补测判分用的是**月测 20 题卷**

`r5_child_record_assessment` 的原实现不区分 kind，一律只认 `month-YYYY-MM`：

```
IF p_paper !~ '^month-[0-9]{4}-(0[1-9]|1[0-2])$' THEN RETURN BAD_PAPER
```

于是「补 11-05 没上的数学」提交的是 `month-2026-11`，服务端按**整月 20 题月测卷**的答案键判分。
这不只是题目不对：它等于让孩子在补课的名义下提前做了一次月测。

### 缺陷 2 — 补测页的分数由**页面自己算**，服务端没有任何答案键校验

补测页确实只取「指定日真实课程题」（`makeupQuestionsForDay`），但提交走
`r5/makeup-records-client.mjs` **直接写表**：`record_data` 里的 `correct/total/score` 由页面算出后原样落库，
服务端没有逐题比对答案键。任何能写这张表的客户端都能自报满分（与月测 RPC 的口径不一致）。

### 缺陷 3 — 客户端月份自证写死 `slice(6)`，日卷会被判成「未保存」

`normalizeRecord` 用 `String(paper).slice(6)` 取题卷月份，对 `month-2026-11` 正确，
对 `day-2026-11-20` 会得到 `6-11-2` ≠ 月份 → 返回 null → 页面显示「未保存」，**即使服务端已 RECORDED**。
本轮 E2E 的 M2a 就是这条（改前：`补测成绩未保存（云端未确认）`；改后：`100 / 100 分 · 答对 1 / 1（服务端算分）`）。

### 缺陷 4 — 隔离网关只给两个月测页注入 RPC 开关

`makeup-assessment.html` 拿不到 `__V6_ASSESSMENT_RPC__`，页面分支永不生效（默认关闭是对的，但没注入就等于没接线）。

---

## 二、改法（最小增量，不动既有闸门）

1. **新命名空间 `day-YYYY-MM-DD`，物理分表** `r5_day_papers`
   - 生成器 `tools/build-day-paper-registry.mjs`，与 `core.makeupQuestionsForDay` **逐字一致**取题
     （cn 叠加 `cn-daily-supplement`，英语不生成）；
   - 43 卷 / 125 题；逐卷 digest `09b32a71ff0f…`；`--check` 无漂移；
   - 表约束：`paper_id` 必须 = `'day-'||month||'-'||lpad(day,2,'0')`；题量 1..20；
     触发器校验「题号严格 1..N / opt 2..6 / answer 落界 / correct==choices[answer] / 同题选项不重复」；
   - 答案键函数 `r5_day_paper_key` **只授属主**（REVOKE anon/authenticated）。
2. **RPC 按 kind 绑定命名空间，两个方向都拒**
   - 补测 + `month-` 卷 → `BAD_PAPER/monthly_paper_cannot_substitute_makeup`（零写入）；
   - 月测 + `day-` 卷 → `BAD_PAPER/not_monthly_namespace`（零写入）；
   - 日卷日期段必须等于 `p_source_day` → 否则 `BAD_SOURCE_DAY/source_day_mismatch_paper`；
   - 资格仍由 `r5_makeup_qualified`（有排课 + 非未来 + 该日该科确无记录）派生，人工授权行只是覆盖层；
   - 返回补 `paper_kind` / `source_day`，客户端可自证。
3. **客户端/页面**
   - `validateSubmission` 题卷正则按 kind 绑定；`normalizeRecord` 月份按命名空间取；
   - `submitPicks` 补测按 `month + sourceDay` 拼 `day-` 卷 id；
   - 补测页在 `__V6_ASSESSMENT_RPC__ === true` 时**先交云端**：被拒即停（不写本机、不显示分数），
     服务端成功才继续本机缓存，且上屏分数**只用服务端字段**；
   - 网关给补测页注入同一开关，并支持 `--omit family:subject:day` 构造「真实缺课」。
4. **回归**
   - `db/isolated/run-assessment-rpc.mjs`：补测用例全部迁到日卷，新增命名空间双向拒绝、源日错配、
     20 题答案交 1 题日卷、日卷尺度 80% 整数比较 —— **58/58**；
   - 新增 `db/isolated/run-browser-makeup-e2e.mjs`：真实补测页 → 隔离 RPC → 另一台设备恢复 —— **13/13**；
   - 新增 `tests/day-paper-registry.test.mjs` 5 条；`assessment-rpc-contract` 更新为 34/34；
   - 全量 **285 测试 / 279 过 / 6 失败**，失败集合与父版逐条相同（0 新增）。

---

## 三、如实标注的限制

1. **数学/科学日卷题量很小**（数学多为 1–2 题、科学 2–3 题），80% 闸门在日卷尺度上退化为「必须全对」。
   这是真实课程题库的现状（本月数学 20 题摊到 17 个排课日），**不是本轮引入的规则**；补题属创作，本轮未授权、未做。
2. **英语不参与补测日卷**（沿用页面既有 `ENGLISH_EXISTING_PAPER`），英语补课仍走原测评路径。
3. 补测页的「跨设备补测明细」面板读的是 `makeup-records-client` 的表行；RPC 写入的行（`source='r5-assessment-rpc'`）
   **当前不显示在该面板**（两套读路径未统一）。本轮跨设备证据走 RPC 回读（E2E M3），面板统一列为下轮。
4. 真机 Safari/PWA 三设备、生产触发器、`r5_assert_member` 生产原文：**仍为 null**（本轮未取得只读入口）。
5. 生产 DDL / 合并 / 发布：**未执行**。日卷表与新 RPC 分支只在隔离 PGlite 与隔离网关里跑过。

---

## 四、补完后续（SUPERVISOR-1112 `7643153485`，本轮追加）

### 追加修的真缺陷 5 — 补完课不算完成 → 「缺一课 → 拒绝月测 → 补完 → 仍拒绝月测」死循环

`r5_course_day_covered` 只认 `course-attempt/answer`，补测行是 `makeup-exam`。
孩子补完那天仍被判「那天没课」，月测永远进不去。本轮改为：**该日该科补测且 passed=true** 也算完成；
未达标那次不算（所以可以重考，「首次上传后仅更高覆盖」不变）。L3 U34/U34b 覆盖两个方向。

### 追加修的真缺陷 6 — B8b 其实没有验证「零新增」

原来 B8b 只断言 `beforeFail > 0`（网关已被 SIGKILL，内存库没了，读不到 after）。
现在网关支持可恢复故障注入 `/__fail?count=N`（RPC 返回 500，库不动、其它端点照常），
B8b 改为**故障注入后真实读库 before/after 相等**。四科 E2E 复跑 22/22。

### 最小真实流程 E2E 实测（`db/isolated/run-browser-realflow-e2e.mjs`）：13 PASS / 6 FAIL

初始条件只有「缺数学 11-20、缺科学 11-15」（服务端真删掉这两条课程记录），不预填终态。

- PASS F1 缺课 → 页面「已锁定」+ 服务端 `MONTH_NOT_QUALIFIED(COURSE_INCOMPLETE, missing_days=[20])`
- PASS F2 补测页交卷 → `RECORDED`（`day-2026-11-20` / `kind=makeup` / `source_day=20`），本机写入 11-20 数学完成标记
- PASS F3 同科月测服务端不再 `COURSE_INCOMPLETE`（补完算覆盖）；页面仍锁（科学还缺）→ 锁是四科联合闸门而非单科
- PASS F4 科学补测 `RECORDED`（`day-2026-11-15` / `source_day=15`）
- **FAIL F4b 两节补完后页面仍未解锁**（`数学月末测评 · 已锁定`）→ **新发现的真实缺陷**：
  连续打开两个补测页时，**第二个页面的初始化/云端恢复把第一个页面刚写的本机完成键覆盖掉**
  （实测：补完数学后 `subjects['20']` 有值；再补科学后 `subjects['20']` 变 null、`subjects['15']` 有值）。
  「跨页面写状态 + 云恢复重建状态」互相踩，页面解锁因此丢失。本轮**未修**（属 initHub/restore 合并语义，需单独改），
  不在此处改规则硬凑绿。
- FAIL F5/F5b/F5c/F5d 由此连带未验（页面锁着就没有 20 题卷可交）。
  服务端层面「仅更高覆盖」已由 F3a + L3 U30 验证（低分不覆盖、同分幂等、行数有界）；**页面级**该链路本轮未验。
- PASS F6 12 月卷不存在 → `UNKNOWN_PAPER` 零写入；真实课表只有 `2026-11`（无 12 月资产，不存在可复用旧卷）
- FAIL F7 四科联合闸门（客户端 `pendingMonth`）：本轮写入的本地月测记录键/形状与 `readMonthlyScores` 期望不一致，
  两次都返回 `2026-11` → 该项标记**未验**（不是「闸门失效」的结论）。规则本身已有 `tests/monthly-80-gate.test.mjs` 等既有覆盖。

### 本轮**未验**（明确标注，不冒充通过）

1. 页面级「补完 → 解锁 → 交卷」全程（被状态覆盖缺陷挡住；服务端侧已通过）。
2. 英语浏览器级「错误下标对照」（Node RPC L3 E7 已覆盖 index vs payload 判别；浏览器级固定载荷对照本轮未做）。
3. 真机 Safari/PWA 三设备；生产触发器；`r5_assert_member` 生产原文。
4. 老板手机可操作验收入口：**本轮未产出独立入口**（仍只有本机开发侧脚本；列为本轮遗留）。
