// REWORK-04 / P0-2 isolation tests for V6 monthly assessment candidate.
// 指令 7335700216: real completion records drive gating + make-up; four-subject
// unification; English adapted; no URL passGate; monthly/family/cloud-scoped scores.
// Node-only; no network, no production storage, no GitHub writes.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sandbox = {window: {}, console, Date, Math, JSON, Number, Array, Object, String, Set};
sandbox.globalThis = sandbox;
runInNewContext(readFileSync(path.join(root, 'v6/monthly-assessment-data.js'), 'utf8'), sandbox);
runInNewContext(readFileSync(path.join(root, 'v6/monthly-assessment-core.js'), 'utf8'), sandbox);
const D = sandbox.window.V6_MONTHLY_DATA, C = sandbox.window.V6MonthlyAssessment;
let pass = 0; const ok = n => {pass++; console.log('  PASS', n);};
const schedule = (() => {
  const src = readFileSync(path.join(root, 'v6/november-subject-schedule.js'), 'utf8');
  const json = src.slice(src.indexOf('{'), src.lastIndexOf('}') + 1);
  return JSON.parse(json);
})();

// ---- REWORK-03 baseline checks retained -----------------------------------
for (const id of ['cn','ma','sc']) {
  const s = D.subjects[id];
  assert.equal(s.questions.length, 20, id);
  for (const q of s.questions) {
    assert.ok(q.day >= 1 && q.day <= 30 && q.lesson >= 1 && q.lesson <= 17);
    assert.ok(q.point && q.q && q.explain && Array.isArray(q.choices) && q.choices.length === 3);
    const day = schedule.days.find(d => d.day === q.day);
    const key = {cn:'chinese', ma:'math', sc:'science'}[id];
    assert.ok(day.subjects.includes({cn:'语文',ma:'数学',sc:'科学'}[id]));
    assert.equal(day.lesson[key], q.lesson);
  }
}
ok('语数科各20题逐题对齐 11 月真实排课；英语沿用现有试卷');
assert.equal(C.monthlyExamDay(new Date('2026-11-30T10:00:00+08:00')), true);
assert.equal(C.monthlyExamDay(new Date('2026-11-29T10:00:00+08:00')), false);
assert.equal(C.officialAllowed(new Date('2026-11-22T10:00:00+08:00')), true);
assert.equal(C.officialAllowed(new Date('2026-11-23T10:00:00+08:00')), false);
ok('月末跨月 + 周日优先规则沿用 V6 原样');

function makeState(days) {
  const subjects = {};
  for (const [day, cnList] of days) subjects['2026-11-' + String(day).padStart(2,'0')] =
    Object.fromEntries(cnList.map(cn => [cn, '2026-11-25T10:00:00Z']));
  return {records: [], v6Course: {subjects, completedDays: {}, remoteRestored: {}}};
}
function allDoneState() {
  const map = new Map();
  for (const d of schedule.days) map.set(d.day, [...d.subjects]);
  return makeState([...map.entries()]);
}

// ---- REWORK-04 #1: completion actually gates assessment -------------------
const endMonth = new Date('2026-11-30T10:00:00+08:00');
const g0 = C.assessmentDayLocked(endMonth, {state: makeState([]), schedule});
assert.equal(g0.locked, true);
assert.equal(g0.reason, 'COURSE_NOT_COMPLETE');
assert.equal(g0.calendar, true);
const partial = makeState([[1,['英语','科学']],[2,['语文','数学']]]);
const g1 = C.assessmentDayLocked(endMonth, {state: partial, schedule});
assert.equal(g1.locked, true);
assert.equal(g1.completion.subjects.en.complete, false);
ok('11/30 月末但四科未完成 → 仍锁定，继续学习（真实读取 V6 完成记录）');

const full = allDoneState();
const g2 = C.assessmentDayLocked(endMonth, {state: full, schedule});
assert.equal(g2.locked, false);
assert.equal(g2.reason, 'UNLOCKED');
for (const id of C.SUBJECT_IDS) assert.equal(g2.completion.subjects[id].complete, true);
ok('四科全部完成后月末开放月测；四科状态统一（含英语）');

assert.equal(C.assessmentDayLocked(new Date('2026-11-22T10:00:00+08:00'), {state: makeState([]), schedule}).locked, true);
// REWORK-06 强化契约：跨月补完全部课程后立即开放原月份月测（12/1 已补完 → UNLOCKED）；
// 12/1 未补完则仍锁定 COURSE_NOT_COMPLETE（继续学习），不误触发月测。
const g3 = C.assessmentDayLocked(new Date('2026-12-01T10:00:00+08:00'), {state: full, schedule});
assert.equal(g3.locked, false, '12/1 跨月补完立即开放原月份月测');
assert.equal(g3.reason, 'UNLOCKED');
const g3incomplete = C.assessmentDayLocked(new Date('2026-12-01T10:00:00+08:00'), {state: makeState([]), schedule});
assert.equal(g3incomplete.locked, true, '12/1 未补完仍锁定继续学习');
assert.equal(g3incomplete.reason, 'COURSE_NOT_COMPLETE');
ok('周日但未完成仍锁定；12/1 补完开放月测/未补完继续学习');

// ---- REWORK-04 #2: crossMonthRemaining READS real V6 records ---------------
const plan = C.crossMonthRemaining(schedule, [], undefined, {state: full, schedule});
assert.equal(plan.source, 'v6-store');
assert.equal(plan.remainingCount, 0);
const planPartial = C.crossMonthRemaining(schedule, [], undefined, {state: partial, schedule});
assert.equal(planPartial.source, 'v6-store');
assert.equal(planPartial.remainingCount, 56);
assert.ok(planPartial.remaining.every(r => ['cn','ma','en','sc'].includes(r.subject)));
assert.equal(planPartial.remaining.some(r => r.subject === 'en' && r.day === 1), false);
ok('跨月补课真实读取 v6Course 完成记录驱动清单；英语既有中文记录适配');

