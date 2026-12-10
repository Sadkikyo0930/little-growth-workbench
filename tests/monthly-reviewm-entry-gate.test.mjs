// REVIEW-M / P0-2 — V6 四科月测「统一入口 + 直接 URL 锁定 + 四科交卷后开下月」验收（候选，未合并 main）
// 响应 SUPERVISOR REVIEW-M 7513762717（2026-12-08T10:18:20Z）：
//   ① 英语原卷不得绕过全部课程完成限制 → 与语/数/科同一入口函数；
//   ② 直接 URL 打开试卷页必须锁定（PENDING fail-closed + 锁态渲染）；
//   ③ 四科月底卷全部交卷前不得进入下月（阈值仍未定，不擅设）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { loadMonthlyCore } from '../v6/monthly-flow-reviewf.mjs';
import { initHub } from '../v6/monthly-flow-wiring.mjs';
import { paperEntryDecision, monthlyPapersGate, nextMonthDecision, applyPageLock, isMonthlyUnlocked } from '../v6/monthly-entry-gate.mjs';

const { C, D, S } = loadMonthlyCore();
const FAMILY = 'iso-family-reviewm';
const MONTH = '2026-11';
const V6 = path.resolve('v6');
const read = f => fs.readFileSync(path.join(V6, f), 'utf8');

function mem(seed) {
  const m = new Map(Object.entries(seed || {}));
  return { getItem: k => m.has(String(k)) ? m.get(String(k)) : null,
    setItem: (k, v) => m.set(String(k), String(v)), removeItem: k => m.delete(String(k)), _map: m };
}

/** 用真实排课把当月全部课次写成「已完成」（fixture 种子，不改任何生产数据、不改完成规则）。 */
function seedCompleteCourses() {
  const subs = {};
  for (const d of S.days) {
    const iso = MONTH + '-' + String(d.day).padStart(2, '0');
    subs[iso] = {};
    for (const cn of d.subjects) subs[iso][cn] = iso + 'T09:00:00.000Z';
  }
  return mem({ [C.STATE_KEY]: JSON.stringify({ v6Course: { subjects: subs } }) });
}

/** 用真实 core 写本科月测记录（交卷），不涉及阈值判定。 */
function submitPaper(storage, subject) {
  const paper = D.subjects[subject] || {};
  // 英语原卷题目在 english-monthly-assessment.html 内联（items 20 题），core 无 questions；
  // 交卷核验只关心「有无本科月测记录」，故按真实卷题数 20 构造布尔作答。
  const count = subject === 'en' ? 20 : (Array.isArray(paper.questions) ? paper.questions.length : 0);
  assert.ok(count > 0, subject + ' 真实题数非空');
  const answers = new Array(count).fill(true);
  const result = C.scorePaper(subject, answers, { questions: new Array(count) });
  return C.submitAndSync(null, storage, subject, result, { familyId: FAMILY, storage });
}

test('M1 统一入口：英语与语/数/科同一函数、同一闸门，课程未完成时四科一律锁定', () => {
  const st = mem({ [C.STATE_KEY]: JSON.stringify({ v6Course: { subjects: {} } }) });
  const now = new Date('2026-12-08T10:30:00Z'); // 跨月 2026-12 > 2026-11
  for (const subject of ['cn', 'ma', 'en', 'sc']) {
    const d = paperEntryDecision(C, { subject, now, schedule: S, storage: st, familyId: FAMILY });
    assert.equal(d.blocksStart, true, subject + ' 课程未完成必须锁定');
    assert.equal(d.ok, false);
    assert.equal(d.reason, 'COURSE_NOT_COMPLETE', subject + ' 原因取真实 core');
    assert.equal(d.unifiedWithCoreSubjects, true, subject + ' 走统一入口，无科目特例');
    assert.equal(d.saveAllowed, false, subject + ' 未解锁不保存');
  }
  // 英语不再有特例：与语文判定逐字段一致
  const en = paperEntryDecision(C, { subject: 'en', now, schedule: S, storage: st, familyId: FAMILY });
  const cn = paperEntryDecision(C, { subject: 'cn', now, schedule: S, storage: st, familyId: FAMILY });
  assert.deepEqual(en.reason, cn.reason);
  assert.deepEqual(en.blocksStart, cn.blocksStart);
});

