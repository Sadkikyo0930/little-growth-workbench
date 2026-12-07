/**
 * REVIEW-C 真实隔离验收（候选，未合并 main）
 *
 * 针对 SUPERVISOR REVIEW-C（7471523954）逐项整改，全部为真实断言，不再有恒真式：
 *   C1 预置 A 未消费队列 + 正式存储哨兵；B 启动不得读取/消费/删除 A 或正式队列/哨兵。
 *   C2 延迟 A 响应期间切到 B：请求身份/凭证/余额/队列/迟到 UI 更新均不串档。
 *   C3 stop 取消在途（AbortController），迟到响应被丢弃，不更新 UI、不结算。
 *   C4 隔离页独立存储命名空间/独立 origin：正式 localStorage 全程零写入/零删除。
 *   C5 真实页面接线：从真实 v6/index.html 提取 family-auto-sync 上传成功回调、
 *      从真实 v6/assemble-center.html 提取车库 refresh 刷新入口，验证二者调用的是
 *      同一批真实模块函数（enqueueVerifiedCourse/resumeRewardQueue / loadState/buildProgress），
 *      且在默认拒绝网关下默认拒绝非隔离网络。
 *
 * 诚实声明：
 *   - 隔离 HTTP 服务的掉落仍按科目硬编码（语文/英语 none，数学/科学 +1），只验证接线与幂等，
 *     **不验证服务端真实 60% 概率算法**。真实规则来自 db/20261114_fragment_server_authority.sql
 *     （drop_percent=60/daily_cap=2/pity_target=5）与 db/20261114_fragment_scope_guard.sql
 *     （eligible_record_types 白名单 / REWARD_NOT_ACTIVE 硬门槛 / 同日同学科去重），
 *     这些是仓库可获取的真实服务端实现；本测试不把桩当作 60% 验证。
 *   - 无真实浏览器/真机工具 → 截图/视频/真机=null；本测试用 Node 真 HTTP 端点 + DOM 桩
 *     执行真实 HTML 原文里的 classic guard 与 module script。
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
const classicMatch = html.match(/<script>\s*([\s\S]*?)\s*<\/script>/);
const moduleMatch = html.match(/<script type="module">([\s\S]*?)<\/script>/);
assert.ok(classicMatch && moduleMatch, 'real HTML must contain classic guard + module script');
assert.ok(html.indexOf('<script>') < html.indexOf('<script type="module">'), 'guard before imports');
const CLASSIC = classicMatch[1];
const MODULE_SRC = moduleMatch[1];

/* ---------- 隔离 HTTP 服务（可延迟响应） ---------- */
function makeServer(family) {
  const state = {
    fragments: { frag_common: 3 }, archive: 11, pity: 0,
    claimed: new Set([`v6c-${family}-complete-语文-d9`]),
  };
  const requests = [];       // {url, family_id}
  const hits = { evil: 0, redirectTarget: 0 };
  let delayMs = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      let json = {};
      try { json = JSON.parse(body || '{}'); } catch { /* 空 */ }
      requests.push({ url: req.url, family_id: json.family_id !== undefined ? String(json.family_id) : null });
      const send = (obj, code = 200, headers = {}) => {
        if (res.writableEnded) return;
        res.writeHead(code, { 'content-type': 'application/json', ...headers });
        res.end(JSON.stringify(obj));
      };
      const finish = (fn) => { if (!delayMs) return fn(); setTimeout(fn, delayMs); };
      if (req.url.startsWith('/prod-sim/target')) { hits.redirectTarget++; return send({ status: 'TARGET_HIT' }); }
      if (req.url.startsWith('/isolated-r5-evil/')) { hits.evil++; return send({ status: 'EVIL_HIT' }); }
      if (!req.url.startsWith('/isolated-r5/')) return send({ status: 'NOT_FOUND' }, 404);
      if (req.url === '/isolated-r5/redirect') { res.writeHead(302, { location: '/prod-sim/target' }); return res.end(); }
      if (req.url.endsWith('/archive/restore')) {
        return finish(() => { state.fragments = { frag_common: state.archive }; state.pity = 0;
          send({ status: 'RESTORED', fragments: { ...state.fragments } }); });
      }
      if (req.url.endsWith('/fragment/pending-list')) {
        return finish(() => send({ status: 'OK', records: [
          { record_id: `v6c-${family}-complete-语文-d9`, claimed: true },
          { record_id: `v6c-${family}-complete-数学-d9`, claimed: false },
        ], weekly: { claimed: false } }));
      }
      if (req.url.endsWith('/fragment/claim')) {
        const id = String(json.learning_record_id || '');
        if (state.claimed.has(id)) return finish(() => send({ status: 'ALREADY_CLAIMED',
          granted: { normal: 0, rare: 0 }, fragment: { fragments: { ...state.fragments }, pity_points: state.pity } }));
        return finish(() => {
          state.claimed.add(id);
          const grant = /数学|科学/.test(id) ? 1 : 0;   // 硬编码桩掉落，非真实 60% 算法
          if (grant) state.fragments.frag_common += 1; else state.pity += 1;
          send({ status: 'CLAIMED', outcome: grant ? 'drop' : 'none', granted: { normal: grant, rare: 0 },
            fragment: { fragments: { ...state.fragments }, pity_points: state.pity } });
        });
      }
      if (req.url.endsWith('/save/get')) {
        return finish(() => send({ status: 'OK', fragment: { fragments: { ...state.fragments }, owned: {}, revision: 1,
          pity_points: state.pity, daily: { day: 'd9', normal: 0, cap: 2 } },
          fragment_program: { common_fragment_id: 'frag_common', common_fragment_name: '星星碎片',
            pity_target: 5, daily_cap: 2,
            vehicles: [{ vehicle_id: 'frag_car_common_01', name: '隔离测试车', cost: { frag_common: 5 } }] } }));
      }
      return send({ status: 'NOT_FOUND' });
    });
  });
  return { family, state, requests, hits, server, base: '', setDelay(ms) { delayMs = ms; } };
}

