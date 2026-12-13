/**
 * v6/r5/page-auth.mjs —— 真实页面会话 → 月测 RPC 的**唯一**身份入口
 *
 * 背景（SUPERVISOR-RELEASE-FINAL `7670120270`，2026-12-13）：
 *   生产只读核查发现两处硬阻塞：
 *     A) 页面 `submitPicks` 从不传 auth，而 `__V6_R5_AUTH__` 全仓**只读未赋值** →
 *        正式环境必然 `NO_AUTH`，页面又已接管交卷（不回落本地）→ 成绩双丢；
 *     B) `__V6_MONTHLY_PROD_SYNC__` 同时打开 hub 的旧「拼行直插」→ authenticated 只有
 *        SELECT → 42501 → hub 锁死。
 *   指令要求：三科 / 英语 / hub / 首页 best 走**同一条已验证 auth 接口**，
 *   复用既有 CloudBase 会话获取与家人身份校验，**不硬编码凭据**；
 *   未取得会话或提交失败时保留选项、可重试，**不误报保存**。
 *
 * 本模块不发明第二套身份逻辑，只把既有唯一入口接起来：
 *   `v6-family-identity.mjs#ensureFamilyIdForPage`（会话 → growth_family_members RLS → family_id）
 *   → `r5/identity.mjs#currentAuth`（同一个已初始化的 CloudBase app 的 auth 句柄）
 *   → `globalThis.__V6_R5_AUTH__`（`assessment-page-rpc.mjs#resolveAuth` 本来就认它）
 *
 * 语义：
 *   · 只有「本轮在线身份验证成功」才返回 ok:true 并写入 auth 句柄；
 *   · 明确拒绝（未登录 / 不是成员）→ ok:false + 可展示文案，**不缓存 auth**；
 *   · 离线（本机缓存 uid 可用）→ ok:false + `offline:true`，因为离线上传本来就被禁止；
 *   · 本文件不含任何令牌 / 账号 / 环境密钥字面量。
 */
import { ensureFamilyIdForPage } from '../v6-family-identity.mjs';
import { currentAuth } from './identity.mjs';

let cached = null;

/** 页面/测试可以显式清除（例如家长切换账号后重新验证）。 */
export function resetPageAuth() {
  cached = null;
  try {
    if (typeof globalThis !== 'undefined') delete globalThis.__V6_R5_AUTH__;
  } catch { /* 无全局对象（Node 单测）时忽略 */ }
  return true;
}

/** 最近一次成功验证的结果（不含 token；只给页面显示用）。 */
export function pageAuthState() {
  if (!cached || cached.ok !== true) return null;
  return { ok: true, familyId: cached.familyId, uid: cached.uid, source: cached.source };
}

function fail(code, detail, fam) {
  return {
    ok: false,
    code: String(code || 'NO_SESSION'),
    detail: detail ? String(detail) : null,
    familyId: (fam && fam.familyId) || null,
    offline: !!(fam && fam.offline),
    uploadAllowed: false,
  };
}

/**
 * 取得「可上传」的页面会话。
 * @param {{storage?: Storage, force?: boolean}} opts force=true 时忽略缓存重新验证（重试用）
 * @returns {Promise<{ok:boolean, auth?:object, familyId?:string|null, uid?:string|null,
 *   code?:string, detail?:string|null, offline?:boolean, message?:string}>}
 */
export async function ensurePageAuth(opts = {}) {
  const force = opts.force === true;
  if (!force && cached && cached.ok === true && cached.auth) return cached;

  let fam = null;
  try {
    fam = await ensureFamilyIdForPage({ storage: opts.storage });
  } catch (e) {
    return fail('IDENTITY_ERROR', String((e && e.message) || e), null);
  }
  if (!fam || fam.ok !== true) {
    return fail((fam && fam.code) || 'NO_SESSION', fam && fam.detail, fam);
  }
  // 离线缓存可以做本机只读，但**不能**上传（RPC 没有身份就会写进别人的账本）。
  if (fam.uploadAllowed !== true) {
    return { ...fail('OFFLINE_NO_UPLOAD', fam.degraded || 'offline', fam),
      message: '网络暂时不可用：已用本机缓存身份继续学习，月测成绩只保存在本机，暂不上传。' };
  }
  let auth = null;
  try {
    auth = await currentAuth();
  } catch (e) {
    return fail('NO_SESSION', String((e && e.message) || e), fam);
  }
  if (!auth || typeof auth.getAccessToken !== 'function') {
    return fail('NO_SESSION', 'auth-not-ready', fam);
  }
  cached = {
    ok: true,
    auth,
    familyId: fam.familyId,
    uid: fam.uid || null,
    source: fam.source || 'growth_family_members',
  };
  // 页面 RPC 的既有解析器（resolveAuth）认这个全局；由本模块**唯一赋值**（此前从未被赋值）。
  try { globalThis.__V6_R5_AUTH__ = auth; } catch { /* 无全局对象时忽略 */ }
  return cached;
}

/**
 * 设备标识（**不是**凭据，只是本机稳定 id）。
 *
 * 本轮真机闭环发现：月测页读 `v6-device-id`，但全仓从未有代码写这个键；
 * V6 真实设备键是 `v6-family-sync-device-id`（`r5-bridge.js#deviceId()` 写的 16 位十六进制），
 * 于是页面上报的是空串 → 客户端先被自己的形状校验拦成 `BAD_DEVICE`（服务端也会拒）。
 * 这里按「既有键优先 → 生成一个稳定的 16 位十六进制并沿用既有键名」解析，不新建绑定、不发请求。
 *
 * 注意（如实记录的限制）：服务端 `r5_device` 是否已登记这台设备**本模块无法判断**；
 * 未登记时 RPC 会返回 DEVICE_REVOKED（零写入），页面会照实显示「未保存」。
 */
export const DEVICE_KEY = 'v6-family-sync-device-id';
const DEVICE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$/;

export function ensureDeviceId(storage) {
  const s = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!s) return '';
  for (const key of [DEVICE_KEY, 'v6-device-id']) {
    try {
      const v = s.getItem(key);
      if (v && DEVICE_RE.test(v)) return v;
    } catch { /* 存储不可读时继续找下一个 */ }
  }
  let fresh = '';
  try {
    const bytes = new Uint8Array(8);
    globalThis.crypto.getRandomValues(bytes);
    fresh = Array.from(bytes).map((x) => x.toString(16).padStart(2, '0')).join('');
  } catch { fresh = ''; }
  if (!fresh) return '';
  try { s.setItem(DEVICE_KEY, fresh); } catch { /* 写不进就只在本次使用 */ }
  return fresh;
}

/** 失败码 → 页面文案（不谎报「已保存」，也不把权限问题说成网络问题）。 */
export function pageAuthText(result) {
  const code = String((result && result.code) || '');
  if (code === 'NO_SESSION' || code === 'NO_MEMBER') {
    return '未取得家长登录身份（' + code + '），成绩未上传；请先在「家庭同步」登录后点重试。';
  }
  if (code === 'OFFLINE_NO_UPLOAD') return '当前离线：成绩只保存在本机，联网登录后可重试上传。';
  if (code === 'NO_SDK') return '云端组件未加载，成绩未上传；可稍后点重试。';
  return '身份校验未通过（' + (code || 'UNKNOWN') + '），成绩未上传；可点重试。';
}
