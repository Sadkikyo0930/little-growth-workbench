/**
 * AGO-WB-REAL-002 / M80-PRIORITY-CORRECTION / 2026-12-11 — 月测传输登记与撤销（响应 7614017595）
 *
 * 为什么单独一个小模块：
 *   主管要求的第 2 条是「身份被拒绝时**撤销既有传输**」，而拒绝发生在
 *   `v6-family-identity.mjs`，传输建在 `r5/monthly-records-client.mjs`。
 *   两个模块直接互相 import 会成环；把「谁还活着 / 已撤销原因」放进这个零依赖模块，
 *   两边都只依赖它 → 同一模块实例（同一 URL）共享登记表。
 *
 * 语义：
 *   · register(t)    —— 传输创建成功后登记；同一 realm 内可被统一撤销。
 *   · revokeAll(c)   —— 身份被拒后调用；把已登记的传输逐个打上 revoked 标记并清空登记表。
 *                       已被 revoke 的传输，后续 push/pull 一律抛 TRANSPORT_REVOKED。
 *   · isRevoked()    —— 撤销后本 realm 内新建传输也一律拒绝（不给「重建即复活」的窗口）。
 * 不写存储、不发请求、不访问网络。
 */
const live = new Set();
let revokedCode = null;

export function register(transport) {
  if (!transport || typeof transport !== 'object') return transport;
  if (revokedCode) {
    transport.revoked = true;
    transport.revokeCode = revokedCode;
    return transport;
  }
  live.add(transport);
  return transport;
}

export function revokeAll(code) {
  revokedCode = String(code || 'IDENTITY_REJECTED');
  let n = 0;
  for (const t of live) {
    try {
      t.revoked = true;
      t.revokeCode = revokedCode;
      n++;
    } catch { /* 只读对象：忽略，但仍会因 isRevoked() 被拦 */ }
  }
  live.clear();
  return n;
}

export function isRevoked() { return revokedCode; }
export function liveCount() { return live.size; }

/**
 * 身份**重新**在线验证成功时调用：解除撤销状态，允许本 realm 重新建立传输。
 * （撤销只针对「拒绝之前已经建好的通道」和「拒绝后不重新验证就想重建」，
 *   不惩罚同一个页面里换了正确账号再登录的人。）
 */
export function clearRevoked() {
  const was = revokedCode;
  revokedCode = null;
  return was;
}

/** 仅供测试：清空登记与撤销状态（生产路径不调用）。 */
export function resetForTest() { live.clear(); revokedCode = null; }
