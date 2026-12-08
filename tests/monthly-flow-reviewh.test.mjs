// REVIEW-H / P0-2 — V6 月测「实际接线」验收（候选，未合并 main）
// 响应 SUPERVISOR REVIEW-H 7480391627：三个 HTML 仅挂 window.V6MonthlyFlow 无实际调用。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadMonthlyCore, requireSubjectQuestions } from '../v6/monthly-flow-reviewf.mjs';
import { fullMonthQuestionCounts, initHub, submitMakeupAttempt, installWiring } from '../v6/monthly-flow-wiring.mjs';

const { C, D, S } = loadMonthlyCore();
// 真实逐日覆盖清单：由真实题库程序化生成，window.V6_REAL_COVERAGE（node 下用 vm 装载）。
import fs0 from 'node:fs'; import vm from 'node:vm';
const covSrc = fs0.readFileSync(path.resolve('v6/real-course-coverage.js'), 'utf8');
const covCtx = { window: {} }; vm.createContext(covCtx); vm.runInContext(covSrc, covCtx);
const REAL_COVERAGE = covCtx.window.V6_REAL_COVERAGE;
const FAMILY = 'iso-family-reviewh';
const MONTH = '2026-11';
function mem() { const m = new Map(); return { getItem: k => m.has(String(k)) ? m.get(String(k)) : null,
  setItem: (k, v) => m.set(String(k), String(v)), removeItem: k => m.delete(String(k)), _map: m }; }
const submitReal = (subject, day, correctCount) => {
  const count = requireSubjectQuestions(C, subject, day, D).count;
  assert.ok(count > 0, '真实题数非空');
  const ans = Array.from({ length: count }, (_, i) => i < correctCount);
  return { type: 'assessment-submit', subject, answers: ans, correct: ans.filter(Boolean).length,
    total: ans.length, score: ans.filter(Boolean).length * 5, submittedAt: '2026-12-05T02:00:00Z' };
};
const submit = (ans) => ({ type: 'assessment-submit', subject: 'sc', answers: ans,
  correct: ans.filter(Boolean).length, total: ans.length, score: ans.filter(Boolean).length * 5,
  submittedAt: '2026-12-05T02:00:00Z' });
const V6 = path.resolve('v6');

test('RH-1 全月逐日题量：cn/ma/sc 排课日逐日有真实题，英语走原卷', () => {
  const r = fullMonthQuestionCounts(C, S, D, REAL_COVERAGE);
  assert.equal(r.allCovered, true, '全月无缺题: ' + JSON.stringify(r.missing).slice(0, 300));
  assert.equal(r.missing.length, 0);
  const science = r.rows.filter(x => x.subject === 'sc');
  assert.ok(science.length > 0, '科学有排课日');
  assert.ok(science.every(x => x.ok === true && x.count > 0), '科学指定日逐日非空');
  const en = r.rows.filter(x => x.subject === 'en');
  assert.ok(en.length > 0 && en.every(x => x.route === 'EXISTING_PAPER'), '英语不复制题目，走原卷');
});

test('RH-2 真实交卷接线：科学指定日走 submitCourseAttempt，80% 闸门/最佳覆盖不变', () => {
  const st = mem();
  const scCount = requireSubjectQuestions(C, 'sc', 1, D).count;
  const r = submitMakeupAttempt(C, { storage: st, familyId: FAMILY, month: MONTH, day: 1,
    subject: 'sc', submission: submitReal('sc', 1, scCount), schedule: S, D });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.passGate, 0.8, '80% 闸门未改');
  assert.equal(r.recorded.pass, true, '真实题数全对 >= 80% 达标');
  assert.equal(r.completion.ok, true, '高分回写完成');
  assert.ok(r.questionCount > 0, '题目非空才允许交卷');
  // 英语交卷拒绝复制题目
  const en = submitMakeupAttempt(C, { storage: st, familyId: FAMILY, month: MONTH, day: 1,
    subject: 'en', submission: submit([true]), schedule: S, D });
  assert.equal(en.ok, false);
  assert.equal(en.reason, 'ENGLISH_EXISTING_PAPER');
});

test('RH-3 缺题日交卷拒绝：不虚构题目、不写学习记录', () => {
  const st = mem();
  const r = submitMakeupAttempt(C, { storage: st, familyId: FAMILY, month: MONTH, day: 31,
    subject: 'cn', submission: submit([true]), schedule: S, D });
  assert.equal(r.ok, false);
  assert.equal(r.stage, 'questions');
  assert.equal(r.reason, 'NO_QUESTIONS');
});