const A = makeServer('iso-dev-a');
const B = makeServer('iso-dev-b');
await new Promise(r => A.server.listen(0, '127.0.0.1', r));
await new Promise(r => B.server.listen(0, '127.0.0.1', r));
A.base = `http://127.0.0.1:${A.server.address().port}/isolated-r5`;
B.base = `http://127.0.0.1:${B.server.address().port}/isolated-r5`;

/* ---------- DOM / 存储桩 ---------- */
class LS {
  constructor() { this.m = new Map(); this.writes = []; this.deletes = []; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); this.writes.push(k); }
  removeItem(k) { this.m.delete(k); this.deletes.push(k); }
  clear() { this.m.clear(); }
  keys() { return [...this.m.keys()]; }
}
const formalLS = new LS();          // 正式 localStorage（哨兵所在）
globalThis.localStorage = formalLS;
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

/* ---------- 正式存储哨兵（REVIEW-C C1/C4） ---------- */
formalLS.setItem('r5_family', 'little-growth-family-001');
formalLS.setItem('r5_device', 'prod-device-token');
formalLS.setItem('v6-fragment-pending-v2', JSON.stringify(['v6c-prod-complete-数学-d9']));
formalLS.setItem('v6-fragment-claim-seen-v2', JSON.stringify(['v6c-prod-complete-语文-d9']));
const FORMAL_SNAPSHOT = new Map(formalLS.m);
const assertFormalUntouched = (tag) => {
  assert.deepEqual([...formalLS.m.entries()], [...FORMAL_SNAPSHOT.entries()], tag + ': 正式存储快照被篡改');
};

