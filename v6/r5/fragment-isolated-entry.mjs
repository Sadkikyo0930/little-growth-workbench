/**
 * v6/r5/fragment-isolated-entry.mjs — REVIEW-C 返工候选（隔离，未合并）
 *
 * 只在 ?isolated=1&gw=http://127.0.0.1:<port>/isolated-r5[/...]&family=<显式测试家庭>&d=<虚拟设备>
 * 时启用。默认拒绝；stop() 后回到默认拒绝并恢复 R5_CONFIG 与正式 localStorage。
 *
 * REVIEW-C 新增：
 *   - start 时安装独立存储命名空间（iso:<family>:），隔离页所有队列/seen/凭证读写
 *     落在独立 backing，**绝不触碰正式 localStorage**（正式队列哨兵/r5_family/r5_device）；
 *   - 每次 run/stop 记录 generation，迟到结果（stop 或切换家庭后返回）不派发车库刷新事件；
 *   - stop 取消在途请求并恢复 localStorage/fetch/R5_CONFIG；再 start 新家庭为全新命名空间。
 */
import { parseIsolatedParams, enableIsolatedGateway, isIsolatedArmed, assertIsolatedArmed, currentGeneration } from './fragment-isolated-gateway.mjs';
import { bootstrapWithReconcile, attachRetryHooks } from './fragment-reconcile-bootstrap.mjs';
import { installScopedStorage } from './fragment-isolated-storage.mjs';
// REVIEW-J: 真实隔离启动入口强制接入持久介质（outbox/碎片记录刷新后不丢），缺 durable 失败关闭。
import { installPersistentScopedStorage } from './fragment-isolated-persistent-storage.mjs';

let disposeGateway = null;
let disposeHooks = null;
let disposeStorage = null;
let lastResult = null;

export function isolationStatus() {
  return { armed: isIsolatedArmed(), started: !!disposeGateway,
    generation: currentGeneration(), lastResult };
}

function teardown() {
  if (disposeHooks) disposeHooks();
  if (disposeGateway) disposeGateway.dispose();
  if (disposeStorage) disposeStorage.restore();
  disposeHooks = null; disposeGateway = null; disposeStorage = null;
  lastResult = null;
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
  // 网关成功后才安装独立存储命名空间；异常则回滚网关，绝不半装。
  // REVIEW-J: 优先持久存储（requireDurable）——真实启动入口必须注入 durable
  // （opts.durable 或 globalThis.__v6IsoDurable）；缺失则 DURABLE_REQUIRED_BOOT_BLOCKED 失败关闭，
  // 不再静默退回内存 Map（刷新后丢碎片的根因）。仅在显式 opts.allowMemoryFallback 时允许内存版（纯单测）。
  try {
    const durable = opts.durable || globalThis.__v6IsoDurable || null;
    if (opts.allowMemoryFallback !== true) {
      disposeStorage = installPersistentScopedStorage(globalThis, p.family, { durable, requireDurable: true });
    } else {
      disposeStorage = installScopedStorage(globalThis, p.family);
    }
  } catch (e) {
    teardown();
    return { status: 'DISABLED', reason: 'DURABLE_REQUIRED_BOOT_BLOCKED',
      detail: String(e && e.message || '') };
  }
  const family = disposeGateway.family;
  const myGen = disposeGateway.generation;
  const run = async (meta = {}) => {
    assertIsolatedArmed();
    const r = await bootstrapWithReconcile({ identityKey: family, familyId: family,
      reason: meta.reason || 'startup' });
    // 世代校验：stop/切换家庭后返回的迟到结果不得成为 lastResult、不得派发 UI 更新。
    if (!isIsolatedArmed() || currentGeneration() !== myGen) return { ...r, status: 'STOPPED' };
    lastResult = r;
    try {
      const target = globalThis.document || globalThis;
      if (target.dispatchEvent) target.dispatchEvent(new CustomEvent('v6-fragment-reconciled',
        { detail: { family, generation: myGen, result: r } }));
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
      get generation() { return currentGeneration(); },
      stop() { teardown(); },
    };
  }
  return result;
}

export default startIsolatedFragmentBootstrap;