test('M1b 无家庭身份 / 未知科目：fail-closed 锁定', () => {
  const st = seedCompleteCourses();
  const now = new Date('2026-12-08T10:30:00Z');
  const noFam = paperEntryDecision(C, { subject: 'en', now, schedule: S, storage: st, familyId: null });
  assert.equal(noFam.blocksStart, true);
  assert.equal(noFam.reason, 'FAMILY_ID_REQUIRED');
  // 非法 familyId（与 core 的 familyIdOf 同规则：长度 <4 拒绝）
  const badFam = paperEntryDecision(C, { subject: 'en', now, schedule: S, storage: st, familyId: 'ab' });
  assert.equal(badFam.reason, 'FAMILY_ID_REQUIRED');
  const unknown = paperEntryDecision(C, { subject: 'art', now, schedule: S, storage: st, familyId: FAMILY });
  assert.equal(unknown.reason, 'UNKNOWN_SUBJECT');
  assert.equal(unknown.blocksStart, true);
});

test('M2 解冻后放行：课程全部完成 + 跨月补完 → 四科均 UNLOCKED（含英语原卷）', () => {
  const st = seedCompleteCourses();
  const now = new Date('2026-12-08T10:30:00Z');
  for (const subject of ['cn', 'ma', 'en', 'sc']) {
    const d = paperEntryDecision(C, { subject, now, schedule: S, storage: st, familyId: FAMILY });
    assert.equal(d.ok, true, subject + ' 课程完成后解锁: ' + JSON.stringify(d).slice(0, 240));
    assert.equal(d.reason, 'UNLOCKED');
    assert.equal(d.saveAllowed, true, subject + ' 解锁后可保存');
    assert.equal(d.blocksStart, false);
    assert.equal(isMonthlyUnlocked(d.lock), true, '真实 core 的 locked 字段经归一后为已解锁');
    assert.equal(d.lock.locked, false, 'core 原文 locked=false');
  }
});

test('M2b 仅预览：preview=1 可看卷但不保存（四科一致，既有规则未改）', () => {
  const st = mem({ [C.STATE_KEY]: JSON.stringify({ v6Course: { subjects: {} } }) });
  const d = paperEntryDecision(C, { subject: 'en', now: new Date('2026-12-08T10:30:00Z'),
    schedule: S, storage: st, familyId: null, preview: true });
  assert.equal(d.ok, true);
  assert.equal(d.reason, 'PREVIEW_NO_SAVE');
  assert.equal(d.saveAllowed, false, '预览不保存');
  assert.equal(d.blocksStart, false);
});

test('M3 四科月底卷交卷核验：0/4 → 3/4（缺英语）→ 4/4，阈值始终未定义不判通过', () => {
  const st = seedCompleteCourses();
  const g0 = monthlyPapersGate(C, { storage: st, familyId: FAMILY, month: MONTH });
  assert.equal(g0.ok, true);
  assert.equal(g0.allSubmitted, false);
  assert.deepEqual(g0.missing, ['cn', 'ma', 'en', 'sc'], '一科未交');
  assert.equal(g0.thresholdDefined, false, '阈值未定义，不擅设');
  assert.equal(g0.passRequired, false, '不判通过');

  for (const s of ['cn', 'ma', 'sc']) submitPaper(st, s);
  const g3 = monthlyPapersGate(C, { storage: st, familyId: FAMILY, month: MONTH });
  assert.deepEqual(g3.submitted, ['cn', 'ma', 'sc']);
  assert.deepEqual(g3.missing, ['en'], '英语未交卷必须被识别（此前英语只写专属 key，core 记录为空）');
  assert.equal(g3.allSubmitted, false);

  submitPaper(st, 'en');
  const g4 = monthlyPapersGate(C, { storage: st, familyId: FAMILY, month: MONTH });
  assert.equal(g4.allSubmitted, true);
  assert.deepEqual(g4.missing, []);
  assert.equal(g4.thresholdDefined, false);
  // 低分也计入「已交卷」：交卷 ≠ 达标
  const st2 = seedCompleteCourses();
  const low = C.scorePaper('en', new Array(20).fill(false), { questions: new Array(20) });
  C.submitAndSync(null, st2, 'en', low, { familyId: FAMILY, storage: st2 });
  const gLow = monthlyPapersGate(C, { storage: st2, familyId: FAMILY, month: MONTH });
  assert.ok(gLow.submitted.includes('en'), '低分交卷仍算已交卷（不判通过）');
  assert.equal(gLow.thresholdDefined, false);
});

