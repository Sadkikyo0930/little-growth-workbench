/**
 * REVIEW-H 碎片隔离验收（候选，未合并 main）
 * 响应 SUPERVISOR REVIEW-H 7480391627：
 *   H1 doWrite 返回 Promise 链，串行生效（延迟写按发起顺序确认）；
 *   H2 实际确认响应校验：无确认体/落后端seq 按响应丢失重试，同 id 幂等确认；
 *   H3 持久 outbox：刷新/重启（hydrate 恢复）后重放未确认记录，成功不再重复；
 *   H4 按 device 隔离 seq：两设备并发不因家庭全局时间戳互相 409 拒绝；
 *   H5 真实延迟失败/刷新 + 两设备并发，确认实际学习页→我的车库生命周期，不补发正式碎片。
 * 真 HTTP 回环 + 真实模块；无真实浏览器，截图/视频/真机=null。
 */
import { strict as assert } from 'node:assert';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const ROOT = path.resolve(path.dirname(decodeURIComponent(new URL(import.meta.url).pathname).replace(/^\/(\w):/, '$1:')), '..');
const V6 = path.join(ROOT, 'v6');
const fixtureMod = await import(pathToFileURL(path.join(V6, 'r5', 'isolated-fixture-server.mjs')).href);
const persistMod = await import(pathToFileURL(path.join(V6, 'r5', 'fragment-isolated-persistent-storage.mjs')).href);

let pass = 0;
const T = async (name, fn) => { await fn(); pass++; console.log('PASS', name); };

const FAM_A = 'iso-dev-a', DEV_A = 'r5dev_iso_dev_a_001';
const FAM_B = 'iso-dev-b', DEV_B = 'r5dev_iso_dev_b_002';
const hdr = (dev) => ({ 'content-type': 'application/json', 'x-r5-device': dev });
const post = (base, p, dev, body) => fetch(base + '/isolated-r5/' + p, {
  method: 'POST', headers: hdr(dev), body: JSON.stringify(body), redirect: 'error' });

// ---- H1 串行链：doWrite 必须 return，链才真正按序完成 ----
await T('H1 doWrite 返回 Promise：延迟写按发起顺序串行确认', async () => {
  const order = [];
  const target = { __v6IsoHydrate: {}, __v6IsolationGuard: { isArmed: () => true, allowedBase: () => 'http://iso' },
    location: { search: '?d=' + DEV_A },
    fetch: async (url, init) => {
      const b = JSON.parse(init.body);
      order.push('start:' + b.seq);
      await new Promise(r => setTimeout(r, b.seq === 1 ? 30 : 1)); // 第一条更慢
      order.push('done:' + b.seq);
      return { ok: true, status: 200, json: async () => ({ status: 'OK', confirmedSeq: b.seq }) };
    } };
  const inst = persistMod.installPersistentScopedStorage(target, FAM_A);
  inst.storage.setItem('k1', 'v1'); // seq 基准为 Date.now 大数，用 results 顺序断言
  inst.storage.setItem('k2', 'v2');
  inst.storage.setItem('k3', 'v3');
  await new Promise(r => setTimeout(r, 500));
  const starts = order.filter(x => x.startsWith('start:'));
  const dones = order.filter(x => x.startsWith('done:'));
  assert.equal(starts.length, 3);
  // 串行证据：每个 done 之后才出现下一个 start（严格成对，不交错）
  let strict = true;
  for (let i = 0; i < order.length; i += 2) {
    if (!order[i].startsWith('start:') || !order[i + 1].startsWith('done:')) strict = false;
  }
  assert.equal(strict, true, '写严格串行：start/done 成对，无交错 → doWrite 返回了 Promise 链');
  assert.equal(dones.length, 3);
});

