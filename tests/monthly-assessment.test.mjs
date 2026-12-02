// REWORK-03 / P0-2 isolation tests for V6 monthly assessment candidate.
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
const schedule = {month:'2026-11', days: (() => {
  // Reuse the real schedule text without executing browser assignments as code.
  const src = readFileSync(path.join(root, 'v6/november-subject-schedule.js'), 'utf8');
  const json = src.slice(src.indexOf('{'), src.lastIndexOf('}') + 1);
  return JSON.parse(json).days;
})()};

// 1. Real course mapping for authored papers
for (const id of ['cn','ma','sc']) {
  const s = D.subjects[id];
  assert.equal(s.questions.length, 20, id);
  for (const q of s.questions) {
    assert.ok(q.day >= 1 && q.day <= 30, id + ' day');
    assert.ok(q.lesson >= 1 && q.lesson <= 17, id + ' lesson');
    assert.ok(q.point && q.q && q.explain, id + ' metadata');
    assert.ok(Array.isArray(q.choices) && q.choices.length === 3, id + ' choices');
    assert.ok(q.answer >= 0 && q.answer < q.choices.length, id + ' answer index');
    const day = schedule.days.find(d => d.day === q.day);
    const subjectName = {cn:'语文', ma:'数学', sc:'科学'}[id];
    const scheduleKey = {cn:'chinese', ma:'math', sc:'science'}[id];
    assert.ok(day.subjects.includes(subjectName), `${id} day ${q.day} must be a real ${subjectName} lesson day`);
    assert.equal(day.lesson[scheduleKey], q.lesson, `${id} lesson ${q.lesson} must match real schedule day ${q.day}`);
  }
}
ok('语数科各20题：课程日/课次与 V6 11月真实排课逐题一致，均含知识点与解析');

assert.equal(D.subjects.en.status, 'EXISTING_V6_PAPER');
assert.equal(D.subjects.en.paper, './english-monthly-assessment.html');
assert.equal(D.subjects.en.questions, 20);
ok('英语沿用现有 V6 试卷，不复制、不改写');

// 2. Schedule rules (V6 verbatim) and Sunday priority
assert.equal(C.monthlyExamDay(new Date('2026-11-30T10:00:00+08:00')), true);
assert.equal(C.monthlyExamDay(new Date('2026-11-29T10:00:00+08:00')), false);
assert.equal(C.officialAllowed(new Date('2026-11-22T10:00:00+08:00')), true);
assert.equal(C.officialAllowed(new Date('2026-11-23T10:00:00+08:00')), false);
assert.equal(C.assessmentDayLocked(new Date('2026-11-30T10:00:00+08:00')), true);
ok('月末 = 明天中午跨月；周日优先 >= 2026-11-22；评测日锁定两科学习');

// 3. Score + independent record + configurable gate
const paper = D.subjects.cn;
const result = C.scorePaper('cn', paper.questions.map(() => true), paper);
assert.deepEqual({score:result.score, correct:result.correct, total:result.total}, {score:100, correct:20, total:20});
const m = new Map();
const storage = {getItem:k => m.has(k) ? m.get(k) : null, setItem:(k,v) => m.set(k,String(v)), removeItem:k => m.delete(k)};
const saved = C.monthlyRecord('cn', result, {storage, passGate: undefined});
assert.equal(saved.saved, true);
assert.equal(saved.key, 'v6-cn-monthly-exam-v1');
assert.equal(saved.record.passGate, undefined);
assert.equal(saved.record.pass, undefined);
assert.equal(saved.record.conflict, 'PASS_GATE_UNDEFINED_IN_V6');
assert.equal([...m.keys()].some(k => /weekly|study|growth-v2-live/.test(k)), false);
const gated = C.monthlyRecord('ma', result, {storage, passGate: 90});
assert.equal(gated.record.pass, true);
assert.equal(C.monthlyRecord('sc', result, {preview:true, storage}).saved, false);
assert.equal(C.readMonthlyScores(storage).cn.score, 100);
ok('月测独立成绩键；默认阈值留空不判定；可配置阈值；预览不保存；不碰周测/学习记录');

// 4. Cross-month make-up keeps old-month lessons
const plan = C.crossMonthRemaining(schedule, ['2026-11-02-chinese','2026-11-02-math']);
assert.equal(plan.remainingCount, 58);
assert.equal(plan.remaining[0].key, '2026-11-01-english');
ok('跨月补课：保留旧月未完成 58 课次，不凭空清空');

// 5. Existing weekly gate unchanged
const best = C.weeklyGateView([{cn:6,ma:5,en:4,sc:6},{cn:4,ma:6,en:6,sc:5}], [{subject:'英语',correct:5}]);
assert.deepEqual(best.best, {cn:6,ma:6,en:6,sc:6});
assert.equal(best.passed, true);
const weak = C.weeklyGateView([{cn:5,ma:5,en:4,sc:5}]);
assert.equal(weak.passed, false);
ok('80% 周测闸门与取最佳/不降低规则未改');

console.log(`\nPASS: REWORK-03 P0-2 V6 monthly candidate ${pass}/${pass} checks`);