test('RH-4 hub 初始化：先跨月恢复再判锁，补测完成才开放下月', async () => {
  const st = mem();
  const cloud = C.createCloudSim();
  let pushed = null;
  const adapter = { available: true,
    push: (rows, fid, m) => { pushed = rows; return cloud.push(rows, fid, m); },
    pull: (m) => cloud.pull(FAMILY, m),
    restoreToStorage: (s, m) => cloud.restoreToStorage(s, FAMILY, m) };
  // 家庭存在但 transport 不可用：fail-closed，不开放下月
  const off = await initHub(C, { storage: st, familyId: FAMILY, prevMonth: MONTH, prevSchedule: S,
    now: new Date('2026-12-05T00:00:00Z'), transport: { available: false }, D, realCoverage: REAL_COVERAGE });
  assert.equal(off.ok, true);
  assert.equal(off.enterNextMonthAllowed, false, '恢复不可用不开放下月');
  assert.equal(off.nextMonthOpenOnlyAfterMakeup, true);
  assert.equal(off.coverage.allCovered, true);
  // 真实 push/restore 后按真实剩余判定
  const on = await initHub(C, { storage: st, familyId: FAMILY, prevMonth: MONTH, prevSchedule: S,
    now: new Date('2026-12-05T00:00:00Z'), transport: adapter, D, realCoverage: REAL_COVERAGE });
  assert.equal(on.ok, true, JSON.stringify(on).slice(0, 300));
  assert.equal(on.reconcile.ok, true, '真实跨月回写成功');
  assert.equal(on.reconcile.remainingFieldConsistent, true);
  assert.equal(on.enterNextMonthAllowed, on.reconcile.enterNextMonthAllowed === true, '仅以真实剩余为开放依据');
  assert.ok(on.mode && on.lock, '恢复后才判锁/定模式');
  // 无家庭身份拒绝读取
  const noFam = await initHub(C, { storage: st, familyId: null, prevMonth: MONTH, prevSchedule: S,
    now: new Date(), transport: adapter, D, realCoverage: REAL_COVERAGE });
  assert.equal(noFam.ok, false);
  assert.equal(noFam.reason, 'NO_FAMILY');
});

test('RH-5 installWiring 在 window 上暴露真实可执行入口（非仅挂载）', () => {
  const st = mem();
  const fakeWindow = {};
  const api = installWiring({ window: fakeWindow, C, D, S, storage: st, familyId: FAMILY,
    month: MONTH, doc: {}, now: new Date('2026-12-05T00:00:00Z'), transport: { available: false }, realCoverage: REAL_COVERAGE });
  assert.equal(fakeWindow.__V6_FLOW_WIRING__, api);
  assert.equal(typeof api.fullMonthQuestionCounts, 'function');
  assert.equal(typeof api.initHub, 'function');
  assert.equal(typeof api.submitMakeupAttempt, 'function');
  assert.equal(api.fullMonthQuestionCounts().allCovered, true, '实际调用返回真实结果');
});

test('RH-6 三个 HTML 实际调用接线函数（非仅挂 window.V6MonthlyFlow）', () => {
  for (const page of ['monthly-assessment.html', 'makeup-assessment.html', 'monthly-assessment-hub.html']) {
    const html = fs.readFileSync(path.join(V6, page), 'utf8');
    assert.ok(html.includes('monthly-flow-wiring.mjs'), page + ' 未 import 接线模块');
    assert.ok(html.includes('installWiring('), page + ' 未实际调用 installWiring');
    assert.ok(html.includes('fullMonthQuestionCounts()'), page + ' 未实际调用逐日题量');
  }
  const makeup = fs.readFileSync(path.join(V6, 'makeup-assessment.html'), 'utf8');
  assert.ok(makeup.includes('flow.submitMakeupAttempt('), '补课页真实交卷未接线到新函数');
  assert.ok(makeup.includes("window.__V6_FLOW_WIRING__"), '补课页未读取挂载的接线');
  // 80% 闸门与成绩覆盖规则文本不变
  const core = fs.readFileSync(path.join(V6, 'monthly-assessment-core.js'), 'utf8');
  assert.ok(core.includes('0.8') || core.includes('80'), 'core 保留 80% 闸门');
});
