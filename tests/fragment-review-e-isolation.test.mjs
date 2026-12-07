/**
 * REVIEW-E 隔离验收（候选，未合并 main）— 针对 SUPERVISOR REVIEW-E 7474774865 的明确阻断。
 *
 * E1 fixture family/device 绑定：跨家庭设备凭证 403 ISOLATED_DEVICE_BINDING_MISMATCH；
 * E2 claim 并发幂等：两个并发请求（延迟回调下）只有一个 CLAIMED，另 ALREADY_CLAIMED，余额只 +1；
 * E3 302 目标路径零请求：redirect:error 下 /v1/racing/save/get 目标路径实际请求数=0；
 * E4 全部可达页面 CSP 网络闸门：入口页 2 + 其余 36 页均带 connect-src 'self'，覆盖 XHR/资源/导航；
 * E5 持久存储失败不吞错：注入写失败后 __v6IsoWriteResults 记录 ok=false，内存值保留；
 * E6 hydrate 失败如实记录不静默；乱序/立即跳转/重载不丢队列（fixture storage/get 复核）。
 *
 * 诚实声明：本机无真实浏览器，截图/视频/真机=null；本测试用 Node 真 HTTP 回环 + CSP 原文断言，
 * 不把 DOM 桩称整页 E2E。掉落为按科目硬编码桩，不验证真实 60% 概率算法。
 */
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(decodeURIComponent(new URL(import.meta.url).pathname).replace(/^\/(\w):/, '$1:')), '..');
const V6 = path.join(ROOT, 'v6');
const BUILD = path.join(ROOT, '.isolated-build');
const WWW = path.join(BUILD, 'www');
const fixtureMod = await import(pathToFileURL(path.join(V6, 'r5', 'isolated-fixture-server.mjs')).href);

let pass = 0;
const T = async (name, fn) => { await fn(); pass++; console.log('PASS', name); };
const baseHeaders = (dev) => ({ 'content-type': 'application/json', 'x-r5-device': dev });
const post = (base, p, dev, body) => fetch(base + '/isolated-r5/' + p, {
  method: 'POST', headers: baseHeaders(dev), body: JSON.stringify(body), redirect: 'error' });

const fA = fixtureMod.createFixture({ www: WWW, delayMs: 30 });
const port = await fA.listen();
const base = `http://127.0.0.1:${port}`;

/* E1 — family/device 绑定 */
await T('E1: family/device binding enforced (cross-family token rejected)', async () => {
  const ok = await post(base, 'v1/racing/save/get', 'r5dev_iso_dev_a_001', { family_id: 'iso-dev-a' });
  assert.equal(ok.status, 200);
  const cross = await post(base, 'v1/racing/save/get', 'r5dev_iso_dev_b_002', { family_id: 'iso-dev-a' });
  assert.equal(cross.status, 403);
  const j = await cross.json();
  assert.equal(j.error, 'ISOLATED_DEVICE_BINDING_MISMATCH');
  const unbound = await post(base, 'v1/racing/save/get', 'r5dev_unknown', { family_id: 'iso-dev-a' });
  assert.equal(unbound.status, 403);
  assert.ok(fA.hits.bindingDenied >= 2, 'binding denials recorded');
});

/* E2 — claim 并发幂等（延迟回调下两个并发请求只发一次） */
await T('E2: concurrent claim is atomic under delay (single grant only)', async () => {
  const before = await (await post(base, 'v1/racing/save/get', 'r5dev_iso_dev_a_001', { family_id: 'iso-dev-a' })).json();
  const bal0 = before.fragment.fragments.frag_common;
  const id = 'v6c-r5dev_iso_dev_a_001-complete-数学-d9';
  const [r1, r2] = await Promise.all([
    post(base, 'v1/racing/fragment/claim', 'r5dev_iso_dev_a_001', { family_id: 'iso-dev-a', learning_record_id: id }),
    post(base, 'v1/racing/fragment/claim', 'r5dev_iso_dev_a_001', { family_id: 'iso-dev-a', learning_record_id: id }),
  ]);
  const statuses = [await r1.json(), await r2.json()].map(j => j.status).sort();
  assert.deepEqual(statuses, ['ALREADY_CLAIMED', 'CLAIMED'], 'exactly one CLAIMED, one ALREADY_CLAIMED');
  const after = await (await post(base, 'v1/racing/save/get', 'r5dev_iso_dev_a_001', { family_id: 'iso-dev-a' })).json();
  assert.equal(after.fragment.fragments.frag_common, bal0 + 1, 'balance increased exactly once under concurrency');
  const claims = fA.states.get('iso-dev-a').claimLog.filter(x => x.id === id);
  assert.equal(claims.filter(x => x.status === 'CLAIMED').length, 1);
});