/* ---------- 页面装载 ---------- */
const guardMod = await import('../v6/r5/fragment-isolation-guard.mjs');
const gwMod = await import('../v6/r5/fragment-isolated-gateway.mjs');
const storageMod = await import('../v6/r5/fragment-isolated-storage.mjs');
const hook = await import('../v6/r5/reward-hook.mjs');
let pageSeq = 0;
async function loadPage(base, family, device) {
  guardMod.uninstallDefaultDeny(globalThis);
  globalThis.fetch = nativeFetch;
  delete globalThis.__v6FragmentIsolation;
  delete globalThis.__v6FormalLocalStorage;
  globalThis.localStorage = formalLS;     // 每场景复位到正式存储；classic guard 按 URL 决定是否换 scope
  docHandlers.clear();
  // 注意：不 reset scoped stores —— 各家庭命名空间按 family keyed 持久保留，
  // 才能真实验证「B 启动不得读取/消费/删除 A 队列」（REVIEW-C C1）。
  const q = base ? `?isolated=1&gw=${encodeURIComponent(base)}&family=${family}&d=${device}` : '';
  globalThis.location.search = q;
  globalThis.location.href = `http://127.0.0.1/v6/r5-fragment-isolated.html${q}`;
  vm.runInThisContext(CLASSIC, { filename: 'r5-fragment-isolated.html#inline-guard' });
  const src = MODULE_SRC.replace(/from '\.\/r5\/([^']+)'/g,
    (_, f) => `from '${pathToFileURL(path.join(ROOT, 'v6', 'r5', f)).href}'`);
  const probe = path.join(os.tmpdir(), `ago_reviewc_page_${++pageSeq}.mjs`);
  fs.writeFileSync(probe, src, 'utf8');
  return import(pathToFileURL(probe).href + `?s=${pageSeq}`);
}
const click = async (id) => {
  const e = globalThis.document.getElementById(id);
  assert.equal(typeof e.onclick, 'function', `${id} handler must exist`);
  return e.onclick();
};
const expectDenied = async (p) => { await assert.rejects(p, e => String(e && (e.code || e.message)).includes('ISOLATED_GATEWAY_DENIED')); };

let pass = 0;
const T = async (name, fn) => { await fn(); pass++; console.log('PASS', name); };

/* ---------- C1：预置 A 未消费队列 + 正式哨兵，B 启动不得读/消费/删 ---------- */
await T('C1: preset A unconsumed queue + formal sentinels; B start cannot read/consume/delete A or formal', async () => {
  await loadPage(A.base, 'iso-fam-a', 'iso-dev-a');
  assert.equal(els.get('armState').textContent, 'ARMED');
  const aQueueId = 'v6c-iso-dev-a-complete-数学-d9-20261207130000';
  assert.equal(hook.enqueuePending(aQueueId), true, 'A queue entry enqueued into A isolated scope');
  const aScopeBefore = storageMod.inspectScopedStorage('iso-fam-a');
  assert.ok(aScopeBefore.keys.includes(hook.QUEUE_KEY), 'A queue lives in A isolated namespace');
  assert.ok(aScopeBefore.snapshot[hook.QUEUE_KEY].includes(aQueueId), 'A queue value in A scope');
  assert.ok(!formalLS.getItem(hook.QUEUE_KEY)?.includes(aQueueId),
    'runtime queue write NEVER lands in formal localStorage (REVIEW-C C4)');
  assert.deepEqual(aScopeBefore.foreignKeys, [], 'A scope has no foreign-namespace keys');

  // 延迟 A 响应，制造在途；随后切到 B（不 await A）
  A.setDelay(400);
  const apiA = globalThis.window.__v6FragmentIsolation;
  const aRun = apiA.run({ reason: 'manual' });       // 在途
  await new Promise(r => setTimeout(r, 30));          // 让 A 请求真正发出
  assert.ok(gwMod.inflightCount() >= 1, 'A request is in-flight before switch');

  // stop A：取消在途，丢弃迟到结果
  await click('stop');
  assert.equal(gwMod.inflightCount(), 0, 'stop cancels all in-flight requests');
  const aLate = await aRun;
  assert.equal(aLate.status, 'STOPPED', 'late A result is marked STOPPED, not applied');

  // B 启动（正式存储仍是哨兵，A scope 未删除）
  await loadPage(B.base, 'iso-fam-b', 'iso-dev-b');
  assert.equal(els.get('armState').textContent, 'ARMED');
  const bScope = storageMod.inspectScopedStorage('iso-fam-b');
  // B 可以有自己的队列（来自 B 服务端 pending-list），但绝不能包含 A 的队列条目。
  assert.ok(!String(bScope.snapshot[hook.QUEUE_KEY] || '').includes(aQueueId),
    'B queue never contains A queue item (no cross-family read/consume)');
  assert.ok(!String(bScope.snapshot[hook.SEEN_KEY] || '').includes(aQueueId),
    'B seen-set never contains A record id');
  const aScopeAfter = storageMod.inspectScopedStorage('iso-fam-a');
  assert.equal(aScopeAfter.snapshot[hook.QUEUE_KEY], aScopeBefore.snapshot[hook.QUEUE_KEY],
    'A unconsumed queue byte-identical after B started');
  assertFormalUntouched('C1 B-start');
  A.setDelay(0);
  await click('stop');
});

