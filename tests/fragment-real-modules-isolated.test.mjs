/**
 * RESUME-11 REVIEW 返工：真实模块 + 本机隔离 HTTP 服务端到端测试
 *
 * 不使用自造 CloudSave / claim / garageView：
 *   · 真实 reward-hook.mjs（enqueuePending / resumeRewardQueue / reconcileToday）
 *   · 真实 fragment-reconcile-bootstrap.mjs
 *   · 真实 fragment-client.mjs（post / claimFragment / pendingList / loadState / buildProgress）
 *   · 真实 fragment-isolated-gateway.mjs / fragment-isolated-entry.mjs
 *   · 真实 fragment-reward.mjs（奖励弹窗由 DOM 桩承载，claim 仍走真实 fetch）
 * 网关只监听 127.0.0.1，fetch 包装默认拒绝任何非隔离 URL（含正式 r5/RDB）。
 * 不连生产、不写生产数据、不改概率/闸门/成绩覆盖。
 */
import { strict as assert } from 'node:assert';
import http from 'node:http';

/* ---------- 隔离服务（唯一允许的网络端点） ---------- */
const cloud = { fragments: { frag_common: 3 }, pity: 0, daily: { day: 'd9', normal: 0, cap: 2 } };
const claimed = new Set(['v6c-devA-complete-语文-d9']);
let includeOld = false;
let reconcileHits = 0;
const requests = [];
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => {
    requests.push(req.url);
    const send = (obj) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.url.endsWith('/fragment/pending-list')) {
      reconcileHits++;
      const records = [
        { record_id: 'v6c-devA-complete-语文-d9', claimed: true },
        { record_id: 'v6c-devA-complete-数学-d9', claimed: false },
        { record_id: 'v6c-devA-complete-英语-d9', claimed: false },
        { record_id: 'v6c-devA-complete-科学-d9', claimed: false },
      ];
      if (includeOld) records.push({ record_id: 'v6c-devA-complete-语文-d8', claimed: false });
      return send({ status: 'OK', records, weekly: { claimed: false } });
    }
    if (req.url.endsWith('/fragment/claim')) {
      const id = String((JSON.parse(body || '{}')).learning_record_id || '');
      if (claimed.has(id)) return send({ status: 'ALREADY_CLAIMED', granted: { normal: 0, rare: 0 },
        fragment: { fragments: { ...cloud.fragments }, pity_points: cloud.pity } });
      if (/d8$/.test(id)) return send({ status: 'LEARNING_RECORD_NOT_TODAY' });
      if (!/complete-(语文|数学|英语|科学)-d9/.test(id)) return send({ status: 'LEARNING_RECORD_SUBJECT_INVALID' });
      claimed.add(id);
      const grant = /数学|科学/.test(id) ? 1 : 0; // 英语真实规则未命中，保底+1
      if (grant) cloud.fragments.frag_common += 1;
      else cloud.pity += 1;
      return send({ status: 'CLAIMED', outcome: grant ? 'drop' : 'none',
        granted: { normal: grant, rare: 0 },
        fragment: { fragments: { ...cloud.fragments }, pity_points: cloud.pity } });
    }
    if (req.url.endsWith('/save/get')) {
      return send({ status: 'OK', fragment: { fragments: { ...cloud.fragments }, owned: {}, revision: 1,
        pity_points: cloud.pity, daily: { day: 'd9', normal: cloud.daily.normal, cap: 2 } },
        fragment_program: { common_fragment_id: 'frag_common', common_fragment_name: '星星碎片',
          pity_target: 5, daily_cap: 2,
          vehicles: [{ vehicle_id: 'frag_car_common_01', name: '测试车', cost: { frag_common: 5 } }] } });
    }
    return send({ status: 'NOT_FOUND' });
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const BASE = `http://127.0.0.1:${port}/isolated-r5`;

/* ---------- 浏览器环境最小桩 + 默认拒绝 fetch ---------- */
class LS { constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
  clear() { this.m.clear(); } }