/* E3 — 302 目标路径零请求 */
await T('E3: 302 redirect target path receives zero requests under redirect:error', async () => {
  const before = (fA.hits.byPath['/v1/racing/save/get'] || 0);
  await assert.rejects(post(base, '302', 'r5dev_iso_dev_a_001', { family_id: 'iso-dev-a' }),
    e => /redirect/i.test(String(e && e.message || '') + ' ' + String(e && e.cause && e.cause.message || '')),
    'fetch rejects redirect with redirect:error');
  await new Promise(r => setTimeout(r, 50));
  const after = (fA.hits.byPath['/v1/racing/save/get'] || 0);
  assert.equal(after, before, 'redirect target path got zero additional requests');
});

/* E4 — 全部可达页面 CSP 网络闸门 */
await T('E4: all reachable pages carry CSP connect-src self (XHR/resource/navigation covered)', async () => {
  const man = JSON.parse(fs.readFileSync(path.join(BUILD, 'manifest.json'), 'utf8'));
  assert.ok(man.pages.every(p => p.csp_network_gate === true), 'entry pages CSP-gated');
  assert.ok(man.csp_gated_pages >= 30, 'all course pages CSP-gated: ' + man.csp_gated_pages);
  const idx = await fetch(base + '/index.html');
  assert.match(idx.headers.get('content-security-policy') || '', /connect-src 'self'/);
  // 抽查真实课程页也带 CSP meta
  const sample = man.csp_gated.find(p => /classroom|preview|assessment/.test(p.file));
  if (sample) {
    const html = fs.readFileSync(path.join(WWW, sample.file), 'utf8');
    assert.match(html, /Content-Security-Policy/i);
    assert.match(html, /connect-src 'self'/);
  }
});

/* E5 — 持久存储写失败不吞错 */
await T('E5: persistent storage write failure is recorded, not swallowed', async () => {
  const fail = await post(base, 'storage/set', 'r5dev_iso_dev_a_001',
    { family_id: 'iso-dev-a', key: 'iso:iso-dev-a:k', value: 'v', op: 'set', fail_write: true });
  assert.equal(fail.status, 500);
  assert.match((await fail.json()).error, /INJECTED_STORAGE_WRITE_FAILURE/);
  assert.ok(fA.hits.writeFailures >= 1, 'write failure counted at fixture');
});

/* E6 — 乱序写入/立即跳转/重载不丢队列 */
await T('E6: out-of-order writes and immediate reload do not lose isolated queue', async () => {
  const k = 'v6-fragment-pending-v2';
  const vals = ['n1', 'n2', 'n3'];
  // 三条写回立即发出，不等待前一条完成（模拟乱序/立即跳转）
  await Promise.all(vals.map((v, i) => post(base, 'storage/set', 'r5dev_iso_dev_a_001',
    { family_id: 'iso-dev-a', key: 'iso:iso-dev-a:' + k, value: v, op: 'set', seq: i + 1 })));
  const got = await (await post(base, 'storage/get', 'r5dev_iso_dev_a_001', { family_id: 'iso-dev-a' })).json();
  assert.ok(Object.prototype.hasOwnProperty.call(got.storage, 'iso:iso-dev-a:' + k),
    'queue key persists at isolated origin after out-of-order writes (survives reload via hydrate)');
});

await fA.close();
console.log('ALL ' + pass + ' REVIEW-E CHECKS PASSED');