test('M3b 无家庭身份读取四科交卷状态：拒绝并锁定', () => {
  const st = seedCompleteCourses();
  const g = monthlyPapersGate(C, { storage: st, familyId: null, month: MONTH });
  assert.equal(g.ok, false);
  assert.equal(g.reason, 'FAMILY_ID_REQUIRED');
  assert.equal(g.allSubmitted, false);
});

test('M4 下月准入：课程完成但四科未全交卷 → 拒绝；四科交卷后才允许', () => {
  const st = seedCompleteCourses();
  const papers0 = monthlyPapersGate(C, { storage: st, familyId: FAMILY, month: MONTH });
  const n0 = nextMonthDecision({ courseComplete: true, nextMonth: '2026-12', papers: papers0 });
  assert.equal(n0.allowed, false, '四科未交卷不得进入下月');
  assert.equal(n0.reason, 'MONTHLY_PAPERS_NOT_ALL_SUBMITTED');
  assert.equal(n0.papersAllSubmitted, false);

  for (const s of ['cn', 'ma', 'sc']) submitPaper(st, s);
  const papers3 = monthlyPapersGate(C, { storage: st, familyId: FAMILY, month: MONTH });
  const n3 = nextMonthDecision({ courseComplete: true, nextMonth: '2026-12', papers: papers3 });
  assert.equal(n3.allowed, false, '缺英语仍不得进入下月');
  assert.deepEqual(n3.missingPapers, ['en']);

  submitPaper(st, 'en');
  const papers4 = monthlyPapersGate(C, { storage: st, familyId: FAMILY, month: MONTH });
  const n4 = nextMonthDecision({ courseComplete: true, nextMonth: '2026-12', papers: papers4 });
  assert.equal(n4.allowed, true, '课程完成 + 四科全部交卷 → 允许下月');
  assert.equal(n4.reason, 'ALLOWED');
  assert.equal(n4.thresholdDefined, false, '仍未设任何阈值');

  // 课程未完：即使四科交卷也不得进下月
  const nc = nextMonthDecision({ courseComplete: false, nextMonth: '2026-12', papers: papers4 });
  assert.equal(nc.allowed, false);
  assert.equal(nc.reason, 'PREV_MONTH_COURSE_REMAINING');
  // 无下一个月（同月内）
  const nn = nextMonthDecision({ courseComplete: true, nextMonth: null, papers: papers4 });
  assert.equal(nn.allowed, false);
  assert.equal(nn.reason, 'NO_NEXT_MONTH');
});

