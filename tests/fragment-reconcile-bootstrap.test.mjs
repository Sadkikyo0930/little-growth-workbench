/**
 * RESUME-11 REVIEW 返工：fragment-reconcile-bootstrap 编排层隔离测试
 * 验证：已有队列先消费、single-flight、可恢复重试、家庭身份隔离、跨日只读、无本地发奖。
 */
import { strict as assert } from 'node:assert';
import { bootstrapWithReconcile, attachRetryHooks, __resetForTest, __lastResult } from '../v6/r5/fragment-reconcile-bootstrap.mjs';

let pass = 0;
const T = async (name, fn) => { await fn(); pass++; console.log('PASS', name); };
const rec = (added = 0) => ({ status: 'OK', added, unclaimed: added, weekly: null });

await T('existing queue is drained even when reconcile returns added=0', async () => {
  __resetForTest();
  const calls = [];
  const r = await bootstrapWithReconcile({
    identityKey: 'fam-a',
    reconcileImpl: async () => rec(0),
    resumeImpl: async () => { calls.push(1); return calls.length === 1 ? { status: 'CLAIMED', recordId: 'r1' } : { status: 'EMPTY' }; },
  });
  assert.equal(r.before.settled, 1);
  assert.equal(r.before.resumeCalls, 2);
  assert.equal(r.reconcile.added, 0);
});

await T('existing queue still consumed when reconcile fails', async () => {
  __resetForTest();
  let settled = 0;
  const r = await bootstrapWithReconcile({
    identityKey: 'fam-a',
    reconcileImpl: async () => { const e = new Error('down'); e.code = 'NETWORK'; throw e; },
    resumeImpl: async () => ({ status: settled++ === 0 ? 'ALREADY_CLAIMED' : 'EMPTY' }),
  });
  assert.equal(r.status, 'NO_RECONCILE');
  assert.equal(r.reconcile.status, 'RECONCILE_ERROR');
  assert.equal(r.before.settled, 1);
  assert.equal(r.retryable, true);
});

await T('multiple newly enqueued records are drained, not just first', async () => {
  __resetForTest();
  let n = 0;
  let reconciled = false;
  const r = await bootstrapWithReconcile({
    identityKey: 'fam-a',
    reconcileImpl: async () => { reconciled = true; return rec(3); },
    resumeImpl: async () => (!reconciled ? { status: 'EMPTY' } : (++n <= 3 ? { status: 'CLAIMED', recordId: 'r' + n } : { status: 'EMPTY' })),
  });
  assert.equal(r.after.settled, 3);
  assert.deepEqual(r.after.recordIds, ['r1', 'r2', 'r3']);
  assert.equal(r.after.resumeCalls, 4);
});

await T('single-flight per identity: concurrent call joins, reconcile runs once', async () => {
  __resetForTest();
  let calls = 0;
  let release;
  const gate = new Promise(r => { release = r; });
  const opts = { identityKey: 'fam-flight', reconcileImpl: async () => { calls++; await gate; return rec(0); },
                 resumeImpl: async () => ({ status: 'EMPTY' }) };
  const a = bootstrapWithReconcile(opts);
  const b = bootstrapWithReconcile(opts);
  setTimeout(release, 10);
  const [ra, rb] = await Promise.all([a, b]);
  assert.equal(rb.status, 'IN_FLIGHT');
  assert.equal(rb.joined, true);
  assert.equal(ra.status, 'OK');
  assert.equal(calls, 1);
});

await T('retryable failure does not permanently lock the page', async () => {
  __resetForTest();
  let attempt = 0;
  const opts = { identityKey: 'fam-retry',
    reconcileImpl: async () => (++attempt === 1 ? { status: 'LIST_FAILED' } : rec(1)),
    resumeImpl: async () => ({ status: 'EMPTY' }) };
  const first = await bootstrapWithReconcile(opts);
  assert.equal(first.retryable, true);
  const second = await bootstrapWithReconcile(opts);
  assert.equal(second.status, 'OK');
  assert.equal(second.reconcile.added, 1);
});

