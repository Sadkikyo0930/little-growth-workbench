// REVIEW-K 7506847558 第1项 — 指定日真实题库绑定 / 伪造正确标记拒绝 / 语文补充题接线
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { loadMonthlyCore } from '../v6/monthly-flow-reviewf.mjs';
import { bindSelectedToBank, questionsForWiring, submitMakeupAttempt } from '../v6/monthly-flow-wiring.mjs';

const { C, D, S } = loadMonthlyCore();
function loadGlobals(file) {
  const ctx = { window: {} }; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.resolve('v6', file), 'utf8'), ctx);
  return ctx.window;
}
const SUP = loadGlobals('cn-daily-supplement.js').V6_CN_DAILY_SUPPLEMENT;
const FAMILY = 'iso-family-reviewk-binding';
const MONTH = '2026-11';
function mem() { const m = new Map(); return { getItem: k => m.has(String(k)) ? m.get(String(k)) : null,
  setItem: (k, v) => m.set(String(k), String(v)), removeItem: k => m.delete(String(k)), _map: m }; }
function bank(subject, day) {
  const g = questionsForWiring(C, subject, day, D, SUP);
  assert.equal(g.ok, true, '题库非空 ' + subject + '-' + day + ': ' + JSON.stringify(g));
  return g.questions;
}
function submissionFrom(subject, day, correctFirst) {
  const qs = bank(subject, day);
  const selected = qs.map((q, i) => (i < correctFirst ? Number(q.answer) : (Number(q.answer) + 1) % q.choices.length));
  const answers = qs.map((q, i) => selected[i] === Number(q.answer));
  return { qs, selected, answers, submission: { type: 'assessment-submit', subject,
    answers, correct: answers.filter(Boolean).length, total: qs.length,
    score: answers.filter(Boolean).length * 5, submittedAt: '2026-12-08T06:00:00Z' } };
}

test('RK-1 语文补充题日 14：真实 7 题绑定，正确数由题库重算', () => {
  const { qs, selected, submission } = submissionFrom('cn', 14, 99);
  assert.equal(qs.length, 7);
  const bound = bindSelectedToBank(C, { subject: 'cn', day: 14, selected, D, cnSupplement: SUP,
    submittedAt: submission.submittedAt });
  assert.equal(bound.ok, true, JSON.stringify(bound));
  assert.equal(bound.correct, 7);
  assert.equal(bound.total, 7);
  assert.deepEqual(bound.answers, submission.answers);
});

test('RK-2 真实交卷接线：带 selected 走题库绑定，80% 闸门不变', () => {
  const st = mem();
  const { submission, selected } = submissionFrom('cn', 14, 99);
  const r = submitMakeupAttempt(C, { storage: st, familyId: FAMILY, month: MONTH, day: 14,
    subject: 'cn', submission, selected, schedule: S, D, cnSupplement: SUP });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.passGate, 0.8);
  assert.equal(r.completion.ok, true);
  assert.equal(r.bound.source, 'REAL_DAY_BANK');
});

test('RK-3 伪造正确标记：自报全对但真实选项错 → 拒绝且零写入', () => {
  const st = mem();
  const { qs, submission } = submissionFrom('sc', 1, 99);
  const forgedSelected = qs.map(q => (Number(q.answer) + 1) % q.choices.length);
  const r = submitMakeupAttempt(C, { storage: st, familyId: FAMILY, month: MONTH, day: 1,
    subject: 'sc', submission, selected: forgedSelected, schedule: S, D, cnSupplement: SUP });
  assert.equal(r.ok, false);
  assert.equal(r.stage, 'answer-integrity');
  assert.equal(r.reason, 'FORGED_CORRECT_MARK');
  assert.equal(st._map.size, 0, '零写入');
});

test('RK-4 越界选项下标拒绝，不回退到自报答案', () => {
  const st = mem();
  const { qs, submission } = submissionFrom('ma', 2, 99);
  const bad = qs.map(() => 99);
  const r = submitMakeupAttempt(C, { storage: st, familyId: FAMILY, month: MONTH, day: 2,
    subject: 'ma', submission, selected: bad, schedule: S, D, cnSupplement: SUP });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'INVALID_OPTION_INDEX');
  assert.equal(st._map.size, 0);
});

test('RK-5 同日高分后低分：best 不被低分覆盖，80% 闸门不变', () => {
  const st = mem();
  const high = submissionFrom('sc', 1, 99);
  const low = submissionFrom('sc', 1, 0);
  const a = submitMakeupAttempt(C, { storage: st, familyId: FAMILY, month: MONTH, day: 1,
    subject: 'sc', submission: high.submission, selected: high.selected, schedule: S, D, cnSupplement: SUP });
  const b = submitMakeupAttempt(C, { storage: st, familyId: FAMILY, month: MONTH, day: 1,
    subject: 'sc', submission: low.submission, selected: low.selected, schedule: S, D, cnSupplement: SUP });
  assert.equal(a.completion.ok, true);
  assert.equal(b.completion.ok, false);
  assert.equal(b.completion.reason, 'ASSESSMENT_NOT_PASSED');
  const state = C.readV6State(st);
  const subs = state && state.v6Course && state.v6Course.subjects;
  // PLAN-A：完成记录现在写数字日键；读取兼容历史 ISO 键。
  const dayRec = subs && (subs['1'] || subs['2026-11-01']);
  const rec = dayRec && dayRec[C.SUBJECT_CN.sc];
  assert.ok(rec, '高分完成记录仍在');
});

test('RK-6 无题日仍拒绝：不用整月月测卷替代', () => {
  const st = mem();
  const submission = { type: 'assessment-submit', subject: 'cn', answers: [true], correct: 1,
    total: 1, score: 5, submittedAt: '2026-12-08T06:00:00Z' };
  const r = submitMakeupAttempt(C, { storage: st, familyId: FAMILY, month: MONTH, day: 31,
    subject: 'cn', submission, schedule: S, D, cnSupplement: SUP });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'NO_QUESTIONS');
  assert.equal(st._map.size, 0);
});
