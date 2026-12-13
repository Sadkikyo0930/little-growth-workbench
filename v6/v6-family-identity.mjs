/**
 * AGO-WB-REAL-002 / PLAN-A / 2026-12-11 — V6 家庭身份唯一入口（月测/补测页）
 * IDENTITY-REJECT-GUARD（2026-12-11 补，响应 SUPERVISOR 7610862634）：
 *   「ensureFamilyId 在 NO_SESSION/NO_MEMBER 等明确拒绝后仍返回 cachedVerified ok:true，
 *     缓存未绑定当前 uid；须区分明确拒绝与暂时离线，拒绝时禁止使用旧家庭缓存，
 *     离线仅允许原已验证身份本地操作且不得上传，隔离 resolver 不得在正式路径被信任。」
 *
 * 身份只可能来自两处，且都经服务端判定：
 *   1) 正式环境：`./r5/identity.mjs#currentMember()` —— CloudBase 家长会话 + `growth_family_members`
 *      的 RLS 行（family_id 只从服务端返回的行取，绝不从 URL / 参数 / 常量取）；
 *   2) 隔离验证：宿主注入 `globalThis.__V6_IDENTITY_RESOLVER__`（隔离网关的等价端点），
 *      **只有 `__V6_TEST_BASE_URL__` 存在时才被采信**；正式站即使被注入也一律忽略。
 *
 * 判定三分法（本文件的核心契约）：
 *   · 明确拒绝（REJECT_CODES）：服务端说「你不是成员 / 没登录」→ **清除已验证缓存**、**撤销已建传输**，
 *     返回 ok:false，绝不回退旧缓存（旧缓存可能属于另一个账号）。
 *   · 暂时不可用（仅 NETWORK / SERVER / NO_SDK）：只允许使用**绑定 uid 的**已验证缓存做本机只读，
 *     返回 `offline:true, identityUnverified:true, uploadAllowed:false`，**不得上传**。
 *   · 其余未知失败（含意料之外的异常、启动器 import 失败）：**不算离线**，ok:false、不回退缓存、
 *     不清缓存，码如实回传（`unknownError:true`）。
 *   · 成功：写缓存（含 uid），返回 `uploadAllowed:true`。
 *
 * 本模块只做三件事：解析、写入带来源标记与 uid 的缓存、返回可判别结果。
 * 不创建账号、不改成员、不写任何业务记录、不写生产数据。
 */
import { revokeAll as revokeTransports, clearRevoked } from './r5/transport-registry.mjs';
export const ID_KEY = 'v6-family-id';
export const SOURCE_KEY = 'v6-family-id-source';
export const AT_KEY = 'v6-family-id-at';
/** 缓存绑定的账号 uid；没有它就不算「已验证身份」，离线时不可用。 */
export const UID_KEY = 'v6-family-id-uid';
export const SCOPE_KEY = 'v6-family-scope:active';
/** family_id 形状校验（与 r5/identity.mjs 同口径），只挡脏数据，不猜家庭。 */
export const FAMILY_RE = /^[A-Za-z0-9_-]{4,60}$/;
/** 只有本模块写入的缓存才算「已验证缓存」；手写/种子写入的值没有这个标记。 */
export const VERIFIED_SOURCE = 'growth_family_members';
/** 隔离宿主夹具来源（只在 __V6_TEST_BASE_URL__ 存在时可读）。 */
export const ISOLATED_SOURCE = 'isolated-fixture';

/** 服务端明确拒绝：必须清缓存，不允许任何缓存回退。 */
export const REJECT_CODES = Object.freeze(['NO_SESSION', 'NO_MEMBER', 'BAD_FAMILY']);
/**
 * 暂时不可用：允许绑定 uid 的缓存做本机只读，但禁止上传。
 *
 * M80-PRIORITY-CORRECTION（7614017595）：「未知错误不得冒充离线缓存」。
 * 因此这里**只保留真正「连不上服务端」的三类**；`IDENTITY_ERROR`（意料之外的异常）、
 * `RESOLVER_FAILED`、`BOOT_IMPORT_FAILED` 都不再算离线 —— 它们无法证明「只是暂时连不上」，
 * 按 fail-closed 处理（ok:false、零缓存回退、页面上报具体码）。
 */
export const UNAVAILABLE_CODES = Object.freeze(['NO_SDK', 'NETWORK', 'SERVER']);
/** 未知/无法归类的失败码：显式标记，便于页面区分「离线」与「不明故障」。 */
export const UNKNOWN_CODE = 'IDENTITY_UNKNOWN';

