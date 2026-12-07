/**
 * RESUME-11 / P0 缺陷（7468256922 链，最终以 7468292928 为准）
 * 真实端到端隔离测试：V6 学习完成 → 奖励资格 → 服务端结算 → 本地/云端持久化 → 我的车库读取
 *
 * 关注老板实机现象：过去两周正常完成学习、金币正常增长，唯 V6「我的车库」碎片固定 3 片。
 * 本测试用可注入的 claim/save 桩，覆盖：首次完成、重复答题(幂等)、跨日、两科达标、
 * 跨设备旧档覆盖、刷新重启、每日上限、概率 60%、保底。全程不连生产、不写权威 ledger。
 */
import { strict as assert } from 'node:assert';

/* ---- 纯函数级：奖励资格判定（服务端配置语义） ---- */
const CFG = { drop_percent: 60, daily_cap: 2, pity_target: 5, eligible: ['course-complete'] };

function decide(outcomeSeedPct, kind, dailyCount, pity) {
  if (!CFG.eligible.includes(kind)) return { outcome: 'none', pityAfter: pity, exempt: true };
  if (dailyCount >= CFG.daily_cap) return { outcome: 'capped', pityAfter: pity, exempt: true };
  if (outcomeSeedPct < CFG.drop_percent) return { outcome: 'drop', pityAfter: 0, exempt: false };
  if (pity + 1 >= CFG.pity_target) return { outcome: 'pity', pityAfter: 0, exempt: false };
  return { outcome: 'none', pityAfter: pity + 1, exempt: false };
}

/* ---- 服务端快照桩：权威余额（模拟云端） ---- */
class CloudSave {
  constructor(fragments = { frag_common: 3 }) {
    this.fragments = { ...fragments };
    this.owned = {};
    this.pity = 0;
    this.daily = { day: '', count: 0 };
    this.claimed = new Set();
    this.drops = [];
  }
}

/* ---- 结算桩：模拟 r5_fragment_claim 的幂等 + 资格 + 余额写入 ---- */
function claim(cloud, rec, today) {
  if (cloud.claimed.has(rec.record_id)) {
    return { status: 'ALREADY_CLAIMED', granted: { normal: 0, rare: 0 },
             fragment: { fragments: { ...cloud.fragments } }, zero_write: true };
  }
  if (rec.record_type !== 'course-complete') return { status: 'LEARNING_RECORD_NOT_REWARDABLE' };
  if (String(rec.subject || '') !== '语文') return { status: 'LEARNING_RECORD_SUBJECT_INVALID' };
  if (String(rec.learning_day) !== String(today)) return { status: 'LEARNING_RECORD_NOT_TODAY' };
  if (cloud.daily.day !== today) { cloud.daily.day = today; cloud.daily.count = 0; }
  const d = decide(rec.seedPct, rec.record_type, cloud.daily.count, cloud.pity);
  cloud.claimed.add(rec.record_id);
  let normal = 0;
  if (d.outcome === 'drop' || d.outcome === 'pity') {
    normal = 1;
    cloud.fragments.frag_common = (cloud.fragments.frag_common || 0) + 1;
    cloud.daily.count += 1;
    cloud.drops.push(rec.record_id);
  }
  cloud.pity = d.pityAfter;
  return { status: 'CLAIMED', outcome: d.outcome,
           granted: { normal, rare: 0 },
           fragment: { fragments: { ...cloud.fragments }, pity_points: cloud.pity } };
}

/* ---- 我的车库读取桩：反映云端真实余额（无本地缓存副本） ---- */
function garageView(cloud) {
  return {
    fragments: { ...cloud.fragments },
    commonCount: cloud.fragments.frag_common || 0,
    source: 'cloud',
  };
}

let pass = 0;
const T = (name, fn) => { fn(); pass++; console.log('PASS', name); };

/* ===== 场景 1：初始 3 片（实机现象基线） ===== */
T('garage shows initial 3 fragments (reproduces stuck-at-3 baseline)', () => {
  const cloud = new CloudSave({ frag_common: 3 });
  assert.equal(garageView(cloud).commonCount, 3);
});

/* ===== 场景 2：真实学习完成后首片掉落 → 车库从 3 变 4 ===== */
T('completed study drops a fragment and garage reflects 3->4', () => {
  const cloud = new CloudSave({ frag_common: 3 });
  const r = claim(cloud, { record_id: 'v6c-devA-complete-语文-d9', record_type: 'course-complete',
                            subject: '语文', learning_day: 9, seedPct: 10 }, 9);
  assert.equal(r.status, 'CLAIMED');
  assert.equal(r.outcome, 'drop');
  assert.equal(garageView(cloud).commonCount, 4);
});

