/**
 * 设备通道「完成态派生 + 碎片结算」的最小返工单测（零网络、零生产写入）
 *
 * 背景（2026-12-13 生产只读核对，替换上一轮的错误推断）：
 *   · r5_reward_config('*') 的 eligible_record_types 只有 {course-complete}
 *     → 碎片结算只认完成态；
 *   · 生产 r5_child_upload_rounds_v2 源码明确「不再单独写 course-complete」，
 *     完成态由核验通过的整轮**单独派生**（r5_child_complete_course）；
 *   · 家长会话那条路会派生；孩子设备走 deviceUpload 从不派生 → 完成态从未成立
 *     → r5_fragment_drops 停在 2026-11-20、余额 3 片。
 *   · 网关早已对设备身份放行 POST /v1/child/complete-course（同一套 x-r5-device），
 *     所以修法是「客户端接上这一步」，不需要改服务端、不扩权。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  shDateOf,
  attemptPlan,
  pendingRepairs,
  repairTodayCompletions,
} from '../v6/r5/completion-repair.mjs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const BRIDGE = read('v6/r5-bridge.js');

const att = (subject, day, at, aid, extra = {}) => ({
  record_id: 'v6a-' + aid + '-s',
  record_type: 'course-attempt',
  subject,
  learning_day: String(day),
  record_data: Object.assign({ attempt_id: aid, at, total: 15, correct: 15 }, extra),
});

test('D1 上海日期边界：UTC 前一日 20:30Z 属于上海「今天」，旧前缀写法会漏掉', () => {
  /* 2026-12-12T20:30Z = 北京 2026-12-13 04:30 */
  assert.equal(shDateOf({ at: '2026-12-12T20:30:00.000Z' }), '2026-12-13');
  assert.equal(shDateOf({ at: '2026-12-13T01:00:00.000Z' }), '2026-12-13');
  /* 服务端写的 completed_at 是上海本地时间串（无时区），前缀即上海日期 */
  assert.equal(shDateOf({ completed_at: '2026-12-13T04:30:00.000' }), '2026-12-13');
  /* 上传时服务端已确认的 date 字段优先 */
  assert.equal(shDateOf({ date: '2026-12-13', at: '2026-12-12T20:30:00.000Z' }), '2026-12-13');

  const rows = [att('数学', 17, '2026-12-12T20:30:00.000Z', 'aid-cross-mid')];
  const plan = attemptPlan(rows, { date: '2026-12-13' });
  assert.equal(plan.length, 1, '跨零点那一轮必须算作今天');
  assert.equal(plan[0].day, 17);
  /* 同一个 at 不能被算成昨天 */
  assert.equal(attemptPlan(rows, { date: '2026-12-12' }).length, 0);
});

test('D2 学习日一致性：不同学习日的整轮各带自己的 day，不取最大日套给所有科', () => {
  const rows = [
    att('数学', 16, '2026-12-13T01:00:00.000Z', 'aid-ma16'),
    att('英语', 17, '2026-12-13T02:00:00.000Z', 'aid-en17'),
  ];
  const plan = pendingRepairs(rows, { date: '2026-12-13' });
  const bySubject = Object.fromEntries(plan.map(p => [p.subject, p.day]));
  assert.deepEqual(bySubject, { '数学': 16, '英语': 17 }, '每条必须用它自己的学习日派生');
});

test('D3 学习日缺失的整轮不参与派生（避免 attempt 与 day 错配）', () => {
  const rows = [{
    record_id: 'v6a-x-s', record_type: 'course-attempt', subject: '数学', learning_day: null,
    record_data: { attempt_id: 'aid-noday', at: '2026-12-13T02:00:00.000Z', total: 15, correct: 15 },
  }];
  assert.equal(pendingRepairs(rows, { date: '2026-12-13' }).length, 0);
});

test('D4 入队必须先于领取完成（onDerived 被 await，而不是发个 promise 就走）', async () => {
  const order = [];
  const out = await repairTodayCompletions({
    rows: [att('数学', 17, '2026-12-13T02:00:00.000Z', 'aid-a')],
    date: '2026-12-13',
    familyId: 'little-growth-family-001',
    rpc: async () => ({ ok: true, completed: true, record_id: 'v6c-dev-complete-数学-d17' }),
    onDerived: async () => {
      await new Promise(r => setTimeout(r, 10));   // 模拟一次真实的 localStorage 写入耗时
      order.push('derived-done');
    },
    onKick: () => { order.push('kick'); },
  });
  assert.equal(out.derived, 1);
  assert.deepEqual(order, ['derived-done', 'kick'], 'kick 必须排在入队完成之后');
});

test('D5 设备通道接线：派生在当天上传之后、往日补传之前，且先落盘再领取', () => {
  const body = BRIDGE;
  const iUpload = body.indexOf("gatewayCall('/v1/child/round-upload'");
  const iDerive = body.indexOf('await deriveAndSpoolCompletions(uploadRounds, out, todaySh)');
  const iBackfill = body.indexOf('/* ---- 2) 往日补传');
  assert.ok(iUpload > 0 && iDerive > iUpload && iBackfill > iDerive,
    '顺序必须是：今天上传 → 完成态派生 → 往日补传');

  const helper = body.slice(body.indexOf('async function deriveAndSpoolCompletions'), body.indexOf('var diagnostic = document.currentScript'));
  assert.match(helper, /gatewayCall\('\/v1\/child\/complete-course'/, '必须复用既有设备鉴权路由');
  assert.doesNotMatch(helper, /parent/i, '设备通道不得依赖任何家长会话');
  assert.doesNotMatch(helper, /drop_percent|Math\.random|0\.6/, '客户端不得自算掉落');

  const iSpool = helper.indexOf('r5SpoolFragmentRecord(recordIds[j])');
  const iKick = helper.indexOf('resumeRewardQueue');
  assert.ok(iSpool > 0 && iKick > iSpool, '队列必须先在 localStorage 落盘，再发起领取');

  /* 只认今天：往日补传即使核验通过也不派生 */
  assert.match(helper, /rdDate !== todaySh/, '必须按上海日期排除往日轮次');
  assert.match(helper, /!verifiedOk\[String\(rd\.attempt_id\)\]/, '只对服务端逐轮核验 ok 的轮次派生');
});

test('D6 客户端不自算完成态：只有服务端 ok && completed 才入队', () => {
  const helper = BRIDGE.slice(BRIDGE.indexOf('async function deriveAndSpoolCompletions'),
    BRIDGE.indexOf('var diagnostic = document.currentScript'));
  assert.match(helper, /r\.ok === true && r\.completed === true && r\.record_id/);
});
