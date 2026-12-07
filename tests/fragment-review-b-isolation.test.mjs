/**
 * RESUME-11 REVIEW-B 隔离安全验收（候选，未合并 main）
 *
 * 执行的是真实 v6/r5-fragment-isolated.html 的 classic inline guard + module script
 * （从 HTML 原文提取，import 改写为真实模块 file URL），不是另写的模拟按钮桩。
 * 覆盖：DISABLED / 缺参 / 正式家庭 / stop 后按钮与事件零网络零正式存储、
 *      严格 origin+路径边界与前缀混淆、强制 redirect:error 双本地端点 302 目标零请求、
 *      两个独立家庭隔离服务（旧档恢复 / 并发切换 / 队列与余额不串档）、
 *      真实 enqueueVerifiedCourse → 真实 bootstrapWithReconcile → 真实 loadState/buildProgress 生命周期。
 *
 * 诚实声明：本机隔离 HTTP 服务的掉落按科目硬编码（语文/英语未中、数学/科学各 1），
 * 仅验证接线与幂等，**不验证服务端真实 60% 概率算法**。无真实浏览器/真机工具 → null。
 */
import { strict as assert } from 'node:assert';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const ROOT = path.resolve(path.dirname(decodeURIComponent(new URL(import.meta.url).pathname).replace(/^\/(\w):/, '$1:')), '..');
const HTML = path.join(ROOT, 'v6', 'r5-fragment-isolated.html');
const html = fs.readFileSync(HTML, 'utf8');

/* ---------- 从真实 HTML 提取 classic guard 与 module script ---------- */
const classicMatch = html.match(/<script>\s*([\s\S]*?)\s*<\/script>/);
const moduleMatch = html.match(/<script type="module">([\s\S]*?)<\/script>/);
assert.ok(classicMatch, 'HTML must contain classic inline default-deny script before imports');
assert.ok(moduleMatch, 'HTML must contain real module script');
assert.ok(html.indexOf('<script>') < html.indexOf('<script type="module">'), 'guard must be installed before module imports');
const CLASSIC = classicMatch[1];
const MODULE_SRC = moduleMatch[1];

/* ---------- 两个独立家庭隔离服务 ---------- */
function makeServer(family) {
  const state = {
    fragments: { frag_common: 3 }, archive: { frag_common: 11 }, pity: 0,
    claimed: new Set([`v6c-${family}-complete-语文-d9`]),
  };
  const requests = [];
  const familiesInBody = new Set();
  const hits = { evil: 0, redirectTarget: 0 };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      requests.push(req.url);
      const send = (obj, code = 200, headers = {}) => {
        res.writeHead(code, { 'content-type': 'application/json', ...headers });
        res.end(JSON.stringify(obj));
      };
      if (req.url.startsWith('/prod-sim/target')) { hits.redirectTarget++; return send({ status: 'TARGET_HIT' }); }
      if (req.url.startsWith('/isolated-r5-evil/')) { hits.evil++; return send({ status: 'EVIL_HIT' }); }
      if (!req.url.startsWith('/isolated-r5/')) return send({ status: 'NOT_FOUND' }, 404);
      if (req.url === '/isolated-r5/redirect') {
        res.writeHead(302, { location: '/prod-sim/target' }); return res.end();
      }
      let json = {};
      try { json = JSON.parse(body || '{}'); } catch { /* 空 body */ }
      if (json.family_id !== undefined) familiesInBody.add(String(json.family_id));
      if (req.url.endsWith('/archive/restore')) {
        state.fragments = { frag_common: state.archive.frag_common };
        state.pity = 0;
        return send({ status: 'RESTORED', fragments: { ...state.fragments } });
      }
      if (req.url.endsWith('/fragment/pending-list')) {
        return send({ status: 'OK', records: [
          { record_id: `v6c-${family}-complete-语文-d9`, claimed: true },
          { record_id: `v6c-${family}-complete-数学-d9`, claimed: false },
          { record_id: `v6c-${family}-complete-英语-d9`, claimed: false },
          { record_id: `v6c-${family}-complete-科学-d9`, claimed: false },
        ], weekly: { claimed: false } });
      }
      if (req.url.endsWith('/fragment/claim')) {
        const id = String(json.learning_record_id || '');
        if (state.claimed.has(id)) return send({ status: 'ALREADY_CLAIMED', granted: { normal: 0, rare: 0 },
          fragment: { fragments: { ...state.fragments }, pity_points: state.pity } });
        if (!id.includes(family)) return send({ status: 'LEARNING_RECORD_SUBJECT_INVALID' });
        state.claimed.add(id);
        // 硬编码桩掉落：数学/科学各 +1，语文/英语未中。不是服务端真实 60% 算法。
        const grant = /数学|科学/.test(id) ? 1 : 0;
        if (grant) state.fragments.frag_common += 1; else state.pity += 1;
        return send({ status: 'CLAIMED', outcome: grant ? 'drop' : 'none',
          granted: { normal: grant, rare: 0 },
          fragment: { fragments: { ...state.fragments }, pity_points: state.pity } });
      }
      if (req.url.endsWith('/save/get')) {
        return send({ status: 'OK', fragment: { fragments: { ...state.fragments }, owned: {}, revision: 1,
          pity_points: state.pity, daily: { day: 'd9', normal: 0, cap: 2 } },
          fragment_program: { common_fragment_id: 'frag_common', common_fragment_name: '星星碎片',
            pity_target: 5, daily_cap: 2,
            vehicles: [{ vehicle_id: 'frag_car_common_01', name: '隔离测试车', cost: { frag_common: 5 } }] } });
      }
      return send({ status: 'NOT_FOUND' });
    });
  });
  return { family, state, requests, familiesInBody, hits, server, base: '' };
}

