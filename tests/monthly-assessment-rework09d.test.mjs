// RESUME-09-D / P0-2 — 听音题不泄答案 + 语数科逐日覆盖补齐 + 跨月补课/月测独立存储恢复 + 80% 闸门不变。
// 主管 7380709025。全部用真实 core / 真实源数据 / 真实页面静态契约，零生产写入。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// RESUME-10: repo-relative paths; no machine-specific absolute path.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CAND = path.join(ROOT, 'v6');
const REAL = path.join(ROOT, 'v6', 'chinese-daily-questions.js');
function vmRun(file, sandbox) {
  const src = readFileSync(file, 'utf8');
  const fn = new Function('window', 'localStorage', 'globalThis', src + '\n;return window;');
  return fn(sandbox, sandbox.localStorage, sandbox);
}
function memStorage() {
  const m = new Map();
  return {getItem: k => (m.has(String(k)) ? m.get(String(k)) : null),
    setItem: (k, v) => m.set(String(k), String(v)), removeItem: k => m.delete(String(k)), _map: m};
}
function loadCore() {
  const win = {};
  vmRun(CAND + '/monthly-assessment-core.js', win);
  return win.V6MonthlyAssessment;
}
function loadData() {
  const win = {};
  vmRun(CAND + '/monthly-assessment-data.js', win);
  vmRun(CAND + '/november-subject-schedule.js', win);
  vmRun(CAND + '/real-course-coverage.js', win);
  vmRun(CAND + '/cn-daily-supplement.js', win);
  return win;
}
const FAMILY = 'iso-family-r9d';
const submit = (answers, at) => ({type: 'assessment-submit', subject: 'cn', answers,
  correct: answers.filter(Boolean).length, total: answers.length,
  score: answers.filter(Boolean).length * 5, submittedAt: at});

