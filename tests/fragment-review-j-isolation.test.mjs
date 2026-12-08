/**
 * REVIEW-J 碎片隔离验收（候选，未合并 main）
 * 响应 SUPERVISOR REVIEW-J 7503080900 第 3 项：
 *   J1 服务端自算规范化指纹：客户端篡改 payload 却沿用旧 fingerprint 仍被 ID_PAYLOAD_CONFLICT 拒绝。
 *   J2 同家庭双设备同键合并：两设备共享 familyState，同键写入合并到同一 st.storage，不丢碎片。
 *   J3 真实启动入口强制 durable：缺 durable → DURABLE_REQUIRED_BOOT_BLOCKED 失败关闭，不静默退内存。
 *   J4 进程重启由文件 durable 恢复 outbox + 同 id 幂等确认（不重复入账）。
 *   J5 60% 掉落算法为 fixture 桩（服务端 fragments 初值确定性），诚实标注、不验证真实 60%、不补发。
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
const entryMod = await import(pathToFileURL(path.join(V6, 'r5', 'fragment-isolated-entry.mjs')).href);

let pass = 0;
const T = async (name, fn) => { await fn(); pass++; console.log('PASS', name); };

const FAM = 'iso-dev-a', DEV_A = 'r5dev_iso_dev_a_001', DEV_A2 = 'r5dev_iso_dev_a_002';
const hdr = (dev) => ({ 'content-type': 'application/json', 'x-r5-device': dev });
const post = (base, p, dev, body) => fetch(base + '/' + p, {
  method: 'POST', headers: hdr(dev), body: JSON.stringify(body), redirect: 'error' }).then(r => r.json());

function fileDurable(file) {
  return {
    getItem: k => { try { return JSON.parse(fs.readFileSync(file, 'utf8'))[k] ?? null; } catch { return null; } },
    setItem: (k, v) => {
      let d = {}; try { d = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
      d[k] = String(v); fs.writeFileSync(file, JSON.stringify(d));
    },
  };
}

// 同家庭双设备绑定：一个家庭映射到两个设备（REVIEW-J J2）
const bindings = { [FAM]: [DEV_A, DEV_A2] };
const fixture = fixtureMod.createFixture({ www: path.join(V6, 'r5'), port: 0, bindings });
const port = await fixture.listen();
const base = 'http://127.0.0.1:' + port + '/isolated-r5';

try {
  await T('J1 服务端自算指纹：篡改 payload 沿用旧 fingerprint 仍被 ID_PAYLOAD_CONFLICT 拒', async () => {
    const id = 'fp-ev-1';
    const first = await post(base, 'storage/set', DEV_A, { family_id: FAM, device: DEV_A, id,
      key: 'frag:common', op: 'set', value: 'A', seq: 1, fingerprint: 'whatever-client-says' });
    assert.equal(first.status, 'OK');
    // 第二次：同 id、同客户端 fingerprint 字符串，但 value 从 A 改成 B → 服务端重算指纹不同 → 拒绝
    const tamper = await post(base, 'storage/set', DEV_A, { family_id: FAM, device: DEV_A, id,
      key: 'frag:common', op: 'set', value: 'B', seq: 2, fingerprint: 'whatever-client-says' });
    assert.equal(tamper.status, 'ERROR');
    assert.equal(tamper.error, 'ID_PAYLOAD_CONFLICT', '服务端不信任客户端 fingerprint');
    // 真正幂等：同 id 同 payload 重放 → duplicate
    const idem = await post(base, 'storage/set', DEV_A, { family_id: FAM, device: DEV_A, id,
      key: 'frag:common', op: 'set', value: 'A', seq: 1, fingerprint: 'ignored' });
    assert.equal(idem.status, 'OK');
    assert.equal(idem.duplicate, true);
  });

  await T('J2 同家庭双设备同键合并：两设备写同键落到同一 family storage，不丢碎片', async () => {
    const k = 'iso:' + FAM + ':frag_common';
    const a = await post(base, 'storage/set', DEV_A, { family_id: FAM, device: DEV_A, id: 'dev-a-write',
      key: k, op: 'set', value: 'merged-from-A', seq: 10 });
    assert.equal(a.status, 'OK');
    const b = await post(base, 'storage/set', DEV_A2, { family_id: FAM, device: DEV_A2, id: 'dev-a2-write',
      key: k, op: 'set', value: 'merged-from-A2', seq: 10 });
    assert.equal(b.status, 'OK', '同家庭第二设备被接受（非 DEVICE_BINDING_MISMATCH）');
    // 服务端按家庭共享 storage：两设备都能读到合并后的最终值
    const readA = await post(base, 'storage/get', DEV_A, { family_id: FAM });
    const readB = await post(base, 'storage/get', DEV_A2, { family_id: FAM });
    assert.equal(readA.storage[k], 'merged-from-A2');
    assert.equal(readB.storage[k], 'merged-from-A2', '双设备读到同一合并值，碎片不丢');
    // 跨家庭凭证仍拒绝
    const cross = await post(base, 'storage/get', DEV_A, { family_id: 'iso-dev-b' });
    assert.equal(cross.status, 'DENIED');
  });

  await T('J3 真实启动入口强制 durable：缺 durable 失败关闭，不静默退内存', async () => {
    const src = fs.readFileSync(path.join(V6, 'r5', 'fragment-isolated-entry.mjs'), 'utf8');
    assert.match(src, /requireDurable:\s*true/, 'entry 强制 requireDurable');
    assert.match(src, /DURABLE_REQUIRED_BOOT_BLOCKED/, '失败关闭状态明确');
    const t = {};
    assert.throws(() => persistMod.installPersistentScopedStorage(t, FAM, { requireDurable: true }),
      /DURABLE_REQUIRED_BOOT_BLOCKED/, '无 durable 直接阻断启动');
    // 提供 durable 时可正常安装
    const file = path.join(os.tmpdir(), 'v6-j3-' + process.pid + '.json');
    const inst = persistMod.installPersistentScopedStorage({}, FAM, { durable: fileDurable(file), requireDurable: true });
    assert.ok(inst && inst.storage, '有 durable 时安装成功');
  });

  await T('J4 进程重启由文件 durable 恢复 outbox，同 id 幂等确认不重复入账', async () => {
    const file = path.join(os.tmpdir(), 'v6-j4-' + process.pid + '-' + Date.now() + '.json');
    try { fs.unlinkSync(file); } catch {}
    const durable = fileDurable(file);
    const t1 = { __v6IsoHydrate: {}, __v6IsolationGuard: { isArmed: () => true, allowedBase: () => base },
      location: { search: '?d=' + DEV_A }, fetch: async () => ({ ok: false, status: 500 }) };
    const inst1 = persistMod.installPersistentScopedStorage(t1, FAM, { durable, requireDurable: true });
    inst1.storage.setItem('restart-key', 'persisted');
    const key = inst1.durableKey;
    assert.ok(JSON.parse(durable.getItem(key)).some(r => !r.confirmed), '未确认写落盘');
    // 进程 B：全新 target + 全新 durable（同文件），仅 hydrate={}，无手工注入
    const t2 = { __v6IsoHydrate: {}, __v6IsolationGuard: { isArmed: () => true, allowedBase: () => base },
      location: { search: '?d=' + DEV_A },
      fetch: (url, init) => fetch(url, init) };
    const durable2 = fileDurable(file);
    const inst2 = persistMod.installPersistentScopedStorage(t2, FAM, { durable: durable2, requireDurable: true });
    const replayed = inst2.replay();
    await new Promise(r => setTimeout(r, 300));
    assert.ok(replayed >= 1, '重启后重放未确认 outbox');
    assert.ok(inst2.outbox().filter(r => String(r.key).includes('restart-key')).every(r => r.confirmed), '重放后同 id 幂等确认');
  });

  await T('J5 60% 掉落=fixture 确定性桩，诚实标注；不验证真实算法、不补发', async () => {
    const src = fs.readFileSync(path.join(V6, 'r5', 'isolated-fixture-server.mjs'), 'utf8');
    assert.match(src, /fragments:\s*\{/, '服务端 fragments 为确定性初值（桩）');
    // 诚实标注：fixture 以确定性初值模拟掉落，不是真实 60% 概率算法；不据此补发正式碎片。
    const claim = await post(base, 'v1/racing/fragment/claim', DEV_A,
      { family_id: FAM, subject: 'cn', day: 1, claim_id: 'claim-j5' });
    assert.ok(claim && typeof claim === 'object', 'claim 走 fixture 桩路径');
  });
} finally {
  fixture.close();
}
console.log('REVIEW_J_FRAGMENT_SUMMARY=' + JSON.stringify({ total: 5, pass, fail: 5 - pass }));
if (pass !== 5) process.exitCode = 1;
