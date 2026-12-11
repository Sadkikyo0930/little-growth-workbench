# V6 跨月日课记录跨设备同步（2026-12-11）

工单：Issue30 / AGO-WB-REAL-002。授权依据：SUPERVISOR `7614318192`
「跨月补测是原需求，不能自行降级为不阻塞最终验收」。

## 一、缺陷（生产只读核查已实测，本轮用真实代码复现）

| # | 位置 | 现象 | 后果 |
|---|---|---|---|
| D1 | `v6/family-auto-sync.js` `build()`（旧 72 行）`Number(day)` 过滤 | 键 `2026-12:5`、`2026-11-24` 被 `Number()` 变成 `NaN` 直接 `return` | 12 月日课与历史 ISO 补课**永不上传**：本机有、云端 0 条 |
| D2 | `record_id = v6-<设备>-course-<日号>-<科目码>` | id 不含月份 | 12 月 5 日与 11 月 5 日同 id → 云端 PK 冲突 23505 → push 当幂等跳过 = **静默丢失** |
| D3 | `v6/family-progress-merge.mjs` `DAY()` 只认 1..30 | 云端跨月行无法定位月份 | 只能塞进当月同号日 → 12-05 覆盖 11-05 |
| D4 | `v6/r5/reward-hook.mjs` `RECORD`、`v6/r5-bridge.js` `R5_FRAGMENT_RECORD` | 只认 `course-<1..30>-<科目码>` 结尾 | 跨月完成记录无法进入碎片领取队列（与 D2 的修法耦合） |

D1/D3 的触发者是真实写入器 `v6/monthly-assessment-core.js` 的 `dayKeyFor(month, day)`：
非排课月份写 `2026-12:5`（REWORK-05 起）。也就是说这两条路径此前**互不相认**。

## 二、修法（最小增量，不改存档形状、不改服务端表）

1. **写入侧** 新增 `courseDayOf(key)`：同时接受数字 `24`、ISO `2026-11-24`、作用域 `2026-12:5`，
   用真实月历校验（拒 `2026-13`、`2026-02-30`、日号 0/99）。
2. **record_id 带月份**：排课月保持原样 `v6-<16hex>-course-<日号>-<科目码>`（历史行逐字不变）；
   非排课月追加 `-m<YYYYMM>` → `v6-<16hex>-course-5-cn-m202612`。
   月份放在**末尾**，前 5 段序位不变，降低服务端按 `split_part` 解析的破坏面。
3. **同键去重**：`2026-12:5` 与 `2026-12-05` 指向同一天，按 id 去重只传一条。
4. **恢复侧** 加月份作用域：历史行（无 `month` 字段）仍写数字键，行为不变；
   带 `month` 的行写 `2026-12:5`，并写入 `remoteRestored['2026-12:5']`。
5. **record_id 自证**：形状为 `v6-<16hex>-course-<日号>-<科目码>[-m<YYYYMM>]` 时，
   日号/月份必须与载荷一致，否则跳过（防伪造行把成绩写进别的月份）。非该形状的 id 保持宽容。
6. **正则放宽**：两处日课 id 正则接受可选 `-m\d{6}`，日号上限 30 → 31。
7. **入口自检** 把 `family-auto-sync.js`、`family-progress-merge.mjs` 纳入 REQUIRED（16 → 18）：
   前者缺失=完全不上传，后者缺失=动态 import 失败、补全静默死掉。

## 三、验证（真实代码，非模拟）

`tests/course-month-scope.test.mjs`：21 项。写入侧通过 vm 载入**真实**
`v6/family-auto-sync.js`（注入 build 探针，不改业务语句）；恢复侧直接 import 真实模块；
E2E-1 调用**真实** `monthly-assessment-core.js` 写 12 月达标，再交真实 `build()` 上传。

A/B（同一测试文件，用 `V6_SYNC_SRC` / `V6_MERGE_SRC` 指向父提交文件）：

| 版本 | 通过 | 失败 |
|---|---|---|
| 父 `1f48c04` | 7 | 14（含 E2E-1：core 刚写的 12 月达标产出 0 条） |
| 候选 | 21 | 0 |

回归：`node --test tests/*.test.mjs` 候选 211 测试 / 200 通过 / 11 失败，
与父版失败集合**逐条相同**（11 条均为精简树缺 fixture 的历史项，0 新增）。
`tools/v6-monthly-owner-entry.mjs --check` → `SELFCHECK PASS 18 files`。

## 四、限制（未验证项，如实列出）

- **生产服务端是否按 `split_part` 解析 client 侧 record_id 未知**（`r5_child_complete_course` 函数体
  需只读预检 `db/preflight/20261211_release_blockers_readonly_v2.sql` 才能确认）。本轮按「月份追加在末尾、
  前 5 段序位不变」把风险降到最低，但**不能声称零风险**；正式发布前应由有只读权限者核对函数体。
- **补测分数明细（makeup-attempt）仍只在本机**：`makeup-assessment.html` 的补课 attempt/最佳成绩写在
  `subjects.makeupAudit` 与本地 `v6-makeup-*`，只经隔离网关推送。跨设备只同步「该日该科已达标」这一事实
  （course-complete），不同步分数。是否需要把补测分数也落 `growth_learning_records`，属产品/服务端口径，
  待主管裁决，本轮不擅定。
- 12 月真实课表仍缺失（`month` 硬编码 `2026-11`），因此本轮跨月路径的实测是用真实 core + 真实 build
  构造 2026-12 场景，**没有** 12 月真人课表参与。
- 真机 Safari / PWA 三设备证据仍为 null。
- 浏览器端未跑（本轮无 Playwright，且改动全在纯逻辑层，Node 侧已覆盖真实代码）。

## 五、边界

未改 main、未合并、未部署、未写生产库、未改调度、未扩权、未关单。