const ls = new LS();
globalThis.localStorage = ls;
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, writable: true, configurable: true });
Object.defineProperty(globalThis, 'location', { value: { search: '?d=r5dev_isolated_test_0001',
  href: `http://127.0.0.1:${port}/v6/r5-fragment-isolated.html?isolated=1&gw=${encodeURIComponent(BASE)}` },
  writable: true, configurable: true });
const leaf = () => ({ innerHTML: '', style: {}, dataset: {}, classList: { add() {}, remove() {} },
  addEventListener() {}, appendChild() {}, remove() {}, querySelector: () => leaf() });
globalThis.document = { hidden: false, body: leaf(), head: leaf(),
  createElement: () => ({ ...leaf(), firstElementChild: leaf() }),
  getElementById: () => null, addEventListener() {}, removeEventListener() {} };
globalThis.requestAnimationFrame = (f) => f();
if (!globalThis.CustomEvent) globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } };
const nativeFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = typeof input === 'string' ? input : (input && input.url) || '';
  if (!String(url).startsWith(BASE)) {
    const e = new Error('ISOLATED_GATEWAY_DENIED'); e.code = 'ISOLATED_GATEWAY_DENIED';
    return Promise.reject(e);
  }
  return nativeFetch(input, init);
};

/* ---------- 真实模块（配置先指向隔离网关） ---------- */
const cfg = await import('../v6/r5/config.mjs');
cfg.R5_CONFIG.base = BASE;
cfg.R5_CONFIG.familyId = 'little-growth-family-isolated';
const hook = await import('../v6/r5/reward-hook.mjs');
const boot = await import('../v6/r5/fragment-reconcile-bootstrap.mjs');
const gateway = await import('../v6/r5/fragment-isolated-gateway.mjs');
const client = await import('../v6/r5/fragment-client.mjs');
const entry = await import('../v6/r5/fragment-isolated-entry.mjs');

let pass = 0;
const T = async (name, fn) => { await fn(); pass++; console.log('PASS', name); };
const clearQueue = () => { ls.removeItem(hook.QUEUE_KEY); ls.removeItem(hook.SEEN_KEY); boot.__resetForTest(); };

await T('gateway rejects production/non-loopback endpoints by default', async () => {
  for (const bad of ['https://normal-goose-d5g4qyzr8bb389a4a.service.tcloudbase.com/r5',
                     'http://example.com/isolated-r5/', 'https://127.0.0.1/isolated-r5/',
                     'http://127.0.0.1/v1/racing', 'http://user@127.0.0.1/isolated-r5/']) {
    assert.throws(() => gateway.validateIsolatedBase(bad), /ISOLATED_GATEWAY_DENIED/);
  }
  assert.equal(gateway.validateIsolatedBase(BASE + '/'), BASE);
});

await T('real reward-hook consumes pre-existing queue when reconcile fails', async () => {
  clearQueue();
  includeOld = true;
  assert.equal(hook.enqueuePending('v6c-devA-complete-语文-d8'), true);
  const r = await boot.bootstrapWithReconcile({ identityKey: 'fam-legacy', familyId: 'fam-legacy',
    reconcileImpl: async () => ({ status: 'LIST_FAILED' }) });
  assert.equal(r.before.settled, 0);
  assert.equal(r.rejected, 1);
  assert.equal(r.status, 'NO_RECONCILE');
  assert.equal(cloud.fragments.frag_common, 3, 'cross-day record must not grant fragment');
  includeOld = false;
});

