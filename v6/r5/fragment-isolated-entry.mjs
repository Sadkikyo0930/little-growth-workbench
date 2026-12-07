/**
 * v6/r5/fragment-isolated-entry.mjs — 真实 V6 隔离页面启动接线（默认拒绝）
 *
 * 只在 ?isolated=1&gw=http://127.0.0.1:<port>/isolated-r5/... 时启用：
 *   · 打开隔离网关（其它 URL 一律 fetch 拒绝，绝不触生产网关/RDB）
 *   · 调用真实 bootstrapWithReconcile（内部走真实 reward-hook/reconcileToday/resume）
 *   · 可恢复失败时注册 online / 回前台重试（并发 single-flight）
 *   · 结算后派发 `v6-fragment-reconciled`，隔离车库页据此重新 loadState 刷新
 * 参数不合法或缺少隔离标志时：只返回 {status:'DISABLED'}，不发起任何请求。
 */
import { parseIsolatedParams, enableIsolatedGateway } from './fragment-isolated-gateway.mjs';
import { bootstrapWithReconcile, attachRetryHooks } from './fragment-reconcile-bootstrap.mjs';

let disposeGateway = null;
let disposeHooks = null;
let lastResult = null;

export async function startIsolatedFragmentBootstrap(opts = {}) {
  const p = parseIsolatedParams(opts.search || (globalThis.location && globalThis.location.search));
  if (!p.enabled || !p.gateway) return { status: 'DISABLED', reason: 'ISOLATED_FLAG_REQUIRED' };
  if (disposeGateway) return { status: 'ALREADY_STARTED', lastResult };
  try {
    disposeGateway = enableIsolatedGateway({ gateway: p.gateway, family: p.family });
  } catch (e) {
    return { status: 'DISABLED', reason: String(e && e.code || e.message || 'ISOLATED_GATEWAY_DENIED'),
             detail: String(e && e.message || '') };
  }
  const family = disposeGateway.family;
  const run = (meta = {}) => bootstrapWithReconcile({ identityKey: family, familyId: family,
    reason: meta.reason || 'startup' }).then(r => {
      lastResult = r;
      try {
        const target = globalThis.document || globalThis;
        if (target.dispatchEvent) target.dispatchEvent(new CustomEvent('v6-fragment-reconciled',
          { detail: { family, result: r } }));
      } catch { /* 无 DOM 环境：结果仍可由 window hook 读取 */ }
      return r;
    });
  disposeHooks = attachRetryHooks(run, globalThis);
  const result = await run({ reason: 'startup' });
  if (globalThis.window) {
    globalThis.window.__v6FragmentIsolation = {
      run,
      get lastResult() { return lastResult; },
      stop() { if (disposeHooks) disposeHooks(); if (disposeGateway) disposeGateway.dispose();
               disposeHooks = null; disposeGateway = null; },
    };
  }
  return result;
}

export default startIsolatedFragmentBootstrap;
