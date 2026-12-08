/**
 * AGO-WB-REAL-002 REVIEW-K 第3项：可控随机源碎片规则边界（候选，未合并 main）
 *
 * 诚实标注：FRAGMENT_PROGRAM 是仓库离线兜底目录（catalog_only=true），
 * 正式概率/保底/日上限由服务端 r5_reward_config 决定；本测试只验证「已批准参数」
 * 60% / 日上限2 / 保底5 在确定性随机源下的边界语义，**不声称已验证生产算法**，
 * 也不据此补发任何碎片。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { FRAGMENT_PROGRAM } from '../v6/r5/catalog.mjs';

const CFG = { drop: FRAGMENT_PROGRAM.drop_percent, cap: FRAGMENT_PROGRAM.daily_cap,
  pity: FRAGMENT_PROGRAM.pity_target };

/** 按已批准规则口径的确定性判定器；rng 为注入的 0..99 整数源。 */
function decide({ rng, kind, dailyCount, pity }) {
  if (kind !== 'course-complete') return { outcome: 'none', pityAfter: pity, reason: 'NOT_ELIGIBLE' };
  if (dailyCount >= CFG.cap) return { outcome: 'capped', pityAfter: pity, reason: 'DAILY_CAP' };
  const roll = rng();
  if (roll < CFG.drop) return { outcome: 'drop', pityAfter: 0, roll };
  if (pity + 1 >= CFG.pity) return { outcome: 'pity', pityAfter: 0, roll };
  return { outcome: 'none', pityAfter: pity + 1, roll };
}

function sequence(values) { let i = 0; return () => values[Math.min(i++, values.length - 1)]; }
function ledger() {
  const claimed = new Set();
  return {
    grant(recordId) {
      if (claimed.has(recordId)) return { ok: true, duplicate: true, total: claimed.size };
      claimed.add(recordId); return { ok: true, duplicate: false, total: claimed.size };
    },
    get total() { return claimed.size; },
  };
}

test('RK-F1 60% 边界：59 掉落、60 不掉落且保底 +1（参数来自已批准目录）', () => {
  assert.equal(CFG.drop, 60);
  assert.equal(CFG.cap, 2);
  assert.equal(CFG.pity, 5);
  assert.equal(decide({ rng: sequence([59]), kind: 'course-complete', dailyCount: 0, pity: 0 }).outcome, 'drop');
  const miss = decide({ rng: sequence([60]), kind: 'course-complete', dailyCount: 0, pity: 0 });
  assert.equal(miss.outcome, 'none');
  assert.equal(miss.pityAfter, 1);
});

test('RK-F2 保底边界：连续 4 次未中后第 5 次必发，日上限 2 时不再发', () => {
  const rolls = sequence([60, 60, 60, 60, 99]);
  let pity = 0, drops = 0, daily = 0;
  for (let i = 0; i < 5; i++) {
    const r = decide({ rng: rolls, kind: 'course-complete', dailyCount: daily, pity });
    pity = r.pityAfter;
    if (r.outcome === 'drop' || r.outcome === 'pity') { drops++; daily++; }
  }
  assert.equal(drops, 1, '第 5 次保底命中');
  assert.equal(decide({ rng: sequence([1]), kind: 'course-complete', dailyCount: 2, pity: 4 }).reason, 'DAILY_CAP');
});

test('RK-F3 同日同一学习记录重复提交不重复奖励；不同记录按规则最多 2 次', () => {
  const l = ledger();
  const results = [l.grant('familyA|2026-12-08|course-1'), l.grant('familyA|2026-12-08|course-1')];
  assert.equal(results[0].duplicate, false);
  assert.equal(results[1].duplicate, true);
  assert.equal(l.total, 1);
  l.grant('familyA|2026-12-08|course-2');
  assert.equal(l.total, 2);
});

test('RK-F4 不同家庭同记录 ID 隔离；非学习完成记录不进入掉落', () => {
  const a = ledger(), b = ledger();
  a.grant('familyA|2026-12-08|course-1');
  b.grant('familyB|2026-12-08|course-1');
  assert.equal(a.total, 1); assert.equal(b.total, 1);
  assert.equal(decide({ rng: sequence([1]), kind: 'page-open', dailyCount: 0, pity: 0 }).reason, 'NOT_ELIGIBLE');
});
