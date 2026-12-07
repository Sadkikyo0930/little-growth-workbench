/**
 * v6/r5/fragment-reconcile-bootstrap.mjs — RESUME-11 REVIEW 返工候选（隔离，未合并）
 *
 * 职责只有编排，不发奖、不改概率/闸门/成绩覆盖：
 *   1. 先无条件消费本机已有的真实待处理队列（reward-hook.resumeRewardQueue），
 *      不因对账 added=0、对账失败、离线重试而停掉原有安全消费；
 *   2. 再调用真实 reconcileToday()（服务端当天 pending_list），只入队服务端确认的 record_id；
 *   3. 有新入队时把队列排空（逐条 resume，带上限，避免死循环）；
 *   4. 同一家庭身份并发 single-flight；可恢复失败后允许同页再次调用/在线重试，
 *      不再出现「请求前永久置 started=true，同页无法重试」。
 *
 * 真实返回结构以 reward-hook 源码为准：
 *   reconcileToday -> {status:'OK'|'OFFLINE'|'LIST_FAILED'|'RETRY_LATER', added, unclaimed, weekly}
 *   resumeRewardQueue -> {status:'CLAIMED'|'ALREADY_CLAIMED'|'EXPIRED_OR_INVALID'|'EMPTY'
 *                          |'OFFLINE_OR_BUSY'|'RETRY_LATER'|'NOT_CONFIRMED', recordId?}
 * 服务端是否内部消费/是否可领取，一律由真实 claim 响应决定；本模块不推断。
 */
import { reconcileToday, resumeRewardQueue } from './reward-hook.mjs';
import { R5_CONFIG } from './config.mjs';

const MAX_DRAIN = 24;
const running = new Map();      // identityKey -> Promise（仅并发去重，不永久锁）
const lastResult = new Map();   // identityKey -> 最近一次结果（只读展示/测试用）

const codeOf = (e) => String((e && (e.code || e.message)) || 'SERVER');

function identityOf(opts) {
  if (opts.identityKey !== undefined && opts.identityKey !== null) return String(opts.identityKey);
  let family = '';
  let mode = 'member';
  try { family = String(opts.familyId ?? R5_CONFIG.familyId ?? ''); } catch { /* 空 */ }
  try {
    const q = new URLSearchParams(globalThis.location && globalThis.location.search || '');
    const dev = q.get('d') || (globalThis.localStorage && globalThis.localStorage.getItem('r5_device')) || '';
    if (dev) mode = 'device:' + String(dev).slice(0, 12);
  } catch { /* 隐私模式 */ }
  return (family || 'unknown-family') + '|' + mode;
}
async function drain(resume, max, acc) {
  let n = 0;
  while (n < max) {
    let r;
    try { r = await resume(); }
    catch (e) { r = { status: 'RESUME_ERROR', error: codeOf(e) }; }
    n++;
    acc.resumeCalls++;
    acc.results.push(r && r.status || 'UNKNOWN');
    if (r && r.recordId) acc.recordIds.push(r.recordId);
    const s = String(r && r.status || '');
    if (s === 'CLAIMED' || s === 'ALREADY_CLAIMED') { acc.settled++; continue; }
    if (s === 'EXPIRED_OR_INVALID') { acc.rejected++; continue; }
    if (s === 'NOT_CONFIRMED') { acc.unconfirmed++; acc.retryable = true; return acc; }
    if (s === 'RETRY_LATER' || s === 'OFFLINE_OR_BUSY' || s === 'RESUME_ERROR') {
      acc.retryable = true;
      acc.error = r && r.error || null;
      return acc;
    }
    return acc; // EMPTY 及其他未知状态：停止，避免空转
  }
  acc.drainCapped = true;
  return acc;
}

/**
 * 幂等启动；并发同身份只跑一次，失败后可重试（不永久锁）。
 * @param {{reconcileImpl?:Function,resumeImpl?:Function,identityKey?:string,maxDrain?:number,
 *          today?:string|number,EnableRetryHooks?:boolean}} opts
 */
export function bootstrapWithReconcile(opts = {}) {
  const key = identityOf(opts);
  if (running.has(key)) {
    return running.get(key).then(r => ({ ...r, status: 'IN_FLIGHT', joined: true, identity: key }));
  }
  const task = (async () => {
    const reconcile = opts.reconcileImpl || reconcileToday;
    const resume = opts.resumeImpl || resumeRewardQueue;
    const before = { resumeCalls: 0, results: [], recordIds: [], settled: 0,
                     rejected: 0, unconfirmed: 0, retryable: false, error: null, drainCapped: false };
    await drain(resume, Math.max(1, Number(opts.maxDrain) || MAX_DRAIN), before);

    let rec;
    try { rec = await reconcile(); }
    catch (e) { rec = { status: 'RECONCILE_ERROR', error: codeOf(e) }; }

    const recStatus = String(rec && rec.status || 'UNKNOWN');
    const added = Number(rec && rec.added) || 0;
    const unclaimed = Number(rec && rec.unclaimed) || 0;
    const after = { resumeCalls: 0, results: [], recordIds: [], settled: 0,
                    rejected: 0, unconfirmed: 0, retryable: false, error: null, drainCapped: false };
    if (added > 0) await drain(resume, Math.max(1, Number(opts.maxDrain) || MAX_DRAIN), after);

    // 跨日记录被服务端拒领（LEARNING_RECORD_NOT_TODAY）只计入 rejected；
    // 过去两周的历史漏领属于独立只读评估，本模块不补发、不回溯。
    const rejectedCrossDay = before.results.concat(after.results)
      .filter(x => x === 'EXPIRED_OR_INVALID').length;
    const retryable = recStatus === 'OFFLINE' || recStatus === 'LIST_FAILED' ||
      recStatus === 'RETRY_LATER' || recStatus === 'RECONCILE_ERROR' ||
      before.retryable || after.retryable;
    return {
      status: recStatus === 'OK' ? 'OK' : 'NO_RECONCILE',
      identity: key,
      reconcile: { status: recStatus, added, unclaimed,
                   weekly: rec && rec.weekly || null,
                   error: rec && rec.error || null, raw: rec && rec.status || null },
      before, after,
      settled: before.settled + after.settled,
      rejected: before.rejected + after.rejected,
      rejectedCrossDay,
      retryable,
      historyScope: 'TODAY_ONLY_READONLY_HISTORY',
    };
  })().then(r => { lastResult.set(key, r); return r; })
    .finally(() => { running.delete(key); });
  running.set(key, task);
  return task;
}

/** 可恢复失败后的在线/回前台重试接线；默认不注册，由隔离入口显式调用。 */
export function attachRetryHooks(run, target = globalThis) {
  const off = [];
  if (!target || typeof target.addEventListener !== 'function') return () => {};
  const online = () => Promise.resolve(run({ reason: 'online' })).catch(() => {});
  const visible = () => {
    if (target.document && target.document.hidden) return;
    return Promise.resolve(run({ reason: 'visible' })).catch(() => {});
  };
  target.addEventListener('online', online);
  off.push(() => target.removeEventListener && target.removeEventListener('online', online));
  if (target.document && typeof target.document.addEventListener === 'function') {
    target.document.addEventListener('visibilitychange', visible);
    off.push(() => target.document.removeEventListener &&
      target.document.removeEventListener('visibilitychange', visible));
  }
  return () => off.forEach(f => f());
}

/** 仅供隔离测试重置内存去重状态。 */
export function __resetForTest() { running.clear(); lastResult.clear(); }
export function __lastResult(identityKey) { return lastResult.get(String(identityKey)) || null; }
export default bootstrapWithReconcile;
