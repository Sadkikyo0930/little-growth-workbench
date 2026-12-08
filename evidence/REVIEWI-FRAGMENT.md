# REVIEW-I 阶段证据 — V6 碎片隔离专属持久介质

工单：Issue30；指令评论 ID：7483217015（SUPERVISOR REVIEW-I）；领取回执：7501719360。
安全边界：仅隔离候选，未合并 main、未部署、未写生产 DB/正式存档；不改掉落概率/闸门/每日上限，
不补发历史碎片；正式配置根因仍 null，不臆测。

## 根因与修复

根因（REVIEW-I 指出）：`saveOutbox` 仅写内存 Map backing，之前所谓"重启恢复"测试靠手工注入
snapshot 伪造，不是真实持久化；同 id 不同 payload 未落服务端拒绝，刷新/进程重启后可能重放被篡改记录。

修复：
- `v6/r5/fragment-isolated-persistent-storage.mjs`：outbox 写前落盘到隔离专属持久介质
  （`iso:<family>:<device>:__v6IsoOutbox`，非生产 localStorage、非普通 Map 缓存），
  路径/键按家庭+设备隔离；每条写记录附 `fingerprint`，hydrate 由新实例从文件恢复并 replay；
  暴露 `durableKey`/`device` 供断言。
- `v6/r5/isolated-fixture-server.mjs`：`storage/set` 对已确认 id 校验 payload 指纹，
  同 id 不同 payload 返回 `ID_PAYLOAD_CONFLICT` 拒绝，同 id 同 payload 幂等确认。

## 可复跑命令与结果

```
cd <候选工作树>
node tests/fragment-review-i-isolation.test.mjs    # ALL_PASS 5（I1~I5 独立断言）
for f in tests/fragment-*.test.mjs; do node --test "$f"; done   # 10/10 测试文件全通过
```

五项断言：
- I1：真实文件-backed 持久介质，写前落盘，**新模块实例**（非手工注入 Map）从文件恢复 outbox；
- I2：确认响应丢失后同 id 重试，服务端幂等确认，不重复入账；
- I3：两设备同键写入，durableKey 按家庭+设备隔离，互不覆盖；
- I4：同 id 不同 payload 被服务端 `ID_PAYLOAD_CONFLICT` 拒绝；
- I5：正式存储零触碰、概率/闸门未改、无补发。

失败反例：把 `saveOutbox` 改回 `backing.set` 内存写 → I1 失败；去掉指纹校验 → I4 失败
（证明测试有效）。真实浏览器整页链路仍未验证（本机无正式环境页面可安全访问），如实 null。
