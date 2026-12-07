// REVIEW-E / P0-2 — 月测指定日课程与跨月回写真实推进（候选，未合并 main）
// 响应 SUPERVISOR REVIEW-E 7474774865：阈值未定不阻塞题库与流程，不改 80% 闸门与成绩覆盖。
// 全部数据从本仓库读取，无机器绝对路径；不写生产、不改 main。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const V6 = path.join(ROOT, 'v6');
function vmRun(file, w) {
  const src = readFileSync(file, 'utf8');
  new Function('window', 'localStorage', 'globalThis', src + '\n;return window;')(w, w.localStorage, w);
}
function load() {
  const w = {};
  for (const f of ['monthly-assessment-data.js', 'november-subject-schedule.js', 'real-course-coverage.js',
    'cn-daily-supplement.js', 'english-day-bank.js']) vmRun(path.join(V6, f), w);
  vmRun(path.join(V6, 'monthly-assessment-core.js'), w);
  return {C: w.V6MonthlyAssessment, D: w.V6_MONTHLY_DATA, S: w.V6_NOV_SCHEDULE};
}
function mem() { const m = new Map(); return {getItem: k => m.has(String(k)) ? m.get(String(k)) : null,
  setItem: (k, v) => m.set(String(k), String(v)), removeItem: k => m.delete(String(k)), _map: m}; }
const FAMILY = 'iso-family-reviewe';
const submit = (ans, at) => ({type: 'assessment-submit', subject: 'cn', answers: ans,
  correct: ans.filter(Boolean).length, total: ans.length, score: ans.filter(Boolean).length * 5, submittedAt: at});
const {C, D, S} = load();

test('REVIEWE-M1 指定日课程题源：按 day 精确取题，缺题拒绝不虚构', () => {
  const days = [...new Set(D.subjects.cn.questions.map(q => Number(q.day)))];
  assert.ok(days.length >= 3, '题库含多个真实课程日');
  for (const day of days.slice(0, 5)) {
    const qs = C.makeupQuestionsForDay('cn', day, D);
    assert.ok(qs.length > 0, 'day ' + day + ' 有指定日题');
    assert.ok(qs.every(q => Number(q.day) === day), '只取指定日课程题');
    assert.ok(qs.every(q => q.q && Array.isArray(q.choices) && Number.isInteger(q.answer)), '题目结构完整');
  }
  assert.deepEqual(C.makeupQuestionsForDay('cn', 99, D), [], '无该日课程题则返回空，不跳月测卷');
  assert.deepEqual(C.makeupQuestionsForDay('en', days[0], D), [], '英语走原测评路径，不复制题目');
});

test('REVIEWE-M2 跨月回写：真实补课提交 -> 隔离云 -> 新设备恢复 -> 剩余课程递减 + 不串档', async () => {
  const cloud = C.createCloudSim();
  const adapter = {available: true,
    push: (rows, m) => cloud.push(rows, FAMILY, m),
    pull: (m) => cloud.pull(FAMILY, m),
    restoreToStorage: (st, m) => cloud.restoreToStorage(st, FAMILY, m)};
  const st1 = mem();
  const ans = [true, true, true, true, true, false]; // 5/6=83.33%
  const rec = C.recordMakeupAttempt(st1, FAMILY, 2, 'cn', '2026-11', submit(ans, '2026-12-05T01:00:00Z'));
  assert.equal(rec.record.passGate, 0.8, '80% 闸门不变');
  const pushed = await adapter.push([rec.record], '2026-11');
  assert.equal(pushed.transmitted, 1);
  const dup = await adapter.push([rec.record], '2026-11');
  assert.equal(dup.transmitted, 1, '重复提交不产生第二份记录');
  const st2 = mem();
  const restored = await C.restoreAndRender(adapter, st2, FAMILY, '2026-11');
  assert.equal(restored.restored, 1, '新设备真实恢复 1 条');
  const rows = C.readMakeupAttempts(st2, FAMILY, '2026-11', 2, 'cn').records;
  assert.equal(rows.length, 1, '补课记录落到独立 key');
  assert.equal(C.readMonthlyScores(st2, FAMILY, '2026-11').cn, null, '补课记录不串入月测成绩');
  const again = await C.restoreAndRender(adapter, st2, FAMILY, '2026-11');
  assert.equal(again.restored, 0, '重复恢复幂等');
  const before = C.crossMonthRemaining(S, [], new Date('2026-12-05T00:00:00Z')).remainingCount;
  const after = C.crossMonthRemaining(S, ['2026-11-02-cn'], new Date('2026-12-05T00:00:00Z')).remainingCount;
  assert.equal(after, before - 1, '跨月补课完成使剩余课程递减 1');
});