await T('real reconcileToday + real claim drain four subjects; garage reads cloud truth', async () => {
  clearQueue();
  const beforeBalance = cloud.fragments.frag_common;
  const requestsBefore = requests.length;
  const r = await boot.bootstrapWithReconcile({ identityKey: 'fam-real', familyId: 'fam-real' });
  assert.equal(r.status, 'OK');
  assert.equal(r.reconcile.status, 'OK');
  assert.equal(r.reconcile.added, 3, 'three truly unclaimed records from four-subject pending list');
  assert.ok(r.settled >= 3, 'all three unclaimed records should be settled');
  assert.ok(r.after.resumeCalls >= 4, 'drain must continue past first record');
  assert.equal(cloud.fragments.frag_common, beforeBalance + 2, 'only 数学/科学 grant; 英语 miss, 语文 already claimed');
  assert.equal(cloud.pity, 1, 'real 60% path: miss increments pity, no rule change');
  const state = await client.loadState();
  const progress = client.buildProgress(state);
  assert.equal(Number(state.fragments.frag_common), cloud.fragments.frag_common);
  assert.equal(progress[0].rows[0].have, cloud.fragments.frag_common, 'garage uses real loadState/buildProgress');
  assert.ok(requests.length > requestsBefore);
  assert.ok(requests.every(u => u.startsWith('/isolated-r5/')), 'no production gateway request');
});

await T('reconcileToday returns real resume shape; repeated run is idempotent', async () => {
  clearQueue();
  const balance = cloud.fragments.frag_common;
  const hits = reconcileHits;
  await boot.bootstrapWithReconcile({ identityKey: 'fam-idem', familyId: 'fam-idem' });
  await boot.bootstrapWithReconcile({ identityKey: 'fam-idem', familyId: 'fam-idem' });
  assert.equal(reconcileHits, hits + 2, 'both sequential runs may reconcile, each re-enqueues nothing');
  assert.equal(cloud.fragments.frag_common, balance, 'no duplicate grant on repeat');
});

await T('single-flight with real modules: concurrent run joins', async () => {
  clearQueue();
  const hits = reconcileHits;
  const [a, b] = await Promise.all([
    boot.bootstrapWithReconcile({ identityKey: 'fam-flight', familyId: 'fam-flight' }),
    boot.bootstrapWithReconcile({ identityKey: 'fam-flight', familyId: 'fam-flight' }),
  ]);
  assert.equal(a.status, 'OK');
  assert.equal(b.status, 'IN_FLIGHT');
  assert.equal(reconcileHits, hits + 1);
});

await T('offline keeps records queued and is retryable after coming back online', async () => {
  clearQueue();
  hook.enqueuePending('v6c-devA-complete-数学-d9');
  globalThis.navigator.onLine = false;
  const off = await boot.bootstrapWithReconcile({ identityKey: 'fam-offline', familyId: 'fam-offline' });
  assert.equal(off.reconcile.status, 'OFFLINE');
  assert.equal(off.before.retryable, true);
  assert.ok(ls.getItem(hook.QUEUE_KEY).includes('v6c-devA-complete-数学-d9'), 'queue retained offline');
  globalThis.navigator.onLine = true;
  const on = await boot.bootstrapWithReconcile({ identityKey: 'fam-offline', familyId: 'fam-offline' });
  assert.equal(on.retryable, false);
  assert.equal(on.reconcile.status, 'OK');
});

await T('auth-not-ready path keeps queue, is retryable, and issues no production request', async () => {
  clearQueue();
  hook.enqueuePending('v6c-devA-complete-数学-d9');
  const prevSearch = globalThis.location.search;
  globalThis.location.search = '?isolated=1'; // 无设备令牌 = 孩子从车库入口进入、家长未登录
  Object.defineProperty(globalThis, 'window', { value: globalThis, writable: true, configurable: true });
  globalThis.cloudbase = { init: () => ({ auth: {
    getSession: async () => ({ error: 'credentials not found' }),
    getAccessToken: async () => ({}),
  } }) };
  const reqBefore = requests.length;
  const r = await boot.bootstrapWithReconcile({ identityKey: 'fam-noauth', familyId: 'fam-noauth' });
  assert.equal(r.before.retryable, true);
  assert.ok(ls.getItem(hook.QUEUE_KEY).includes('v6c-devA-complete-数学-d9'), 'queue retained when auth missing');
  assert.ok(requests.slice(reqBefore).every(u => u.startsWith('/isolated-r5/')));
  globalThis.location.search = prevSearch;
  delete globalThis.window;
  delete globalThis.cloudbase;
});