test('M5 initHub 端到端：真实 core + 隔离云，四科交卷前后下月准入翻转', async () => {
  const st = seedCompleteCourses();
  const cloud = C.createCloudSim();
  const adapter = { available: true,
    push: (rows, fid, m) => cloud.push(rows, fid, m),
    pull: m => cloud.pull(FAMILY, m),
    restoreToStorage: (s, m) => cloud.restoreToStorage(s, FAMILY, m) };
  const now = new Date('2026-12-08T10:30:00Z');
  const before = await initHub(C, { storage: st, familyId: FAMILY, prevMonth: MONTH, prevSchedule: S,
    now, transport: adapter, D });
  assert.equal(before.ok, true, JSON.stringify(before).slice(0, 240));
  assert.equal(before.reconcile.prevComplete, true, '课程已全部完成');
  assert.equal(before.enterNextMonthAllowed, false, '但四科未交卷 → 不得进下月');
  // MONTHLY-80（7571170481 / 7574844924）：放行口径改为「每科 ≥80%」，未交卷仍是缺考。
  assert.equal(before.nextMonth.reason, 'MONTHLY_PAPER_MISSING');
  assert.deepEqual(before.papers.missing.length, 4);
  assert.equal(before.nextMonthSubmittedOnly.reason, 'MONTHLY_PAPERS_NOT_ALL_SUBMITTED',
    '旧的「仅交卷」判定保留为对照字段，但不再有放行权');

  for (const s of ['cn', 'ma', 'sc', 'en']) submitPaper(st, s);
  const after = await initHub(C, { storage: st, familyId: FAMILY, prevMonth: MONTH, prevSchedule: S,
    now, transport: adapter, D });
  assert.equal(after.enterNextMonthAllowed, true, '四科全对（100%）→ 允许下月');
  assert.equal(after.papers.allSubmitted, true);
  assert.equal(after.nextMonth80.allowed, true);
  assert.equal(isMonthlyUnlocked(after.lock), true, '月测解锁规则未被改动（归一后）');
  assert.equal(after.mode.mode, 'MONTHLY_ASSESSMENT');

  // 关键差异：四科都已交卷、但有一科只有 75% → 仍不放行（旧口径会放行）
  const st2 = seedCompleteCourses();
  const cloud2 = C.createCloudSim();
  const adapter2 = { available: true,
    push: (rows, fid, m) => cloud2.push(rows, fid, m),
    pull: m => cloud2.pull(FAMILY, m),
    restoreToStorage: (s, m) => cloud2.restoreToStorage(s, FAMILY, m) };
  for (const s of ['cn', 'en', 'sc']) submitPaper(st2, s);
  const low = C.scorePaper('ma', new Array(20).fill(false).map((_, i) => i < 15),
    { questions: new Array(20) });
  C.submitAndSync(null, st2, 'ma', low, { familyId: FAMILY, storage: st2 });
  const gated = await initHub(C, { storage: st2, familyId: FAMILY, prevMonth: MONTH, prevSchedule: S,
    now, transport: adapter2, D });
  assert.equal(gated.papers.allSubmitted, true, '四科都已有成绩记录');
  assert.equal(gated.nextMonthSubmittedOnly.allowed, true, '旧口径（仅交卷）会放行');
  assert.equal(gated.enterNextMonthAllowed, false, 'MONTHLY-80：数学 15/20=75% → 不放行');
  assert.equal(gated.nextMonth80.reason, 'MONTHLY_SUBJECT_BELOW_80');
  assert.deepEqual(gated.nextMonth80.belowSubjects, ['ma']);
});