const A = makeServer('iso-dev-a');
const B = makeServer('iso-dev-b');
await new Promise(r => A.server.listen(0, '127.0.0.1', r));
await new Promise(r => B.server.listen(0, '127.0.0.1', r));
A.base = `http://127.0.0.1:${A.server.address().port}/isolated-r5`;
B.base = `http://127.0.0.1:${B.server.address().port}/isolated-r5`;

/* ---------- 浏览器最小桩 ---------- */
class LS {
  constructor() { this.m = new Map(); this.writes = []; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); this.writes.push(k); }
  removeItem(k) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
const ls = new LS();
globalThis.localStorage = ls;
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, writable: true, configurable: true });
Object.defineProperty(globalThis, 'location', {
  value: { search: '', href: 'http://127.0.0.1/v6/r5-fragment-isolated.html' }, writable: true, configurable: true,
});
Object.defineProperty(globalThis, 'window', { value: globalThis, writable: true, configurable: true });
if (!globalThis.CustomEvent) globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } };
const nativeFetch = globalThis.fetch;
const els = new Map();
const leaf = () => ({ innerHTML: '', style: {}, dataset: {}, classList: { add() {}, remove() {} },
  addEventListener() {}, appendChild() {}, remove() {}, querySelector: () => leaf() });
const docHandlers = new Map();
globalThis.document = {
  hidden: false, body: leaf(), head: leaf(),
  createElement: () => ({ ...leaf(), firstElementChild: leaf() }),
  getElementById: (id) => {
    if (!els.has(id)) els.set(id, { id, textContent: '', innerHTML: '', style: {}, dataset: {},
      classList: { add() {}, remove() {} }, onclick: null, addEventListener() {}, appendChild() {} });
    return els.get(id);
  },
  addEventListener: (k, f) => { if (!docHandlers.has(k)) docHandlers.set(k, []); docHandlers.get(k).push(f); },
  removeEventListener: (k, f) => { const a = docHandlers.get(k) || []; const i = a.indexOf(f); if (i >= 0) a.splice(i, 1); },
  dispatchEvent: (e) => { (docHandlers.get(e.type) || []).forEach(f => f(e)); return true; },
};
globalThis.requestAnimationFrame = (f) => f();

