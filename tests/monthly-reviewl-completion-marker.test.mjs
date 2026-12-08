// REVIEW-L 7510791476 第1项 — 完成标识透传（修复「已回写指定日完成：undefined」）
// 真实 core + 真实题库；不改 80% 闸门、不改最佳覆盖规则、不自定月测阈值。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { loadMonthlyCore } from '../v6/monthly-flow-reviewf.mjs';
import { submitMakeupAttempt, questionsForWiring } from '../v6/monthly-flow-wiring.mjs';
import { submitCourseAttempt } from '../v6/monthly-flow-browser.mjs';

const { C, D, S } = loadMonthlyCore();
function loadGlobals(file) {
  const ctx = { window: {} }; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.resolve('v6', file), 'utf8'), ctx);
  return ctx.window;
}
const SUP = loadGlobals('cn-daily-supplement.js').V6_CN_DAILY_SUPPLEMENT;
function cnData(day) {
  const sup = (SUP && SUP.days && SUP.days[String(day)]) || null;
  if (!sup) return D;
  return { ...D, subjects: { ...D.subjects, cn: { ...(D.subjects.cn || {}),
    questions: [...((D.subjects.cn || {}).questions || []), ...(sup.questions || [])] } } };
}
const FAMILY = 'iso-family-reviewl-marker';
const MONTH = '2026-11';

function mem() {
  const m = new Map();
  return { getItem: k => (m.has(String(k)) ? m.get(String(k)) : null),
    setItem: (k, v) => m.set(String(k), String(v)), removeItem: k => m.delete(String(k)), _map: m };
}
function build(subject, day, correctCount) {
  const g = questionsForWiring(C, subject, day, D, SUP);
  assert.equal(g.ok, true, '题库非空 ' + subject + '-' + day);
  const selected = g.questions.map((q, i) => (i < correctCount ? Number(q.answer) : (Number(q.answer) + 1) % q.choices.length));
  const answers = g.questions.map((q, i) => selected[i] === Number(q.answer));
  return { selected, count: g.count, submission: { type: 'assessment-submit', subject,
    answers, correct: answers.filter(Boolean).length, total: g.count,
    score: answers.filter(Boolean).length * 5, submittedAt: '2026-12-08T09:00:00Z' } };
}

test('RL-1 高分交卷：completion 透传真实 key/iso/completedAt，无 undefined', () => {
  const st = mem();
  const { selected, submission } = build('cn', 2, 99);
  const r = submitMakeupAttempt(C, { storage: st, familyId: FAMILY, month: MONTH, day: 2,
    subject: 'cn', submission, selected, schedule: S, D, cnSupplement: SUP });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.completion.ok, true);
  assert.equal(r.completion.key, '2026-11-02-cn');
  assert.equal(r.completion.iso, '2026-11-02');
  assert.equal(r.completion.already, false);
  assert.match(r.completion.completedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(JSON.stringify(r.completion).includes('undefined'), false);
});

test('RL-2 同课次重复达标：already=true、key 不变、completedAt 不覆盖、best 提升', () => {
  const st = mem();
  const first = build('cn', 23, 5); // 5/6 = 83.33%（既有 80% 闸门通过）
  const r1 = submitMakeupAttempt(C, { storage: st, familyId: FAMILY, month: MONTH, day: 23,
    subject: 'cn', submission: first.submission, selected: first.selected, schedule: S, D, cnSupplement: SUP });
  assert.equal(r1.ok, true);
  assert.equal(r1.completion.ok, true);
  assert.equal(r1.completion.already, false);
  const at1 = r1.completion.completedAt;
  const second = build('cn', 23, 6);
  const r2 = submitMakeupAttempt(C, { storage: st, familyId: FAMILY, month: MONTH, day: 23,
    subject: 'cn', submission: second.submission, selected: second.selected, schedule: S, D, cnSupplement: SUP });
  assert.equal(r2.ok, true);
  assert.equal(r2.completion.ok, true);
  assert.equal(r2.completion.already, true);
  assert.equal(r2.completion.key, '2026-11-23-cn');
  assert.equal(r2.completion.completedAt, at1, '完成时间不被重复交卷覆盖');
  assert.equal(r2.completion.best.correct, 6, '审计保存最佳 6/6');
});

test('RL-3 低分交卷：completion.ok=false、无 key（页面不得渲染 undefined）', () => {
  const st = mem();
  const { selected, submission } = build('cn', 25, 4); // 4/6 = 66.7%
  const r = submitMakeupAttempt(C, { storage: st, familyId: FAMILY, month: MONTH, day: 25,
    subject: 'cn', submission, selected, schedule: S, D, cnSupplement: SUP });
  assert.equal(r.ok, true, 'attempt 仍单独记录');
  assert.equal(r.completion.ok, false);
  assert.equal(r.completion.reason, 'ASSESSMENT_NOT_PASSED');
  assert.equal(r.completion.key, null);
  assert.equal(r.completion.already, false);
  assert.equal(JSON.stringify(r.completion).includes('undefined'), false);
});

test('RL-4 直接调用真实流程模块：submitCourseAttempt 与页面同一份返回契约', () => {
  const st = mem();
  const { selected, submission } = build('ma', 2, 99);
  const r = submitCourseAttempt(C, { storage: st, familyId: FAMILY, month: MONTH, day: 2,
    subject: 'ma', submission, schedule: S });
  assert.equal(r.ok, true);
  assert.equal(r.completion.ok, true);
  assert.equal(r.completion.key, '2026-11-02-ma');
  assert.equal(typeof r.completion.best, 'object');
  assert.equal(r.passGate, 0.8);
});