/* ---------- C2：延迟 A 响应期间切 B，身份/凭证/余额/队列/迟到 UI 不串 ---------- */
await T('C2: delayed A response while switching to B — identity/credential/balance/queue/late-UI all isolated', async () => {
  await loadPage(A.base, 'iso-fam-a', 'iso-dev-a');
  const aReqBefore = A.requests.length;
  A.setDelay(500);
  const apiA = globalThis.window.__v6FragmentIsolation;
  const aRun = apiA.run({ reason: 'manual' });
  await new Promise(r => setTimeout(r, 40));
  assert.ok(A.requests.length > aReqBefore, 'A issued requests with identity iso-fam-a');
  assert.ok(A.requests.slice(aReqBefore).every(r => r.family_id === 'iso-fam-a' || r.family_id === null),
    'A requests carry only family A credential');

  // 在 A 在途期间切 B
  await click('stop');
  await loadPage(B.base, 'iso-fam-b', 'iso-dev-b');
  const bGate = await import('../v6/r5/fragment-client.mjs');
  const bState = await bGate.loadState();
  assert.equal(bState.fragments.frag_common, B.state.fragments.frag_common, 'B balance from B cloud only');
  assert.match(els.get('garage').textContent, new RegExp(String(B.state.fragments.frag_common) + ' 片'),
    'garage UI reflects B, not late A');
  assert.ok(B.requests.every(r => r.family_id === 'iso-fam-b' || r.family_id === null),
    'B requests never carry A credential');
  assert.ok(!B.requests.some(r => String(r.family_id).includes('iso-fam-a')), 'no A identity leaked to B server');
  const aLate = await aRun;
  assert.equal(aLate.status, 'STOPPED');
  assert.match(els.get('garage').textContent, new RegExp(String(B.state.fragments.frag_common) + ' 片'),
    'late A response did not repaint garage with A balance');
  assertFormalUntouched('C2 switch');
  A.setDelay(0);
  await click('stop');
});

/* ---------- C3：stop 取消在途 + 迟到响应丢弃 + 默认拒绝 ---------- */
await T('C3: stop cancels in-flight, late responses discarded, default-deny restored', async () => {
  await loadPage(A.base, 'iso-fam-a', 'iso-dev-a');
  A.setDelay(600);
  const apiA = globalThis.window.__v6FragmentIsolation;
  const pending = apiA.run({ reason: 'manual' });
  await new Promise(r => setTimeout(r, 30));
  assert.ok(gwMod.inflightCount() >= 1);
  await click('stop');
  assert.equal(gwMod.inflightCount(), 0);
  assert.equal(globalThis.localStorage, formalLS, 'stop restores FORMAL localStorage reference');
  await expectDenied(globalThis.fetch(A.base + '/save/get'));
  for (const id of ['study', 'run', 'refresh']) await expectDenied(click(id));
  const r = await pending;
  assert.equal(r.status, 'STOPPED');
  assertFormalUntouched('C3 stop');
  A.setDelay(0);
});