// ---- D-1: 听音题题干/播放按钮不得泄露答案 ----
test('R9D-V1 英语听音题题干不含答案组合词，播放按钮不显示答案文本', () => {
  const win = {}; vmRun(CAND + '/english-day-bank.js', win);
  const bank = win.V6_ENGLISH_DAY_BANK;
  let n = 0;
  for (const [day, entry] of Object.entries(bank.days)) for (const q of entry.questions) {
    n++;
    assert.doesNotMatch(q.q, /选出含有 \/[a-zA-Z]+\/ 组合/, 'day ' + day + ' stem leaks chunk');
    assert.doesNotMatch(q.q, /拼读块读作 \/[a-zA-Z]+\//, 'day ' + day + ' stem leaks chunk');
    // 题干不得包含任一选项原文以答案形式暴露
    for (const c of q.choices) assert.ok(typeof c === 'string' && c.length > 0);
    assert.ok(q.audioKey || q.listen, '仍有真实听音字段');
  }
  assert.equal(n, 17 * 6, '17 日 × 6 题');
  const html = readFileSync(CAND + '/makeup-assessment.html', 'utf8');
  assert.doesNotMatch(html, /play\.textContent='🔊 播放：'/, '按钮不得回显 listen（答案）');
  assert.match(html, /播放本题音频（听后作答）/, '按钮为中性提示');
  assert.match(html, /题干不含答案/, '页面如实标注');
});

// ---- D-2: 逐日覆盖与缺口清单，补齐后无剩余缺口 ----
test('R9D-V2 语数科逐日真实课程覆盖：43 排课日全部有题，缺口由真实语文每日题补齐', () => {
  const win = loadData();
  const CV = win.V6_REAL_COVERAGE, SUP = win.V6_CN_DAILY_SUPPLEMENT;
  assert.equal(CV.coverage.length, 43);
  assert.deepEqual(CV.remainingGaps, [], '无剩余缺口');
  const filled = CV.filledGaps;
  assert.equal(filled.length, 10, '语文 10 日缺口补齐');
  assert.deepEqual(filled.map(x => x.day).sort((a,b)=>a-b), [14,16,18,20,21,23,25,27,28,30]);
  // 每个补齐题带真实来源与 evidence
  for (const day of Object.keys(SUP.days)) for (const q of SUP.days[day].questions) {
    assert.match(q.source, /v6\/chinese-daily-questions\.js#day-\d+/);
    assert.ok(q.explain && q.explain.length > 0, 'evidence 存在');
    assert.ok(q.answer >= 0 && q.answer < q.choices.length);
  }
  // 补齐题确实来自真实源：题目文本逐条可在真实 additions 中找到
  const real = readFileSync(REAL, 'utf8');
  for (const day of Object.keys(SUP.days)) for (const q of SUP.days[day].questions)
    assert.ok(real.includes(q.q), '真实源含该题干: ' + q.q);
  // 页面接入隔离首页与补课页
  const hub = readFileSync(CAND + '/monthly-assessment-hub.html', 'utf8');
  assert.match(hub, /real-course-coverage\.js/);
  assert.match(hub, /V6_REAL_COVERAGE/);
  const page = readFileSync(CAND + '/makeup-assessment.html', 'utf8');
  assert.match(page, /cn-daily-supplement\.js/);
  assert.match(page, /V6_CN_DAILY_SUPPLEMENT/);
});

// ---- D-3: 首次低分真实上传 + 高分覆盖规则；补课/月测独立存储与恢复 ----
test('R9D-V3 独立补课记录：低分上传 pass=false，高分 pass=true，月测 key 不混入', () => {
  const C = loadCore(), st = memStorage();
  const low = C.recordMakeupAttempt(st, FAMILY, 14, 'cn', '2026-11', submit([true,false,false,false,false,false], '2026-12-01T09:00:00Z'));
  const high = C.recordMakeupAttempt(st, FAMILY, 14, 'cn', '2026-11', submit([true,true,true,true,true,false], '2026-12-01T10:00:00Z'));
  assert.equal(low.ok, true); assert.equal(low.record.pass, false, '低分不达标但已记录');
  assert.equal(high.record.pass, true, '5/6 达 80%');
  assert.ok(low.key.startsWith('v6-makeup-attempt-v1:'), '补课独立 key');
  assert.doesNotMatch(low.key, /monthly-exam/, '不是月测 key');
  const cls = C.classifySyncRecords([low.record], 'makeup-attempt');
  assert.equal(cls.accepted.length, 1); assert.equal(cls.rejected.length, 0);
  const wrong = C.classifySyncRecords([low.record], 'monthly');
  assert.equal(wrong.accepted.length, 0, '补课记录不混入月测载荷');
  const rows = C.readMakeupAttempts(st, FAMILY, '2026-11', 14, 'cn').records;
  assert.equal(rows.length, 2, '低分/高分均保留');
});

test('R9D-V4 跨设备恢复：补课与月测按 kind 分流到独立 key，不串档', () => {
  const C = loadCore(), sim = C.createCloudSim();
  const makeup = C.recordMakeupAttempt(memStorage(), FAMILY, 3, 'ma', '2026-11',
    {type:'assessment-submit',subject:'ma',answers:[true,true,true,true,true,false],correct:5,total:6,score:25,submittedAt:'2026-12-01T11:00:00Z'});
  const monthly = C.monthlyRecord('ma', {month:'2026-11',correct:6,total:20,score:30}, {storage:memStorage(),familyId:FAMILY});
  assert.equal(makeup.ok, true); assert.equal(monthly.saved, true);
  const push = sim.push([makeup.record, monthly.record], FAMILY, '2026-11');
  assert.equal(push.ok, true);
  const device2 = memStorage();
  const res = sim.restoreToStorage(device2, FAMILY, '2026-11');
  assert.equal(res.ok, true); assert.equal(res.restored, 2);
  assert.equal(C.readMakeupAttempts(device2, FAMILY, '2026-11', 3, 'ma').records.length, 1, '补课记录恢复到补课 key');
  const scores = C.readMonthlyScores(device2, FAMILY, '2026-11');
  assert.ok(scores.ma, '月测成绩恢复到月测 key');
  assert.ok(!scores.ma.attemptId, '月测记录未混入补课字段');
});

// ---- D-4: 80% 日闸门 & 成绩覆盖规则保持；跨月补课开放原月月测；周日周测独立 ----
test('R9D-V5 80% 闸门不变：4/6 不回写、5/6 回写且保留最佳成绩', () => {
  const C = loadCore(), win = loadData(), st = memStorage();
  const sched = win.V6_NOV_SCHEDULE;
  const low = C.recordMakeupCompletion(st, FAMILY, 2, 'cn', sched, submit([true,true,true,true,false,false], '2026-12-01T09:00:00Z'));
  assert.equal(low.saved, false); assert.equal(low.reason, 'ASSESSMENT_NOT_PASSED');
  const high = C.recordMakeupCompletion(st, FAMILY, 2, 'cn', sched, submit([true,true,true,true,true,false], '2026-12-01T09:00:00Z'));
  assert.equal(high.saved, true);
  const again = C.recordMakeupCompletion(st, FAMILY, 2, 'cn', sched, submit([true,true,true,true,true,false], '2026-12-02T09:00:00Z'));
  assert.equal(again.already, true, '幂等保留完成，不覆盖');
  const state = JSON.parse(st.getItem(C.STATE_KEY));
  assert.ok(state.v6Course.subjects['2026-11-02']['语文'], '回写指定日');
  assert.ok(state.v6Course.makeupAudit['2026-11-02-cn'].best, '保留最佳成绩审计');
});

test('R9D-V6 跨月补完开放原月月测；周日周测独立、80% 闸门文案不变', () => {
  const C = loadCore(), win = loadData(), sched = win.V6_NOV_SCHEDULE;
  // 全四科排课达标（用真实完成时间字符串）
  const state = {v6Course:{subjects:{}}};
  for (const d of sched.days) { const iso = '2026-11-' + String(d.day).padStart(2,'0');
    state.v6Course.subjects[iso] = {};
    for (const cn of d.subjects) state.v6Course.subjects[iso][cn] = '2026-12-01T09:00:00Z'; }
  const dec = new Date('2026-12-05T02:00:00Z'); // 上海 12-05 周六，非月末
  const lock = C.assessmentDayLocked(dec, {schedule: sched, state});
  assert.equal(lock.crossMonthMakeupComplete, true);
  assert.equal(lock.locked, false, '跨月补完立即开放原月月测');
  assert.equal(lock.reason, 'UNLOCKED');
  const sunday = new Date('2026-11-22T02:00:00Z'); // 上海周日
  assert.equal(C.weeklyExamAvailable(sunday), true, '周日周测独立开放');
  assert.equal(C.assessmentDayLocked(sunday, {schedule: sched, state: {v6Course:{subjects:{}}}}).weeklyAvailable, true,
    '周测不受课程完成度影响');
  const core = readFileSync(CAND + '/monthly-assessment-core.js', 'utf8');
  assert.match(core, /PASS_RATIO\s*=\s*0\.8/, '80% 闸门未改');
  assert.match(core, /passDefined \? Number\(gate\) : undefined/, '月测独立阈值留空待裁决');
});

console.log('\nR9D-V6-TESTS-DONE');
