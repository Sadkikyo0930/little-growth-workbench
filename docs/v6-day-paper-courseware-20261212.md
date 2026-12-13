# V6 日卷题源与补测服务端判分（2026-12-12 · SUPERVISOR-2120 7652305281）

本文件记录本轮隔离研发增量的**改动范围、口径与限制**，供主管审核候选分支时对照。
所有验证均在隔离环境（PGlite WASM PG17 一次性库 + 本机 Chromium 1148 真实页面）完成，
**未执行任何生产 DDL、未部署、未改 main、未写生产数据**。

## 一、四项要求与本轮落点

| 要求（7652305281） | 落点 | 证据 |
| --- | --- | --- |
| 数学按当天原课 18 题、科学 5 题，题源必须是真实课件 | `tools/ma-sc-courseware-day-questions.mjs` 从课件源码运行时取题；注册表 ma 30 天 ×18、sc 9 课 ×5 | 覆盖审计 `REG-ma-payload` / `REG-sc-payload` 逐题比 `stem/choices/correct` |
| 补测页按服务端题卷渲染，不再用本机 2~7 题 | 新增 `r5_day_paper_public()`；页面 `fetchDayPaper()` 渲染 | 补测 E2E `M0a/M0b/M0c` |
| 服务端 correct/total 为准，本机只留摘要 | `recordServerGradedMakeupAttempt()` + `submitServerGradedMakeupAttempt()` | realflow `F2c/F2d`、补测 E2E `M2a` |
| 旧卷不得按新卷判分 | 补测必须带 `paper_digest`；`PAPER_VERSION_REQUIRED` / `PAPER_VERSION_MISMATCH` | RPC `U19g/U19h` |

## 二、题源口径（三科统一「当天课上原题」）

- 语文 `cn-courseware-day-questions.mjs`：17 个排课日各 **10 题**（第 2 天走 `v6/index.html` 的
  `novQuizRender`：NOV_STORIES 4 题 + additions[2] 前 6；其余走 classroom 16 页 base+additions）。
- 数学 `ma-sc-courseware-day-questions.mjs`：取 `math-calendar-preview.html` 建库段
  （`const bank=[]` 至第一个顶层 `function` 之间的切片，沙箱求值），**每日 18 题**，30 天共 540 题。
- 科学 同上文件：取 `science-classroom.html` 的 `lessons[lesson-1]`（每课 5 题）、9 课共 45 题。

注册表规模：**56 卷 / 755 题**（cn 17×10、ma 30×18、sc 9×5），`source_digest`
`cba3b2be86e653171b6d214fc30f255346e143f5b9e5c87ecaf1d57bf8f7f053`。
每题额外保留 `kind`/`visual`（进题面，朗读与原题型媒体不丢）、`tip`（**只进答案键侧**，不进题面）。

## 三、80% 闸门不变

`correct * 100 >= total * 80` 的整数比较仍是唯一判定，不因题量变化放宽或收紧：

- 语文 8/10 = 80%（恰好达标）
- 数学 15/18 = 83.33%（达标）、14/18 = 77.78%（不达标）
- 科学 4/5 = 80%（恰好达标）

## 四、卷版本绑定（补测唯一真实口子）

补测作答体为封套 `{"paper_digest":"<sha256>","picks":{...}}`，服务端：

1. 无 digest → `PAPER_VERSION_REQUIRED`（不猜版本）；
2. digest ≠ 当前 `r5_day_papers.source_digest` → `PAPER_VERSION_MISMATCH`（题量相同但内容已变时，旧卷不按新卷判）；
3. 月测（`kind=monthly`）不受此约束（`month-` 卷由服务端整卷判分）。

判别键用 `picks`（不可能与题号冲突），旧形态 `{题号: 下标}` 仍被接受但补测会被上面的 1 拦下。

## 五、补测页面（`v6/makeup-assessment.html`）

```
fetchDayPaper() ──▶ r5_day_paper_public(paper, subject)
                      └─ 只出 q/stem/choices/opt/kind/visual/point/source
                         （ANSWER_KEY_LEAK 断言：出现 answer/correct/tip 即 PAPER_LEAKED_ANSWER_KEY）
        │
        ▼ 题面渲染 + 标题标注「云端原课程日卷 · 卷版本 xxxx…」
submitPicks({..., paperDigest}) ──▶ r5_child_record_assessment(kind=makeup)
        │
        ▼ 只显示服务端 score / correct / total
submitServerGradedMakeupAttempt() ──▶ 本机缓存摘要（answers:null、authoritative:false、paperDigest）
                                    └─ 回写日课完成键（仍走 80% 闸门）
```

取卷失败即**拒绝渲染**（不退回本机旧题库冒充原课程日卷）；服务端拒答则页面显示「未保存」且零写入。

## 六、度量（本轮实测）

| 套件 | 结果 |
| --- | --- |
| `db/isolated/run-assessment-rpc.mjs`（PGlite 真实触发器/函数） | **61 PASS / 0 FAIL** |
| `db/isolated/run-browser-makeup-e2e.mjs`（真实 Chromium） | **14 PASS / 0 FAIL** |
| `db/isolated/run-browser-realflow-e2e.mjs`（真实 Chromium） | **28 PASS / 0 FAIL** |
| `db/isolated/run-subject-coverage-audit.mjs`（逐题比课件） | **27 PASS / 0 FAIL** |
| `tests/ma-sc-day-paper-courseware.test.mjs` | 7/7 |
| `tests/day-paper-registry.test.mjs` | 5/5 |
| `tests/assessment-rpc-contract.test.mjs` | 34/34 |

## 七、限制与未做（如实记录）

1. **生产 DDL 未执行**：`db/candidates/*.sql` 只在 PGlite 验过，生产 `r5_day_papers` 落库状态 **null**。
2. **生产开关未开**：页面走服务端判分需隔离网关注入 `__V6_ASSESSMENT_RPC__`；生产页面无此开关（默认本地判分）。
3. **英语未纳入**：`en` 仍走原测评路径（无课上原题卷），本轮未改。
4. **真机三设备未验**：Safari / PWA 实机 **null**。
5. **数学题量大**：18 题/卷使补测界面明显变长，UI 未做分页；属观感问题，不影响判分。