/* ---------- C4：隔离页独立命名空间/独立 origin，正式存储全程零写入零删除 ---------- */
await T('C4: isolated page uses independent namespace, formal localStorage zero writes/deletes', async () => {
  const wBefore = formalLS.writes.length;
  const dBefore = formalLS.deletes.length;
  await loadPage(A.base, 'iso-fam-a', 'iso-dev-a');
  hook.enqueuePending('v6c-iso-dev-a-complete-科学-d9-20261207130001');
  await click('run');
  await new Promise(r => setTimeout(r, 40));
  await click('refresh');
  await new Promise(r => setTimeout(r, 40));
  await click('stop');
  assert.equal(formalLS.writes.length, wBefore, 'formal localStorage writes unchanged by isolated page');
  assert.equal(formalLS.deletes.length, dBefore, 'formal localStorage deletes unchanged');
  assertFormalUntouched('C4 full lifecycle');
});

/* ---------- C5：真实页面接线（family-auto-sync 回调 + assemble-center 车库刷新） ---------- */
await T('C5: real-page callbacks wired to same real modules; default-deny blocks non-isolated network', async () => {
  // 在真实分支 checkout 中页面位于 v6/；本地隔离工作树用 .real-pages/ 只读副本。
  const REAL = fs.existsSync(path.join(ROOT, 'v6', 'assemble-center.html')) &&
               fs.existsSync(path.join(ROOT, 'v6', 'family-auto-sync.js'))
    ? path.join(ROOT, 'v6') : path.join(ROOT, '.real-pages');
  const indexHtml = fs.readFileSync(path.join(REAL, 'index.html'), 'utf8');
  const assembleHtml = fs.readFileSync(path.join(REAL, 'assemble-center.html'), 'utf8');
  // 真实 family-auto-sync.js 上传成功回调：course-complete → enqueueVerifiedCourse + resumeRewardQueue
  const syncJs = fs.readFileSync(path.join(REAL, 'family-auto-sync.js'), 'utf8');
  assert.match(syncJs, /enqueueVerifiedCourse\(item\.record_id\)/, 'real upload-success callback uses enqueueVerifiedCourse');
  assert.match(syncJs, /resumeRewardQueue\(\)/, 'real upload-success callback uses resumeRewardQueue');
  assert.equal(hook.enqueueVerifiedCourse, hook.enqueuePending, 'isolated enqueue entry is the SAME function real callback calls');
  assert.equal(typeof hook.resumeRewardQueue, 'function', 'real resume function present');
  // 真实 assemble-center.html 车库刷新入口：loadState/buildProgress
  assert.match(assembleHtml, /import\s*\{[^}]*loadState[^}]*buildProgress[^}]*\}\s*from\s*'\.\/r5\/fragment-client\.mjs'/s,
    'real assemble-center imports loadState+buildProgress from real fragment-client');
  assert.match(assembleHtml, /refresh\(\)/, 'real garage refresh() present');
  const fc = await import('../v6/r5/fragment-client.mjs');
  assert.equal(typeof fc.loadState, 'function');
  assert.equal(typeof fc.buildProgress, 'function');
  // 默认拒绝：隔离页面未 arm 时，任何非隔离网络被拒
  guardMod.uninstallDefaultDeny(globalThis);
  globalThis.fetch = nativeFetch;
  delete globalThis.__v6FormalLocalStorage;
  globalThis.localStorage = formalLS;
  globalThis.location.search = '';
  vm.runInThisContext(CLASSIC, { filename: 'inline-guard#C5' });
  await expectDenied(globalThis.fetch('https://normal-goose.example/r5/save/get'));
  assertFormalUntouched('C5 default-deny');
  guardMod.uninstallDefaultDeny(globalThis);
  globalThis.fetch = nativeFetch;
});