await T('identity isolation: different family keys run independently', async () => {
  __resetForTest();
  const seen = [];
  const mk = key => ({ identityKey: key, reconcileImpl: async () => { seen.push(key); return rec(0); },
                       resumeImpl: async () => ({ status: 'EMPTY' }) });
  await bootstrapWithReconcile(mk('fam-a'));
  await bootstrapWithReconcile(mk('fam-b'));
  assert.deepEqual(seen, ['fam-a', 'fam-b']);
  assert.ok(__lastResult('fam-a') && __lastResult('fam-b'));
});

await T('offline/RETRY_LATER keeps queue and marks retryable', async () => {
  __resetForTest();
  const r = await bootstrapWithReconcile({
    identityKey: 'fam-off',
    reconcileImpl: async () => ({ status: 'OFFLINE' }),
    resumeImpl: async () => ({ status: 'RETRY_LATER', error: 'NETWORK' }),
  });
  assert.equal(r.before.retryable, true);
  assert.equal(r.retryable, true);
  assert.equal(r.reconcile.status, 'OFFLINE');
});

await T('cross-day rejection counted only, no local history compensation', async () => {
  __resetForTest();
  let n = 0;
  const r = await bootstrapWithReconcile({
    identityKey: 'fam-day',
    reconcileImpl: async () => rec(0),
    resumeImpl: async () => (++n === 1 ? { status: 'EXPIRED_OR_INVALID', raw: 'LEARNING_RECORD_NOT_TODAY' } : { status: 'EMPTY' }),
  });
  assert.equal(r.rejected, 1);
  assert.equal(r.historyScope, 'TODAY_ONLY_READONLY_HISTORY');
  assert.equal(r.settled, 0);
});

await T('resume error is recoverable and stops drain loop', async () => {
  __resetForTest();
  let n = 0;
  const r = await bootstrapWithReconcile({
    identityKey: 'fam-err',
    reconcileImpl: async () => rec(0),
    resumeImpl: async () => ({ status: ++n === 1 ? 'RESUME_ERROR' : 'CLAIMED' }),
  });
  assert.equal(r.before.resumeCalls, 1);
  assert.equal(r.before.retryable, true);
});

await T('drain is bounded (no dead loop)', async () => {
  __resetForTest();
  const r = await bootstrapWithReconcile({
    identityKey: 'fam-cap', maxDrain: 3,
    reconcileImpl: async () => rec(0),
    resumeImpl: async () => ({ status: 'CLAIMED' }),
  });
  assert.equal(r.before.resumeCalls, 3);
  assert.equal(r.before.drainCapped, true);
});

await T('retry hooks register online/visibility and are removable', async () => {
  const listeners = {};
  const doc = { hidden: false, addEventListener: (k, f) => { listeners['doc:' + k] = f; },
                removeEventListener: k => { delete listeners['doc:' + k]; } };
  const target = { document: doc, addEventListener: (k, f) => { listeners[k] = f; },
                   removeEventListener: k => { delete listeners[k]; } };
  const dispose = attachRetryHooks(() => Promise.resolve({ status: 'OK' }), target);
  assert.ok(listeners.online && listeners['doc:visibilitychange']);
  dispose();
  assert.equal(listeners.online, undefined);
});

await T('module grants no fragments and changes no rules', async () => {
  const fs = await import('node:fs');
  const code = fs.readFileSync(new URL('../v6/r5/fragment-reconcile-bootstrap.mjs', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/frag_common\s*\+\s*1/.test(code));
  assert.ok(!/drop_percent\s*=/.test(code));
  assert.ok(!/daily_cap\s*=/.test(code));
  assert.ok(code.includes('reconcileToday') && code.includes('resumeRewardQueue'));
});

console.log('ALL ' + pass + ' RECONCILE-BOOTSTRAP REWORK CHECKS PASSED');