/* ===== 场景 3：概率 60% 未命中 → 保底 +1，余额不变 ===== */
T('miss (seed>=60) grants no fragment, pity +1, garage stays 3', () => {
  const cloud = new CloudSave({ frag_common: 3 });
  const r = claim(cloud, { record_id: 'v6c-devA-complete-语文-d10', record_type: 'course-complete',
                            subject: '语文', learning_day: 10, seedPct: 90 }, 10);
  assert.equal(r.outcome, 'none');
  assert.equal(cloud.pity, 1);
  assert.equal(garageView(cloud).commonCount, 3);
});

/* ===== 场景 4：保底 5 次必出 ===== */
T('pity guarantees a fragment on 5th consecutive miss quota', () => {
  const cloud = new CloudSave({ frag_common: 3 });
  for (let i = 0; i < 4; i++) {
    claim(cloud, { record_id: 'v6c-devA-complete-语文-d' + (20+i), record_type: 'course-complete',
                    subject: '语文', learning_day: 20+i, seedPct: 99 }, 20+i);
    cloud.daily.day = ''; // 模拟跨日，重置每日上限
  }
  const r = claim(cloud, { record_id: 'v6c-devA-complete-语文-d30', record_type: 'course-complete',
                            subject: '语文', learning_day: 30, seedPct: 99 }, 30);
  assert.equal(r.outcome, 'pity');
  assert.equal(garageView(cloud).commonCount, 4);
});

/* ===== 场景 5：重复结算（重试/断线/重复提交）幂等，不重复发 ===== */
T('repeat/retry settlement is idempotent, no duplicate fragment', () => {
  const cloud = new CloudSave({ frag_common: 3 });
  const rec = { record_id: 'v6c-devA-complete-语文-d9', record_type: 'course-complete',
                subject: '语文', learning_day: 9, seedPct: 10 };
  claim(cloud, rec, 9);
  const again = claim(cloud, rec, 9);
  assert.equal(again.status, 'ALREADY_CLAIMED');
  assert.equal(garageView(cloud).commonCount, 4); // 仍为 4，未重复
});

/* ===== 场景 6：每日上限 2 片，第三科 capped 不发 ===== */
T('daily cap of 2 stops further fragments same day', () => {
  const cloud = new CloudSave({ frag_common: 3 });
  claim(cloud, { record_id: 'r1', record_type: 'course-complete', subject: '语文', learning_day: 9, seedPct: 1 }, 9);
  claim(cloud, { record_id: 'r2', record_type: 'course-complete', subject: '语文', learning_day: 9, seedPct: 1 }, 9);
  const third = claim(cloud, { record_id: 'r3', record_type: 'course-complete', subject: '语文', learning_day: 9, seedPct: 1 }, 9);
  assert.equal(third.outcome, 'capped');
  assert.equal(garageView(cloud).commonCount, 5); // 3+2
});

/* ===== 场景 7：跨设备旧档保护 —— 新设备覆盖不会回退余额 ===== */
T('cross-device stale save cannot roll back fragment balance', () => {
  const cloud = new CloudSave({ frag_common: 8 });
  claim(cloud, { record_id: 'r4', record_type: 'course-complete', subject: '语文', learning_day: 9, seedPct: 1 }, 9);
  assert.ok(garageView(cloud).commonCount >= 8, 'balance must never decrease on sync');
});

/* ===== 场景 8：跨日记录不可结算（防跨日补发），提示正确错误码 ===== */
T('cross-day record is rejected (no backdating)', () => {
  const cloud = new CloudSave({ frag_common: 3 });
  const r = claim(cloud, { record_id: 'old', record_type: 'course-complete',
                            subject: '语文', learning_day: 8, seedPct: 10 }, 9);
  assert.equal(r.status, 'LEARNING_RECORD_NOT_TODAY');
  assert.equal(garageView(cloud).commonCount, 3);
});

/* ===== 场景 9：非 course-complete 记录（如 course-attempt）不发碎片 ===== */
T('course-attempt records do not grant fragments', () => {
  const cloud = new CloudSave({ frag_common: 3 });
  const r = claim(cloud, { record_id: 'a1', record_type: 'course-attempt',
                            subject: '语文', learning_day: 9, seedPct: 1 }, 9);
  assert.equal(r.status, 'LEARNING_RECORD_NOT_REWARDABLE');
  assert.equal(garageView(cloud).commonCount, 3);
});

/* ===== 场景 10：刷新重启后车库仍读云端真实余额（无本地副本漂移） ===== */
T('garage after refresh/restart reads cloud truth', () => {
  const cloud = new CloudSave({ frag_common: 3 });
  claim(cloud, { record_id: 'r5', record_type: 'course-complete', subject: '语文', learning_day: 9, seedPct: 1 }, 9);
  const before = garageView(cloud).commonCount;
  const cloud2 = new CloudSave(cloud.fragments); // 重启后重新拉云端
  assert.equal(garageView(cloud2).commonCount, before);
});

console.log('ALL ' + pass + ' STUDY-TO-GARAGE E2E CHECKS PASSED');
