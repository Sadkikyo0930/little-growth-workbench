/* 月测正式发布开关（唯一开关位）
 * 授权：SUPERVISOR-MONTHLY-CONDITIONAL-RELEASE-20261213 `7671702940`（老板 2026-12-13 会话内明确批准有条件正式上线）
 * 范围：仅 V6 原四科 11 月月测候选 `6b60125d` 及其最小修复。
 *
 * 为什么三开关只放一处：
 *   · `__V6_ASSESSMENT_RPC__`            页面接管交卷 + hub/首页 best 读回；
 *   · `__V6_ASSESSMENT_RPC_ENABLED__`    生产传输闸门 1/2（assessment-page-rpc#prodBase）；
 *   · `__V6_MONTHLY_PROD_SYNC__`         生产传输闸门 2/2；本轮起页面已不再用它装配旧「拼行直写」。
 *   三个必须同开或同关：只开一个＝页面接管却无端点（成绩丢）或 hub 锁死，属于已知半开态故障。
 *
 * 回退口径（不变）：把 ON 改为 false 并重新上传本文件即可三开关同关；
 *   随后前端回退到上一版，数据库表/函数与已有成绩**保留**，禁止直接 DROP。
 */
(function () {
  'use strict';
  var ON = true;
  var flags = {
    monthlyRpc: ON,
    monthlyRpcEnabled: ON,
    monthlyProdSync: ON,
    release: '20261213-monthly-release',
  };
  globalThis.__V6_RELEASE_FLAGS__ = flags;
  globalThis.__V6_ASSESSMENT_RPC__ = ON;
  globalThis.__V6_ASSESSMENT_RPC_ENABLED__ = ON;
  globalThis.__V6_MONTHLY_PROD_SYNC__ = ON;
})();