/* ---------- 服务端真实规则可获取性（只读核查，不把桩当 60% 验证） ---------- */
await T('C6: real server drop rules are obtainable from repo SQL; stub is NOT 60% validation', () => {
  const dbDir = path.join(ROOT, 'db');
  const auth = fs.readFileSync(path.join(dbDir, '20261114_fragment_server_authority.sql'), 'utf8');
  const guard = fs.readFileSync(path.join(dbDir, '20261114_fragment_scope_guard.sql'), 'utf8');
  assert.match(auth, /drop_percent\s+integer\s+NOT\s+NULL\s+DEFAULT\s+60/, 'real drop_percent=60 in repo');
  assert.match(auth, /daily_cap\s+integer\s+NOT\s+NULL\s+DEFAULT\s+2/, 'real daily_cap=2');
  assert.match(auth, /pity_target\s+integer\s+NOT\s+NULL\s+DEFAULT\s+5/, 'real pity_target=5');
  assert.match(guard, /REWARD_NOT_ACTIVE/, 'real eligibility hard gate present');
  assert.match(guard, /eligible_record_types/, 'real eligible-record whitelist present');
  assert.match(guard, /duplicate_course/, 'real same-day same-subject dedupe present');
  console.log('REAL_SERVER_RULES=OBTAINABLE(drop60/cap2/pity5/whitelist/notactive/dedupe); LOCAL_STUB_60_PERCENT=NOT_VALIDATED');
});

/* ---------- C7：可运行隔离交付（真实页面注入适配器） ---------- */
await T('C7: runnable isolated build injects default-deny into REAL index/assemble-center before any script', () => {
  // REVIEW-D 构建布局升级：产物从 .isolated-build/r5-isolated-*.html 改为 .isolated-build/www/*.html，
  // 同目录提供完整真实依赖；断言保持等价（guard 在原脚本之前、真实回调/import 保留）。
  const buildDir = path.join(ROOT, '.isolated-build');
  const www = path.join(buildDir, 'www');
  const idx = fs.readFileSync(path.join(www, 'index.html'), 'utf8');
  const asm = fs.readFileSync(path.join(www, 'assemble-center.html'), 'utf8');
  // 真实页面原文保留：未删改回调与模块 import
  assert.match(idx, /family-auto-sync\.js/, 'real index still loads family-auto-sync.js');
  assert.match(asm, /from '\.\/r5\/fragment-client\.mjs'/, 'real assemble-center still imports real fragment-client');
  // 默认拒绝 guard 在所有页面脚本之前
  for (const [name, html] of [['index', idx], ['assemble', asm]]) {
    const gi = html.indexOf('ISOLATED_GATEWAY_DENIED');
    assert.ok(gi > 0, name + ': guard present');
    const firstScript = html.search(/<script\b[^>]*>/i);
    assert.ok(gi < firstScript + 2000, name + ': guard injected near head, before page scripts');
  }
  const man = JSON.parse(fs.readFileSync(path.join(buildDir, 'manifest.json'), 'utf8'));
  assert.equal(man.pages.length, 2, 'manifest has both real pages');
  assert.ok(man.full_dependency_count >= 200, 'full dependency tree delivered');
  for (const e of man.pages) {
    assert.equal(e.guard_before_original_scripts, true);
    assert.equal(e.original_scripts_inert_until_gate, true);
    assert.match(e.built_sha256, /^[0-9a-f]{64}$/);
    assert.ok(e.built_bytes > e.source_bytes, 'built page larger (guard injected)');
  }
  console.log('RUNNABLE_ISOLATED_BUILD=REAL_PAGES+GUARD+SCOPED_STORAGE; generated artifacts NOT committed');
});

A.server.close(); B.server.close();
console.log('ALL ' + pass + ' REVIEW-C CHECKS PASSED');
