/**
 * tests/monthly-cycle-round-lock.test.mjs
 *
 * v6/monthly-30day-lock.mjs 的**学习周期轮次**分支单测（零网络、零生产写入）。
 * 指令 `7696149446` OWNER-RULING-LEARNING-CYCLE-NOT-CALENDAR-20261214：
 *   · 无卷提示只在「本轮确实没有已发布卷」时出现（PAPER_NOT_PUBLISHED）；
 *   · 不得因日历月份不同而显示无卷（旧 HISTORY_MONTH_CLOSED 只作为旧口径回执如实说明，不放行）；
 *   · 任何分支都不得 allowed=true。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  explainThirtyDayLock, MONTHLY_30DAY_SUB_REASONS,
} from '../v6/monthly-30day-lock.mjs';

test('R1 PAPER_NOT_PUBLISHED：显示「本轮测评卷尚未准备」，并说明不是锁孩子、不用等日历月', () => {
  const s = explainThirtyDayLock({ qualified: false, reason: 'PAPER_NOT_PUBLISHED', sub_reason: 'PAPER_NOT_PUBLISHED', round: 1 });
  assert.equal(s.handled, true);
  assert.equal(s.code, 'PAPER_NOT_PUBLISHED');
  assert.equal(s.allowed, false);
  assert.match(s.title, /第1轮30天学习测评/);
  assert.match(s.title, /测评卷尚未准备/);
  assert.match(s.reason, /已发布/);
  assert.match(s.reason, /不需要等某个日历月份/);
  assert.ok(!/undefined|null|NaN/.test(s.title + s.reason));
});

test('R2 PAPER_NOT_PUBLISHED 无 round 字段时用「本轮」，不猜第几轮', () => {
  const s = explainThirtyDayLock({ reason: 'PAPER_NOT_PUBLISHED' });
  assert.match(s.title, /本轮/);
  assert.ok(!/第\s*null/.test(s.title));
});

test('R3 PAPER_SUBJECT_MISSING：缺的是这一科，其余科目不受影响（不当成资格没到）', () => {
  const s = explainThirtyDayLock({ sub_reason: 'PAPER_SUBJECT_MISSING', round: 1 }, { subjectName: '英语' });
  assert.equal(s.code, 'PAPER_SUBJECT_MISSING');
  assert.match(s.title, /缺少英语卷/);
  assert.match(s.reason, /其余科目不受影响/);
  assert.equal(s.allowed, false);
});

test('R4 旧日历口径（HISTORY_MONTH_CLOSED）如实标注「旧口径」，不放行、也不说成课程没学完', () => {
  const s = explainThirtyDayLock({ reason: 'HISTORY_MONTH_CLOSED', completion_month: '2026-12' });
  assert.equal(s.code, 'PAPER_MONTH_NOT_COMPLETION_MONTH');
  assert.match(s.title, /旧日历口径/);
  assert.match(s.reason, /学习周期轮次/);
  assert.ok(!/课程尚未全部完成/.test(s.title));
  assert.match(s.reason, /不放行|不会放行/);
  assert.equal(s.allowed, false);
});

test('R5 任何回执形态都不放行（含 qualified=true 也只做文案，判定不在本模块）', () => {
  const samples = [
    { qualified: true, reason: 'PROGRAM_30DAY_COMPLETE', round: 1 },
    { qualified: false, sub_reason: 'PROGRESS_NOT_30', progress_day: 18 },
    { qualified: false, sub_reason: 'DAY30_DONE_UNLOCK_NEXT_DAY', day30_done_on: '2026-12-26' },
    { qualified: false, sub_reason: 'PAPER_NOT_PUBLISHED' },
    { qualified: false, sub_reason: 'PAPER_SUBJECT_MISSING' },
    { reason: 'HISTORY_MONTH_CLOSED' },
    { sub_reason: 'SOMETHING_NEW_FROM_SERVER' },
    {},
  ];
  for (const q of samples) {
    const s = explainThirtyDayLock(q);
    assert.equal(s.allowed, false, JSON.stringify(q));
    assert.equal(typeof s.title, 'string');
    assert.ok(s.title.length > 0);
    assert.ok(!/undefined|null|NaN/.test(s.title + s.reason), JSON.stringify(q));
  }
});

test('R6 白名单含两项新 sub_reason（供入口卡/桥接按名匹配）', () => {
  assert.ok(MONTHLY_30DAY_SUB_REASONS.includes('PAPER_NOT_PUBLISHED'));
  assert.ok(MONTHLY_30DAY_SUB_REASONS.includes('PAPER_SUBJECT_MISSING'));
});
