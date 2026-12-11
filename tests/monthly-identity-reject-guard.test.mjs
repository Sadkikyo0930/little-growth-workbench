/**
 * 身份拒绝语义 + 月测读回推导 + 跨月日键隔离（AGO-WB-REAL-002 / 2026-12-11）
 *
 * 对应 SUPERVISOR 7610862634 的四项点名缺陷，每项至少一条可复现断言：
 *   1. `v6-family-identity.mjs`：明确拒绝（NO_SESSION/NO_MEMBER）后不得回退旧家庭缓存；
 *      缓存必须绑定 uid；暂时离线只允许本机只读且禁止上传；隔离 resolver 不得在正式路径被信任。
 *   2. `fromRow`：不信任 `record_data.score/passGate`，按「答对数/总题数」推导并固定 80%；
 *      科目必须与行一致。
 *   3. `pull`：按月份过滤 + 分页，历史行不会把新月成绩挤掉。
 *   4. 数字日键跨月补课不得覆盖不同月份的同日旧档。
 *
 * 全部用仓库内真实模块，不依赖机器绝对路径，不访问网络。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const V6 = path.join(ROOT, 'v6');

function vmRun(file, sandbox) {
  const src = readFileSync(file, 'utf8');
  const fn = new Function('window', 'localStorage', 'globalThis', src + '\n;return window;');
  return fn(sandbox, sandbox.localStorage, sandbox);
}
function loadCore() { const w = {}; vmRun(path.join(V6, 'monthly-assessment-core.js'), w); return w.V6MonthlyAssessment; }
function mem() {
  const m = new Map();
  return {getItem: k => (m.has(String(k)) ? m.get(String(k)) : null),
    setItem: (k, v) => m.set(String(k), String(v)), removeItem: k => m.delete(String(k)), _map: m};
}

const ident = await import('../v6/v6-family-identity.mjs');
const mrc = await import('../v6/r5/monthly-records-client.mjs');

const FID = 'iso-family-irg01';
const UID = 'uid-aaaa-1111';
const AT = '2026-12-11T05:30:00.000Z';

function seedVerified(s, {uid = UID, familyId = FID} = {}) {
  s.setItem('v6-family-id', familyId);
  s.setItem('v6-family-id-source', 'growth_family_members');
  s.setItem('v6-family-id-at', AT);
  if (uid) s.setItem('v6-family-id-uid', uid);
  s.setItem('v6-family-scope:active', familyId);
}
function withGlobals({iso, storage, resolver}) {
  const prev = {iso: globalThis.__V6_TEST_BASE_URL__, ls: globalThis.localStorage,
    res: globalThis.__V6_IDENTITY_RESOLVER__};
  if (iso) globalThis.__V6_TEST_BASE_URL__ = 'http://127.0.0.1:8787';
  else delete globalThis.__V6_TEST_BASE_URL__;
  globalThis.localStorage = storage;
  if (resolver) globalThis.__V6_IDENTITY_RESOLVER__ = resolver;
  else delete globalThis.__V6_IDENTITY_RESOLVER__;
  return () => {
    if (prev.iso === undefined) delete globalThis.__V6_TEST_BASE_URL__; else globalThis.__V6_TEST_BASE_URL__ = prev.iso;
    if (prev.ls === undefined) delete globalThis.localStorage; else globalThis.localStorage = prev.ls;
    if (prev.res === undefined) delete globalThis.__V6_IDENTITY_RESOLVER__; else globalThis.__V6_IDENTITY_RESOLVER__ = prev.res;
  };
}

// ---------- 1. 身份：拒绝 / 离线 / 注入 ----------

test('IRG-I1 正式路径不信任注入 resolver：即使返回 ok 也不写缓存、不返回 ok', async () => {
  const s = mem();
  const restore = withGlobals({iso: false, storage: s,
    resolver: async () => ({ok: true, familyId: FID, uid: UID})});
  try {
    const r = await ident.ensureFamilyId();
    assert.equal(r.ok, false, '正式路径不得采信注入 resolver');
    assert.equal(s.getItem('v6-family-id'), null, '不得写入任何身份缓存');
    assert.equal(s.getItem('v6-family-id-source'), null);
  } finally { restore(); }
});

test('IRG-I2 NO_SESSION 明确拒绝：清除已验证缓存且不回退', async () => {
  const s = mem();
  seedVerified(s);
  const restore = withGlobals({iso: true, storage: s,
    resolver: async () => ({ok: false, code: 'NO_SESSION'})});
  try {
    const r = await ident.ensureFamilyId();
    assert.equal(r.ok, false, '拒绝后不得返回 ok:true');
    assert.equal(r.familyId, null);
    assert.equal(r.code, 'NO_SESSION');
    assert.equal(r.cacheCleared, true);
    assert.equal(s.getItem('v6-family-id'), null, '旧家庭缓存必须被清除');
    assert.equal(s.getItem('v6-family-id-uid'), null);
    assert.equal(s.getItem('v6-family-scope:active'), null);
  } finally { restore(); }
});

test('IRG-I3 NO_MEMBER 明确拒绝：同样清缓存，不返回旧家庭', async () => {
  const s = mem();
  seedVerified(s, {familyId: 'other-family-9999'});
  const restore = withGlobals({iso: true, storage: s,
    resolver: async () => ({ok: false, code: 'NO_MEMBER'})});
  try {
    const r = await ident.ensureFamilyId();
    assert.equal(r.ok, false);
    assert.equal(r.code, 'NO_MEMBER');
    assert.equal(s.getItem('v6-family-id'), null);
  } finally { restore(); }
});

test('IRG-I4 暂时离线：绑定 uid 的缓存可用，但 uploadAllowed=false / offline=true', async () => {
  const s = mem();
  seedVerified(s);
  const restore = withGlobals({iso: true, storage: s,
    resolver: async () => ({ok: false, code: 'NETWORK'})});
  try {
    const r = await ident.ensureFamilyId();
    assert.equal(r.ok, true);
    assert.equal(r.familyId, FID);
    assert.equal(r.offline, true);
    assert.equal(r.localOnly, true);
    assert.equal(r.uploadAllowed, false, '离线不得上传');
    assert.equal(s.getItem('v6-family-id'), FID, '离线不得清缓存');
  } finally { restore(); }
});

test('IRG-I5 旧缓存没有 uid：不算已验证身份，离线也不可用', async () => {
  const s = mem();
  seedVerified(s, {uid: null});
  const restore = withGlobals({iso: false, storage: s, resolver: null});
  try {
    const r = await ident.ensureFamilyId();
    assert.equal(r.ok, false, '无 uid 绑定的缓存不得作为离线身份');
    assert.equal(r.familyId, null);
    assert.equal(ident.cachedVerified(s), null);
  } finally { restore(); }
});

test('IRG-I6 隔离夹具缓存（老板试玩种子）不因一次拒绝被清掉', async () => {
  const s = mem();
  s.setItem('v6-family-id', 'm80flow20261210');
  s.setItem('v6-family-id-source', 'isolated-fixture');
  s.setItem('v6-family-id-at', AT);
  s.setItem('v6-family-scope:active', 'm80flow20261210');
  const restore = withGlobals({iso: true, storage: s,
    resolver: async () => ({ok: false, code: 'NO_SESSION'})});
  try {
    const r = await ident.ensureFamilyId();
    assert.equal(r.ok, false);
    assert.equal(r.cacheCleared, false, '夹具缓存不属于正式来源，不得清除');
    assert.equal(s.getItem('v6-family-id'), 'm80flow20261210', '试玩种子必须保留');
  } finally { restore(); }
});

test('IRG-I7 隔离宿主解析成功：写夹具来源 + uploadAllowed=true', async () => {
  const s = mem();
  const restore = withGlobals({iso: true, storage: s,
    resolver: async () => ({ok: true, familyId: FID, uid: UID})});
  try {
    const r = await ident.ensureFamilyId();
    assert.equal(r.ok, true);
    assert.equal(r.uploadAllowed, true);
    assert.equal(s.getItem('v6-family-id-source'), 'isolated-fixture');
    assert.equal(s.getItem('v6-family-id'), FID);
  } finally { restore(); }
});

test('IRG-I8 启动器不再「无校验直接 ready」：源码里没有绕过 ensureFamilyId 的 ok:true 快路', () => {
  const boot = readFileSync(path.join(V6, 'v6-family-boot.js'), 'utf8');
  assert.doesNotMatch(boot, /READY__\s*=\s*Promise\.resolve\(\{\s*ok:\s*true/,
    '启动器不得在未校验时把 READY 置为 ok:true');
  assert.match(boot, /__V6_FAMILY_UPLOAD_ALLOWED__\s*=\s*false/, '上传闸门默认关闭');
  assert.match(boot, /ensureFamilyIdForPage/, '必须走统一身份解析');
});

// ---------- 2. fromRow 推导 ----------

const MONTH = '2026-12';
function row(over = {}, data = {}) {
  const base = {
    record_id: 'v6-monthly-' + FID + '-' + MONTH + '-cn-5of6',
    family_id: FID, record_type: 'monthly-exam', subject: '语文', learning_day: null,
    record_data: {version: 1, source: 'v6-monthly', month: MONTH, subject: 'cn',
      correct: 5, total: 6, score: 100, passGate: 0.5, savedAt: '2026-12-11T05:00:00.000Z',
      familyId: FID, ...data},
  };
  return {...base, ...over};
}

test('IRG-R1 fromRow 不采信自报 score：5/6 推导为 83.33，而不是 100 或 80', () => {
  const rec = mrc.fromRow(row(), {familyId: FID, month: MONTH});
  assert.ok(rec);
  assert.equal(rec.score, 83.33);
  assert.equal(rec.ratio, 0.8333);
  assert.equal(rec.passed, true);
});

test('IRG-R2 fromRow 固定 80% 闸门：4/5=80% 通过，5/6 与 4/5 的 passGate 都是 0.8', () => {
  const a = mrc.fromRow(row({record_data: {...row().record_data, correct: 4, total: 5}}),
    {familyId: FID, month: MONTH});
  const b = mrc.fromRow(row(), {familyId: FID, month: MONTH});
  assert.equal(a.passGate, 0.8);
  assert.equal(b.passGate, 0.8);
  assert.equal(a.passed, true);
  assert.equal(mrc.fromRow(row({record_data: {...row().record_data, correct: 3, total: 5}}),
    {familyId: FID, month: MONTH}).passed, false);
  assert.equal(mrc.fromRow(row({record_data: {...row().record_data, correct: 4, total: 5}}),
    {familyId: FID, month: MONTH}).passed, true, '4/5 恰好 80%，必须通过');
});

test('IRG-R3 fromRow 科目必须与行一致：行写「数学」而 data 写 cn → 丢弃', () => {
  assert.equal(mrc.fromRow(row({subject: '数学'}), {familyId: FID, month: MONTH}), null);
  assert.ok(mrc.fromRow(row({subject: '语文'}), {familyId: FID, month: MONTH}));
});

test('IRG-R4 fromRow 拒绝带 learning_day 的月测行（旧英语月测形状不混入）', () => {
  assert.equal(mrc.fromRow(row({learning_day: 30}), {familyId: FID, month: MONTH}), null);
});

test('IRG-R5 fromRow 月份不符/家庭不符一律丢弃', () => {
  assert.equal(mrc.fromRow(row(), {familyId: FID, month: '2026-11'}), null);
  assert.equal(mrc.fromRow(row({family_id: 'other-family-9999'}), {familyId: FID, month: MONTH}), null);
});

// ---------- 3. pull 月份过滤 + 分页 ----------

function fakeRdb(pages) {
  const calls = [];
  return {
    calls,
    from(table) {
      const st = {table, filters: [], range: null, order: null};
      calls.push(st);
      const q = {
        select() { return q; },
        eq(c, v) { st.filters.push(['eq', c, v]); return q; },
        like(c, v) { st.filters.push(['like', c, v]); return q; },
        order(c, o) { st.order = [c, o]; return q; },
        range(a, b) { st.range = [a, b]; return q; },
        limit(n) { st.limit = n; return q; },
        then(res, rej) { return Promise.resolve({data: pages.shift() || [], error: null}).then(res, rej); },
      };
      return q;
    },
  };
}

test('IRG-P1 pull 用 record_id 月份前缀过滤并按页拉取，历史行不会挤掉新月', async () => {
  const mk = (i) => row({record_id: 'v6-monthly-' + FID + '-' + MONTH + '-cn-' + i + 'of20',
    record_data: {...row().record_data, correct: i, total: 20}});
  const page1 = Array.from({length: mrc.PULL_PAGE_SIZE}, (_, i) => mk(i % 20));
  const page2 = [mk(19), mk(18)];
  const rdb = fakeRdb([page1, page2]);
  const t = mrc.createProductionMonthlyTransport({rdb, familyId: FID, month: MONTH, createdBy: UID});
  assert.equal(t.available, true);
  const out = await t.pull(MONTH);
  assert.equal(out.scanned, mrc.PULL_PAGE_SIZE + 2, '两页都要读到');
  assert.equal(out.records.length, mrc.PULL_PAGE_SIZE + 2);
  const first = rdb.calls[0];
  assert.deepEqual(first.filters[0], ['eq', 'family_id', FID]);
  assert.deepEqual(first.filters[1], ['eq', 'record_type', 'monthly-exam']);
  assert.deepEqual(first.filters[2], ['like', 'record_id', 'v6-monthly-' + FID + '-' + MONTH + '-%'],
    '必须按月份前缀过滤，而不是只按家庭拉全部历史');
  assert.deepEqual(first.range, [0, mrc.PULL_PAGE_SIZE - 1]);
  assert.deepEqual(rdb.calls[1].range, [mrc.PULL_PAGE_SIZE, mrc.PULL_PAGE_SIZE * 2 - 1]);
});

test('IRG-P2 pickMonthlyTransport 离线闸门：uploadAllowed=false 时连隔离/生产都不建传输', () => {
  const coreLike = {createCloudTransport: () => ({available: true, mode: 'isolated'})};
  const off = mrc.pickMonthlyTransport({core: coreLike, baseUrl: 'http://127.0.0.1:8787',
    allowedBases: ['http://127.0.0.1:8787'], familyId: FID, month: MONTH, uploadAllowed: false});
  assert.equal(off.available, false);
  assert.equal(off.reason, 'OFFLINE_NO_UPLOAD');
  const prod = mrc.pickMonthlyTransport({core: coreLike, baseUrl: '', allowedBases: [],
    familyId: FID, month: MONTH, rdb: fakeRdb([]), prodEnabled: true, createdBy: UID, uploadAllowed: false});
  assert.equal(prod.available, false);
  assert.equal(prod.reason, 'OFFLINE_NO_UPLOAD');
});

// ---------- 4. 跨月数字日键 ----------

const CN = '语文';
function schedule(month, days) { return {month, days}; }
function submission(subject = 'cn', correct = 18, total = 20, at = '2026-12-11T06:00:00.000Z') {
  return {type: 'assessment-submit', subject,
    answers: Array.from({length: total}, (_, i) => i < correct), correct, total,
    score: Math.round((correct / total) * 10000) / 100, submittedAt: at};
}

test('IRG-C1 跨月补课写月份作用域键，不覆盖同日的上月旧档', () => {
  const core = loadCore();
  const s = mem();
  const novDone = '2026-11-05T08:00:00.000Z';
  s.setItem(core.STATE_KEY, JSON.stringify({v6Course: {subjects: {'5': {[CN]: novDone}}}}));
  const dec = schedule('2026-12', [{day: 5, subjects: [CN]}]);
  const r = core.recordMakeupCompletion(s, FID, 5, 'cn', dec, submission('cn', 18, 20, '2026-12-11T06:00:00.000Z'));
  assert.equal(r.ok, true);
  assert.equal(r.saved, true, '12 月第 5 天不得因为 11 月第 5 天已完成而被判 ALREADY_COMPLETE');
  assert.equal(r.reason, undefined);
  assert.equal(r.dayKey, '2026-12:5');
  const st = JSON.parse(s.getItem(core.STATE_KEY));
  assert.equal(st.v6Course.subjects['5'][CN], novDone, '11 月同日旧档必须原样保留');
  assert.equal(st.v6Course.subjects['2026-12:5'][CN], '2026-12-11T06:00:00.000Z');
  assert.equal(st.v6Course.subjects['2026-12-05'], undefined, '不得写 ISO 日键');
});

test('IRG-C2 跨月完成度只认本月份键：11 月数字键不算 12 月完成', () => {
  const core = loadCore();
  const novDone = '2026-11-05T08:00:00.000Z';
  const state = {v6Course: {subjects: {'5': {[CN]: novDone}, '2026-12:5': {[CN]: '2026-12-11T06:00:00.000Z'}}}};
  const nov = core.completionBySubject(state, schedule('2026-11', [{day: 5, subjects: [CN]}]));
  const dec = core.completionBySubject(state, schedule('2026-12', [{day: 5, subjects: [CN]}]));
  assert.equal(nov.counts.cn, 1);
  assert.equal(dec.counts.cn, 1, '12 月只由作用域键计入一次');
  assert.ok(dec.doneKeys.has('2026-12-05-cn'));
  assert.ok(!dec.doneKeys.has('2026-11-05-cn'));
  const onlyNov = core.completionBySubject({v6Course: {subjects: {'5': {[CN]: novDone}}}},
    schedule('2026-12', [{day: 5, subjects: [CN]}]));
  assert.equal(onlyNov.counts.cn, 0, '11 月数字键不得被当成 12 月的完成记录');
});

test('IRG-C3 同月补课保持数字日键（不改变既有 1..30 口径）', () => {
  const core = loadCore();
  const s = mem();
  const nov = schedule('2026-11', [{day: 7, subjects: [CN]}]);
  const r = core.recordMakeupCompletion(s, FID, 7, 'cn', nov, submission('cn', 16, 20, '2026-11-07T09:00:00.000Z'));
  assert.equal(r.ok, true);
  assert.equal(r.saved, true);
  assert.equal(r.dayKey, '7');
  const st = JSON.parse(s.getItem(core.STATE_KEY));
  assert.equal(st.v6Course.subjects['7'][CN], '2026-11-07T09:00:00.000Z');
  assert.equal(st.v6Course.subjects['2026-11:7'], undefined);
});
