/**
 * tests/monthly-30day-lock.test.mjs
 *
 * v6/monthly-30day-lock.mjs 的纯函数单测（零网络、零生产写入）。
 * 指令 `7694467436` A 段要求：三个新 sub_reason 逐一适配、未知/旧 reason 安全兜底、
 * 任何文案都不得导致未达条件时提前开放。这里把这些要求锁死：
 *   U1 三个主分支的文案要点（X/30、还差 Y 天、当天科目与缺口、准确开放日期）
 *   U2 未达条件永不 allowed=true（含未知 reason / 空回执 / 非法字段）
 *   U3 未知与旧 reason 的兜底文案安全（有原因、有下一步、不放行）
 *   U4 只读取证：服务端回执优先、桥接状态 24h 内才采信、进度 ≥30 不猜「已完成」
 *   U5 日期算术按上海日历（不掺本机时区）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  explainThirtyDayLock, deriveProgressQual, readThirtyDayQual, unlockDateOf,
  nextCalendarDay, GATE_DAY, MONTHLY_30DAY_SUB_REASONS,
} from '../v6/monthly-30day-lock.mjs';

/* ---------------- U1 三个主分支 ---------------- */

test('U1a PROGRESS_NOT_30：显示学习第 X/30 天与还差 Y 天，下一步是继续原日课', () => {
  const s = explainThirtyDayLock({ sub_reason: 'PROGRESS_NOT_30', progress_day: 18, remaining_days: 12, gate_day: 30 });
  assert.equal(s.handled, true);
  assert.equal(s.code, 'PROGRESS_NOT_30');
  assert.equal(s.progressDay, 18);
  assert.equal(s.remainingDays, 12);
  assert.match(s.title, /学习第 18\/30 天/);
  assert.match(s.title, /还差 12 天/);
  assert.match(s.reason, /第 30 天/);
  assert.match(s.reason, /第二天/);
  assert.equal(s.next.label, '继续原日课');
  assert.equal(s.next.href, './index.html');
});

test('U1b PROGRESS_NOT_30：remaining_days 缺失时按 30-day 自算，不显示 null', () => {
  const s = explainThirtyDayLock({ sub_reason: 'PROGRESS_NOT_30', progress_day: 5, gate_day: 30 });
  assert.equal(s.remainingDays, 25);
  assert.ok(!/null|undefined|NaN/.test(s.title + s.reason));
});

test('U1c DAY30_NOT_COMPLETED：写明已到第 30 天、当天科目与缺口、次日后开放', () => {
  const s = explainThirtyDayLock({
    sub_reason: 'DAY30_NOT_COMPLETED', progress_day: 30, gate_day: 30,
    day30_subjects: ['语文', '数学'], day30_missing_subjects: ['数学'],
  });
  assert.equal(s.code, 'DAY30_NOT_COMPLETED');
  assert.match(s.title, /已到第 30\/30 天/);
  assert.match(s.title, /还没完成/);
  assert.match(s.reason, /语文 \+ 数学/);
  assert.match(s.reason, /还缺：数学/);
  assert.match(s.reason, /第二天/);
  assert.ok(!/null|undefined/.test(s.title + s.reason));
});

test('U1d DAY30_DONE_UNLOCK_NEXT_DAY：给出准确开放日期（unlock_on 优先）', () => {
  const s = explainThirtyDayLock({
    sub_reason: 'DAY30_DONE_UNLOCK_NEXT_DAY', progress_day: 30, gate_day: 30,
    day30_done_on: '2026-12-26', unlock_on: '2026-12-27',
  });
  assert.equal(s.code, 'DAY30_DONE_UNLOCK_NEXT_DAY');
  assert.equal(s.unlockOn, '2026-12-27');
  assert.match(s.title, /2026-12-27/);
  assert.match(s.title, /已完成/);
  assert.match(s.reason, /2026-12-27 00:00/);
  assert.match(s.reason, /不会提前放行/);
});

test('U1e DAY30_DONE_UNLOCK_NEXT_DAY：unlock_on 缺失时按完成日 +1 天算（同服务端口径）', () => {
  const s = explainThirtyDayLock({ sub_reason: 'DAY30_DONE_UNLOCK_NEXT_DAY', day30_done_on: '2026-12-30', gate_day: 30 });
  assert.equal(s.unlockOn, '2026-12-31');
  assert.match(s.title, /2026-12-31/);
});

/* ---------------- U2 永不放行 ---------------- */

test('U2 任何锁定回执都不得 allowed=true（逐个 reason + 空/脏数据）', () => {
  const payloads = [
    { sub_reason: 'PROGRESS_NOT_30', progress_day: 1 },
    { sub_reason: 'DAY30_NOT_COMPLETED', progress_day: 30 },
    { sub_reason: 'DAY30_DONE_UNLOCK_NEXT_DAY', day30_done_on: '2026-12-26' },
    { sub_reason: 'PAPER_MONTH_NOT_COMPLETION_MONTH' },
    { sub_reason: 'PROGRESS_UNINITIALIZED' },
    { sub_reason: 'DAY30_PLAN_UNKNOWN' },
    { sub_reason: 'DAY30_EVIDENCE_INVALID' },
    { sub_reason: 'SOMETHING_NEW_2027' },
    { reason: 'COURSE_INCOMPLETE' },
    { reason: 'HISTORY_MONTH_CLOSED' },
    {},
  ];
  for (const p of payloads) {
    const s = explainThirtyDayLock(p);
    assert.equal(s.handled, true, JSON.stringify(p));
    assert.equal(s.allowed, false, JSON.stringify(p));
  }
  assert.equal(explainThirtyDayLock(null).handled, false);
  assert.equal(explainThirtyDayLock(undefined).allowed, false);
});

