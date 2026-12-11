/**
 * AGO-WB-REAL-002 / PLAN-A / 2026-12-11 — 正式月测同步的会话装配（发布授权后才允许启用）
 *
 * 只在页面显式置 `globalThis.__V6_MONTHLY_PROD_SYNC__ = true` 时被 import：
 * 复用 V6 既有 CloudBase 家长会话（与 family-auto-sync / r5/identity.mjs 同一套 env 与 auth），
 * 用 `r5/rdb-client.mjs#makeRdb` 拿到带 JWT 的客户端，再由 monthly-records-client 写/读
 * `growth_learning_records` 里 record_type='monthly-exam' 的独立月测行。
 *
 * 本轮**未开启**（无生产写入授权）：默认路径下 transport 不可用 → fail-closed，只本机。
 * 不创建账号、不新建 Token、不写任何非月测记录。
 */
import { ENV_ID, REGION } from './identity.mjs';
import { isRevoked } from './transport-registry.mjs';

/**
 * 会话装配：月测与补测两条通道共用同一次身份检查，避免页面为了补测再跑一遍 getSession。
 * 返回 { ok, rdb, uid, reason }；任何一步失败都 fail-closed（不降级、不猜）。
 */
async function connect({ familyId, uploadAllowed }) {
  // M80-PRIORITY-CORRECTION（7614017595）：本轮在线身份验证完成前不得创建正式传输。
  // 调用方必须显式传 uploadAllowed===true（来自本轮 ensureFamilyId 的 online 成功结果）。
  if (uploadAllowed !== true) return { ok: false, reason: 'OFFLINE_NO_UPLOAD' };
  if (isRevoked()) return { ok: false, reason: 'TRANSPORT_REVOKED:' + isRevoked() };
  if (!familyId) return { ok: false, reason: 'FAMILY_ID_REQUIRED' };
  const cb = typeof window !== 'undefined' ? window.cloudbase : null;
  if (!cb || typeof cb.init !== 'function') return { ok: false, reason: 'SDK_NOT_READY' };
  const app = cb.init({ env: ENV_ID, region: REGION });
  const auth = app && app.auth;
  if (!auth || typeof auth.getSession !== 'function') return { ok: false, reason: 'AUTH_NOT_READY' };
  let uid = null;
  try {
    const res = await auth.getSession();
    uid = res && res.data && res.data.session && res.data.session.user && String(res.data.session.user.id) || null;
  } catch { uid = null; }
  if (!uid) return { ok: false, reason: 'NO_SESSION' };
  const rdbMod = await import('./rdb-client.mjs');
  const db = rdbMod.makeRdb(auth);
  if (!db) return { ok: false, reason: 'RDB_NOT_READY' };
  return { ok: true, rdb: db, uid };
}

export async function openProductionMonthlySync({ familyId, month, deviceId, uploadAllowed }) {
  const c = await connect({ familyId, uploadAllowed });
  if (!c.ok) return { available: false, reason: c.reason };
  const mrc = await import('./monthly-records-client.mjs');
  return mrc.createProductionMonthlyTransport({ rdb: c.rdb, familyId, month, deviceId, createdBy: c.uid });
}

/**
 * MAKEUP-DETAIL 20261211：补测明细的正式通道（record_type='makeup-exam'）。
 * 与月测通道**互不复用载荷**：补测行绝不写 monthly-exam，月测行也绝不含补测明细。
 */
export async function openProductionMakeupSync({ familyId, month, deviceId, uploadAllowed }) {
  const c = await connect({ familyId, uploadAllowed });
  if (!c.ok) return { available: false, reason: c.reason };
  const mk = await import('./makeup-records-client.mjs');
  return mk.createProductionMakeupTransport({ rdb: c.rdb, familyId, month, deviceId, createdBy: c.uid });
}