export function isRejectCode(code) { return REJECT_CODES.includes(String(code || '')); }
export function isUnavailableCode(code) { return UNAVAILABLE_CODES.includes(String(code || '')); }

function readLocal(storage) {
  try { return storage || globalThis.localStorage; } catch { return null; }
}
function isIsolated() {
  try { return typeof globalThis !== 'undefined' && !!globalThis.__V6_TEST_BASE_URL__; } catch { return false; }
}

/** 已验证缓存（离线/首屏可用）：必须带来源标记、时间与 uid。 */
export function cachedVerified(storage) {
  const s = readLocal(storage);
  if (!s || typeof s.getItem !== 'function') return null;
  try {
    const id = s.getItem(ID_KEY);
    const src = s.getItem(SOURCE_KEY);
    const at = s.getItem(AT_KEY);
    const uid = s.getItem(UID_KEY);
    if (!id || !FAMILY_RE.test(id) || !at || !Number.isFinite(Date.parse(at))) return null;
    // 正式站只认服务端成员表来源；隔离宿主（__V6_TEST_BASE_URL__ 存在）才认夹具标记。
    const iso = isIsolated();
    if (src !== VERIFIED_SOURCE && !(iso && src === ISOLATED_SOURCE)) return null;
    // 正式来源的缓存必须绑定 uid，否则无法证明「是当前这个账号」→ 视为未验证。
    if (src === VERIFIED_SOURCE && !uid) return null;
    return { familyId: id, source: src === VERIFIED_SOURCE ? 'verified-cache' : ISOLATED_SOURCE,
      verifiedAt: at, uid: uid || null };
  } catch { return null; }
}

export function writeVerified(storage, familyId, meta = {}, source) {
  const s = readLocal(storage);
  if (!s || typeof s.setItem !== 'function') return null;
  const at = new Date().toISOString();
  const src = source || VERIFIED_SOURCE;
  const uid = meta.uid ? String(meta.uid) : null;
  s.setItem(ID_KEY, familyId);
  s.setItem(SOURCE_KEY, src);
  s.setItem(AT_KEY, at);
  if (uid) s.setItem(UID_KEY, uid); else s.removeItem(UID_KEY);
  s.setItem(SCOPE_KEY, familyId);
  return { familyId, source: src, verifiedAt: at, uid, role: meta.role || null };
}

/**
 * 清除缓存。只清**本模块写入的正式来源**缓存；隔离夹具（试玩种子）不在此清除，
 * 否则一次未登录访问会把老板试玩页的家庭种子抹掉。
 */
export function clearVerifiedCache(storage) {
  const s = readLocal(storage);
  if (!s || typeof s.getItem !== 'function') return false;
  try {
    const src = s.getItem(SOURCE_KEY);
    if (src !== VERIFIED_SOURCE) return false;
    for (const k of [ID_KEY, SOURCE_KEY, AT_KEY, UID_KEY, SCOPE_KEY]) s.removeItem(k);
    return true;
  } catch { return false; }
}

function offlineResult(cached, code) {
  // identityUnverified：缓存里只有「上次验证过的 uid」，离线时**无法**与当前账号核对，
  // 所以如实标记「未与当前会话核对」，且永远不带上传权限。
  return { ...cached, ok: true, offline: true, localOnly: true, uploadAllowed: false,
    identityUnverified: true, requiresOnlineReverify: true, degraded: code || 'OFFLINE' };
}

/** 明确拒绝的统一出口：清缓存（正式来源才清）+ 撤销本 realm 已建传输。 */
function rejectResult(s, code, detail) {
  const cleared = clearVerifiedCache(s);
  const revoked = revokeTransports(code);
  return { ok: false, familyId: null, code, detail, cacheCleared: cleared,
    revokedTransports: revoked, uploadAllowed: false, loginUrl: './family-sync.html' };
}

/** 无法归类、也不能证明是离线的失败：fail-closed，绝不回退旧缓存。 */
function unknownResult(s, code, detail) {
  return { ok: false, familyId: null, code: code || UNKNOWN_CODE, detail,
    unknownError: true, uploadAllowed: false, cacheCleared: false, offline: false,
    loginUrl: './family-sync.html' };
}

/**
 * 解析当前家庭身份。
 * @returns {Promise<{ok:boolean, familyId:string|null, code?:string, source?:string,
 *   uploadAllowed?:boolean, offline?:boolean, loginUrl?:string}>}
 *   ok=true 时 familyId 一定来自服务端（uploadAllowed=true）或绑定 uid 的已验证缓存（uploadAllowed=false）。
 */
