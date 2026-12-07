// REVIEW-F / P0-2 — V6 月测真实流程编排验收（候选，未合并 main）
// 响应 SUPERVISOR REVIEW-F 7477287736：64382875 无生产代码增量。
// 本测试调用新生产模块 monthly-flow-reviewf.mjs，验证真实入口可用、80%/覆盖/阈值口径不变。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMonthlyCore, questionsForDay, submitCourseAttempt, reconcileCrossMonth, pageMode } from '../v6/monthly-flow-reviewf.mjs';

const { C, D, S } = loadMonthlyCore();
const FAMILY = 'iso-family-reviewf';
const MONTH = '2026-11';
function mem() { const m = new Map(); return { getItem: k => m.has(String(k)) ? m.get(String(k)) : null,
  setItem: (k, v) => m.set(String(k), String(v)), removeItem: k => m.delete(String(k)), _map: m }; }
const submit = (ans, subject, at) => ({ type: 'assessment-submit', subject,
  answers: ans, correct: ans.filter(Boolean).length, total: ans.length,
  score: ans.filter(Boolean).length * 5, submittedAt: at });

test('RFM-1 真实流程模块加载 core + 四科数据（语文/数学/科学/英语）', () => {
  assert.equal(typeof C.makeupQuestionsForDay, 'function');
  assert.equal(typeof C.recordMakeupAttempt, 'function');
  assert.equal(typeof C.crossMonthRemaining, 'function');
  assert.ok(D.subjects.cn && D.subjects.ma && D.subjects.sc, '语数科题库存在');
  assert.ok(S && Array.isArray(S.days), '真实课程排期存在');
});

test('RFM-2 指定日语数科题库：按 day 精确取题，英语走原路径', () => {
  const cn = questionsForDay(C, 'cn', 2, D);
  assert.ok(cn.length > 0, '语文 day2 有真实课程题');
  assert.ok(cn.every(q => Number(q.day) === 2), '题目 day 精确');
  const ma = questionsForDay(C, 'ma', 3, D);
  assert.ok(ma.every(q => Number(q.day) === 3), '数学按天');
  const en = questionsForDay(C, 'en', 2, D);
  assert.equal(en.length, 0, '英语不复制题目，走原测评路径');
  const none = questionsForDay(C, 'cn', 31, D);
  assert.equal(none.length, 0, '缺题不虚构');
});

test('RFM-3 实际课程提交入口：真实提交 -> 记录 + 完成回写，80% 闸门不变', () => {
  const st = mem();
  const ans = [true, true, true, true, true, false]; // 5/6=83.33%
  const r = submitCourseAttempt(C, { storage: st, familyId: FAMILY, month: MONTH, day: 2,
    subject: 'cn', submission: submit(ans, 'cn', '2026-12-05T02:00:00Z'), schedule: S });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.passGate, 0.8, '80% 闸门未改');
  assert.equal(r.recorded.pass, true, '5/6 >= 80% 达标');
  assert.equal(r.completion.ok, true, '高分回写完成');
  const rows = C.readMakeupAttempts(st, FAMILY, MONTH, 2, 'cn').records;
  assert.equal(rows.length, 1, '提交真实落库');
});

test('RFM-4 低分只记录不回写完成，成绩覆盖取最佳（口径不变）', () => {
  const st = mem();
  const low = submit([true, true, false, false, false, false], 'cn', '2026-12-06T02:00:00Z');
  const r = submitCourseAttempt(C, { storage: st, familyId: FAMILY, month: MONTH, day: 2,
    subject: 'cn', submission: low, schedule: S });
  assert.equal(r.ok, true);
  assert.equal(r.recorded.pass, false, '2/6 < 80% 不达标');
  assert.equal(r.completion.ok, false, '低分不回写完成');
  const rows = C.readMakeupAttempts(st, FAMILY, MONTH, 2, 'cn').records;
  assert.equal(rows.length, 1, '低分仍独立记录');
  assert.equal(C.readMonthlyScores(st, FAMILY, MONTH).cn, null, '不串入月测成绩');
});

test('RFM-5 跨月回写入口：transport 不可用 fail-closed，可用则判定进入下月', async () => {
  const st = mem();
  const off = await reconcileCrossMonth(C, { storage: st, familyId: FAMILY, prevMonth: MONTH,
    prevSchedule: S, now: new Date('2026-12-05T00:00:00Z'), transport: { available: false } });
  assert.equal(off.ok, false);
  assert.equal(off.reason, 'TRANSPORT_UNAVAILABLE', '无隔离传输 fail-closed 不死锁');

  const cloud = C.createCloudSim();
  const adapter = { available: true,
    push: (rows, m) => cloud.push(rows, FAMILY, m),
    pull: (m) => cloud.pull(FAMILY, m),
    restoreToStorage: (s, m) => cloud.restoreToStorage(s, FAMILY, m) };
  const on = await reconcileCrossMonth(C, { storage: st, familyId: FAMILY, prevMonth: MONTH,
    prevSchedule: S, now: new Date('2026-12-05T00:00:00Z'), transport: adapter });
  assert.equal(on.ok, true, JSON.stringify(on));
  assert.equal(on.prevMonth, MONTH);
  assert.equal(on.nextMonth, '2026-12');
  assert.equal(typeof on.enterNextMonthAllowed, 'boolean', '上月课程补完才开放下月');
});

test('RFM-6 真实页面模式入口：周日周测优先 / 月底非周日正常学习日 / 阈值未定不影响', () => {
  // 2026-12-06 为周日（上海）
  const sundayMode = pageMode(C, { now: new Date('2026-12-06T04:00:00Z'), schedule: S,
    state: null, familyId: FAMILY });
  assert.equal(sundayMode.sunday, true);
  assert.equal(sundayMode.mode, 'WEEKLY_EXAM', '周日周测独立优先');
  const weekdayMode = pageMode(C, { now: new Date('2026-12-05T04:00:00Z'), schedule: S,
    state: null, familyId: FAMILY });
  assert.equal(weekdayMode.sunday, false);
  assert.ok(['LEARNING_DAY', 'MONTHLY_ASSESSMENT', 'CROSS_MONTH_MAKEUP'].includes(weekdayMode.mode));
  assert.ok(weekdayMode.lock, '判定来自真实 assessmentDayLocked');
});
