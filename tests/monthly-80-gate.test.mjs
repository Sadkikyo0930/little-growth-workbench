// MONTHLY-80 / 2026-12-10 — 四科月测分别 ≥80% 才进下月（老板裁决 7571170481）
// 只验本轮增量：阈值边界、三科达标一科未达标、跨月补测与月份归属、低分不覆盖、旧档兼容。
// 不重复无关测试（日常 80% 闸门、周测取最佳由既有测试覆盖，本轮只做「未被改动」的断言）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadMonthlyCore } from '../v6/monthly-flow-reviewf.mjs';
import {
  MONTHLY_80_RULE, percentText, paperOutcome, evaluatePapers, monthly80Decision,
  planPaperWrite, attributeMonth, retestEntry, directUrlDecision, summaryLine,
} from '../v6/monthly-80-gate.mjs';

const { C, D, S } = loadMonthlyCore();
const FAMILY = 'iso-family-monthly80';
const MONTH = D.month || '2026-11';
const V6 = path.resolve('v6');
const read = f => fs.readFileSync(path.join(V6, f), 'utf8');

/** 模拟 localStorage（含 length/key，供 core 的 pendingMonth 只读探测）。 */
function memLS(seed) {
  const m = new Map(Object.entries(seed || {}));
  return {
    get length() { return m.size; },
    key: i => [...m.keys()][i] ?? null,
    getItem: k => (m.has(String(k)) ? m.get(String(k)) : null),
    setItem: (k, v) => { m.set(String(k), String(v)); },
    removeItem: k => { m.delete(String(k)); },
    _map: m,
  };
}

/** 用真实排课把当月全部课次写成已完成（fixture，只作用于本机测试存储）。 */
function seedCourses(state = 'complete') {
  const subs = {};
  for (const d of S.days) {
    const iso = MONTH + '-' + String(d.day).padStart(2, '0');
    subs[iso] = {};
    if (state === 'complete') for (const cn of d.subjects) subs[iso][cn] = iso + 'T09:00:00.000Z';
  }
  return { v6Course: { subjects: subs } };
}

function submit(storage, subject, correct, total = 20) {
  const answers = new Array(total).fill(false);
  for (let i = 0; i < correct; i += 1) answers[i] = true;
  const result = C.scorePaper(subject, answers, { questions: new Array(total) });
  return C.monthlyRecord(subject, result, { familyId: FAMILY, storage });
}

function fourPapers(storage, { cn = 20, ma = 20, en = 20, sc = 20 } = {}) {
  // null = 故意不交卷（缺考），不能当成 0 分写入
  for (const [id, v] of [['cn', cn], ['ma', ma], ['en', en], ['sc', sc]]) {
    if (v !== null) submit(storage, id, v);
  }
}

test('R1 阈值边界：79/80 分界用整数判定，5/6 报 83.33% 而不是 80%', () => {
  assert.equal(MONTHLY_80_RULE.paperThreshold, 0.8);
  assert.equal(MONTHLY_80_RULE.supervisorCommentId, 7571170481, '阈值来源必须是老板裁决，不得自定');
  // 20 题制：15/20=75% 不过，16/20=80% 恰好过
  assert.equal(paperOutcome({ correct: 15, total: 20 }).passed, false);
  assert.equal(paperOutcome({ correct: 15, total: 20 }).percentText, '75%');
  assert.equal(paperOutcome({ correct: 16, total: 20 }).passed, true);
  assert.equal(paperOutcome({ correct: 16, total: 20 }).percentText, '80%');
  // 100 分制：79 不过、80 过（不是 79.9 四舍五入）
  assert.equal(paperOutcome({ correct: 79, total: 100 }).passed, false);
  assert.equal(paperOutcome({ correct: 80, total: 100 }).passed, true);
  // 报告口径纠正：5/6 是 83.33%，不是 80%
  assert.equal(percentText(5, 6), '83.33%');
  assert.equal(paperOutcome({ correct: 5, total: 6 }).percentText, '83.33%');
  assert.equal(paperOutcome({ correct: 5, total: 6 }).passed, true);
  assert.equal(paperOutcome({ correct: 4, total: 6 }).passed, false);
  // 缺记录不得被当成 0 分
  assert.equal(paperOutcome(null).status, 'MISSING');
  assert.equal(paperOutcome(null).percentText, null);
});

