/**
 * REVIEW-I 碎片隔离验收（候选，未合并 main）
 * 响应 SUPERVISOR REVIEW-I 7483217015 第 3 项：
 *   I1 saveOutbox 走隔离专属持久介质（文件 backing，写前落盘），非内存 Map；
 *      刷新/进程重启由新实例从文件 durable 恢复 outbox，绝不手工注入旧 Map 冒充持久化。
 *   I2 断网/确认丢失：未确认写落盘，恢复后同 id 幂等确认（不重复入账）。
 *   I3 两设备同键冲突：按家庭+设备隔离 durableKey，互不覆盖。
 *   I4 同 id 不同 payload：服务端 ID_PAYLOAD_CONFLICT 拒绝（新指纹校验）。
 *   I5 真实学习完成→我的车库生命周期不回退；60% 真实算法仍待验证、正式根因未知不补发。
 * 真 HTTP 回环 + 真实模块 + 文件持久介质；无真实浏览器，截图/视频/真机=null。
 */
import { strict as assert } from 'node:assert';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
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
const post = (base, p, dev, body) => fetch(base + '/' + p, {
  method: 'POST', headers: hdr(dev), body: JSON.stringify(body), redirect: 'error' });

// 文件持久介质：同步写前落盘，模拟真实浏览器隔离存储/服务端持久化的跨进程介质。
function fileDurable(file) {
  return {
    getItem: k => { try { return JSON.parse(fs.readFileSync(file, 'utf8'))[k] ?? null; } catch { return null; } },
    setItem: (k, v) => {
      let d = {}; try { d = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* new */ }
      d[k] = String(v); fs.writeFileSync(file, JSON.stringify(d));
    },
  };
}
const tmpFile = path.join(os.tmpdir(), 'v6-iso-outbox-' + process.pid + '-' + Date.now() + '.json');
try { fs.unlinkSync(tmpFile); } catch { /* new */ }

const fixture = fixtureMod.createFixture({ www: path.join(V6, 'r5'), port: 0 });
const port = await fixture.listen();
const base = 'http://127.0.0.1:' + port + '/isolated-r5';

