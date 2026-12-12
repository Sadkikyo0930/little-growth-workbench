# 语文日卷 vs 当天课件 / 四科覆盖审计（2026-12-12）

依据：AGO-WB-REAL-002 P0-2「按真实每日课程核对四科覆盖与语文不足 10 题补足规则」。
性质：**只读审计**，不改产品文件、不写库、不改判分口径。候选分支，未合并 main、未发布。

## 1. 三份真实来源

| 来源 | 文件 | 作用 |
| --- | --- | --- |
| 真实排课表 | `v6/november-subject-schedule.js`（`version=2026-11-04`） | 30 天 × 2 科 = 60 科次；语文 17 / 数学 17 / 英语 17 / 科学 9 |
| 日卷注册表 | `db/candidates/20261212_r5_day_paper_registry.sql`（生成器 `tools/build-day-paper-registry.mjs`，产物 `evidence/DAY-PAPER-REGISTRY-20261212.json`） | 补测日卷 43 卷 / 125 题（cn 17 / ma 17 / sc 9；en 不建卷） |
| 语文课件运行时 | `v6/chinese-daily-questions.js#extend` + 各日课件原题（基线 `6960801`） | 孩子那天课上真实的 10 题 |

## 2. 结论（22 PASS / 2 FAIL）

**通过（不变量，已转成回归测试）**

- 语文 / 数学 / 科学 的每个「排课日 × 科目」都有且只有 1 份日卷，逐日一一对应（17/17/9）；
- 英语 17 天按 policy 不建日卷（走原测评路径），注册表里确实为零；
- 语文 17 个排课日，课件原题（2~4 题）+ `chinese-daily-questions.js` 补足后**恒为 10 题**，题干不重复、每题 3 个不同选项、答案下标合法 —— 「不足 10 题补足」规则在**课上**是成立的。

**失败（本轮新发现，未修，需裁决）**

1. `CN-LEN`：语文日卷题量 **2~7 题**，当天课件是 **10 题**。
   - 分布：day2=4、day4=4、day6=3、day7=2、day9=2、day11=3、day13=2、day14~21=7、day23~30=6。
2. `CN-SRC`：语文日卷题干**不是**当天课件的题。
   - day14/16/18/20/21/23/25/27/28/30（10 天）：题干 100% 命中课件题库（来源 `v6/cn-daily-supplement.js`，其 `source` 指向 `chinese-daily-questions.js#day-N`），但只取了 6~7 题；
   - day2/4/6（3 天）：与课件仅 1 题偶然重叠（PARIAL）；
   - day7/9/11/13（4 天）：**零重叠**（MONTH_ONLY）。典型例：day7 课上讲《池上》「小娃采白莲」，日卷考《一本书的旅行》借阅规则；day11 课上《悯农》，日卷考磁铁；day13 课上月亮古诗，日卷考超市找零（绘本阅读题）。

根因：`tools/build-day-paper-registry.mjs` 的 cn 取题口径是 `monthly-assessment-data.js` 按 `q.day` 过滤（再叠加 supplement），而 `monthly-assessment-data` 的 day→主题映射与当前课件版本不同步；supplement 只覆盖 day14 起。

## 3. 影响（都还没改）

- 「补测必须原课程日题目」（SUPERVISOR-1017 `7642193418`）在 **7 个语文日（day2/4/6/7/9/11/13）内容层面仍未满足**：形式上是 `day-` 命名空间，内容上仍是月测题库的另一套主题。
- 服务端 80% 是整数比较 `correct*100 >= total*80`，题量越小越接近「必须全对」：total=2 须 2/2、total=3 须 3/3、total=4 须 4/4（3/4=75 不通过）。语文 day7/9/13 两份题错一题即 50%，整日补测不通过。
- 未改任何阈值、未改任何题、未重新生成注册表：换成「课件 10 题」等于同时改题源与判分题量，属内容/规则变更，按工单停等主管裁决。

## 4. 复现

```bash
node db/isolated/run-subject-coverage-audit.mjs            # 人读：22 PASS / 2 FAIL，退出码 1
node db/isolated/run-subject-coverage-audit.mjs --json     # 机读：纯 JSON 报告
node db/isolated/run-subject-coverage-audit.mjs --invariants-only   # 只让不变量影响退出码（测试用）
node --test tests/subject-coverage-audit.test.mjs          # 4/4
```

证据：`evidence/SUBJECT-COVERAGE-AUDIT-20261212.json`（不含运行时刻，重跑不漂移）。

## 5. 未验 / null

- 数学、科学日卷题干是否等于当天课件题：未核（数学/科学课件题源未定位到与 `monthly-assessment-data` 同口径的运行时集合）；
- 生产库 `r5_day_papers` 是否已按本注册表落库：null（生产只读通道未查该表全量）；
- 真机 Safari / PWA 三设备：null。