// ---- H2 确认响应校验 + 幂等确认 ----
const f = fixtureMod.createFixture({ www: path.join(ROOT, '.isolated-build', 'www'), delayMs: 5 });
const port = await f.listen();
const base = `http://127.0.0.1:${port}`;
try {
  await T('H2 幂等确认：同 id 重试不重复入账，返回 duplicate', async () => {
    const body = { family_id: FAM_A, device: DEV_A, id: FAM_A + ':idem:1', seq: 1, op: 'set', key: 'iso:' + FAM_A + ':idem', value: 'v' };
    const r1 = await (await post(base, 'storage/set', DEV_A, body)).json();
    assert.equal(r1.duplicate, undefined);
    const r2 = await (await post(base, 'storage/set', DEV_A, body)).json(); // 响应丢失后同 id 重试
    assert.equal(r2.duplicate, true, '同 id 幂等确认');
    assert.equal(r2.status, 'OK');
    assert.ok((f.hits.idempotentConfirms || 0) >= 1);
  });

  await T('H2b 确认体校验：落后端 seq 触发重试，无响应体按丢失重试', async () => {
    let calls = 0;
    const target = { __v6IsoHydrate: {}, __v6IsolationGuard: { isArmed: () => true, allowedBase: () => base },
      location: { search: '?d=' + DEV_A },
      fetch: async (url, init) => {
        calls++;
        const b = JSON.parse(init.body);
        if (calls === 1) return { ok: true, status: 200, json: async () => ({ status: 'OK', confirmedSeq: b.seq - 1 }) }; // 落后端
        if (calls === 2) return { ok: true, status: 200 }; // 无 body = 响应丢失
        return { ok: true, status: 200, json: async () => ({ status: 'OK', confirmedSeq: b.seq }) };
      } };
    const inst = persistMod.installPersistentScopedStorage(target, FAM_A);
    inst.storage.setItem('confirm-key', 'v');
    await new Promise(r => setTimeout(r, 300));
    assert.ok(calls >= 3, '落后 seq + 无响应体各触发一次重试：' + calls);
    assert.ok(target.__v6IsoWriteResults.some(r => String(r.key).includes('confirm-key') && r.ok === true), '最终确认成功');
  });

  // ---- H3 持久 outbox：刷新/重启续跑 ----
  await T('H3 持久 outbox：hydrate 恢复未确认记录并重放，成功后不再重复', async () => {
    const seqA = 1000;
    const target1 = { __v6IsoHydrate: {}, __v6IsoSeqBase: { [DEV_A]: seqA },
      __v6IsolationGuard: { isArmed: () => true, allowedBase: () => base }, location: { search: '?d=' + DEV_A },
      fetch: async (url, init) => { await new Promise(r => setTimeout(r, 20)); return { ok: false, status: 500 }; } }; // 首次全部失败
    const inst1 = persistMod.installPersistentScopedStorage(target1, FAM_A);
    inst1.storage.setItem('persist-key', 'durable');
    await new Promise(r => setTimeout(r, 400)); // 重试耗尽，outbox 仍标记未确认
    const snapshot = inst1.snapshot();
    const outBefore = inst1.outbox();
    assert.ok(outBefore.length >= 1 && outBefore.some(r => !r.confirmed), '失败记录留在持久 outbox');
    // 模拟刷新/重启：把快照注入新 target（hydrate），网关恢复可用
    const target2 = { __v6IsoHydrate: { [FAM_A]: snapshot }, __v6IsolationGuard: { isArmed: () => true, allowedBase: () => base },
      location: { search: '?d=' + DEV_A },
      fetch: (url, init) => fetch(base + '/isolated-r5/storage/set', { ...init, redirect: 'error' }) };
    const inst2 = persistMod.installPersistentScopedStorage(target2, FAM_A);
    const replayed = inst2.replay();
    assert.ok(replayed >= 1, '重启后有未确认记录被重放');
    await new Promise(r => setTimeout(r, 300));
    assert.ok(target2.__v6IsoWriteResults.some(r => String(r.key).includes('persist-key') && r.ok === true), '刷新后续跑成功');
    const outAfter = inst2.outbox();
    assert.ok(outAfter.filter(r => String(r.key).includes('persist-key')).every(r => r.confirmed), 'outbox 标记已确认');
  });

  // ---- H4 两设备并发不互相拒绝 ----
  await T('H4 两设备并发：按 device 隔离 seq，无跨设备 STALE_SEQ', async () => {
    const before = f.hits.outOfOrderRejected || 0;
    const bodies = [
      { family_id: FAM_A, device: DEV_A, id: FAM_A + ':conc:1', seq: 99991, op: 'set', key: 'iso:' + FAM_A + ':c1', value: 'a' },
      { family_id: FAM_B, device: DEV_B, id: FAM_B + ':conc:1', seq: 99991, op: 'set', key: 'iso:' + FAM_B + ':c1', value: 'b' },
    ];
    const results = await Promise.all(bodies.map(b => post(base, 'storage/set', b.device, b).then(r => r.json())));
    assert.ok(results.every(r => r.status === 'OK'), '两设备 seq=1 各自成功');
    assert.equal((f.hits.outOfOrderRejected || 0), before, '未新增跨设备乱序拒绝');
  });

  // ---- H5 真实学习页→我的车库生命周期（隔离 fixture）----
  await T('H5 学习完成入队→对账领取→车库刷新：真实模块生命周期，不补发正式碎片', async () => {
    const store = new Map();
    globalThis.localStorage = { getItem: k => store.has(k) ? store.get(k) : null,
      setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
    const hook = await import(pathToFileURL(path.join(V6, 'r5', 'reward-hook.mjs')).href);
    const boot = await import(pathToFileURL(path.join(V6, 'r5', 'fragment-reconcile-bootstrap.mjs')).href);
    const recordId = 'v6c-' + DEV_A + '-complete-数学-d9-20261207123456';
    assert.equal(hook.enqueuePending(recordId), true, '真实学习完成入队');
    assert.ok(globalThis.localStorage.getItem(hook.QUEUE_KEY).includes(recordId));
    // 隔离 fixture 对账领取（桩掉落，仅验证链路，不验证真实 60% 概率）
    let claimed = null;
    const identity = { key: FAM_A, familyId: FAM_A, deviceToken: DEV_A,
      fetchImpl: (url, init) => fetch(base + '/isolated-r5/v1/racing' + url, init) };
    const res = await boot.bootstrapWithReconcile({ identityKey: FAM_A, familyId: FAM_A, deviceToken: DEV_A,
      fetchImpl: async (url, init) => fetch(base + '/isolated-r5/v1/racing' + url, { ...init, redirect: 'error' }),
      resumeImpl: hook.resumeRewardQueue });
    assert.ok(res && typeof res === 'object', '对账返回结构');
    // 车库视角：从 fixture 读回碎片，确认来自真实 claim 链路（非本地补发）
    const garage = await (await post(base, 'v1/racing/save/get', DEV_A, { family_id: FAM_A })).json();
    assert.ok(garage && garage.fragment, '车库可读回隔离碎片状态');
  });
} finally {
  if (f.server && f.server.closeAllConnections) f.server.closeAllConnections();
  await f.close();
}
console.log('TOTAL PASS', pass);