test('R2 三科达标一科未达标：不放行，且指名未达标科目', () => {
  const st = memLS({ [C.STATE_KEY]: JSON.stringify(seedCourses()) });
  fourPapers(st, { sc: 15 }); // 科学 75%
  const papers = evaluatePapers(C, { storage: st, familyId: FAMILY, month: MONTH });
  assert.equal(papers.ok, true);
  assert.equal(papers.passed.length, 3);
  assert.deepEqual(papers.below, ['sc']);
  const d = monthly80Decision({ courseComplete: true, papers, nextMonth: '2026-12' });
  assert.equal(d.allowed, false);
  assert.equal(d.reason, 'MONTHLY_SUBJECT_BELOW_80');
  assert.deepEqual(d.belowSubjects, ['sc']);
  assert.match(summaryLine(C, papers, d), /科学 15\/20 75% 未达标/);
});

test('R3 四科均 ≥80% 且课程全完成：放行下月', () => {
  const st = memLS({ [C.STATE_KEY]: JSON.stringify(seedCourses()) });
  fourPapers(st, { cn: 16, ma: 17, en: 20, sc: 18 }); // 全部 ≥80%，不要求满分
  const papers = evaluatePapers(C, { storage: st, familyId: FAMILY, month: MONTH });
  assert.equal(papers.allPassed, true);
  const d = monthly80Decision({ courseComplete: true, papers, nextMonth: '2026-12' });
  assert.equal(d.allowed, true);
  assert.equal(d.reason, 'ALLOWED');
  assert.equal(d.nextMonth, '2026-12');
});

test('R4 平均分够但有一科未达标：仍不放行（不以平均分代替）', () => {
  const st = memLS({ [C.STATE_KEY]: JSON.stringify(seedCourses()) });
  fourPapers(st, { cn: 20, ma: 20, en: 20, sc: 0 }); // 平均 75%
  const papers = evaluatePapers(C, { storage: st, familyId: FAMILY, month: MONTH });
  assert.equal(papers.allPassed, false);
  const d = monthly80Decision({ courseComplete: true, papers, nextMonth: '2026-12' });
  assert.equal(d.allowed, false);
  assert.equal(d.reason, 'MONTHLY_SUBJECT_BELOW_80');
});

test('R5 仅交卷不算达标 / 缺考单列不折算 0 分', () => {
  const st = memLS({ [C.STATE_KEY]: JSON.stringify(seedCourses()) });
  fourPapers(st, { cn: 20, ma: 20, en: 20, sc: null }); // sc 未交卷
  const papers = evaluatePapers(C, { storage: st, familyId: FAMILY, month: MONTH });
  assert.deepEqual(papers.missing, ['sc']);
  assert.equal(papers.subjects.sc.status, 'MISSING');
  const d = monthly80Decision({ courseComplete: true, papers, nextMonth: '2026-12' });
  assert.equal(d.allowed, false);
  assert.equal(d.reason, 'MONTHLY_PAPER_MISSING');
  // 课程没学完优先报课程未完成
  const d2 = monthly80Decision({ courseComplete: false, papers, nextMonth: '2026-12' });
  assert.equal(d2.reason, 'PREV_MONTH_COURSE_REMAINING');
  // 无下月同样不放行
  const st2 = memLS({ [C.STATE_KEY]: JSON.stringify(seedCourses()) });
  fourPapers(st2);
  const all = evaluatePapers(C, { storage: st2, familyId: FAMILY, month: MONTH });
  assert.equal(monthly80Decision({ courseComplete: true, papers: all, nextMonth: null }).reason, 'NO_NEXT_MONTH');
});

