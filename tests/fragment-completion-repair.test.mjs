/**
 * 碎片结算链路根因修复的隔离单测（零网络、零生产写入）
 *
 * 2026-12-13 生产只读核查得到的事实（本条测试的夹具就是这些真实行的形状）：
 *   · course-attempt / answer 一直在落库（12-12 仍有 100% 整轮）；
 *   · course-complete 最后一条停在 2026-11-20，derived_from=r5_round_verify_v5 的行数为 0；
 *   · r5_fragment_drops 最后一条、r5_fragment_state.daily_day 同样停在 2026-11-20。
 *   ⇒ 孩子的设备没有家长会话，走设备通道只上传整轮、从不派生完成态；
 *     碎片结算只认完成态，所以「学习达标 → 掉落判定」这一段从未发生。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  todayAttempts,
  completedToday,
  pendingRepairs,
  repairTodayCompletions,
} from '../v6/r5/completion-repair.mjs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

/* 真实形状夹具：来自生产只读查询（family little-growth-family-001） */
const ATT_MA17 = {
  record_id: 'v6a-fc176e91-96b7-455b-8ffb-0975a6e6a999-s',
  record_type: 'course-attempt', subject: '数学', learning_day: '17',
  record_data: { at: '2026-12-12T11:09:59.948Z', total: 15, correct: 15, device_id: 'r5dev_x', attempt_id: 'fc176e91-96b7-455b-8ffb-0975a6e6a999' },
};
const ATT_EN17 = {
  record_id: 'v6a-85ec46e4-5115-4612-906b-1a6809043011-s',
  record_type: 'course-attempt', subject: '英语', learning_day: '17',
  record_data: { at: '2026-12-12T11:13:13.581Z', total: 6, correct: 6, device_id: 'r5dev_x', attempt_id: '85ec46e4-5115-4612-906b-1a6809043011' },
};
const ATT_MA16 = {
  record_id: 'v6a-66eda334-e065-4b50-96e2-0682021ec9e1-s',
  record_type: 'course-attempt', subject: '数学', learning_day: '16',
  record_data: { at: '2026-12-10T10:03:59.273Z', total: 15, correct: 15, device_id: 'r5dev_x', attempt_id: '66eda334-e065-4b50-96e2-0682021ec9e1' },
};
const CC_MA17 = {
  record_id: 'v6c-r5dev_x-complete-数学-d17',
  record_type: 'course-complete', subject: '数学', learning_day: '17',
  record_data: { completed_at: '2026-12-12T11:10:05.000', attempt_id: 'fc176e91-96b7-455b-8ffb-0975a6e6a999', derived_from: 'r5_round_verify_v5' },
};

test('P1 只认「今天这一轮」：往日整轮不参与补派生', () => {
  const rows = [ATT_MA16, ATT_MA17, ATT_EN17];
  const today = todayAttempts(rows, { date: '2026-12-12' });
  assert.deepEqual([...today.keys()].sort(), ['数学', '英语']);
  assert.equal(today.get('数学'), 'fc176e91-96b7-455b-8ffb-0975a6e6a999');
  const none = todayAttempts(rows, { date: '2026-12-13' });
  assert.equal(none.size, 0, '今天没有整轮就不该补任何东西');
});

test('P2 已有完成态的科目不重复派生', () => {
  const plan = pendingRepairs([ATT_MA17, ATT_EN17, CC_MA17], { date: '2026-12-12' });
  assert.equal(plan.length, 1);
  assert.equal(plan[0].subject, '英语');
  assert.equal(plan[0].day, 17, '学习日由整轮自己带出，不跨日猜');
  assert.deepEqual(completedToday([CC_MA17], { date: '2026-12-12' }), new Set(['数学']));
});

test('P3 补派生调用的是服务端判定（幂等），参数与真实 RPC 签名一致', async () => {
  const calls = [];
  const derived = [];
  let kicked = 0;
  const out = await repairTodayCompletions({
    rows: [ATT_MA17, ATT_EN17],
    day: null,
    date: '2026-12-12',
    familyId: 'little-growth-family-001',
    rpc: async (name, params) => {
      calls.push([name, params]);
      return { ok: true, completed: true, inserted: true, record_id: 'v6c-r5dev_x-complete-' + params.p_subject + '-d' + params.p_day };
    },
    onDerived: (id, subject) => { derived.push([id, subject]); },
    onKick: () => { kicked++; },
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0][0], 'r5_child_complete_course');
  assert.deepEqual(calls.map(c => c[1].p_subject).sort(), ['数学', '英语'].sort());
  assert.equal(calls[0][1].p_day, 17);
  assert.equal(calls[0][1].p_family_id, 'little-growth-family-001');
  assert.deepEqual(out, { planned: 2, derived: 2, skipped: 0, failed: [] });
  assert.equal(derived.length, 2);
  assert.equal(kicked, 1, '一次同步只踢一次领取');
});

test('P4 服务端判不成立 → 计入 skipped，绝不当成功、不入碎片队列', async () => {
  const derived = [];
  const out = await repairTodayCompletions({
    rows: [ATT_MA17], date: '2026-12-12', familyId: 'f',
    rpc: async () => ({ ok: false, completed: false, reason: 'ATTEMPT_NOT_VERIFIED' }),
    onDerived: id => derived.push(id),
    onKick: () => {},
  });
  assert.equal(out.skipped, 1);
  assert.equal(out.derived, 0);
  assert.equal(derived.length, 0);
});

test('P5 单科失败不影响其他科目，也不抛错打断同步', async () => {
  const out = await repairTodayCompletions({
    rows: [ATT_MA17, ATT_EN17], date: '2026-12-12', familyId: 'f',
    rpc: async (_n, p) => {
      if (p.p_subject === '数学') { const e = new Error('RPC_502'); e.code = 'RPC_502'; throw e; }
      return { ok: true, completed: true, record_id: 'v6c-x-complete-英语-d17' };
    },
    onDerived: () => {},
    onKick: () => {},
  });
  assert.equal(out.derived, 1);
  assert.equal(out.failed.length, 1);
  assert.equal(out.failed[0].subject, '数学');
  assert.equal(out.failed[0].code, 'RPC_502');
});

test('P6 客户端不自算碎片、不动掉落概率：模块里没有 60% / 随机 / 碎片计数', () => {
  const src = read('v6/r5/completion-repair.mjs');
  assert.equal(/Math\.random/.test(src), false);
  assert.equal(/0\.6\b/.test(src), false);
  assert.equal(/fragment_count|frag_common|rare_count/.test(src), false);
  assert.match(src, /r5_child_complete_course/, '必须把判定交给服务端');
});

test('P7 接线与发布前提：同步路径已接入、SW 已升版并预缓存新模块', () => {
  const sync = read('v6/family-auto-sync.js');
  assert.match(sync, /completion-repair\.mjs/);
  assert.match(sync, /repairTodayCompletions/);
  const sw = read('v6/sw.js');
  const m = sw.match(/const VERSION='([^']+)'/);
  assert.ok(m);
  assert.notEqual(m[1], '20261127-v6four-backfill-score-v2', 'SW 版本必须升，否则老 PWA 永远拿不到新代码');
  assert.match(sw, /completion-repair\.mjs/);
});