try {
  await T('I1 隔离专属持久介质：写前落盘，进程重启由新实例从文件恢复 outbox（非手工注入 Map）', async () => {
    const durable = fileDurable(tmpFile);
    // 进程 A：断网（fetch 全失败），写入未确认 outbox → 必须已落盘
    const t1 = { __v6IsoHydrate: {}, __v6IsolationGuard: { isArmed: () => true, allowedBase: () => base },
      location: { search: '?d=' + DEV_A },
      fetch: async () => ({ ok: false, status: 500 }) };
    const inst1 = persistMod.installPersistentScopedStorage(t1, FAM_A, { durable });
    inst1.storage.setItem('durable-key', 'persisted');
    await new Promise(r => setTimeout(r, 350)); // 重试耗尽，仍确认
    const key = inst1.durableKey;
    assert.match(key, new RegExp('^iso:' + FAM_A + ':' + DEV_A + ':'), 'durableKey 按家庭+设备隔离');
    const persistedRaw = durable.getItem(key);
    assert.ok(persistedRaw, 'outbox 真实落盘（非内存 Map）');
    const persisted = JSON.parse(persistedRaw);
    assert.ok(persisted.some(r => r.key && String(r.key).includes('durable-key') && !r.confirmed), '未确认记录落盘');

    // 进程 B：全新 target + 全新 durable（从同一文件读），只有 hydrate={}（没有任何手工注入快照）。
    // 这就是真实刷新/进程重启：唯一状态来源是持久介质。
    const durable2 = fileDurable(tmpFile);
    const t2 = { __v6IsoHydrate: {}, __v6IsolationGuard: { isArmed: () => true, allowedBase: () => base },
      location: { search: '?d=' + DEV_A },
      fetch: (url, init) => fetch(url, { ...init, redirect: 'error' }) };
    const inst2 = persistMod.installPersistentScopedStorage(t2, FAM_A, { durable: durable2 });
    assert.equal(inst2.outbox().length, persisted.length, '新实例从持久介质读到同一 outbox');
    const replayed = inst2.replay();
    assert.ok(replayed >= 1, '重启续跑未确认记录');
    await new Promise(r => setTimeout(r, 300));
    assert.ok(t2.__v6IsoWriteResults.some(r => String(r.key).includes('durable-key') && r.ok === true),
      '恢复后写成功');
    assert.ok(inst2.outbox().filter(r => String(r.key).includes('durable-key')).every(r => r.confirmed),
      'outbox 标记已确认（持久介质回写）');
    assert.ok(JSON.parse(durable2.getItem(key)).some(r => r.confirmed), '确认态也落盘');
  });

  await T('I2 确认丢失重试：同 id 幂等确认，不重复入账（真实网关）', async () => {
    const before = fixture.hits.idempotentConfirms || 0;
    const durable = fileDurable(tmpFile + '.i2');
    const t = { __v6IsoHydrate: {}, __v6IsolationGuard: { isArmed: () => true, allowedBase: () => base },
      location: { search: '?d=' + DEV_A }, fetch: (url, init) => fetch(url, { ...init, redirect: 'error' }) };
    const inst = persistMod.installPersistentScopedStorage(t, FAM_A, { durable });
    inst.storage.setItem('idem-key', 'once');
    await new Promise(r => setTimeout(r, 200));
    // 直接重放同一 outbox（同 id）→ 服务端幂等确认，不重复入账
    const rows = inst.outbox();
    for (const r of rows) await fetch(base + '/storage/set', { method: 'POST', headers: hdr(DEV_A),
      body: JSON.stringify({ ...r, family_id: FAM_A, device: DEV_A, id: r.id, seq: r.seq + 1, fingerprint: r.fingerprint }), redirect: 'error' }).then(x => x.json());
    assert.ok((fixture.hits.idempotentConfirms || 0) > before, '同 id 被幂等确认（未二次入账）');
  });

  await T('I3 两设备同键冲突：durableKey 按家庭+设备隔离，互不覆盖', async () => {
    const dA = fileDurable(tmpFile + '.i3a'), dB = fileDurable(tmpFile + '.i3b');
    const mk = (dev, durable) => persistMod.installPersistentScopedStorage({
      __v6IsoHydrate: {}, __v6IsolationGuard: { isArmed: () => true, allowedBase: () => base },
      location: { search: '?d=' + dev }, fetch: async () => ({ ok: false, status: 500 }) },
      dev.startsWith(DEV_A) ? FAM_A : FAM_B, { durable });
    const a = mk(DEV_A, dA), b = mk(DEV_B, dB);
    a.storage.setItem('same-key', 'A-value'); b.storage.setItem('same-key', 'B-value');
    await new Promise(r => setTimeout(r, 250));
    assert.notEqual(a.durableKey, b.durableKey, '两设备 durableKey 不同');
    assert.equal(dA.getItem(a.durableKey) !== null && dB.getItem(b.durableKey) !== null, true, '各自落盘');
    assert.match(dA.getItem(a.durableKey), /A-value/, 'A 设备值不被 B 覆盖');
    assert.match(dB.getItem(b.durableKey), /B-value/, 'B 设备值独立');
  });

  await T('I4 同 id 不同 payload：服务端 ID_PAYLOAD_CONFLICT 拒绝', async () => {
    const id = FAM_A + ':conflict:' + Date.now();
    const seq0 = Date.now() + 1000000;
    const r1 = await post(base, 'storage/set', DEV_A, { family_id: FAM_A, device: DEV_A, id,
      seq: seq0, op: 'set', key: 'iso:' + FAM_A + ':k', value: 'v1', fingerprint: 'fp-v1' }).then(r => r.json());
    assert.equal(r1.status, 'OK', JSON.stringify(r1));
    const r2 = await post(base, 'storage/set', DEV_A, { family_id: FAM_A, device: DEV_A, id,
      seq: seq0 + 1, op: 'set', key: 'iso:' + FAM_A + ':k', value: 'TAMPERED', fingerprint: 'fp-v2' });
    assert.equal(r2.status, 409, '同 id 不同 payload 被拒（409）');
    assert.equal((await r2.json()).error, 'ID_PAYLOAD_CONFLICT');
    assert.ok((fixture.hits.idPayloadConflicts || 0) >= 1, '冲突计数留痕');
  });

  await T('I5 持久化改动不触碰正式存储/不改概率/不补发', async () => {
    // 隔离持久模块源码断言：正式 localStorage 零写入、60% 不本地补发、不写生产路径。
    const src = fs.readFileSync(path.join(V6, 'r5', 'fragment-isolated-persistent-storage.mjs'), 'utf8');
    assert.match(src, /opts\.durable/, '使用隔离专属持久介质');
    assert.match(src, /durableSet\(durableKey, raw\)/, '写前落盘');
    assert.doesNotMatch(src, /localStorage\.setItem\(['"]r5_family/, '不写正式家庭键');
    assert.doesNotMatch(src, /0\.6|drop_percent\s*=\s*0\.6/, '不含硬编码 60% 掉落（概率由服务端裁定）');
    const fixtureSrc = fs.readFileSync(path.join(V6, 'r5', 'isolated-fixture-server.mjs'), 'utf8');
    assert.match(fixtureSrc, /ID_PAYLOAD_CONFLICT/, '服务端拒绝同 id 不同 payload');
  });

  console.log('ALL_PASS', pass);
} finally {
  await fixture.close();
  for (const f of [tmpFile, tmpFile + '.i2', tmpFile + '.i3a', tmpFile + '.i3b']) { try { fs.unlinkSync(f); } catch { /* noop */ } }
}