test('R6 写入规则：首次上传；更高覆盖；低分与同分不覆盖', () => {
  const st = memLS();
  const first = submit(st, 'cn', 14); // 70%
  assert.equal(first.saved, true);
  assert.equal(first.reason, 'FIRST_UPLOAD');
  const lower = submit(st, 'cn', 10); // 50%
  assert.equal(lower.saved, false);
  assert.equal(lower.keptHigher, true);
  assert.equal(lower.reason, 'LOWER_SCORE_REJECTED');
  assert.equal(C.readMonthlyScores(st, FAMILY, MONTH).cn.correct, 14, '低分不得覆盖');
  const equal = submit(st, 'cn', 14);
  assert.equal(equal.saved, false);
  assert.equal(equal.reason, 'EQUAL_SCORE_KEEP_FIRST', '同分保留首次');
  const higher = submit(st, 'cn', 16);
  assert.equal(higher.saved, true);
  assert.equal(higher.reason, 'HIGHER_SCORE');
  assert.equal(C.readMonthlyScores(st, FAMILY, MONTH).cn.correct, 16);
  // 纯函数口径与 core 一致（同一判定，不双重实现）
  const plan = planPaperWrite([{ correct: 16, total: 20 }], { correct: 12, total: 20 });
  assert.equal(plan.action, 'keep_higher');
  assert.equal(planPaperWrite([], { correct: 12, total: 20 }).action, 'insert');
  assert.equal(planPaperWrite([{ correct: 12, total: 20 }], { correct: 18, total: 20 }).action, 'replace');
});

test('R7 已达标不被低分覆盖（重考失败不动原成绩）', () => {
  const st = memLS();
  submit(st, 'ma', 18); // 90% 已达标
  const retry = submit(st, 'ma', 9); // 45% 重考更差
  assert.equal(retry.keptHigher, true);
  const rec = C.readMonthlyScores(st, FAMILY, MONTH).ma;
  assert.equal(rec.correct, 18);
  assert.equal(paperOutcome(rec).passed, true);
});

test('R8 跨月补测：成绩写回原月份，绝不误写新月', () => {
  const st = memLS({ [C.STATE_KEY]: JSON.stringify(seedCourses()) });
  fourPapers(st, { sc: 15 }); // 科学未达标，待补测
  const pending = C.pendingMonth(st, FAMILY, { scheduleMonth: MONTH });
  assert.equal(pending, MONTH, '原待补测月份必须是 2026-11');
  // 请求写成 2026-12 → 拒绝（防误归属）
  const bad = attributeMonth({ requestedMonth: '2026-12', pendingMonth: pending, today: '2026-12-10' });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'MONTH_MISMATCH_WOULD_MISATTRIBUTE');
  assert.equal(bad.month, MONTH);
  // 不写月份 → 用原待补测月份
  const ok = attributeMonth({ requestedMonth: null, pendingMonth: pending, today: '2026-12-10' });
  assert.equal(ok.month, MONTH);
  // 跨月补考达标后，原月份记录仍是 2026-11，且解锁（课程已完成 + 四科达标）
  const later = new Date('2026-12-10T10:00:00Z');
  submit(st, 'sc', 17);
  const papers = evaluatePapers(C, { storage: st, familyId: FAMILY, month: MONTH });
  assert.equal(papers.allPassed, true);
  const d = monthly80Decision({ courseComplete: true, papers, nextMonth: '2026-12' });
  assert.equal(d.allowed, true);
  const lock = C.assessmentDayLocked(later, { schedule: S, storage: st });
  assert.equal(lock.locked, false, '跨月补完后原月份月测仍可进入（REWORK-05 语义保留）');
  assert.equal(C.readMonthlyScores(st, FAMILY, '2026-12').sc, null, '不得在新月留下记录');
});

test('R9 直接 URL 校验：缺身份 / 未知科目 / 错误月份一律锁定', () => {
  const st = memLS({ [C.STATE_KEY]: JSON.stringify(seedCourses()) });
  fourPapers(st, { sc: 15 });
  const now = new Date('2026-12-10T02:00:00Z');
  assert.equal(directUrlDecision(C, { subject: 'sc', month: MONTH, familyId: null, now, schedule: S, storage: st }).reason,
    'FAMILY_ID_REQUIRED');
  assert.equal(directUrlDecision(C, { subject: 'art', month: MONTH, familyId: FAMILY, now, schedule: S, storage: st }).reason,
    'UNKNOWN_SUBJECT');
  const wrongMonth = directUrlDecision(C, { subject: 'sc', month: '2026-12', familyId: FAMILY, now, schedule: S, storage: st });
  assert.equal(wrongMonth.blocksStart, true);
  assert.equal(wrongMonth.reason, 'MONTH_MISMATCH_WOULD_MISATTRIBUTE');
  assert.equal(wrongMonth.expectedMonth, MONTH);
  const okUrl = directUrlDecision(C, { subject: 'sc', month: MONTH, familyId: FAMILY, now, schedule: S, storage: st });
  assert.equal(okUrl.ok, true);
  assert.equal(okUrl.month, MONTH);
  assert.equal(directUrlDecision(C, { subject: 'sc', month: MONTH, familyId: FAMILY, now, schedule: S, storage: st, preview: true }).saveAllowed, false);
  // 课程没完成：直接 URL 也不放行
  const st2 = memLS({ [C.STATE_KEY]: JSON.stringify(seedCourses('empty')) });
  const locked = directUrlDecision(C, { subject: 'cn', month: MONTH, familyId: FAMILY, now, schedule: S, storage: st2 });
  assert.equal(locked.blocksStart, true);
  assert.equal(locked.reason, 'COURSE_NOT_COMPLETE');
});

