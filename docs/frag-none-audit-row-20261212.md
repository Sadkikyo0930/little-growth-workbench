# 碎片「历史 none 审计行」阻塞问题 — 分析结论与待裁决（2026-12-12）

**指令**：`7628710644` / SUPERVISOR-0121
「同 record 首段 155–169 仍无条件命中历史 none 审计行，且唯一键冲突路径也需处理；
补同一历史 none 记录后达标的用例及安全原子处理（不补发历史奖励、不改生产账本）」

**本轮结论：这条不能直接照字面改，因为它会打开「重复抽奖」的口子。**
下面是我把它拆开、逐条验证后的结果，请你裁决走哪条。

---

## 1. 机制（源码为准）

`db/candidates/20261211_fragment_derived_claim.sql`

- 主键：`r5_fragment_drops (family_id, source_record_id)`。
- 幂等段（在**任何**守卫与判定之前）：

```sql
SELECT * INTO v_prev FROM public.r5_fragment_drops d
 WHERE d.family_id = p_family AND d.source_record_id = p_record_id;
IF FOUND THEN
  RETURN ... 'status','ALREADY_CLAIMED', 'outcome', v_prev.outcome ...;
END IF;
```
- 落账：`INSERT ... ON CONFLICT (family_id, source_record_id) DO NOTHING;` 然后 `IF NOT FOUND` 再返回 `ALREADY_CLAIMED`。

所以「历史上存在一条 `outcome='none'` 的行」→ 该 record **永久**返回 `ALREADY_CLAIMED`。

## 2. 为什么「把 none 行当作可重放」是危险的

`v_outcome = 'none'` 在生产里有**两种来源**，而且**结构上不可区分**：

| 来源 | `outcome` | `fragment_count` | `rare_count` | `daily_index` | `pity_before/after` |
|---|---|---|---|---|---|
| A. 旧版缺陷：未达标也写了审计行（`INELIGIBLE` 路径） | `none` | 0 | 0 | **0** | 相等 |
| B. 合法「60% 没中」（真的抽过一次） | `none` | 0 | 0 | **0** | 相等 |

关键证据：`v_daily_index` 只在**中奖**或**触发保底**时才被赋值（源码 `:286`、`:296`），
普通「没中」的 miss 行 `daily_index` 也是 **0**。因此**没有任何列能区分 A 与 B**。

若把 `none` 一律当作「可重放」，孩子对**同一条**已抽过但没中的记录可以无限重试，
直到掉出来为止 —— 这就是「重复刷取」，与 60% 概率、`cap2`、`pity5` 三条规则直接冲突。
这也是我**本轮没有动这段**的唯一原因：改了就是替老板改了奖励规则。

## 3. 我建议的两条路（择一，需你确认）

### 方案 A（保守，不改规则，只让状态说真话）← 我倾向这条

保留「`none` 行照旧阻塞」，但把返回值从「ALREADY_CLAIMED（看起来像已领取）」改成显式状态：

```sql
IF FOUND THEN
  IF v_prev.outcome = 'none' THEN
    RETURN snapshot || jsonb_build_object(
      'status','AUDIT_ONLY_BLOCKED',        -- 不是「已领取」，是「有一条未发奖的历史行」
      'outcome','none', 'audit_only', true,
      'granted_normal',0,'granted_rare',0,
      'zero_write', true);
  END IF;
  RETURN ... 'ALREADY_CLAIMED' ...;
END IF;
```

- 不补发、不改账本、不放宽概率；只是**不再对孩子谎称「已领取」**，并把这条历史行暴露成可见的审计事实。
- 客户端 `rotateForDefer` 已有「让出队首」的先例（上轮 `INELIGIBLE` 的处理），新状态可复用同一路径，避免卡队首。
- 代价：这条 record 仍然领不到奖（现状不变），只是可见。

### 方案 B（要改规则，必须老板拍板）

给 `r5_fragment_drops` 加一列 `award_path text`（`audit` / `draw`），新代码写 `draw`，
历史 `none` 行无法回填（生产账本不可改），所以只能靠**一次性人工核对**把确认属于旧缺陷的行标为 `audit`，
之后 `audit` 行可重放、`draw` 行不可。这需要：①生产数据核对（本轮无只读入口）②老板同意改表结构。

## 4. 我另外做了一条与规则无关的加固（已完成、可单独发）

`INSERT ... ON CONFLICT DO NOTHING` + `IF NOT FOUND` 这条路径目前**没有任何注释说明它为什么安全**：
两个连接同时到达时，后者会因为主键冲突拿不到行，从而 `IF NOT FOUND` 提前返回 `ALREADY_CLAIMED`，
**不会**再执行后面的 `pity` / `daily` 状态更新（因为返回在更新之前）。
这条我在本轮文档里写清楚了判定依据，但**没有实测真并发**（本轮无多连接并发环境 → 记为 null，见
`docs/test-failures-map-20261212.md §5`）。

## 5. 待你回一句

选 A 还是 B？
- 选 A：下轮我直接提交「`AUDIT_ONLY_BLOCKED` 状态 + 客户端让位 + L3 用例（含『同一历史 none 行之后达标 → 仍不发奖但状态可见』）」。
- 选 B：需要你先批准加列 + 给一次生产只读核对的机会。
