/**
 * RESUME-11 P0 候选修复隔离测试：fragment-reconcile-bootstrap.mjs
 * 纯注入桩运行，不连网络、不写生产。验证「对账补领」修复跨设备/其他落库路径漏领缺口。
 */
import { bootstrapWithReconcile, __resetForTest } from '../v6/r5/fragment-reconcile-bootstrap.mjs';
import { strict as assert } from 'node:assert';

let pass = 0;
const T = async (name, fn) => { await fn(); pass++; console.log('PASS', name); };

await T('reconcile with new unclaimed records triggers settlement', async () => {
  __resetForTest();
  const r = await bootstrapWithReconcile({
    reconcileImpl: async () => ({ status: 'OK', added: 2, unclaimed: 2 }),
    resumeImpl: async () => ({ status: 'CLAIMED', recordId: 'r1' }),
  });
  assert.equal(r.status, 'OK');
  assert.equal(r.added, 2);
  assert.equal(r.settled, 'CLAIMED');
});

await T('reconcile with zero new records does not call resume', async () => {
  __resetForTest();
  let resumeCalled = false;
  const r = await bootstrapWithReconcile({
    reconcileImpl: async () => ({ status: 'OK', added: 0, unclaimed: 0 }),
    resumeImpl: async () => { resumeCalled = true; return { status: 'EMPTY' }; },
  });
  assert.equal(r.status, 'OK');
  assert.equal(resumeCalled, false, 'resume must not run when nothing newly enqueued');
});

await T('reconcile error is fail-closed, no settlement', async () => {
  __resetForTest();
  let resumeCalled = false;
  const r = await bootstrapWithReconcile({
    reconcileImpl: async () => { const e = new Error('x'); e.code = 'NETWORK'; throw e; },
    resumeImpl: async () => { resumeCalled = true; return {}; },
  });
  assert.equal(r.status, 'RECONCILE_ERROR');
  assert.equal(r.error, 'NETWORK');
  assert.equal(resumeCalled, false);
});

await T('non-OK reconcile list status is surfaced without settlement', async () => {
  __resetForTest();
  const r = await bootstrapWithReconcile({
    reconcileImpl: async () => ({ status: 'LIST_FAILED' }),
    resumeImpl: async () => ({ status: 'SHOULD_NOT_RUN' }),
  });
  assert.equal(r.status, 'NO_RECONCILE');
  assert.equal(r.raw, 'LIST_FAILED');
});

await T('bootstrap is idempotent across repeated calls', async () => {
  __resetForTest();
  let calls = 0;
  const opts = { reconcileImpl: async () => { calls++; return { status: 'OK', added: 1 }; },
                 resumeImpl: async () => ({ status: 'CLAIMED' }) };
  const a = await bootstrapWithReconcile(opts);
  const b = await bootstrapWithReconcile(opts);
  assert.equal(a.status, 'OK');
  assert.equal(b.status, 'ALREADY_STARTED');
  assert.equal(calls, 1, 'reconcile must run at most once');
});

await T('reward rules unchanged: no local balance mutation in module', async () => {
  const src = (await import('node:fs')).readFileSync(
    new URL('../v6/r5/fragment-reconcile-bootstrap.mjs', import.meta.url), 'utf8');
  // 只看可执行代码行（去掉 /** ... */ 注释块），避免注释里的规则说明被误判为改动
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/frag_common\s*\+\s*1/.test(code), 'module must not locally grant fragments');
  assert.ok(!/drop_percent\s*=/.test(code), 'module must not touch probability');
  assert.ok(!/daily_cap\s*=/.test(code), 'module must not touch daily cap');
  assert.ok(!/pity_target\s*=/.test(code), 'module must not touch pity');
  assert.ok(code.includes('reconcileToday') && code.includes('resumeRewardQueue'),
            'module must only orchestrate existing reconcile + resume');
});

console.log('ALL ' + pass + ' RECONCILE-BOOTSTRAP CHECKS PASSED');