test('R10 补测入口：未达标/缺考可重考，课程未完成或身份缺失不给入口', () => {
  const st = memLS({ [C.STATE_KEY]: JSON.stringify(seedCourses()) });
  fourPapers(st, { cn: 20, ma: 12, en: 20, sc: null }); // 数学未达标、科学缺考
  const papers = evaluatePapers(C, { storage: st, familyId: FAMILY, month: MONTH });
  const r = retestEntry(C, { papers, familyId: FAMILY, month: MONTH, courseComplete: true });
  assert.equal(r.ok, true);
  assert.deepEqual(r.entries.map(e => e.subject).sort(), ['ma', 'sc']);
  for (const e of r.entries) {
    assert.match(e.url, /^\.\/monthly-assessment\.html\?subject=/);
    assert.match(e.url, /month=2026-11/, '补测链接必须带原月份');
    assert.match(e.url, /retest=1/);
  }
  assert.equal(retestEntry(C, { papers, familyId: FAMILY, month: MONTH, courseComplete: false }).ok, false);
  assert.equal(retestEntry(C, { papers, familyId: null, month: MONTH, courseComplete: true }).reason, 'FAMILY_ID_REQUIRED');
});

test('R11 旧档兼容：只有 score 的旧记录可读，旧阈值记录不影响 80% 判定', () => {
  const st = memLS();
  const key = 'v6-cn-monthly-exam-v1:' + MONTH + ':' + FAMILY;
  // 旧档：只有 score/total，无 correct；且带旧的家长阈值 90
  st.setItem(key, JSON.stringify([{ month: MONTH, subject: 'cn', familyId: FAMILY, score: 85, total: 20, passGate: 90, pass: false }]));
  const rec = C.readMonthlyScores(st, FAMILY, MONTH).cn;
  const o = paperOutcome(rec);
  assert.equal(o.hasRecord, true);
  assert.equal(o.correct, 17, '85 分按 20 题折算为 17/20');
  assert.equal(o.passed, true, '旧的 90 分阈值不改变 80% 判定');
  // 旧档写回：更高分可覆盖，低分仍被拒
  submit(st, 'cn', 19);
  assert.equal(C.readMonthlyScores(st, FAMILY, MONTH).cn.correct, 19);
});

test('R12 既有规则未改动：日常 80% 闸门、周测取最佳、核心阈值常量保持原值', () => {
  const core = read('monthly-assessment-core.js');
  assert.match(core, /const PASS_RATIO = 0\.8;/, '日常逐课达标阈值不改');
  assert.match(core, /const PAPER_80 = \{numerator: 4, denominator: 5\};/);
  const weekly = read('weekly-exam.js');
  assert.match(weekly, /four subjects|四科/);
  // 周测仍取最佳、仍 24 题（不因本轮改动）
  const best = C.weeklyGateView([{ cn: 6, ma: 5, en: 4, sc: 6 }, { cn: 4, ma: 6, en: 6, sc: 5 }]);
  assert.deepEqual(best.best, { cn: 6, ma: 6, en: 6, sc: 6 });
  // 月测阈值只出现在 MONTHLY_80_RULE，不得出现第二个“通过线”定义
  const gate = read('monthly-80-gate.mjs');
  assert.equal((gate.match(/paperThreshold:\s*0\.8/g) || []).length, 1);
});
