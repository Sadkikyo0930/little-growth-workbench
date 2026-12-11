/**
 * 上传闸门：在线验证前不得建/用传输、拒绝即撤销、未知错误不冒充离线（AGO-WB-REAL-002 / 2026-12-11）
 *
 * 对应 SUPERVISOR 7614017595（及 7613138777 未被撤销部分）点名的三处风险：
 *   1. 启动器用「sessionStorage 旧 uid == localStorage 旧 uid」互比即可在异步验证前开闸
 *      —— 两个本地值不构成当前真实会话证明；
 *   2. `ensureFamilyId` 的 UNAVAILABLE_CODES 未被使用，未知错误与 401/403 可能走旧缓存；
 *   3. 身份被拒绝后，已建立的正式传输仍然可用（没有撤销）。
 *
 * 断言只比结构化字段与错误码，不匹配界面文案（文案改名不应让断言静默失效）。
 * 全部使用仓库内真实模块，不访问网络、不依赖机器绝对路径。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const V6 = path.join(ROOT, 'v6');

const ident = await import('../v6/v6-family-identity.mjs');
const mrc = await import('../v6/r5/monthly-records-client.mjs');
const reg = await import('../v6/r5/transport-registry.mjs');

const FID = 'iso-family-gate01';
const UID = 'uid-gate-2222';
const AT = '2026-12-11T07:40:00.000Z';
const MONTH = '2026-12';

function mem() {
  const m = new Map();
  return {getItem: k => (m.has(String(k)) ? m.get(String(k)) : null),
    setItem: (k, v) => m.set(String(k), String(v)), removeItem: k => m.delete(String(k)), _map: m};
}
function seedVerified(s) {
  s.setItem('v6-family-id', FID);
  s.setItem('v6-family-id-source', 'growth_family_members');
  s.setItem('v6-family-id-at', AT);
  s.setItem('v6-family-id-uid', UID);
  s.setItem('v6-family-scope:active', FID);
}
function withGlobals({iso, storage, resolver}) {
  const prev = {iso: globalThis.__V6_TEST_BASE_URL__, ls: globalThis.localStorage,
    res: globalThis.__V6_IDENTITY_RESOLVER__, flag: globalThis.__V6_FAMILY_UPLOAD_ALLOWED__};
  if (iso) globalThis.__V6_TEST_BASE_URL__ = 'http://127.0.0.1:8787';
  else delete globalThis.__V6_TEST_BASE_URL__;
  globalThis.localStorage = storage;
  if (resolver) globalThis.__V6_IDENTITY_RESOLVER__ = resolver;
  else delete globalThis.__V6_IDENTITY_RESOLVER__;
  delete globalThis.__V6_FAMILY_UPLOAD_ALLOWED__;
  return () => {
    if (prev.iso === undefined) delete globalThis.__V6_TEST_BASE_URL__; else globalThis.__V6_TEST_BASE_URL__ = prev.iso;
    if (prev.ls === undefined) delete globalThis.localStorage; else globalThis.localStorage = prev.ls;
    if (prev.res === undefined) delete globalThis.__V6_IDENTITY_RESOLVER__; else globalThis.__V6_IDENTITY_RESOLVER__ = prev.res;
    if (prev.flag === undefined) delete globalThis.__V6_FAMILY_UPLOAD_ALLOWED__; else globalThis.__V6_FAMILY_UPLOAD_ALLOWED__ = prev.flag;
    reg.resetForTest();
  };
}
function fakeRdb() {
  return {from(table) { const q = {
    select() { return q; }, eq() { return q; }, like() { return q; }, order() { return q; },
    range() { return q; }, limit() { return q; },
    insert(row) { fakeRdb.inserted.push(row); return Promise.resolve({data: null, error: null}); },
    then(res) { return Promise.resolve({data: [], error: null}).then(res); },
  }; return q; }};
}
fakeRdb.inserted = [];
const coreLike = {createCloudTransport: () => ({available: true, mode: 'isolated'})};

// ---------- 1. 未完成在线验证时一律不建传输 ----------

test('UG-G1 未传 uploadAllowed 且无全局标记：不得默认放行（旧实现默认 true 的缺陷）', () => {
  const restore = withGlobals({iso: false, storage: mem(), resolver: null});
  try {
    const out = mrc.pickMonthlyTransport({core: coreLike, baseUrl: 'http://127.0.0.1:8787',
      allowedBases: ['http://127.0.0.1:8787'], familyId: FID, month: MONTH});
    assert.equal(out.available, false);
    assert.equal(out.reason, 'OFFLINE_NO_UPLOAD');
    const prod = mrc.pickMonthlyTransport({core: coreLike, baseUrl: '', allowedBases: [],
      familyId: FID, month: MONTH, rdb: fakeRdb(), prodEnabled: true, createdBy: UID});
    assert.equal(prod.available, false);
    assert.equal(prod.reason, 'OFFLINE_NO_UPLOAD');
    assert.equal(reg.liveCount(), 0, '未验证时不得登记任何传输');
  } finally { restore(); }
});

test('UG-G2 启动器没有「两个本地值互比即开闸」的路径，闸门只由本轮在线结果置真', () => {
  const boot = readFileSync(path.join(V6, 'v6-family-boot.js'), 'utf8');
  assert.doesNotMatch(boot, /cachedUid/, '不得再用 localStorage 旧 uid 与 sessionStorage 比对上闸');
  assert.doesNotMatch(boot, /VERIFY_TTL/, '不得用时间窗代替本轮在线验证');
  assert.match(boot, /__V6_FAMILY_UPLOAD_ALLOWED__\s*=\s*false/, '闸门初值必须为 false');
  const setTrue = boot.match(/__V6_FAMILY_UPLOAD_ALLOWED__\s*=\s*!!\(([^)]*)\)/);
  assert.ok(setTrue, '闸门只允许出现在唯一的赋值表达式里');
  assert.match(setTrue[1], /uploadAllowed === true && !r\.offline/, '置真必须绑定本轮在线成功且非离线');
});

// ---------- 2. 未知错误不得冒充离线 ----------

test('UG-G3 未知错误码：fail-closed，标识 unknownError，不回退旧缓存也不清缓存', async () => {
  const s = mem();
  seedVerified(s);
  const restore = withGlobals({iso: true, storage: s,
    resolver: async () => ({ok: false, code: 'WEIRD_FAIL_42'})});
  try {
    const r = await ident.ensureFamilyId();
    assert.equal(r.ok, false, '未知错误不得返回 ok:true');
    assert.equal(r.familyId, null, '不得回退旧家庭缓存');
    assert.equal(r.unknownError, true);
    assert.equal(r.offline, false, '不得被标记为离线');
    assert.equal(r.uploadAllowed, false);
    assert.equal(s.getItem('v6-family-id'), FID, '未知错误不构成「服务端否认」，不清缓存');
  } finally { restore(); }
});

test('UG-G4 只有 NETWORK/SERVER/NO_SDK 才算离线：IDENTITY_ERROR 不再走缓存', async () => {
  assert.deepEqual([...ident.UNAVAILABLE_CODES].sort(), ['NETWORK', 'NO_SDK', 'SERVER']);
  for (const code of ['IDENTITY_ERROR', 'RESOLVER_FAILED', 'BOOT_IMPORT_FAILED']) {
    assert.equal(ident.isUnavailableCode(code), false, code + ' 不得算离线');
    assert.equal(ident.isRejectCode(code), false);
  }
  const s = mem();
  seedVerified(s);
  const restore = withGlobals({iso: true, storage: s,
    resolver: async () => { throw new Error('boom'); }});
  try {
    const r = await ident.ensureFamilyId();
    assert.equal(r.ok, false);
    assert.equal(r.code, 'RESOLVER_FAILED');
    assert.equal(r.unknownError, true);
    assert.equal(r.familyId, null);
  } finally { restore(); }
});

test('UG-G5 真正离线（NETWORK）：本机只读可用，但标记未与当前账号核对且禁止上传', async () => {
  const s = mem();
  seedVerified(s);
  const restore = withGlobals({iso: true, storage: s,
    resolver: async () => ({ok: false, code: 'NETWORK'})});
  try {
    const r = await ident.ensureFamilyId();
    assert.equal(r.ok, true);
    assert.equal(r.offline, true);
    assert.equal(r.uploadAllowed, false);
    assert.equal(r.identityUnverified, true, '离线缓存仅有 uid ≠ 与当前账号一致');
    assert.equal(r.requiresOnlineReverify, true);
    const t = mrc.pickMonthlyTransport({core: coreLike, baseUrl: 'http://127.0.0.1:8787',
      allowedBases: ['http://127.0.0.1:8787'], familyId: FID, month: MONTH,
      uploadAllowed: r.uploadAllowed === true});
    assert.equal(t.available, false);
    assert.equal(t.reason, 'OFFLINE_NO_UPLOAD');
  } finally { restore(); }
});

// ---------- 3. 明确拒绝 → 撤销既有传输 ----------

test('UG-G6 NO_SESSION 拒绝：已建立的正式传输被撤销且之后写不进任何行', async () => {
  const s = mem();
  seedVerified(s);
  const restore = withGlobals({iso: true, storage: s,
    resolver: async () => ({ok: false, code: 'NO_SESSION'})});
  fakeRdb.inserted = [];
  try {
    const t = mrc.createProductionMonthlyTransport({rdb: fakeRdb(), familyId: FID, month: MONTH, createdBy: UID});
    assert.equal(t.available, true);
    assert.equal(t.revoked, false);
    assert.equal(reg.liveCount(), 1);

    const r = await ident.ensureFamilyId();
    assert.equal(r.ok, false);
    assert.equal(r.revokedTransports, 1, '拒绝必须撤销已登记传输');
    assert.equal(t.revoked, true);
    assert.equal(t.revokeCode, 'NO_SESSION');
    assert.equal(reg.liveCount(), 0);

    await assert.rejects(() => t.push([{familyId: FID, month: MONTH, subject: 'cn',
      correct: 18, total: 20, savedAt: AT}]), /TRANSPORT_REVOKED/);
    await assert.rejects(() => t.pull(MONTH), /TRANSPORT_REVOKED/);
    assert.equal(fakeRdb.inserted.length, 0, '撤销后一行都不能落库');

    const again = mrc.createProductionMonthlyTransport({rdb: fakeRdb(), familyId: FID, month: MONTH, createdBy: UID});
    assert.equal(again.available, false, '拒绝后不得「重建即复活」');
    assert.match(String(again.reason), /TRANSPORT_REVOKED/);
  } finally { restore(); }
});

test('UG-G7 401/403 归类为 NO_SESSION（拒绝）而不是 NETWORK（离线）', () => {
  const src = readFileSync(path.join(V6, 'r5', 'identity.mjs'), 'utf8');
  assert.match(src, /res\.status === 401 \|\| res\.status === 403\)\s*throw new IdentityError\('NO_SESSION'/,
    '401/403 必须走拒绝分支，不能落到 NETWORK');
  assert.match(src, /new IdentityError\('NETWORK'/, '只有取成员行的网络失败才是 NETWORK');
});

test('UG-G8 页面不再用启动器同步标记授权上传：三页都以本轮在线结果为准', () => {
  for (const f of ['monthly-assessment.html', 'makeup-assessment.html', 'monthly-assessment-hub.html']) {
    const src = readFileSync(path.join(V6, f), 'utf8');
    assert.doesNotMatch(src, /uploadAllowed:\s*globalThis\.__V6_FAMILY_UPLOAD_ALLOWED__/,
      f + ' 不得用同步全局标记决定上传');
    assert.match(src, /canUpload\s*=\s*fam\.uploadAllowed === true && !fam\.offline/,
      f + ' 必须以本轮在线身份结果为准');
    assert.match(src, /uploadAllowed:\s*canUpload/, f + ' 传输必须显式收到本轮结果');
  }
});

test('UG-G9 真实执行启动器：旧缓存 + 旧会话回执同时存在时，闸门仍为 false', () => {
  // 复现主管点名的攻击面：localStorage 有旧 uid 缓存、sessionStorage 有旧「已验证」回执，
  // 二者一致 —— 旧实现此时会在**异步验证前**把闸门置 true。
  const s = mem();
  seedVerified(s);
  const sess = mem();
  sess.setItem('v6-family-online-verified', JSON.stringify({uid: UID, at: Date.now()}));
  const win = {
    localStorage: s, sessionStorage: sess,
    location: {replace() { win.__navigated = true; }, href: 'http://127.0.0.1/x.html'},
  };
  const src = readFileSync(path.join(V6, 'v6-family-boot.js'), 'utf8');
  new Function('window', 'localStorage', 'sessionStorage', src)(win, s, sess);
  assert.equal(win.__V6_FAMILY_UPLOAD_ALLOWED__, false, '异步验证完成前不得开放上传');
  assert.equal(sess.getItem('v6-family-online-verified') !== null, true, '旧回执仅作留痕，不再参与授权');
  assert.equal(win.__navigated, undefined, '未验证前不得触发刷新跳转');
});
