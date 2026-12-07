/**
 * v6/r5/fragment-isolated-gateway.mjs — REVIEW-C 返工候选（隔离，未合并）
 *
 * 相对 REVIEW-B 版新增：
 *   1. in-flight 取消：enable 期间每个请求登记 AbortController，dispose/stop 时统一 abort；
 *      迟到响应（dispose 后返回）一律丢弃，不更新 R5_CONFIG、不派发车库刷新、不结算队列。
 *   2. 世代隔离（generation）：每次 enable 递增；请求发起时记录 gen，返回时若 gen 已变
 *      或已 dispose，则抛 ISOLATED_GATEWAY_DENIED:STALE_GENERATION，杜绝跨家庭迟到 UI 串档。
 *   3. 保留 REVIEW-B 全部安全约束：严格 origin+路径边界、拒前缀混淆/userinfo/query/hash/
 *      编码穿越、强制 redirect:error（不突变调用方 init）、响应 3xx 再拒、dispose 恢复
 *      fetch + R5_CONFIG + disarm 默认拒绝总开关、正式家庭拒绝。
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
let generation = 0;                 // 每次 enable 递增，用于识别过期在途结果
const inflight = new Set();         // 活跃 AbortController 集合
export function isIsolatedArmed() { return armed === true; }
export function currentGeneration() { return generation; }
export function inflightCount() { return inflight.size; }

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
  const myGen = ++generation;
  const controllers = new Set();

  const guarded = async (input, init) => {
    if (!armed || generation !== myGen) throw deniedError('STALE_GENERATION');
    const rawUrl = String((input && input.url) || input || '');
    if (!isAllowedUrl(rawUrl, base, baseUrl)) throw deniedError('URL_NOT_ALLOWED:' + rawUrl);
    // 调用方可传 signal；与隔离控制器合并，任一 abort 即取消（不突变调用方对象）。
    const ctrl = new AbortController();
    const callerSignal = init && init.signal;
    if (callerSignal) {
      if (callerSignal.aborted) ctrl.abort(callerSignal.reason);
      else callerSignal.addEventListener('abort', () => ctrl.abort(callerSignal.reason), { once: true });
    }
    controllers.add(ctrl); inflight.add(ctrl);
    const nextInit = Object.assign({}, init || {}, { redirect: 'error', signal: ctrl.signal });
    let res;
    try {
      res = await guardFetch(input, nextInit);
    } catch (e) {
      if (ctrl.signal.aborted || generation !== myGen || !armed) throw deniedError('ABORTED_BY_STOP');
      if (/redirect/i.test(String(e && e.message || '') + String(e && e.cause && e.cause.message || ''))) {
        throw deniedError('REDIRECT_FORBIDDEN');
      }
      throw e;
    } finally {
      controllers.delete(ctrl); inflight.delete(ctrl);
    }
    // 世代/停止后返回的迟到响应：丢弃，绝不交给调用方更新 UI/结算。
    if (!armed || generation !== myGen || ctrl.signal.aborted) throw deniedError('STALE_RESPONSE_DISCARDED');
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
    base, family, generation: myGen,
    dispose() {
      if (disposed) return;
      disposed = true;
      armed = false;
      generation++;                                   // 使在途请求/迟到响应全部过期
      for (const c of controllers) { try { c.abort(new Error('ISOLATION_STOPPED')); } catch { /* noop */ } }
      controllers.clear(); inflight.clear();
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