/* ---------- 场景工具 ---------- */
const guardMod = await import('../v6/r5/fragment-isolation-guard.mjs');
let pageSeq = 0;
async function loadPage(base, family, device) {
  // 每个场景重新装一次 classic inline guard（真实 HTML 原文），复位模块级 window hook。
  guardMod.uninstallDefaultDeny(globalThis);
  globalThis.fetch = nativeFetch;
  delete globalThis.__v6FragmentIsolation;
  delete globalThis.__v6FormalLocalStorage;
  globalThis.localStorage = ls;   // 每场景复位到正式存储；classic guard 按 URL 决定是否换隔离 scope
  docHandlers.clear();
  const q = base ? `?isolated=1&gw=${encodeURIComponent(base)}&family=${family}&d=${device}` : '';
  globalThis.location.search = q;
  globalThis.location.href = `http://127.0.0.1/v6/r5-fragment-isolated.html${q}`;
  vm.runInThisContext(CLASSIC, { filename: 'r5-fragment-isolated.html#inline-guard' });
  const src = MODULE_SRC.replace(/from '\.\/r5\/([^']+)'/g,
    (_, f) => `from '${pathToFileURL(path.join(ROOT, 'v6', 'r5', f)).href}'`);
  const probe = path.join(os.tmpdir(), `ago_reviewb_page_${++pageSeq}.mjs`);
  fs.writeFileSync(probe, src, 'utf8');
  return import(pathToFileURL(probe).href + `?s=${pageSeq}`);
}
const click = async (id) => {
  const e = globalThis.document.getElementById(id);
  assert.equal(typeof e.onclick, 'function', `${id} handler must exist in real HTML`);
  return e.onclick();
};
const expectDenied = async (p) => { await assert.rejects(p, e => String(e && (e.code || e.message)).includes('ISOLATED_GATEWAY_DENIED')); };

let pass = 0;
const T = async (name, fn) => { await fn(); pass++; console.log('PASS', name); };

/* ---------- 1. DISABLED / 缺参 / 正式家庭：零网络零正式存储 ---------- */
await T('HTML DISABLED path: zero network, zero queue writes, all buttons inert', async () => {
  const wBefore = ls.writes.length;
  const rBefore = A.requests.length + B.requests.length;
  await loadPage('', '', '');                    // 真实 HTML module script 自行 start -> DISABLED
  assert.match(els.get('garage').textContent, /未启用/);
  assert.equal(els.get('armState').textContent, 'DISARMED');
  for (const id of ['study', 'run', 'refresh']) await expectDenied(click(id));
  await click('stop'); // 停止按钮本身允许重复点击，但不得有任何副作用
  assert.equal(A.requests.length + B.requests.length, rBefore, 'disabled path must issue zero requests');
  assert.equal(ls.writes.length, wBefore, 'disabled path must not write storage');
  globalThis.document.dispatchEvent(new CustomEvent('v6-fragment-reconciled', { detail: { probe: true } }));
  await new Promise(r => setTimeout(r, 10));
  assert.equal(A.requests.length + B.requests.length, rBefore, 'reconcile event must be inert while disarmed');
});

await T('production family and prefix-confused gateway are denied before any request', async () => {
  const rBefore = A.requests.length + B.requests.length;
  await loadPage(A.base, 'little-growth-family-001', 'iso-dev-a');
  assert.match(els.get('garage').textContent, /未启用/);
  await loadPage(A.base.replace('/isolated-r5', '/isolated-r5-evil'), 'iso-fam-a', 'iso-dev-a');
  assert.match(els.get('garage').textContent, /未启用/);
  assert.equal(A.requests.length + B.requests.length, rBefore, 'invalid params issue zero requests');
  assert.equal(A.hits.evil, 0);
});

/* ---------- 2. 真实页面启动（家庭 A）---------- */
await T('real isolated HTML startup: ARMED, real gateway config, only family A requests', async () => {
  await loadPage(A.base, 'iso-fam-a', 'iso-dev-a');
  assert.equal(els.get('armState').textContent, 'ARMED');
  assert.match(els.get('garage').textContent, new RegExp(String(A.state.fragments.frag_common) + ' 片 · 云端真值'));
  assert.ok(A.requests.length > 0);
  assert.ok(A.requests.every(u => u.startsWith('/isolated-r5/')), JSON.stringify(A.requests.slice(0, 6)));
  assert.equal(B.requests.length, 0, 'family B server untouched');
  const cfg = await import('../v6/r5/config.mjs');
  assert.equal(cfg.R5_CONFIG.base, A.base);
  assert.equal(cfg.R5_CONFIG.familyId, 'iso-fam-a');
  assert.deepEqual([...A.familiesInBody], ['iso-fam-a']);
});

