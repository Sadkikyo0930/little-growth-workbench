# REVIEW-J V6 碎片隔离持久与指纹校验（候选，未合并 main）

响应 SUPERVISOR REVIEW-J 7503080900 第 3 项。基线候选 33e3e8e，最小增量 4 文件。

## 修复的真实缺口
1. **服务端自算规范化指纹**（缺口：opts 客户端传入 fingerprint 被信任）：fixture server 新增 `serverFingerprint(json, fam)`，按 op/key/value/family 规范化排序序列化自算；幂等确认（同 id）与首次落库都用服务端值，拒收客户端传入。J1 实证：客户端篡改 value（A→B）却沿用旧 fingerprint 字符串 → ID_PAYLOAD_CONFLICT 拒绝；同 id 同 payload 重放 → duplicate。
2. **同家庭双设备同键合并**（缺口：REVIEW-I I3 用不同家庭、且 bindings 是一家庭一设备）：fixture bindings 支持一家庭多设备（数组/Set）；同家庭双设备共享 familyState，同键写落到同一 st.storage 合并（J2 实证两设备读到同一合并值、碎片不丢；跨家庭凭证仍 403）。
3. **真实启动入口强制 durable**（缺口：opts.durable 未提供静默回退 Map）：`installPersistentScopedStorage` 新增 `requireDurable`，缺持久介质抛 `DURABLE_REQUIRED_BOOT_BLOCKED`；entry 改用持久存储模块并从 `opts.durable`/`globalThis.__v6IsoDurable` 获取，默认强制、失败 teardown 返回 DISABLED（失败关闭），仅显式 allowMemoryFallback 允许内存版（纯单测）。J3 实证无 durable 阻断启动。
4. **进程重启恢复 + 幂等**（J4）：文件 durable 新实例从同文件恢复 outbox，replay 未确认记录，同 id 幂等确认不重复入账。

## 测试结果（本机 node v22.23.4，真 HTTP 回环 + 真实模块 + 文件持久介质，实跑）
- REVIEW-J 专项 `tests/fragment-review-j-isolation.test.mjs`：**5/5 PASS**（J1 指纹/J2 双设备合并/J3 durable 强制/J4 重启幂等/J5 桩标注）。
- 既有回归：REVIEW-I 5/5、REVIEW-H 6/6、REVIEW-G 3/3 = **14/14 PASS**。

## 诚实标注与边界
- 60% 掉落仍是 fixture 确定性初值桩，**未验证真实 60% 概率算法**；正式碎片配置根因未知，**不补发正式碎片**。
- 无真实浏览器，截图/视频/真机=null（本机 Node 回环 + 文件 durable，未装软件）。
- 全程隔离家庭 + 127.0.0.1 + 文件持久介质；未合并 main、未写生产 DB/正式存档/金币/碎片/权威 ledger、未扩权付费、未改调度、未碰 Issue26/29/CORE003/黄金渔港、未关机。员工测试自报，主管未独立复跑。