test('REVIEWE-M3 周日优先级 / 月底非周日正常学习日 / 跨月补完立即开放', () => {
  const allDone = {v6Course: {subjects: {}}};
  for (const d of S.days) {
    const iso = '2026-11-' + String(d.day).padStart(2, '0');
    allDone.v6Course.subjects[iso] = {};
    for (const cn of d.subjects) allDone.v6Course.subjects[iso][cn] = '2026-12-01T09:00:00Z';
  }
  const sundayUtc = new Date('2026-11-21T16:00:00Z'); // 上海 2026-11-22 周日
  assert.equal(C.isSundayShanghai(sundayUtc), true);
  const wk = C.assessmentDayLocked(sundayUtc, {schedule: S, state: {v6Course: {subjects: {}}}});
  assert.equal(wk.weeklyAvailable, true, '周日周测独立开放');
  assert.equal(wk.locked, true, '课程未完月测仍锁');
  const normal = C.assessmentDayLocked(new Date('2026-11-30T02:00:00Z'), {schedule: S, state: {v6Course: {subjects: {}}}});
  assert.equal(normal.locked, true);
  assert.equal(normal.reason, 'COURSE_NOT_COMPLETE', '月底非周日课程未完=正常学习日');
  const cross = C.assessmentDayLocked(new Date('2026-12-05T02:00:00Z'), {schedule: S, state: allDone});
  assert.equal(cross.crossMonthMakeupComplete, true);
  assert.equal(cross.locked, false, '跨月补完立即开放原月月测，不要求周日');
});

test('REVIEWE-M4 80% 学习闸门与最佳成绩覆盖不变（未擅定阈值）', () => {
  const st = mem();
  const low = C.recordMakeupCompletion(st, FAMILY, 2, 'cn', S, submit([true, false, false, false, false, false], '2026-12-05T03:00:00Z'));
  assert.equal(low.saved, false, '1/6 低于 80% 闸门');
  const pass = C.recordMakeupCompletion(st, FAMILY, 2, 'cn', S, submit([true, true, true, true, true, false], '2026-12-05T04:00:00Z'));
  assert.equal(pass.saved, true, '5/6=83.33% 达标');
  const again = C.recordMakeupCompletion(st, FAMILY, 2, 'cn', S, submit([true, true, true, true, true, false], '2026-12-05T05:00:00Z'));
  assert.equal(again.already, true, '重复提交保留最佳，不覆盖');
  const core = readFileSync(path.join(V6, 'monthly-assessment-core.js'), 'utf8');
  assert.match(core, /PASS_RATIO\s*=\s*0\.8/, '80% 闸门源码未改');
  assert.match(core, /PASS_GATE_UNDEFINED_IN_V6/, '月测阈值仍为未定义，不擅定');
});

test('REVIEWE-M5 时区边界 + 无隔离传输时 fail-closed 不死锁', async () => {
  assert.equal(C.shToday(new Date('2026-11-30T16:30:00Z')), '2026-12-01', '上海时区跨日');
  const r = await Promise.race([
    C.restoreAndRender({available: false}, mem(), FAMILY, '2026-11'),
    new Promise(r => setTimeout(() => r({TIMEOUT: true}), 3000)),
  ]);
  assert.equal(r.TIMEOUT, undefined, '未配置隔离传输立即返回，不空转');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'ISOLATED_TRANSPORT_NOT_CONFIGURED');
});

console.log('\nREVIEWE-MONTHLY-TESTS-DONE');