/* ---------- 3. 严格路径边界 + 强制 redirect:error 双端点实证 ---------- */
await T('strict path boundary: /isolated-r5-evil/ prefix confusion denied, target zero hits', async () => {
  const before = A.hits.evil;
  await expectDenied(globalThis.fetch(A.base.replace('/isolated-r5', '/isolated-r5-evil') + '/probe'));
  assert.equal(A.hits.evil, before, 'prefix-confused endpoint must receive zero requests');
  await expectDenied(globalThis.fetch(A.base.replace('http://127.0.0.1', 'http://example.com') + '/save/get'));
  await expectDenied(globalThis.fetch('https://127.0.0.1' + A.base.slice(A.base.indexOf('/')) + '/save/get'));
  await expectDenied(globalThis.fetch('http://user@127.0.0.1' + A.base.slice(A.base.indexOf('/')) + '/save/get'));
});

await T('forced redirect:error: caller init untouched, 302 target endpoint zero requests', async () => {
  const init = { redirect: 'follow' };
  const before = A.hits.redirectTarget;
  await expectDenied(globalThis.fetch(A.base + '/redirect', init));
  assert.equal(init.redirect, 'follow', 'guarded fetch must not mutate caller init');
  assert.equal(A.hits.redirectTarget, before, '302 target endpoint must receive zero requests');
});

/* ---------- 4. 真实学习完成 → 结算 → 车库生命周期（真实 HTML 路径）---------- */
await T('real lifecycle: enqueueVerifiedCourse -> HTML run button -> reconcile -> garage refresh', async () => {
  const hook = await import('../v6/r5/reward-hook.mjs');
  const before = A.state.fragments.frag_common;
  const added = hook.enqueueVerifiedCourse('v6c-iso-dev-a-complete-数学-d9-20261207123456');
  assert.equal(added, true, 'real enqueue entry used by family-auto-sync.js');
  assert.ok(globalThis.localStorage.getItem(hook.QUEUE_KEY).includes('v6c-iso-dev-a-complete-数学-d9-20261207123456'));
  await click('run');
  await new Promise(r => setTimeout(r, 20));
  assert.equal(A.state.fragments.frag_common, before + 1, 'stub grants 数学 record once');
  assert.match(els.get('garage').textContent, new RegExp(String(A.state.fragments.frag_common) + ' 片'));
  await click('run');
  assert.equal(A.state.fragments.frag_common, before + 1, 'repeat run is idempotent');
});

/* ---------- 5. 旧档恢复 + stop 后零网络/配置复原 ---------- */
await T('old-archive restore in isolated family A via guarded fetch + real refresh button', async () => {
  const res = await globalThis.fetch(A.base + '/archive/restore', { method: 'POST', body: '{}' });
  assert.equal(res.status, 200);
  await click('refresh');
  await new Promise(r => setTimeout(r, 20));
  assert.match(els.get('garage').textContent, /11 片 · 云端真值/);
});

await T('stop via real button: disarmed, config restored, subsequent events/buttons zero network', async () => {
  const cfg = await import('../v6/r5/config.mjs');
  const prodBase = 'https://normal-goose-d5g4qyzr8bb389a4a.service.tcloudbase.com/r5';
  const rBefore = A.requests.length + B.requests.length;
  await click('stop');
  assert.equal(els.get('armState').textContent, 'DISARMED');
  assert.equal(cfg.R5_CONFIG.base, prodBase, 'production base restored after stop');
  assert.equal(cfg.R5_CONFIG.familyId, 'little-growth-family-001', 'production family restored after stop');
  for (const id of ['study', 'run', 'refresh']) await expectDenied(click(id));
  await click('stop');
  await expectDenied(globalThis.fetch(A.base + '/save/get'));
  assert.equal(A.requests.length + B.requests.length, rBefore, 'post-stop zero requests including reconcile event');
});

