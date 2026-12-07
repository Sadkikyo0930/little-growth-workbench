/**
 * v6/r5/fragment-isolation-guard.mjs — RESUME-11 REVIEW-B：默认拒绝总开关（隔离候选，未合并）
 *
 * 设计目标：页面解析阶段即默认拒绝一切 fetch；只有显式 isolated=1 + 严格回环网关 +
 * 显式测试家庭 + 虚拟设备凭证四者齐备，才由 fragment-isolated-gateway.mjs 临时放行。
 * stop() 之后重新回到默认拒绝，且恢复 R5_CONFIG，绝不残留正式家庭/正式网关配置。
 *
 * 本模块不读取正式凭证、不读 localStorage 的 r5_family / r5_device；
 * 家庭与设备身份必须由 URL 参数显式给出（仅隔离页接受）。
 */
export const ISOLATION_DENIED = 'ISOLATED_GATEWAY_DENIED';
export const PRODUCTION_FAMILY_ID = 'little-growth-family-001';

export function deniedError(detail = '') {
  const e = new Error(ISOLATION_DENIED + (detail ? ':' + detail : ''));
  e.code = ISOLATION_DENIED;
  return e;
}

/**
 * 安装默认拒绝 fetch。可在 classic inline script 中先装好（同一接口），
 * 本函数检测到已安装则直接复用，不重复包装。
 */
export function installDefaultDeny(target = globalThis) {
  if (target.__v6IsolationGuard) return target.__v6IsolationGuard;
  const native = target.fetch;
  const state = { armed: false, allowedBase: '', native, denied: [] };
  const guard = {
    state,
    isArmed: () => state.armed === true,
    assertArmed() { if (state.armed !== true) throw deniedError('NOT_ARMED'); },
    arm(base) { state.allowedBase = String(base || ''); state.armed = true; },
    disarm() { state.armed = false; state.allowedBase = ''; },
    defaultFetch(input, init) {
      if (state.armed !== true) {
        state.denied.push(String((input && input.url) || input || ''));
        return Promise.reject(deniedError('NOT_ARMED'));
      }
      return native.call(target, input, init);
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