export async function ensureFamilyId({ storage, resolver } = {}) {
  const s = readLocal(storage);
  const iso = isIsolated();
  // 隔离 resolver 只在隔离宿主内被采信；正式站即使注入了也忽略（不得信任）。
  const injected = iso
    ? (resolver || (typeof globalThis !== 'undefined' ? globalThis.__V6_IDENTITY_RESOLVER__ : null))
    : null;

  // 1) 隔离验证注入（仅测试宿主提供）。
  if (typeof injected === 'function') {
    let out;
    try { out = await injected(); }
    catch (e) { out = { ok: false, code: 'RESOLVER_FAILED', detail: String(e && e.message || e) }; }
    if (out && out.ok === true && typeof out.familyId === 'string' && FAMILY_RE.test(out.familyId)) {
      // 隔离宿主：来源如实标为夹具（等价契约、非真实会话），正式站不会出现这个标记。
      clearRevoked(); // 本轮在线解析成功 → 解除先前拒绝留下的撤销状态
      const written = writeVerified(s, out.familyId, out, ISOLATED_SOURCE);
      return { ok: true, ...written, transportSource: 'injected', offline: false, uploadAllowed: true };
    }
    const code = (out && out.code) || 'NO_FAMILY';
    if (isRejectCode(code)) return rejectResult(s, code);
    // 只有「真的连不上」才允许回退绑定 uid 的缓存；其它未知码一律 fail-closed。
    if (!isUnavailableCode(code)) return unknownResult(s, code);
    const cached = cachedVerified(s);
    if (cached) return offlineResult(cached, code);
    return { ok: false, familyId: null, code, uploadAllowed: false, loginUrl: './family-sync.html' };
  }

  // 2) 正式环境：真实家长会话 + 成员表 RLS。
  let member = null, code = null, detail = null;
  try {
    const mod = await import('./r5/identity.mjs');
    member = await mod.currentMember();
  } catch (e) {
    code = (e && e.name === 'IdentityError' && e.code) || 'IDENTITY_ERROR';
    detail = String(e && (e.detail || e.message) || e);
  }
  if (member && FAMILY_RE.test(String(member.family_id || ''))) {
    clearRevoked(); // 本轮在线解析成功 → 解除先前拒绝留下的撤销状态
    const written = writeVerified(s, String(member.family_id),
      { uid: member.uid, role: member.role });
    return { ok: true, ...written, transportSource: 'session', offline: false, uploadAllowed: true };
  }
  const failCode = code || 'NO_SESSION';
  // 明确拒绝：服务端说「没登录 / 不是成员」→ 旧缓存可能属于另一个账号，必须清除且不回退。
  if (isRejectCode(failCode)) return rejectResult(s, failCode, detail);
  // 未知失败（无法证明只是暂时连不上）：fail-closed，不冒充离线、不回退旧缓存。
  if (!isUnavailableCode(failCode)) return unknownResult(s, failCode, detail);
  // 暂时不可用：只允许绑定 uid 的缓存做本机只读，且明确禁止上传。
  const cached = cachedVerified(s);
  if (cached) return offlineResult(cached, failCode);
  return { ok: false, familyId: null, code: failCode, detail, uploadAllowed: false,
    loginUrl: './family-sync.html' };
}

/** 页面用：确保身份并同步写入缓存；失败时返回可直接展示的提示文案。 */
export async function ensureFamilyIdForPage(opts = {}) {
  const r = await ensureFamilyId(opts);
  if (r.ok) {
    if (r.offline) {
      return { ...r, message: '网络暂时不可用：已使用本机缓存的身份继续学习。'
        + '注意：离线时无法与当前登录账号核对，成绩只保存在本机，不会上传。' };
    }
    return r;
  }
  const msg = r.code === 'NO_MEMBER'
    ? '当前登录账号不是该家庭的成员（服务端拒绝）。请用爸爸/妈妈/外婆的账号登录后重试。'
    : r.code === 'NO_SESSION'
      ? '未登录家长账号：请先在 V6 首页「家庭同步」登录，再进入月测。'
      : r.unknownError
        ? '身份校验出现无法归类的错误（' + (r.code || UNKNOWN_CODE) + '）：已按未验证处理，'
          + '不上传、不读写他人成绩。请重新登录后再试。'
        : '无法确认家庭身份（' + (r.code || 'UNKNOWN') + '），已拒绝读写月测成绩。';
  return { ...r, message: msg };
}