test('U2b 文案不得包含「可进入 / 开始月测 / 进入重考」等放行动作', () => {
  for (const sub of MONTHLY_30DAY_SUB_REASONS) {
    const s = explainThirtyDayLock({ sub_reason: sub, progress_day: 18, day30_done_on: '2026-12-26' });
    const text = s.title + ' ' + s.reason + ' ' + (s.next && s.next.label);
    assert.ok(!/可进入|开始月测|进入重考/.test(text), sub + ' :: ' + text);
  }
});

/* ---------------- U3 未知 / 旧 reason 兜底 ---------------- */

test('U3 未知 reason：如实写「本页还不认识」，给重试，不放行', () => {
  const s = explainThirtyDayLock({ sub_reason: 'BRAND_NEW_REASON' });
  assert.equal(s.code, 'BRAND_NEW_REASON');
  assert.equal(s.level, 'unknown-reason');
  assert.match(s.reason, /还不认识/);
  assert.match(s.reason, /不会放行/);
  assert.equal(s.next.label, '重新加载本页');
});

test('U3b 旧口径 COURSE_INCOMPLETE：保留原「先完成当日课程」措辞', () => {
  const s = explainThirtyDayLock({ reason: 'COURSE_INCOMPLETE' });
  assert.equal(s.level, 'course-incomplete');
  assert.match(s.reason, /完成当天的课程安排/);
  assert.equal(s.next.label, '继续原日课');
});

/* ---------------- U4 只读取证 ---------------- */

function fakeWin(store, injected) {
  const map = new Map(Object.entries(store || {}));
  return {
    localStorage: { getItem: (k) => (map.has(k) ? map.get(k) : null) },
    __V6_MONTHLY_QUAL__: injected,
  };
}

test('U4a 进度 <30 的桥接状态 → 客户端推导只给「还差 Y 天」，并标明来源', () => {
  const win = fakeWin({
    'v6-r5-bridge-status': JSON.stringify({ authoritative_day: 18, at: new Date().toISOString() }),
  });
  const got = readThirtyDayQual({ win });
  assert.equal(got.source, 'client_derived');
  assert.equal(got.qual.progress_day, 18);
  const s = explainThirtyDayLock(got.qual, { source: got.source });
  assert.match(s.title, /学习第 18\/30 天/);
  assert.match(s.title, /还差 12 天/);
});

test('U4b 进度 ≥30 时客户端不猜「已完成」（返回 null，交给通用提示）', () => {
  const win = fakeWin({
    'v6-r5-bridge-status': JSON.stringify({ authoritative_day: 30, at: new Date().toISOString() }),
  });
  assert.equal(readThirtyDayQual({ win }).qual, null);
  assert.equal(deriveProgressQual(30), null);
  assert.equal(deriveProgressQual(31), null);
});

test('U4c 桥接状态超过 24h 不采信（不拿旧进度冒充今天）', () => {
  const old = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
  const win = fakeWin({ 'v6-r5-bridge-status': JSON.stringify({ authoritative_day: 12, at: old }) });
  assert.equal(readThirtyDayQual({ win }).qual, null);
});

test('U4d 服务端回执优先于本机推导（含 DAY30 已完成）', () => {
  const win = fakeWin(
    { 'v6-r5-bridge-status': JSON.stringify({ authoritative_day: 18, at: new Date().toISOString() }) },
    { sub_reason: 'DAY30_DONE_UNLOCK_NEXT_DAY', day30_done_on: '2026-12-26', source: 'server' },
  );
  const got = readThirtyDayQual({ win });
  assert.equal(got.source, 'server');
  assert.equal(got.qual.sub_reason, 'DAY30_DONE_UNLOCK_NEXT_DAY');
});

test('U4e 无存储 / 脏 JSON 一律降级为 null，不抛错', () => {
  assert.equal(readThirtyDayQual({ win: { localStorage: null } }).qual, null);
  const win = fakeWin({ 'v6-r5-bridge-status': '{not json' });
  assert.equal(readThirtyDayQual({ win }).qual, null);
});

/* ---------------- U5 日期算术 ---------------- */

test('U5 开放日只做日历算术（跨月/跨年正确，不掺本机时区）', () => {
  assert.equal(nextCalendarDay('2026-12-31'), '2027-01-01');
  assert.equal(nextCalendarDay('2026-02-28'), '2026-03-01');
  assert.equal(nextCalendarDay('2026-12-26'), '2026-12-27');
  assert.equal(nextCalendarDay('bad'), null);
  assert.equal(unlockDateOf({ unlock_on: '2026-12-27', day30_done_on: '2026-12-26' }), '2026-12-27');
  assert.equal(unlockDateOf({ day30_done_on: '2026-12-26' }), '2026-12-27');
  assert.equal(unlockDateOf({}), null);
  assert.equal(GATE_DAY, 30);
});
