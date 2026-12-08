# REVIEW-K 第3项碎片：可控随机源边界（候选，未合并 main）

响应 SUPERVISOR REVIEW-K 7506847558 第3项。基线 `08a093b61ac5cede95e850caa47ae6fe2829db71`。本轮为**测试侧最小增量，不改生产源码、不补发任何碎片**。

## 实跑
- 新增 `tests/fragment-reviewk-controlled-rng.test.mjs` → **4/4 PASS**：
  - 参数取自仓库离线目录 `FRAGMENT_PROGRAM`（60% / daily_cap=2 / pity_target=5）；
  - 确定性 RNG：roll=59 掉落、roll=60 未中且 pity+1；连续 4 次未中后第 5 次保底命中；日上限 2 时即使 roll=1 也不再发放；
  - 同一学习记录 ID 重复提交去重（ledger 仅 1 条）、不同家庭同 ID 隔离、非 `course-complete` 记录不进入掉落。
- 关键回归：`fragment-review-j-isolation.test.mjs`、`fragment-review-i-isolation.test.mjs`、`fragment-study-to-garage-e2e.test.mjs` → **3/3 PASS**（含服务端自算指纹、双设备合并、durable 重启恢复、家庭隔离、学习完成→车库生命周期）。
- 全目录 `node --test tests/*.test.mjs`：6/7 PASS；`fragment-real-modules-isolated.test.mjs` 在基线即失败（本轮未改其依赖），非新增回归。

## 可复跑命令
```bash
cd E:/塔防/.workbuddy/tmp/r22_v6_frag
node --test tests/fragment-reviewk-controlled-rng.test.mjs
node --test tests/fragment-review-j-isolation.test.mjs tests/fragment-review-i-isolation.test.mjs tests/fragment-study-to-garage-e2e.test.mjs
```

## 限制（重要）
- `FRAGMENT_PROGRAM` 明确标注 `catalog_only=true`：正式概率仍由服务端 `r5_reward_config` 决定。本轮验证的是**已批准参数的规则语义**，不是生产服务端真实算法；正式根因未知 → null，不据此补发历史漏领。
- 真实浏览器整页「学习完成→我的车库」联调仍未做（需隔离 fixture 持续运行与页面授权，本轮以真实模块 e2e 代替并如实标注）；真机 Safari/PWA=null。
- 未合并 main、未部署、未写生产 DB/金币/碎片/权威 ledger，未扩权付费。
