/**
 * MONTHLY-80 真实流程接线测试（隔离候选，回应 SUPERVISOR 7574844924 第 1/3/4 项）
 * 只测「接线与闸门口径」，不复制 core 逻辑：
 *   - 下月准入必须由四科各 ≥80% 决定（旧的「四科都已交卷」不再放行）；
 *   - 英语原页写入的四科统一记录与语/数/科同键同口径（v6-en-monthly-exam-v1:月份:家庭）；
 *   - 低分不覆盖、更高分覆盖、同分保留首次；
 *   - 跨月补测月份写回原月份，错月份拒绝；
 *   - 首页真实入口 + hub 下月链接 + 隔离页命名空间（静态事实）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');

// 真实 core（IIFE 挂 globalThis）
const core = await import('../v6/monthly-assessment-core.js').then(m => m.default || globalThis.V6MonthlyAssessment);
const gate = await import('../v6/monthly-80-gate.mjs');

function memStorage(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    get length() { return m.size; },
    key(i) { return Array.from(m.keys())[i] ?? null; },
    getItem(k) { return m.has(k) ? m.get(k) : null; },
    setItem(k, v) { m.set(k, String(v)); },
    removeItem(k) { m.delete(k); },
    _map: m,
  };
}
const FID = 'm80flow20261210';
const MONTH = '2026-11';
const KEY = s => 'v6-' + s + '-monthly-exam-v1:' + MONTH + ':' + FID;
const rec = (s, correct, total = 20) => ({subject: s, familyId: FID, month: MONTH,
  correct, total, score: correct * 5, savedAt: '2026-12-10T00:00:0' + correct + 'Z'});

function storageWith(scores) {
  const seed = {};
  for (const [s, c] of Object.entries(scores)) if (c !== null) seed[KEY(s)] = JSON.stringify([rec(s, c)]);
  return memStorage(seed);
}

test('W1 四科都已交卷但有一科 <80% → 下月不放行（旧的「交卷即放行」不再有效）', () => {
  const st = storageWith({cn: 16, ma: 15, en: 18, sc: 16});
  const papers = gate.evaluatePapers(core, {storage: st, familyId: FID, month: MONTH});
  const d = gate.monthly80Decision({courseComplete: true, papers, nextMonth: '2026-12'});
  assert.equal(papers.allPassed, false);
  assert.equal(d.allowed, false);
  assert.equal(d.reason, 'MONTHLY_SUBJECT_BELOW_80');
  assert.deepEqual(d.belowSubjects, ['ma']);
});

test('W2 四科各 ≥80%（含 80% 整数边界）→ 放行下月', () => {
  const st = storageWith({cn: 16, ma: 17, en: 18, sc: 16});
  const papers = gate.evaluatePapers(core, {storage: st, familyId: FID, month: MONTH});
  const d = gate.monthly80Decision({courseComplete: true, papers, nextMonth: '2026-12'});
  assert.equal(papers.allPassed, true);
  assert.equal(d.allowed, true);
  assert.equal(d.nextMonth, '2026-12');
  assert.equal(papers.subjects.cn.percentText, '80%');
});

test('W3 课程未完成时即使四科达标也不放行', () => {
  const st = storageWith({cn: 20, ma: 20, en: 20, sc: 20});
  const papers = gate.evaluatePapers(core, {storage: st, familyId: FID, month: MONTH});
  const d = gate.monthly80Decision({courseComplete: false, papers, nextMonth: '2026-12'});
  assert.equal(d.allowed, false);
  assert.equal(d.reason, 'PREV_MONTH_COURSE_REMAINING');
});

test('W4 英语原页与语/数/科共用同一 key/口径（en 记录可被四科判定读到）', () => {
  const st = memStorage({});
  // 走真实 core 写入路径（英语原页 submitAndSync → monthlyRecord 同一函数）
  const r = core.monthlyRecord('en', {month: MONTH, subject: 'en', score: 90, correct: 18, total: 20},
    {familyId: FID, storage: st});
  assert.equal(r.saved, true);
  assert.equal(r.key, KEY('en'));
  const scores = core.readMonthlyScores(st, FID, MONTH);
  assert.equal(scores.en.correct, 18);
  const papers = gate.evaluatePapers(core, {storage: st, familyId: FID, month: MONTH});
  assert.equal(papers.subjects.en.status, 'PASS');
  assert.deepEqual(papers.missing, ['cn', 'ma', 'sc']);
});

test('W5 低分不覆盖 / 更高分覆盖 / 同分保留首次', () => {
  const st = memStorage({});
  core.monthlyRecord('sc', {month: MONTH, subject: 'sc', score: 80, correct: 16, total: 20}, {familyId: FID, storage: st});
  const low = core.monthlyRecord('sc', {month: MONTH, subject: 'sc', score: 25, correct: 5, total: 20}, {familyId: FID, storage: st});
  assert.equal(low.saved, false);
  assert.equal(low.keptHigher, true);
  assert.equal(core.readMonthlyScores(st, FID, MONTH).sc.correct, 16);
  const high = core.monthlyRecord('sc', {month: MONTH, subject: 'sc', score: 85, correct: 17, total: 20}, {familyId: FID, storage: st});
  assert.equal(high.saved, true);
  assert.equal(core.readMonthlyScores(st, FID, MONTH).sc.correct, 17);
  const same = core.monthlyRecord('sc', {month: MONTH, subject: 'sc', score: 85, correct: 17, total: 20}, {familyId: FID, storage: st});
  assert.equal(same.saved, false);
  assert.equal(same.reason, 'EQUAL_SCORE_KEEP_FIRST');
});

test('W6 补测月份归属：待补测月份存在时写新月被拒（MONTH_MISMATCH_WOULD_MISATTRIBUTE）', () => {
  const bad = gate.attributeMonth({requestedMonth: '2026-12', pendingMonth: '2026-11', allowedMonth: '2026-11'});
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'MONTH_MISMATCH_WOULD_MISATTRIBUTE');
  const keep = gate.attributeMonth({requestedMonth: '2026-11', pendingMonth: '2026-11', allowedMonth: '2026-11'});
  assert.equal(keep.ok, true);
  assert.equal(keep.month, '2026-11');
});

test('W7 直接 URL：缺身份 / 缺成绩一律 fail-closed', () => {
  const st = storageWith({cn: 16, ma: 17, en: 18, sc: 16});
  const noFam = gate.directUrlDecision(core, {subject: 'sc', month: MONTH, familyId: null,
    now: new Date('2026-12-10T02:00:00Z'), schedule: {month: MONTH, days: []}, storage: st, defaultMonth: MONTH});
  assert.equal(noFam.blocksStart, true);
  assert.equal(noFam.reason, 'FAMILY_ID_REQUIRED');
  const unknown = gate.directUrlDecision(core, {subject: 'xx', month: MONTH, familyId: FID,
    now: new Date('2026-12-10T02:00:00Z'), schedule: {month: MONTH, days: []}, storage: st, defaultMonth: MONTH});
  assert.equal(unknown.reason, 'UNKNOWN_SUBJECT');
});

test('W8 静态事实：真实首页有月测中心入口模块、hub 有下月链接、隔离页无 clear()', () => {
  const idx = read('v6/index.html');
  assert.match(idx, /v6-monthly-hub-entry\.mjs/, '首页必须加载真实入口模块');
  assert.match(idx, /window\.V6MonthlyAssessment/,
    '首页英语旧闸门必须改用真实 core 的 assessmentDayLocked');
  assert.match(read('v6/monthly-assessment-hub.html'), /data-v6-next-month/);
  assert.match(read('v6/monthly-assessment-hub.html'), /data-v6-nav', 'next-month'/);
  const iso = read('v6/monthly80-isolated.html');
  assert.equal(/localStorage\.clear\s*\(/.test(iso), false, '隔离页不得再调用 localStorage.clear()');
  assert.match(iso, /iso-m80::/, '隔离页必须使用独立命名空间');
  assert.match(read('v6/monthly-flow-wiring.mjs'), /enterNextMonthAllowed: next80\.allowed/,
    '下月放行必须来自 80% 判定，而不是仅交卷');
});

test('W9 nextMonthOf 边界：12 月正确进位到次年 1 月', async () => {
  const {nextMonthOf} = await import('../v6/monthly-flow-wiring.mjs');
  assert.equal(nextMonthOf('2026-11'), '2026-12');
  assert.equal(nextMonthOf('2026-12'), '2027-01');
  assert.equal(nextMonthOf('bad'), null);
});
