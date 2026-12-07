/**
 * v6/r5/fragment-isolation-guard.mjs — REVIEW-D 返工候选（隔离，未合并）
 *
 * REVIEW-D 指出的缺口：旧版 guard.arm(base) 之后 defaultFetch 直接 native.call，
 * 不再校验 URL/redirect —— 生成器注入页里只要 arm 成功，任何 URL 都能穿透。
 * 本版把「严格回环 + 路径边界 + 强制 redirect:error + 响应 3xx 再拒」下沉到 guard 本身，
 * 生成器 classic script 与 fragment-isolated-gateway.mjs 共用同一套规则：
 *   - arm 前：默认拒绝一切 fetch；
 *   - arm 后：仍逐条校验 URL 白名单，且无论调用方传什么 init.redirect 都强制 'error'；
 *   - 响应 redirected / 3xx 仍拒；
 *   - 缺参 / 校验失败一律 DISABLED，不启动真实页面脚本。
 */
export const ISOLATION_DENIED = 'ISOLATED_GATEWAY_DENIED';
export const PRODUCTION_FAMILY_ID = 'little-growth-family-001';
export const ISOLATED_PATH_PREFIX = '/isolated-r5';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function deniedError(detail = '') {
  const e = new Error(ISOLATION_DENIED + (detail ? ':' + detail : ''));
  e.code = ISOLATION_DENIED;
  return e;
}

function strictlyIsolatedPath(u) {
  let path = u.pathname;
  try { path = decodeURIComponent(path); } catch { return false; }
  if (path.includes('..') || path.includes('\\') || path.includes('\0')) return false;
  return path === ISOLATED_PATH_PREFIX || path.startsWith(ISOLATED_PATH_PREFIX + '/');
}

/** 严格校验回环网关基址：仅 http + loopback + /isolated-r5 路径边界，无 userinfo/query/hash。 */
export function validateIsolatedBase(raw) {
  let u;
  try { u = new URL(String(raw || '')); } catch { throw deniedError('BAD_URL'); }
  if (u.protocol !== 'http:') throw deniedError('PROTOCOL');
  if (!LOOPBACK.has(u.hostname)) throw deniedError('HOST');
  if (u.username || u.password || u.search || u.hash) throw deniedError('CREDENTIAL_OR_QUERY');
  if (!strictlyIsolatedPath(u)) throw deniedError('PATH_BOUNDARY');
  return u.origin + u.pathname.replace(/\/$/, '');
}

/** 校验单个请求 URL 是否落在已 arm 的隔离网关白名单内。 */
export function isAllowedIsolatedUrl(value, base, baseUrl) {
  try {
    if (!base) return false;
    const u = value instanceof URL ? value
      : new URL(String(value && value.url || value), baseUrl || undefined);
    if (u.username || u.password || u.search || u.hash || u.protocol !== 'http:' || !LOOPBACK.has(u.hostname)) return false;
    if (!strictlyIsolatedPath(u)) return false;
    return (u.origin + u.pathname.replace(/\/$/, '')) === base || u.href.startsWith(base + '/');
  } catch { return false; }
}

/**
 * 安装默认拒绝 fetch。arm(base) 之后仍严格白名单，不再裸 native.call。
 * 生成器 classic script 使用同一接口（同文件内的等价内联实现）。
 */
export function installDefaultDeny(target = globalThis, opts = {}) {
  if (target.__v6IsolationGuard) {
    // 已安装（classic guard 先于 module）：只升级白名单基址，不重复包装 fetch。
    if (opts.base) target.__v6IsolationGuard.state.allowedBase = validateIsolatedBase(opts.base);
    return target.__v6IsolationGuard;
  }
  const native = target.fetch;
  const state = { armed: false, allowedBase: '', native, denied: [] };
  const baseUrl = (() => { try { return new URL(target.location && target.location.href || 'http://127.0.0.1/'); } catch { return new URL('http://127.0.0.1/'); } })();
  const guard = {
    state,
    isArmed: () => state.armed === true,
    allowedBase: () => state.allowedBase,
    assertArmed() { if (state.armed !== true) throw deniedError('NOT_ARMED'); },
    arm(rawBase) {
      state.allowedBase = validateIsolatedBase(rawBase);   // 非法基址直接抛错，不半装
      state.armed = true;
    },
    disarm() { state.armed = false; state.allowedBase = ''; },
    async defaultFetch(input, init) {
      const raw = String((input && input.url) || input || '');
      if (state.armed !== true) {
        state.denied.push(raw);
        return Promise.reject(deniedError('NOT_ARMED'));
      }
      if (!isAllowedIsolatedUrl(raw, state.allowedBase, baseUrl)) {
        state.denied.push(raw);
        return Promise.reject(deniedError('URL_NOT_ALLOWED:' + raw));
      }
      // 不突变调用方 init；调用方想传 follow/redirect 也不能覆盖强制 error。
      const nextInit = Object.assign({}, init || {}, { redirect: 'error' });
      const res = await native.call(target, input, nextInit);
      if (res && (res.redirected || (res.status >= 300 && res.status < 400))) {
        throw deniedError('REDIRECT_FORBIDDEN');
      }
      return res;
    },
  };
  target.fetch = guard.defaultFetch;
  target.__v6IsolationGuard = guard;
  return guard;
}

/** 仅供隔离测试复位；生产页面不调用。 */
export function uninstallDefaultDeny(target = globalThis) {
  const guard = target.__v6IsolationGuard;
  if (guard) {
    if (target.fetch === guard.defaultFetch) target.fetch = guard.state.native;
    delete target.__v6IsolationGuard;
  }
}