test('M6 直接 URL 锁定（静态）：英语页 PENDING fail-closed、开始按钮与保存双闸、统一入口导入', () => {
  const en = read('english-monthly-assessment.html');
  // 页面加载即 PENDING，模块未判定前不允许开始（fail-closed，不是默认放行）
  assert.match(en, /__V6_EN_ENTRY_STATE__='PENDING'/, 'PENDING 默认态必须先于答题脚本');
  assert.match(en, /import \{ paperEntryDecision, resolveNow, applyPageLock \}/, '使用统一闸门模块');
  assert.match(en, /paperEntryDecision\(C,\{subject:'en'/, '英语页调用同一入口函数');
  assert.match(en, /__V6_EN_ENTRY_STATE__!=='ALLOWED'/, '开始前必须 ALLOWED');
  assert.match(en, /saveAllowed/, '保存前二次校验闸门');
  assert.match(en, /月测未解锁，本次成绩不保存/, '未解锁不写成绩');
  // 不得出现「无条件先跳转/先允许」的科目特例
  assert.doesNotMatch(en, /if\(preview\)\{location|location\.replace\('\.\/monthly-assessment-hub/, '不得以跳转代替锁定');
  // 统一写入 core 月测记录（供四科交卷核验），仍调用真实 core
  assert.match(en, /CR\.submitAndSync\(ut,localStorage,'en'/, '英语与其它科同一 core 记录入口');
  assert.match(en, /CR\.scorePaper\('en'/, '计分仍用真实 core');
  // 未改阈值/闸门
  assert.doesNotMatch(en, /passGate\s*=\s*0\.\d/, '不得在页面新设阈值');
});

test('M6b 直接 URL 锁定（静态）：monthly-assessment.html 英语重定向必须在锁判定之后', () => {
  const src = read('monthly-assessment.html');
  const lockAt = src.indexOf('C.assessmentDayLocked(');
  const redirectAt = src.indexOf("location.replace(paper.paper");
  assert.ok(lockAt > 0, '页面存在真实锁判定');
  assert.ok(redirectAt > lockAt, '英语跳转必须晚于锁判定（此前先 replace 后判锁＝直接绕过）');
  assert.doesNotMatch(src, /if\(subject==='en'\)\{location\.replace\(D\.subjects\.en\.paper\);return\}/,
    '旧的无条件跳转必须消失');
  assert.match(src, /\(lock\.reason\|\|'LOCKED'\)/, '锁定态必须显式呈现原因');
});

test('M7 applyPageLock：就地锁定、禁用开始、不跳转、不写存储', () => {
  const buttons = [{ disabled: false, setAttribute() {} }];
  const nodes = { modeLabel: { textContent: '' }, welcome: {
    querySelectorAll: () => buttons, querySelector: () => buttons[0], append() {} } };
  const doc = { getElementById: id => nodes[id] || null, createElement: () => ({ className: '', textContent: '' }) };
  const d = paperEntryDecision(C, { subject: 'en', now: new Date('2026-12-08T10:30:00Z'),
    schedule: S, storage: mem({ [C.STATE_KEY]: JSON.stringify({ v6Course: { subjects: {} } }) }), familyId: FAMILY });
  const r = applyPageLock(doc, d);
  assert.equal(r.applied, true);
  assert.equal(r.reason, 'COURSE_NOT_COMPLETE');
  assert.equal(buttons[0].disabled, true, '开始按钮禁用');
  assert.match(nodes.modeLabel.textContent, /已锁定/);
  // 放行时不得施加任何锁定
  const ok = paperEntryDecision(C, { subject: 'en', now: new Date('2026-12-08T10:30:00Z'),
    schedule: S, storage: seedCompleteCourses(), familyId: FAMILY });
  const r2 = applyPageLock(doc, ok);
  assert.equal(r2.applied, false, '解锁不锁定');
});

test('M8 既有规则不变：80% 日闸门与最佳覆盖、PASS_RATIO 未被本次改动触碰', () => {
  const src = read('monthly-assessment-core.js');
  assert.match(src, /const PASS_RATIO = 0\.8;/, '80% 闸门原文未改');
  assert.match(src, /阈值仍 undefined/, '阈值仍未定义');
  // 成绩取最佳：先高后低仍保留高分
  const st = seedCompleteCourses();
  const q = C.makeupQuestionsForDay('sc', 1, D);
  assert.ok(q.length > 0, '真实题非空');
  const hi = { type: 'assessment-submit', subject: 'sc',
    answers: q.map(() => true), correct: q.length, total: q.length, score: q.length * 5,
    submittedAt: '2026-12-05T02:00:00Z' };
  const lo = { type: 'assessment-submit', subject: 'sc',
    answers: q.map((_, i) => i < 1), correct: 1, total: q.length, score: 5,
    submittedAt: '2026-12-06T02:00:00Z' };
  const a = C.recordMakeupAttempt(st, FAMILY, 1, 'sc', MONTH, hi);
  assert.equal(a.ok, true, JSON.stringify(a).slice(0, 200));
  assert.equal(a.record.passGate, 0.8, '闸门仍是 0.8');
  const b = C.recordMakeupAttempt(st, FAMILY, 1, 'sc', MONTH, lo);
  assert.equal(b.ok, true);
  assert.equal(b.record.pass, false, '低分不达标');
  const kept = C.readMakeupAttempts(st, FAMILY, MONTH, 1, 'sc');
  assert.equal(kept.ok, true, JSON.stringify(kept).slice(0, 160));
  const best = Math.max(...kept.records.map(x => x.correct));
  assert.equal(best, q.length, '最佳成绩未被低分覆盖');
});
