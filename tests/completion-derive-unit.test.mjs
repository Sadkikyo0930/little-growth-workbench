/**
 * tests/completion-derive-unit.test.mjs
 *
 * v6/r5/completion-derive.mjs 的纯函数单测（零网络、零存储、零生产写入）。
 * 真实链路证据在 tests/completion-derive-e2e.mjs；这里只锁死四类边界：
 *   1) 只认上海当天（含 UTC 00:00–08:00 跨零点）；
 *   2) 每条整轮用它自己的科目与 learning_day；
 *   3) 同一 attempt_id 只排一次、已结算出队；
 *   4) 队列里过了当天的条目自动作废（不追发）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PENDING_KEY, MAX_QUEUE, isShanghaiDate, planToday, pruneQueue, enqueue, settle,
} from '../v6/r5/completion-derive.mjs';

const V = (subject, day, attempt_date, attempt_id, ok = true) => ({
  ok, subject, day, attempt_date, attempt_id,
  policy: 'R5_SAFE_ROUND_V5',
});

test('U1 日期合法性：只接受 YYYY-MM-DD，非法 todaySh 一律不派生', () => {
  assert.equal(isShanghaiDate('2026-12-14'), true);
  assert.equal(isShanghaiDate('2026-12-14T04:00:00Z'), false);
  assert.equal(isShanghaiDate(''), false);
  assert.equal(planToday([V('数学', 17, '2026-12-14', 'a1')], '').length, 0);
  assert.equal(planToday([V('数学', 17, '2026-12-14', 'a1')], '2026-12-14').length, 1);
});

test('U2 只认上海当天：UTC 前一日 20:30 仍是「今天」（服务端 attempt_date 已是上海口径）', () => {
  /* 2026-12-13T20:30Z = 北京 2026-12-14 04:30 ⇒ 服务端 attempt_date = 2026-12-14 */
  const cross = [V('数学', 17, '2026-12-14', 'aid-cross')];
  assert.equal(planToday(cross, '2026-12-14').length, 1);
  /* 同一条如果按 UTC 日期去比，就会被判成「不是今天」——这就是边界 */
  assert.equal(planToday(cross, '2026-12-13').length, 0);
});

test('U3 每条整轮用自己的科目与 learning_day，不拿「今天第几天」套给所有科', () => {
  const plan = planToday([
    V('数学', 16, '2026-12-14', 'aid-ma16'),
    V('英语', 17, '2026-12-14', 'aid-en17'),
  ], '2026-12-14');
  assert.deepEqual(plan.map(p => [p.subject, p.day]), [['数学', 16], ['英语', 17]]);
});

test('U4 只认服务端核验通过（ok=true）的整轮；缺 subject/day/attempt_id 的一律跳过', () => {
  const plan = planToday([
    V('数学', 17, '2026-12-14', 'aid-bad', false),      /* 未核验 */
    V('', 17, '2026-12-14', 'aid-nosubj'),
    V('英语', 0, '2026-12-14', 'aid-noday'),
    V('科学', 15, '2026-12-14', ''),
    V('语文', 14, '2026-12-14', 'aid-ok'),
  ], '2026-12-14');
  assert.deepEqual(plan.map(p => p.attempt_id), ['aid-ok']);
});

test('U5 同一 attempt_id 只排一次（服务端重复回显不放大调用）', () => {
  const plan = planToday([
    V('数学', 17, '2026-12-14', 'aid-dup'),
    V('数学', 17, '2026-12-14', 'aid-dup'),
  ], '2026-12-14');
  assert.equal(plan.length, 1);
  const q = enqueue([], plan.concat(plan));
  assert.equal(q.length, 1);
});

test('U6 队列过期即作废：往日条目不会被「补发」成今天的完成态', () => {
  const q = [
    { attempt_id: 'aid-y', subject: '数学', day: 16, date: '2026-12-13' },
    { attempt_id: 'aid-t', subject: '英语', day: 17, date: '2026-12-14' },
  ];
  assert.deepEqual(pruneQueue(q, '2026-12-14').map(i => i.attempt_id), ['aid-t']);
  assert.deepEqual(pruneQueue(q, '2026-12-15'), []);
});

test('U7 已结算出队；队列有条数上限', () => {
  const many = [];
  for (let i = 0; i < 20; i++) many.push({ attempt_id: 'aid-' + i, subject: '数学', day: 17, date: '2026-12-14' });
  const q = enqueue([], many);
  assert.equal(q.length, MAX_QUEUE);
  const left = settle(q, q[0].attempt_id);
  assert.equal(left.length, MAX_QUEUE - 1);
  assert.equal(left.some(i => i.attempt_id === q[0].attempt_id), false);
});

test('U8 队列条目字段形状固定（只留 4 个必要字段，不带任何成绩/奖励信息）', () => {
  const q = enqueue([], planToday([V('数学', 17, '2026-12-14', 'aid-shape')], '2026-12-14'));
  assert.deepEqual(Object.keys(q[0]).sort(), ['attempt_id', 'date', 'day', 'subject']);
  assert.equal(PENDING_KEY, 'v6-r5-complete-pending-v1');
});
