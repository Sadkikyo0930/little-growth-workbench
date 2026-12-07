/**
 * v6/r5/fragment-isolated-entry.mjs — RESUME-11 REVIEW-B 候选（隔离，未合并）
 *
 * 只在 ?isolated=1&gw=http://127.0.0.1:<port>/isolated-r5[/...]&family=<显式测试家庭>&d=<虚拟设备>
 * 时启用。默认拒绝；stop() 后回到默认拒绝并恢复 R5_CONFIG。
 * 任何非法/缺参/stop 后调用：零网络、零正式存储写入、不派发车库刷新事件。
 */
import { parseIsolatedParams, enableIsolatedGateway, isIsolatedArmed, assertIsolatedArmed } from './fragment-isolated-gateway.mjs';
import { bootstrapWithReconcile, attachRetryHooks } from './fragment-reconcile-bootstrap.mjs';

let disposeGateway = null;
let disposeHooks = null;
let lastResult = null;

export function isolationStatus() {
  return { armed: isIsolatedArmed(), started: !!disposeGateway, lastResult };
}

export async function startIsolatedFragmentBootstrap(opts = {}) {
  const p = parseIsolatedParams(opts.search || (globalThis.location && globalThis.location.search));
  if (!p.enabled || !p.gateway || !p.family) {
    return { status: 'DISABLED', reason: 'ISOLATED_PARAMS_REQUIRED' };
  }
  if (disposeGateway) return { status: 'ALREADY_STARTED', lastResult };
  try {
    disposeGateway = enableIsolatedGateway({ gateway: p.gateway, family: p.family });
  } catch (e) {
    disposeGateway = null;
    return { status: 'DISABLED', reason: String(e && e.code || e.message || 'ISOLATED_GATEWAY_DENIED'),
             detail: String(e && e.message || '') };
  }
  const family = disposeGateway.family;
  const run = async (meta = {}) => {
    assertIsolatedArmed();
    const r = await bootstrapWithReconcile({ identityKey: family, familyId: family,
      reason: meta.reason || 'startup' });
    lastResult = r;
    if (!isIsolatedArmed()) return { ...r, status: 'STOPPED' };
    try {
      const target = globalThis.document || globalThis;
      if (target.dispatchEvent) target.dispatchEvent(new CustomEvent('v6-fragment-reconciled',
        { detail: { family, result: r } }));
    } catch { /* 无 DOM 环境：结果仍可由 window hook 读取 */ }
    return r;
  };
  disposeHooks = attachRetryHooks(run, globalThis);
  const result = await run({ reason: 'startup' });
  if (globalThis.window) {
    globalThis.window.__v6FragmentIsolation = {
      run,
      get lastResult() { return lastResult; },
      get armed() { return isIsolatedArmed(); },
      stop() {
        if (disposeHooks) disposeHooks();
        if (disposeGateway) disposeGateway.dispose();
        disposeHooks = null; disposeGateway = null;
        lastResult = null;
      },
    };
  }
  return result;
}

export default startIsolatedFragmentBootstrap;
