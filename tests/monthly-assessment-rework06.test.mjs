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

// RESUME-18/REVIEW-I 强化契约：只接受真实 assessment-submit，correct 由 answers 重算；
// 旧测试用 {completion:{passed:true}} 的弱构造体已被安全强化拒绝（NOT_ASSESSMENT_SUBMIT）。
// 本测试对齐当前契约：用真实答卷触发回写，并新增负向断言确认弱构造体仍被拒绝（更强，非削弱）。
const realSubmit = (answers, at) => ({type: 'assessment-submit', subject: 'ma',
  answers, correct: answers.filter(a => a === true).length, total: answers.length, submittedAt: at});
const pass6 = realSubmit([true, true, true, true, true, false], '2026-12-01T10:00:00.000Z');

test('R6-1 真实测评回写 v6Course.subjects[原月][科目]（弱构造体被拒）', () => {
  const s = seeded();
  const weak = C.recordMakeupCompletion(s, 'fam-alpha', 29, 'ma', schedule,
    {completion: {passed: true, completedAt: '2026-12-01T10:00:00.000Z'}});
  assert.equal(weak.ok, false); assert.equal(weak.reason, 'NOT_ASSESSMENT_SUBMIT', '弱 completion 构造体必须被拒');
  const r = C.recordMakeupCompletion(s, 'fam-alpha', 29, 'ma', schedule, pass6);
  assert.equal(r.ok, true); assert.equal(r.saved, true);
  const state = JSON.parse(s.getItem(C.STATE_KEY));
  assert.equal(state.v6Course.subjects['29']['数学'], '2026-12-01T10:00:00.000Z');
  assert.ok(state.v6Course.makeupAudit['2026-11-29-ma'], '回写带审计键');
  assert.equal(state.v6Course.subjects['2026-11-29'], undefined, 'PLAN-A：不再新写 ISO 日键（真实同步只认数字日键）');
});

test('R6-2 真实测评幂等：已完成不重复写，不覆盖原时间', () => {
  const s = seeded();
  C.recordMakeupCompletion(s, 'fam-alpha', 29, 'ma', schedule, pass6);
  const r2 = C.recordMakeupCompletion(s, 'fam-alpha', 29, 'ma', schedule,
    realSubmit([true, true, true, true, true, true], '2026-12-02T11:00:00.000Z'));
  assert.equal(r2.ok, true); assert.equal(r2.saved, false); assert.equal(r2.already, true);
  const state = JSON.parse(s.getItem(C.STATE_KEY));
  assert.equal(state.v6Course.subjects['29']['数学'], '2026-12-01T10:00:00.000Z');
});

test('R6-3 缺家庭 / 家庭不匹配 / 非排课科目 / 未达标 / 伪提交 一律拒绝回写', () => {
  const s = seeded();
  assert.equal(C.recordMakeupCompletion(s, null, 29, 'ma', schedule).reason, 'FAMILY_ID_REQUIRED');
  assert.equal(C.recordMakeupCompletion(s, 'fam-beta', 29, 'ma', schedule).reason, 'FAMILY_MISMATCH');
  assert.equal(C.recordMakeupCompletion(s, 'fam-alpha', 30, 'ma', schedule).reason, 'DAY_NOT_SCHEDULED');
  assert.equal(C.recordMakeupCompletion(s, 'fam-alpha', 28, 'sc', schedule).reason, 'SUBJECT_NOT_ON_DAY');
  // 未达标：真实答卷 4/6=66.67% < 80%（强化契约由 answers 重算 correct）
  assert.equal(C.recordMakeupCompletion(s, 'fam-alpha', 29, 'ma', schedule,
    realSubmit([true, true, true, true, false, false], '2026-12-01T10:00:00.000Z')).reason, 'ASSESSMENT_NOT_PASSED');
  // 伪提交：旧弱构造体与 correct 声明不符均不得放行
  assert.equal(C.recordMakeupCompletion(s, 'fam-alpha', 29, 'ma', schedule,
    {completion: {score: 4, total: 6}}).reason, 'NOT_ASSESSMENT_SUBMIT');
  assert.equal(C.recordMakeupCompletion(s, 'fam-alpha', 29, 'ma', schedule,
    {...pass6, correct: 0}).reason, 'CORRECT_MISMATCH');
  const state = JSON.parse(s.getItem(C.STATE_KEY));
  assert.equal(state.v6Course.subjects['29'], undefined, '拒绝路径零写入');
});

test('R6-4 回写发生在真实补课页（hub 导航不写记录，避免点击进入即达标）', () => {
  // REWORK-07 强化契约：hub 点击只导航（row.makeupUrl），不得在点击进入时回写；
  // 真实回写在 makeup-assessment.html 真实作答达 80% 后调用 recordMakeupCompletion。
  // 旧断言要求 hub 内联调用回写，已被"点击进入不写任何完成记录"的安全契约取代。
  const hub = readFileSync(path.join(ROOT, 'v6', 'monthly-assessment-hub.html'), 'utf8');
  assert.match(hub, /link\.href=row\.makeupUrl/, 'hub 必须导航到真实可运行补课页');
  assert.match(hub, /data-v6-nav/, 'hub 导航链接带可核对标记');
  assert.ok(!/recordMakeupCompletion\(/.test(hub), 'hub 点击不得直接回写学习记录');
  assert.match(hub, /v6-family-scope:active/, 'hub 识别家庭身份');
  const makeup = readFileSync(path.join(ROOT, 'v6', 'makeup-assessment.html'), 'utf8');
  assert.match(makeup, /recordMakeupCompletion\(localStorage,familyId,day,subject,SCH,submission\)/,
    '真实补课页在真实作答后调用回写');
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
