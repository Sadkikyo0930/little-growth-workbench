/**
 * REVIEW-G 碎片隔离验收（候选，未合并 main）— hydrate 失败阻断 / 持久重试 / seq 乱序拒绝。
 * 真 HTTP 回环 + 真实模块；无真实浏览器，截图/视频/真机=null，不把 DOM 桩称整页 E2E。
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
const FAM = 'iso-dev-a';
const DEV = 'r5dev_iso_dev_a_001';
const baseHeaders = (dev) => ({ 'content-type': 'application/json', 'x-r5-device': dev });
const post = (base, p, dev, body) => fetch(base + '/isolated-r5/' + p, {
  method: 'POST', headers: baseHeaders(dev), body: JSON.stringify(body), redirect: 'error' });

const f = fixtureMod.createFixture({ www: path.join(ROOT, '.isolated-build', 'www'), delayMs: 5 });
const port = await f.listen();
const base = `http://127.0.0.1:${port}`;

try {
  await T('G-frag-1 seq 单调确认屏障：乱序写入被服务端 409 拒绝', async () => {
    const p = (seq, key, val) => post(base, 'storage/set', DEV, { family_id: FAM, op: 'set', key, value: val, seq });
    const r1 = await p(1, 'iso:' + FAM + ':k', 'v1');
    assert.equal(r1.status, 200);
    assert.equal((await r1.json()).confirmedSeq, 1);
    const r2 = await p(2, 'iso:' + FAM + ':k', 'v2');
    assert.equal(r2.status, 200);
    assert.equal((await r2.json()).confirmedSeq, 2);
    const stale = await p(1, 'iso:' + FAM + ':k', 'stale');
    assert.equal(stale.status, 409, '乱序 seq 被拒');
    const j = await stale.json();
    assert.equal(j.error, 'STALE_SEQ_REJECTED');
    const g = await (await post(base, 'storage/get', DEV, { family_id: FAM })).json();
    assert.equal(g.storage['iso:' + FAM + ':k'], 'v2', '迟到写入未覆盖新值');
    assert.ok(f.hits.outOfOrderRejected >= 1, '乱序拒绝计数');
  });

  await T('G-frag-2 hydrate 失败阻断启动，不静默带病运行', async () => {
    const target = { __v6IsoHydrateError: { [FAM]: 'CORRUPTED_SNAPSHOT' }, localStorage: {} };
    assert.throws(() => persistMod.installPersistentScopedStorage(target, FAM),
      /HYDRATE_FAILED_BOOT_BLOCKED/, 'hydrate 失败抛错阻断');
  });

  await T('G-frag-3 持久写失败重试 + 永久失败可断言，不吞错', async () => {
    const target = { __v6IsoHydrate: {}, __v6IsolationGuard: {
      isArmed: () => true, allowedBase: () => base },
      location: { search: '?d=' + DEV },
      fetch: async (url, init) => {
        const body = JSON.parse(init.body);
        // 自包含 mock：第二个 key（ok-key）永久失败，其余成功。
        // REVIEW-H: 成功响应必须携带真实确认体（confirmedSeq/status），否则按响应丢失重试。
        await new Promise(r => setTimeout(r, 2));
        if (String(body.key).includes('ok-key')) return { ok: false, status: 500 };
        return { ok: true, status: 200, json: async () => ({ status: 'OK', confirmedSeq: body.seq }) };
      } };
    const inst = persistMod.installPersistentScopedStorage(target, FAM);
    inst.storage.setItem('retry-key', 'a');
    inst.storage.setItem('ok-key', 'b');
    await new Promise(r => setTimeout(r, 800));
    const results = target.__v6IsoWriteResults;
    assert.ok(results.some(r => String(r.key).includes('retry-key') && r.ok === true), 'retry-key 成功');
    assert.ok(results.some(r => String(r.key).includes('ok-key') && r.permanent === true && r.ok === false), '失败键重试耗尽永久失败可断言');
    assert.equal(inst.storage.getItem('ok-key'), 'b', '写失败内存值仍保留（fail-safe）');
  });
} finally {
  if (f.server && f.server.closeAllConnections) f.server.closeAllConnections();
  await f.close();
}
console.log('TOTAL PASS', pass);
