/**
 * tests/completion-derive-unit.test.mjs
 *
 * v6/r5/completion-derive.mjs 的纯函数单测（零网络、零存储、零生产写入）。
 * 真实链路证据在 tests/completion-derive-e2e.mjs；这里只锁死五类边界：
 *   1) 课程日按序号识别（不要求完成时间 = 课程日日期）——老板裁决 7691739472 第 1 条；
 *   2) 每条整轮用它自己的科目 / learning_day / 所属月（月取 attempt_date 前 7 位）；
 *   3) 同一 attempt_id 只排一次、已结算出队；
 *   4) 队列按**条目自己的日期**算账龄过期（不再「非当天一律作废」）；
 *   5) 不猜今天：无日期回显的整轮不派生、未来日期不派生。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PENDING_KEY, MAX_QUEUE, MAX_AGE_DAYS, isShanghaiDate, monthOf, shanghaiToday,
  planDerive, planToday, pruneQueue, enqueue, settle,
} from '../v6/r5/completion-derive.mjs';

const V = (subject, day, attempt_date, attempt_id, ok = true) => ({
  ok, subject, day, attempt_date, attempt_id,
  policy: 'R5_SAFE_ROUND_V5',
});

test('U1 日期合法性：只接受 YYYY-MM-DD；缺日期不猜今天，未来日期不派生', () => {
  assert.equal(isShanghaiDate('2026-12-14'), true);
  assert.equal(isShanghaiDate('2026-12-14T04:00:00Z'), false);
  assert.equal(isShanghaiDate(''), false);
  assert.equal(planDerive([V('数学', 17, '', 'a1')], '2026-12-14').length, 0);
  assert.equal(planDerive([V('数学', 17, '2026-12-14', 'a1')], '2026-12-14').length, 1);
  assert.equal(planDerive([V('数学', 17, '2026-12-15', 'a2')], '2026-12-14').length, 0);
});

test('U2 取消「必须当天」：往日的真实整轮同样派生，并带上它自己的月份', () => {
  const plan = planDerive([
    V('数学', 5, '2026-11-05', 'aid-nov5'),     /* 11 月第 5 课 */
    V('英语', 17, '2026-12-14', 'aid-dec17'),   /* 今天 */
  ], '2026-12-14');
  assert.deepEqual(plan.map(p => [p.attempt_id, p.month]), [['aid-nov5', '2026-11'], ['aid-dec17', '2026-12']]);
  assert.equal(monthOf('2026-11-05'), '2026-11');
});

test('U3 每条整轮用自己的科目 / 课程日 / 月份，不拿「今天第几天」套给所有科', () => {
  const plan = planDerive([
    V('数学', 16, '2026-12-14', 'aid-ma16'),
    V('英语', 17, '2026-11-29', 'aid-en17'),
  ], '2026-12-14');
  assert.deepEqual(plan.map(p => [p.subject, p.day, p.month]),
    [['数学', 16, '2026-12'], ['英语', 17, '2026-11']]);
});

test('U4 只认服务端核验通过（ok=true）的整轮；缺 subject/day/attempt_id 的一律跳过', () => {
  const plan = planDerive([
    V('数学', 17, '2026-12-14', 'aid-bad', false),      /* 未核验 */
    V('', 17, '2026-12-14', 'aid-nosubj'),
    V('英语', 0, '2026-12-14', 'aid-noday'),
    V('科学', 15, '2026-12-14', ''),
    V('语文', 14, '2026-12-14', 'aid-ok'),
  ], '2026-12-14');
  assert.deepEqual(plan.map(p => p.attempt_id), ['aid-ok']);
});

test('U5 同一 attempt_id 只排一次（服务端重复回显不放大调用）', () => {
  const plan = planDerive([
    V('数学', 17, '2026-12-14', 'aid-dup'),
    V('数学', 17, '2026-12-14', 'aid-dup'),
  ], '2026-12-14');
  assert.equal(plan.length, 1);
  const q = enqueue([], plan.concat(plan));
  assert.equal(q.length, 1);
});

test('U6 队列按条目自己的日期算账龄：MAX_AGE_DAYS 内可重试，超龄作废，未来条目丢弃', () => {
  const q = [
    { attempt_id: 'aid-old', subject: '数学', day: 16, date: '2026-12-01' },
    { attempt_id: 'aid-y', subject: '数学', day: 16, date: '2026-12-13' },
    { attempt_id: 'aid-t', subject: '英语', day: 17, date: '2026-12-14' },
    { attempt_id: 'aid-f', subject: '英语', day: 18, date: '2026-12-16' },
  ];
  assert.deepEqual(pruneQueue(q, '2026-12-14').map(i => i.attempt_id), ['aid-y', 'aid-t']);
  assert.equal(pruneQueue(q, '2026-12-14')[0].month, '2026-12');
  /* 两天后：12-01 那条作废，12-13/12-14 仍可重试（不再「过了当天就丢」），12-16 成为当天 */
  assert.deepEqual(pruneQueue(q, '2026-12-16').map(i => i.attempt_id), ['aid-y', 'aid-t', 'aid-f']);
  assert.deepEqual(pruneQueue(q, '2026-12-20'), []);
  assert.equal(MAX_AGE_DAYS, 3);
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

test('U8 队列条目字段形状固定（只留 5 个必要字段，不带任何成绩/奖励信息）', () => {
  const q = enqueue([], planDerive([V('数学', 17, '2026-12-14', 'aid-shape')], '2026-12-14'));
  assert.deepEqual(Object.keys(q[0]).sort(), ['attempt_id', 'date', 'day', 'month', 'subject']);
  assert.equal(PENDING_KEY, 'v6-r5-complete-pending-v1');
});

test('U9 上海跨零点：UTC 20:30 属北京次日；planToday 为 v1 名称的转发，语义已是 v2', () => {
  assert.equal(shanghaiToday(new Date('2026-12-13T20:30:00Z')), '2026-12-14');
  const cross = [V('数学', 17, '2026-12-14', 'aid-cross')];
  assert.equal(planToday(cross, '2026-12-14').length, 1);
  /* v1 曾按「等于今天」过滤；v2 不再限制日期，因此昨天的回显也派生（但记账月份仍是它自己的） */
  assert.equal(planToday([V('数学', 7, '2026-11-05', 'aid-past')], '2026-12-14').length, 1);
});