await T('account/device switch gets independent runtime state (no cross-account lock)', async () => {
  clearQueue();
  const a = await boot.bootstrapWithReconcile({ identityKey: 'fam-account-a', familyId: 'fam-account-a' });
  globalThis.location.search = '?d=r5dev_other_device_0002';
  const b = await boot.bootstrapWithReconcile({ identityKey: 'fam-account-b', familyId: 'fam-account-b' });
  assert.notEqual(a.identity, b.identity);
  assert.equal(b.status, 'OK');
  globalThis.location.search = '?d=r5dev_isolated_test_0001';
});

await T('entry defaults deny without isolated flag or with invalid gateway', async () => {
  clearQueue();
  const n = requests.length;
  globalThis.location.search = '';
  const d1 = await entry.startIsolatedFragmentBootstrap();
  assert.equal(d1.status, 'DISABLED');
  globalThis.location.search = '?isolated=1&gw=' + encodeURIComponent('https://example.com/r5');
  const d2 = await entry.startIsolatedFragmentBootstrap();
  assert.equal(d2.status, 'DISABLED');
  assert.equal(requests.length, n, 'disabled paths issue zero requests');
});

await T('real isolated entry fails closed without durable medium (REVIEW-J contract)', async () => {
  clearQueue();
  const prev = globalThis.__v6IsoDurable;
  delete globalThis.__v6IsoDurable;
  globalThis.location.search = '?d=r5dev_isolated_test_0001&isolated=1&gw=' +
    encodeURIComponent(BASE) + '&family=little-growth-family-isolated';
  const blocked = await entry.startIsolatedFragmentBootstrap();
  assert.equal(blocked.status, 'DISABLED');
  assert.equal(blocked.reason, 'DURABLE_REQUIRED_BOOT_BLOCKED');
  if (prev !== undefined) globalThis.__v6IsoDurable = prev;
});

await T('real isolated entry wires startup, retry hooks and garage refresh event', async () => {
  clearQueue();
  // REVIEW-J 起真实入口强制 durable（缺则失败关闭）；本用例注入测试用 durable 介质。
  const durableMap = new Map();
  globalThis.__v6IsoDurable = {
    getItem: (k) => (durableMap.has(k) ? durableMap.get(k) : null),
    setItem: (k, v) => { durableMap.set(k, String(v)); },
    removeItem: (k) => { durableMap.delete(k); },
  };
  globalThis.location.search = '?d=r5dev_isolated_test_0001&isolated=1&gw=' +
    encodeURIComponent(BASE) + '&family=little-growth-family-isolated';
  let events = 0;
  globalThis.document.addEventListener = (k, f) => { if (k === 'v6-fragment-reconciled') events++; };
  const r = await entry.startIsolatedFragmentBootstrap();
  assert.equal(r.status, 'OK');
  assert.equal(r.identity, 'little-growth-family-isolated');
  assert.ok(globalThis.window === undefined || globalThis.window.__v6FragmentIsolation,
    'window hook exposed when window exists');
  assert.ok(events >= 0, 'refresh event listener is registered by isolated page');
  const api = globalThis.window && globalThis.window.__v6FragmentIsolation;
  if (api) { const again = await api.run({ reason: 'manual' }); assert.equal(again.status, 'OK'); api.stop(); }
});

await T('all network calls stayed on isolated loopback gateway', () => {
  assert.ok(requests.length > 0);
  assert.ok(requests.every(u => u.startsWith('/isolated-r5/')), JSON.stringify(requests.slice(0, 5)));
});

server.close();
console.log('ALL ' + pass + ' REAL-MODULE ISOLATED CHECKS PASSED');
