/**
 * AGO-WB-REAL-002 / PLAN-A / 2026-12-11 — V6 家庭身份唯一入口（月测/补测页）
 *
 * 响应 SUPERVISOR 7608613057：
 *   「月测不接受仅本机方案 B；复用既有认证家庭身份而非硬编码回退」。
 *
 * 身份只可能来自两处，且都经服务端判定：
 *   1) 正式环境：`./r5/identity.mjs#currentMember()` —— CloudBase 家长会话 + `growth_family_members`
 *      的 RLS 行（family_id 只从服务端返回的行取，绝不从 URL / 参数 / 常量取）；
 *   2) 隔离验证：宿主注入 `globalThis.__V6_IDENTITY_RESOLVER__`（隔离网关的等价端点），
 *      仅在隔离候选/探针内存在，正式站不会注入。
 *
 * 本模块只做三件事：解析、写入带来源标记的缓存、返回可判别结果。
 * 不创建账号、不改成员、不写任何业务记录、不写生产数据。
 */
export const ID_KEY = 'v6-family-id';
export const SOURCE_KEY = 'v6-family-id-source';
export const AT_KEY = 'v6-family-id-at';
export const SCOPE_KEY = 'v6-family-scope:active';
/** family_id 形状校验（与 r5/identity.mjs 同口径），只挡脏数据，不猜家庭。 */
export const FAMILY_RE = /^[A-Za-z0-9_-]{4,60}$/;
/** 只有本模块写入的缓存才算「已验证缓存」；手写/种子写入的值没有这个标记。 */
export const VERIFIED_SOURCE = 'growth_family_members';

function readLocal(storage) {
  try { return storage || globalThis.localStorage; } catch { return null; }
}

/** 已验证缓存（离线/首屏可用）：必须带来源标记与时间。 */
export function cachedVerified(storage) {
  const s = readLocal(storage);
  if (!s || typeof s.getItem !== 'function') return null;
  try {
    const id = s.getItem(ID_KEY);
    const src = s.getItem(SOURCE_KEY);
    const at = s.getItem(AT_KEY);
    if (!id || !FAMILY_RE.test(id) || !at || !Number.isFinite(Date.parse(at))) return null;
    // 正式站只认服务端成员表来源；隔离宿主（__V6_TEST_BASE_URL__ 存在）才认夹具标记。
    const iso = typeof globalThis !== 'undefined' && !!globalThis.__V6_TEST_BASE_URL__;
    if (src !== VERIFIED_SOURCE && !(iso && src === 'isolated-fixture')) return null;
    return { familyId: id, source: src === VERIFIED_SOURCE ? 'verified-cache' : 'isolated-fixture',
      verifiedAt: at };
  } catch { return null; }
}

export function writeVerified(storage, familyId, meta = {}, source) {
  const s = readLocal(storage);
  const at = new Date().toISOString();
  const src = source || VERIFIED_SOURCE;
  s.setItem(ID_KEY, familyId);
  s.setItem(SOURCE_KEY, src);
  s.setItem(AT_KEY, at);
  s.setItem(SCOPE_KEY, familyId);
  return { familyId, source: src, verifiedAt: at, uid: meta.uid || null, role: meta.role || null };
}

/**
 * 解析当前家庭身份。
 * @returns {Promise<{ok:boolean, familyId:string|null, code?:string, source?:string, loginUrl?:string}>}
 *   ok=true 时 familyId 一定来自服务端或已验证缓存；ok=false 时绝不返回任何猜测值。
 */
export async function ensureFamilyId({ storage, resolver } = {}) {
  const s = readLocal(storage);
  const injected = resolver || (typeof globalThis !== 'undefined' ? globalThis.__V6_IDENTITY_RESOLVER__ : null);

  // 1) 隔离验证注入（仅测试宿主提供）。
  if (typeof injected === 'function') {
    let out;
    try { out = await injected(); }
    catch (e) { out = { ok: false, code: 'RESOLVER_FAILED', detail: String(e && e.message || e) }; }
    if (out && out.ok === true && typeof out.familyId === 'string' && FAMILY_RE.test(out.familyId)) {
      // 隔离宿主：来源如实标为夹具（等价契约、非真实会话），正式站不会出现这个标记。
      const iso = !!globalThis.__V6_TEST_BASE_URL__;
      const src = iso ? 'isolated-fixture' : VERIFIED_SOURCE;
      return { ok: true, ...writeVerified(s, out.familyId, out, src), transportSource: iso ? 'injected' : 'session' };
    }
    const cached = cachedVerified(s);
    if (cached) return { ...cached, ok: true, degraded: 'RESOLVER_UNAVAILABLE' };
    return { ok: false, familyId: null, code: (out && out.code) || 'NO_FAMILY', loginUrl: './family-sync.html' };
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
    return { ok: true, ...writeVerified(s, String(member.family_id),
      { uid: member.uid, role: member.role }), transportSource: 'session' };
  }
  const cached = cachedVerified(s);
  if (cached) return { ...cached, ok: true, degraded: code || 'SESSION_UNAVAILABLE' };
  return { ok: false, familyId: null, code: code || 'NO_SESSION', detail,
    loginUrl: './family-sync.html' };
}

/** 页面用：确保身份并同步写入缓存；失败时返回可直接展示的提示文案。 */
export async function ensureFamilyIdForPage(opts = {}) {
  const r = await ensureFamilyId(opts);
  if (r.ok) return r;
  const msg = r.code === 'NO_MEMBER'
    ? '当前登录账号不是该家庭的成员（服务端拒绝）。请用爸爸/妈妈/外婆的账号登录后重试。'
    : r.code === 'NO_SESSION'
      ? '未登录家长账号：请先在 V6 首页「家庭同步」登录，再进入月测。'
      : '无法确认家庭身份（' + (r.code || 'UNKNOWN') + '），已拒绝读写月测成绩。';
  return { ...r, message: msg };
}
