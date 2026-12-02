// REWORK-06 / P0-2 — 真实入口隔离回归：补课回写 + 真实传输适配 + 阈值参数名。
// 全部使用内存 storage / 模拟隔离网关，绝不写生产 V6 / 云 / ledger。
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sandbox = {window:{}, console, Date, Math, JSON, Number, Array, Object, String, Set, Map,
  parseInt, parseFloat, Response};
sandbox.globalThis = sandbox;
runInNewContext(readFileSync(path.join(ROOT, 'v6', 'monthly-assessment-data.js'), 'utf8'), sandbox);
runInNewContext(readFileSync(path.join(ROOT, 'v6', 'monthly-assessment-core.js'), 'utf8'), sandbox);
const C = sandbox.window.V6MonthlyAssessment;
const schedule = {month: '2026-11', days: [
  {day: 28, subjects: ['语文'], lesson: {chinese: 'L1'}},
  {day: 29, subjects: ['数学'], lesson: {math: 'L2'}},
]};
function mem() { const m = new Map(); return {getItem: k => m.has(k) ? m.get(k) : null,
  setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), _m: m}; }
function seeded(family = 'fam-alpha') {
  const s = mem();
  s.setItem('v6-family-scope:active', family);
  s.setItem(C.STATE_KEY, JSON.stringify({v6Course: {subjects: {'2026-11-28': {语文: '2026-11-28T09:00:00.000Z'}}}}));
  return s;
}

test('R6-1 补课真正回写 v6Course.subjects[原月][科目]，不是只有 URL', () => {
  const s = seeded();
  const r = C.recordMakeupCompletion(s, 'fam-alpha', 29, 'ma', schedule,
    {completion: {passed: true, completedAt: '2026-12-01T10:00:00.000Z'}});
  assert.equal(r.ok, true); assert.equal(r.saved, true);
  const state = JSON.parse(s.getItem(C.STATE_KEY));
  assert.equal(state.v6Course.subjects['2026-11-29']['数学'], '2026-12-01T10:00:00.000Z');
  assert.ok(state.v6Course.makeupAudit['2026-11-29-ma'], '回写带审计键');
});

test('R6-2 补课幂等：已完成不重复写，不覆盖原时间', () => {
  const s = seeded();
  C.recordMakeupCompletion(s, 'fam-alpha', 29, 'ma', schedule,
    {completion: {passed: true, completedAt: '2026-12-01T10:00:00.000Z'}});
  const r2 = C.recordMakeupCompletion(s, 'fam-alpha', 29, 'ma', schedule,
    {completion: {passed: true, completedAt: '2026-12-02T11:00:00.000Z'}});
  assert.equal(r2.ok, true); assert.equal(r2.saved, false); assert.equal(r2.already, true);
  const state = JSON.parse(s.getItem(C.STATE_KEY));
  assert.equal(state.v6Course.subjects['2026-11-29']['数学'], '2026-12-01T10:00:00.000Z');
});

test('R6-3 缺家庭 / 家庭不匹配 / 非排课科目 / 未达标 一律拒绝回写', () => {
  const s = seeded();
  assert.equal(C.recordMakeupCompletion(s, null, 29, 'ma', schedule).reason, 'FAMILY_ID_REQUIRED');
  assert.equal(C.recordMakeupCompletion(s, 'fam-beta', 29, 'ma', schedule).reason, 'FAMILY_MISMATCH');
  assert.equal(C.recordMakeupCompletion(s, 'fam-alpha', 30, 'ma', schedule).reason, 'DAY_NOT_SCHEDULED');
  assert.equal(C.recordMakeupCompletion(s, 'fam-alpha', 28, 'sc', schedule).reason, 'SUBJECT_NOT_ON_DAY');
  assert.equal(C.recordMakeupCompletion(s, 'fam-alpha', 29, 'ma', schedule,
    {completion: {score: 4, total: 6}}).reason, 'COMPLETION_NOT_VERIFIED');
  const state = JSON.parse(s.getItem(C.STATE_KEY));
  assert.equal(state.v6Course.subjects['2026-11-29'], undefined, '拒绝路径零写入');
});

test('R6-4 hub 页面真实调用回写函数（不是只设置 href）', () => {
  const hub = readFileSync(path.join(ROOT, 'v6', 'monthly-assessment-hub.html'), 'utf8');
  assert.match(hub, /recordMakeupCompletion\(localStorage,familyId,row\.day,row\.subject/,
    '补课按钮点击必须调用真实回写');
  assert.match(hub, /addEventListener\('click'/);
  assert.match(hub, /v6-family-scope:active/);
});

test('R6-5 passGate 参数名修复：页面传 passGate 生效，仍不自定阈值', () => {
  const result = {score: 90, correct: 18, total: 20};
  const a = C.monthlyRecord('cn', result, {passGate: 80, familyId: 'fam-alpha'});
  assert.equal(a.record.passGate, 80); assert.equal(a.record.pass, true);
  const b = C.monthlyRecord('cn', result, {familyId: 'fam-alpha'});
  assert.equal(b.record.passGate, undefined); assert.equal(b.record.pass, undefined);
  assert.equal(b.record.conflict, 'PASS_GAME_UNDEFINED_IN_V6'.replace('GAME', 'GATE'), '未配置时标冲突，不自定阈值');
});

test('R6-6 真实传输适配：未配置 fail-closed，生产网关被拒', () => {
  assert.equal(C.createCloudTransport({}).available, false);
  assert.equal(C.createCloudTransport({baseUrl: 'https://normal-goose.example/r5',
    fetchImpl: async () => {}, allowedBases: ['https://normal-goose.example/r5'], familyId: 'fam-alpha'}).reason,
    'PRODUCTION_GATEWAY_FORBIDDEN');
});

test('R6-7 真实传输适配：隔离网关 push/pull 实际发送家庭+月份载荷', async () => {
  const BASE = 'https://selftest.invalid/v6r5';
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({url, body: JSON.parse(init.body)});
    if (url.endsWith('/push')) return Response.json({api: 'v6_monthly_sync_push', family_id: 'fam-alpha', month: '2026-11', accepted: 1});
    return Response.json({api: 'v6_monthly_sync_pull', family_id: 'fam-alpha', month: '2026-11', records: []});
  };
  const t = C.createCloudTransport({baseUrl: BASE, fetchImpl, allowedBases: [BASE], familyId: 'fam-alpha'});
  assert.equal(t.available, true);
  const pushed = await t.push([{familyId: 'fam-alpha', month: '2026-11', subject: 'cn', score: 90}], '2026-11');
  assert.equal(pushed.ok, true); assert.equal(pushed.transmitted, 1);
  const pulled = await t.pull('2026-11'); assert.equal(pulled.ok, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.family_id, 'fam-alpha');
  assert.equal(calls[0].body.month, '2026-11');
  assert.ok(calls[0].url.startsWith(BASE));
});

test('R6-8 80% 闸门规则未改（周测 6 题 ≥5，取最佳）', () => {
  const v = C.weeklyGateView([{cn: 5, ma: 6, en: 5, sc: 4}], []);
  assert.equal(v.passed, false, '4/6 < 80% 不通过');
  const v2 = C.weeklyGateView([{cn: 5, ma: 6, en: 5, sc: 4}, {cn: 6, ma: 6, en: 5, sc: 5}], []);
  assert.equal(v2.passed, true, '取最佳后全达标才通过');
  assert.match(v2.rule, /80%/);
});

console.log('\nR6-V6-TESTS-DONE');
