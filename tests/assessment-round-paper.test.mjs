/**
 * tests/assessment-round-paper.test.mjs
 *
 * 交卷/读回键的**轮次写法**单测（零网络、零生产写入）。
 * 指令 `7696149446`：月测卷按学习周期轮次归属，旧标签 month-YYYY-MM 仍可用；
 * 两者必须落到同一套卷（否则成绩会分裂成两份）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSubmission } from '../v6/r5/assessment-client.mjs';

const base = {
  familyId: 'synthetic-cycle-family-A',
  deviceId: 'r5dev_cccc1111222233334444555566667777',
  subject: 'ma',
  kind: 'monthly',
  answers: { 1: 'B', 2: 'B' },
};

test('P1 月测接受 round-N（学习周期轮次）', () => {
  const r = validateSubmission({ ...base, paper: 'round-1' });
  assert.equal(r.ok, true, JSON.stringify(r));
});

test('P2 月测仍接受旧标签 month-YYYY-MM（旧标签不作废）', () => {
  const r = validateSubmission({ ...base, paper: 'month-2026-11' });
  assert.equal(r.ok, true, JSON.stringify(r));
});

test('P3 非月测命名空间仍拒：周测日期 id / 日卷 / 空 / 两位以上轮次号', () => {
  for (const paper of ['2026-11-22', 'day-2026-11-22', '', 'round-', 'round-123', 'month-2026-13']) {
    const r = validateSubmission({ ...base, paper });
    assert.equal(r.ok, false, paper);
    assert.equal(r.reason, 'PAPER_INVALID', paper);
  }
});

test('P4 补测命名空间不受影响：仍只认 day-YYYY-MM-DD，round-N 不能冒充补测', () => {
  const ok = validateSubmission({ ...base, kind: 'makeup', paper: 'day-2026-11-22', sourceDay: 22 });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  const bad = validateSubmission({ ...base, kind: 'makeup', paper: 'round-1', sourceDay: 22 });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'DAY_PAPER_REQUIRED');
});
