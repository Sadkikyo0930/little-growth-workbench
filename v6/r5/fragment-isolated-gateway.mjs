/**
 * v6/r5/fragment-isolated-gateway.mjs — RESUME-11 REVIEW-B 返工候选（隔离，未合并）
 *
 * 相对 REVIEW 版修复：
 *   1. 严格 origin + 路径边界：仅 http://127.0.0.1(:port)/isolated-r5[/...]，
 *      startsWith 前缀混淆（/isolated-r5-evil/）一律拒绝；拒 userinfo/query/hash/编码穿越；
 *   2. 请求前强制 init.redirect='error'（新对象，不改写调用方 init），
 *      响应 redirected / 3xx 再拒一次；本地双端点 302 目标端点零请求；
 *   3. dispose 同时恢复 fetch 与 R5_CONFIG.base/familyId，并 disarm 默认拒绝总开关；
 *   4. family 必须显式给出且不是正式家庭，不读取正式凭证/本地保存的家庭；
 *   5. 暴露 isIsolatedArmed() 供页面在任何副作用前自检。
 */
import { R5_CONFIG } from './config.mjs';
import { installDefaultDeny, deniedError, ISOLATION_DENIED, PRODUCTION_FAMILY_ID } from './fragment-isolation-guard.mjs';

export const ISOLATED_PATH_PREFIX = '/isolated-r5';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function parseIsolatedParams(search = (globalThis.location && globalThis.location.search) || '') {
  const p = new URLSearchParams(search);
  return {
    enabled: p.get('isolated') === '1',
    gateway: p.get('gw') || '',
    family: p.get('family') || '',
    device: p.get('d') || '',
  };
}

function strictlyIsolatedPath(u) {
  let path = u.pathname;
  try { path = decodeURIComponent(path); } catch { return false; }
  if (path.includes('..') || path.includes('\\') || path.includes('\0')) return false;
  return path === ISOLATED_PATH_PREFIX || path.startsWith(ISOLATED_PATH_PREFIX + '/');
}

export function validateIsolatedBase(raw) {
  let u;
  try { u = new URL(String(raw || '')); } catch { throw deniedError('BAD_URL'); }
  if (u.protocol !== 'http:') throw deniedError('PROTOCOL');
  if (!LOOPBACK.has(u.hostname)) throw deniedError('HOST');
  if (u.username || u.password || u.search || u.hash) throw deniedError('CREDENTIAL_OR_QUERY');
  if (!strictlyIsolatedPath(u)) throw deniedError('PATH_BOUNDARY');
  return u.origin + u.pathname.replace(/\/$/, '');
}

function isAllowedUrl(value, base, baseUrl) {
  try {
    const u = value instanceof URL ? value : new URL(String(value && value.url || value), baseUrl);
    if (u.username || u.password || u.protocol !== 'http:' || !LOOPBACK.has(u.hostname)) return false;
    if (!strictlyIsolatedPath(u)) return false;
    return (u.origin + u.pathname.replace(/\/$/, '')) === base || u.href.startsWith(base + '/');
  } catch { return false; }
}

let armed = false;
export function isIsolatedArmed() { return armed === true; }

/**
 * 打开隔离网关。返回 dispose；仅在执行期间改写 fetch 与 R5_CONFIG。
 */
export function enableIsolatedGateway(opts = {}) {
  const base = validateIsolatedBase(opts.gateway || opts.base);
  const family = String(opts.family || '');
  if (!family) throw deniedError('FAMILY_REQUIRED');
  if (family === PRODUCTION_FAMILY_ID) throw deniedError('PRODUCTION_FAMILY_FORBIDDEN');
  if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(family)) throw deniedError('FAMILY_FORMAT');

  const target = opts.fetchTarget || globalThis;
  const guard = installDefaultDeny(target);
  const guardFetch = target.fetch;
  const baseUrl = new URL(base + '/');
  const originalConfig = { base: R5_CONFIG.base, familyId: R5_CONFIG.familyId };

  const guarded = async (input, init) => {
    const rawUrl = String((input && input.url) || input || '');
    if (!isAllowedUrl(rawUrl, base, baseUrl)) throw deniedError('URL_NOT_ALLOWED:' + rawUrl);
    // 不可被调用方覆盖的传输层拒绝跳转；init 复制，绝不突变调用方对象。
    const nextInit = Object.assign({}, init || {}, { redirect: 'error' });
    let res;
    try {
      res = await guardFetch(input, nextInit);
    } catch (e) {
      // 传输层 redirect:error 会让底层 fetch 抛 TypeError: unexpected redirect；
      // 归一为隔离拒绝码，避免调用方误判为普通网络故障。
      if (/redirect/i.test(String(e && e.message || '') + String(e && e.cause && e.cause.message || ''))) {
        throw deniedError('REDIRECT_FORBIDDEN');
      }
      throw e;
    }
    if (res && (res.redirected || (res.status >= 300 && res.status < 400))) {
      throw deniedError('REDIRECT_FORBIDDEN');
    }
    return res;
  };

  target.fetch = guarded;
  R5_CONFIG.base = base;
  R5_CONFIG.familyId = family;
  guard.arm(base);
  armed = true;

  let disposed = false;
  return {
    base, family,
    dispose() {
      if (disposed) return;
      disposed = true;
      armed = false;
      if (target.fetch === guarded) target.fetch = guardFetch;
      guard.disarm();
      R5_CONFIG.base = originalConfig.base;
      R5_CONFIG.familyId = originalConfig.familyId;
    },
  };
}

/** 断言当前处于隔离放行状态；页面按钮/事件在任何副作用前调用。 */
export function assertIsolatedArmed() {
  if (!armed) throw deniedError('NOT_ARMED');
}