// ---- REWORK-04 #3: scores carry month + family scope + cloud-sync plan -----
const paper = D.subjects.cn;
const result = C.scorePaper('cn', paper.questions.map(() => true), paper);
const m = new Map();
const storage = {getItem:k => m.has(k) ? m.get(k) : null, setItem:(k,v) => m.set(k,String(v)), removeItem:k => m.delete(k)};
const saved = C.monthlyRecord('cn', result, {storage, passGate: undefined, familyId: 'fam-A'});
// 强化契约：月测成绩按 family|month 命名空间隔离，避免跨家庭/跨月覆盖（旧裸 key 已被取代）
assert.equal(saved.key, 'v6-cn-monthly-exam-v1:2026-11:fam-A');
assert.equal(saved.record.month, '2026-11');
assert.equal(saved.record.familyId, 'fam-A');
assert.equal(saved.record.familyScope, 'v6-family-scope:fam-A');
assert.equal(saved.record.passGate, undefined);
assert.equal(saved.record.conflict, 'PASS_GATE_UNDEFINED_IN_V6');
// 强化契约：月度成绩只存独立命名空间 key（含 :family/:month 标记），
// 云同步改为真实隔离网关 submitAndSync（R6-6/R6-7 覆盖，未配置 fail-closed），
// 旧的"声明式 cloudSyncPlan"已被真实传输取代。
assert.equal(m.get(saved.key + ':family'), 'fam-A');
assert.equal(m.get(saved.key + ':month'), '2026-11');
assert.equal(C.createCloudTransport({}).available, false, '未配置网关 fail-closed');
assert.equal([...m.keys()].some(k => /weekly|study|growth-v2-live/.test(k)), false);
C.monthlyRecord('cn', result, {storage, passGate: undefined, familyId: 'fam-B'});
assert.equal(C.readMonthlyScores(storage, 'fam-A').cn.familyId, 'fam-A');
assert.equal(C.readMonthlyScores(storage, 'fam-B').cn.familyId, 'fam-B');
ok('月测记录含月份/家庭隔离/追加式云同步计划；不写生产云、不覆盖周测');

// 强化契约：显式家长配置阈值才判定 pass；缺家庭身份一律拒绝（不写无名记录）
const noFamily = C.monthlyRecord('ma', result, {storage, passGate: 90});
assert.equal(noFamily.saved, false);
assert.equal(noFamily.reason, 'FAMILY_ID_REQUIRED');
const gated = C.monthlyRecord('ma', result, {storage, passGate: 90, familyId: 'fam-A'});
assert.equal(gated.record.pass, true);
assert.equal(gated.record.passGate, 90);
assert.equal(C.monthlyRecord('sc', result, {preview:true, storage}).saved, false);
ok('阈值仍仅家长可配、默认留空；缺家庭拒绝、预览不保存');

// ---- REWORK-04 #4: URL passGate cannot authorise ---------------------------
const html = readFileSync(path.join(root, 'v6/monthly-assessment.html'), 'utf8');
assert.equal(/q\.get\(['"]passGate['"]\)/.test(html), false);
const noFam2 = C.monthlyRecord('cn', result, {storage});
assert.equal(noFam2.saved, false);
assert.equal(noFam2.reason, 'FAMILY_ID_REQUIRED');
const undecided = C.monthlyRecord('cn', result, {storage, familyId: 'fam-A'});
assert.equal(undecided.record.pass, undefined);
assert.equal(undecided.record.conflict, 'PASS_GATE_UNDEFINED_IN_V6');
ok('禁止 URL passGate 作为家长授权；阈值未定先留空且必须带家庭身份');

// ---- REWORK-04 #5: 换设备（隔离存储）不串档 --------------------------------
const m2 = new Map();
const storage2 = {getItem:k => m2.has(k) ? m2.get(k) : null, setItem:(k,v) => m2.set(k,String(v)), removeItem:k => m2.delete(k)};
C.monthlyRecord('cn', result, {storage: storage2, passGate: undefined, familyId: 'fam-A'});
assert.ok([...m.keys()].some(k=>k==='v6-cn-monthly-exam-v1:2026-11:fam-A'), 'fam-A 命名空间存在');
assert.ok([...m.keys()].some(k=>k==='v6-cn-monthly-exam-v1:2026-11:fam-B'), 'fam-B 命名空间存在');
assert.equal([...m.keys()].filter(k=>k==='v6-cn-monthly-exam-v1').length, 0, '不得写裸 key');
assert.ok([...m2.keys()].some(k=>k.endsWith(':fam-A')), '新设备独立存储不串档');
assert.equal([...m2.keys()].filter(k=>k==='v6-cn-monthly-exam-v1').length, 0, '不得写裸 key');
ok('换设备使用独立隔离存储，月测成绩不串档');

const best = C.weeklyGateView([{cn:6,ma:5,en:4,sc:6},{cn:4,ma:6,en:6,sc:5}], [{subject:'英语',correct:5}]);
assert.deepEqual(best.best, {cn:6,ma:6,en:6,sc:6});
assert.equal(best.passed, true);
assert.equal(C.weeklyGateView([{cn:5,ma:5,en:4,sc:5}]).passed, false);
ok('80% 周测闸门与取最佳/不降低规则未改');

console.log(`\nPASS: REWORK-04 P0-2 V6 monthly candidate ${pass}/${pass} checks`);