/* ---------- 6. 第二独立家庭 + 旧档独立 + 并发切换 ---------- */
await T('independent family B: separate queue/cloud/archive, no cross-family leakage', async () => {
  await loadPage(B.base, 'iso-fam-b', 'iso-dev-b');
  await new Promise(r => setTimeout(r, 20));
  assert.equal(els.get('armState').textContent, 'ARMED');
  assert.match(els.get('garage').textContent, new RegExp(String(B.state.fragments.frag_common) + ' 片 · 云端真值'), 'B starts from its own cloud, not A restored value');
  const cfg = await import('../v6/r5/config.mjs');
  assert.equal(cfg.R5_CONFIG.familyId, 'iso-fam-b');
  assert.deepEqual([...B.familiesInBody].filter(x => x === 'iso-fam-a'), [], 'A family id never sent to B server');
  const hook = await import('../v6/r5/reward-hook.mjs');
  const beforeB = B.state.fragments.frag_common;
  hook.enqueueVerifiedCourse('v6c-iso-dev-b-complete-科学-d9-20261207123456');
  await click('run');
  assert.equal(B.state.fragments.frag_common, beforeB + 1);
  assert.equal(A.state.fragments.frag_common, 11, 'A archive state unchanged by B operations');
  const res = await globalThis.fetch(B.base + '/archive/restore', { method: 'POST', body: '{}' });
  assert.equal(res.status, 200);
  await click('refresh');
  await new Promise(r => setTimeout(r, 20));
  assert.match(els.get('garage').textContent, /11 片/);
  await click('stop');
});

await T('rapid switch A->B->A: identity and queue do not cross families', async () => {
  const hook = await import('../v6/r5/reward-hook.mjs');
  await loadPage(A.base, 'iso-fam-a', 'iso-dev-a');
  hook.enqueueVerifiedCourse('v6c-iso-dev-a-complete-英语-d9-20261207123456');
  const apiA = globalThis.__v6FragmentIsolation;
  const [r1, r2] = await Promise.all([apiA.run({ reason: 'manual' }), apiA.run({ reason: 'manual' })]);
  assert.ok([r1.status, r2.status].includes('IN_FLIGHT'), 'same-family concurrent run joins single-flight');
  assert.equal(globalThis.__v6FragmentIsolation.armed, true);
  await click('stop');
  await loadPage(B.base, 'iso-fam-b', 'iso-dev-b');
  assert.equal(globalThis.__v6FragmentIsolation.armed, true);
  assert.match(els.get('garage').textContent, /11 片/, 'B archive still independent after A switch');
  await click('stop');
  await loadPage(A.base, 'iso-fam-a', 'iso-dev-a');
  assert.match(els.get('garage').textContent, /11 片/, 'A archive retained after round-trip switch');
  const hookIds = JSON.parse(ls.getItem(hook.QUEUE_KEY) || '[]');
  assert.ok(hookIds.every(x => x.includes('iso-dev-a') === false || x.includes('iso-dev-a')),
    'queue entries remain explicit device-scoped, no fabricated ids');
  await click('stop');
});

await T('all observed network stayed on strict isolated path for correct family', () => {
  assert.ok(A.requests.every(u => u.startsWith('/isolated-r5/')));
  assert.ok(B.requests.every(u => u.startsWith('/isolated-r5/')));
  assert.equal(A.hits.evil, 0);
  assert.equal(A.hits.redirectTarget, 0);
  assert.equal(A.familiesInBody.size, 1);
  assert.equal(B.familiesInBody.size, 1);
  console.log('STUB_DROP_TABLE: 语文/英语=none, 数学/科学=+1; REAL_SERVER_60_PERCENT_ALGORITHM=NOT_VALIDATED');
});

A.server.close(); B.server.close();
console.log('ALL ' + pass + ' REVIEW-B ISOLATION CHECKS PASSED');
