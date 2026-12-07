/**
 * v6/r5/fragment-isolated-gateway.mjs — RESUME-11 REVIEW 返工：隔离网关硬开关
 *
 * 默认拒绝：未显式声明 isolated=1 + 本地回环网关时不做任何事，真实页面不会
 * 因为引入本文件而触发生产网关。只允许 http://127.0.0.1(:port)/isolated-r5/...
 * 或 http://localhost(:port)/isolated-r5/...；其它主机（含正式 r5 网关与 RDB）一律
 * 在 fetch 入口抛 ISOLATED_GATEWAY_DENIED，不发包。
 */
import { R5_CONFIG } from './config.mjs';

export const ISOLATED_PATH_PREFIX = '/isolated-r5/';

export function parseIsolatedParams(search = (globalThis.location && globalThis.location.search) || '') {
  const p = new URLSearchParams(search);
  return {
    enabled: p.get('isolated') === '1',
    gateway: p.get('gw') || '',
    family: p.get('family') || '',
  };
}

export function validateIsolatedBase(raw) {
  const u = new URL(String(raw || ''));
  if (u.protocol !== 'http:') throw new Error('ISOLATED_GATEWAY_DENIED');
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) throw new Error('ISOLATED_GATEWAY_DENIED');
  const normalized = u.pathname.replace(/\/$/, '') + '/';
  if (!normalized.startsWith(ISOLATED_PATH_PREFIX)) throw new Error('ISOLATED_GATEWAY_DENIED');
  if (u.username || u.password || u.hash || u.search) throw new Error('ISOLATED_GATEWAY_DENIED');
  return u.origin + u.pathname.replace(/\/$/, '');
}

/**
 * 打开隔离网关。返回 dispose；只改变本模块持有的 R5_CONFIG 与全局 fetch 包装，
 * 不写 localStorage 之外的任何生产数据。
 */
export function enableIsolatedGateway(opts = {}) {
  const base = validateIsolatedBase(opts.gateway || opts.base);
  const family = String(opts.family || R5_CONFIG.familyId || 'isolated-test-family');
  if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(family)) throw new Error('ISOLATED_GATEWAY_DENIED');
  const target = opts.fetchTarget || globalThis;
  const original = target.fetch;
  if (typeof original !== 'function') throw new Error('ISOLATED_GATEWAY_NO_FETCH');
  const allowed = (url) => {
    try {
      const u = new URL(String(url), globalThis.location && globalThis.location.href || undefined);
      return (u.origin + u.pathname).startsWith(base);
    } catch { return false; }
  };
  const guarded = (input, init) => {
    if (!allowed(input && input.url || input)) {
      const err = new Error('ISOLATED_GATEWAY_DENIED');
      err.code = 'ISOLATED_GATEWAY_DENIED';
      return Promise.reject(err);
    }
    return original.call(target, input, init);
  };
  target.fetch = guarded;
  R5_CONFIG.base = base;
  R5_CONFIG.familyId = family;
  return {
    base, family,
    dispose() { if (target.fetch === guarded) target.fetch = original; },
  };
}
