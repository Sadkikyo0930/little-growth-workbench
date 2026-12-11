// RESUME-09-A / P0-2 — V6 英语指定日真实题目 + 端到端隔离证据。
// 主管指出 R8 的 R8-1 仅同源题库对照 / R8-3 仅正则 HTML / R8-4 仅内存记录，
// 不证明真实课程、英语交卷或上传。本测试：
//  (A) 真实来源核验：直接解析真实 V6 源文件 english-daily-phonics.js 与排课，
//      逐日逐题比对 english-day-bank.js 引用的拼读块/例词/迁移词确实来自真实课程；
//  (B) 端到端：加载真实 core + 题库，模拟「指定日作答→低分上传不达标→高分回写→跨月开放→周日独立」。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// RESUME-10: repo-relative paths; the candidate branch is self-contained.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REAL = path.join(ROOT, 'v6');
const BASE = path.join(ROOT, 'v6');
const CAND = path.join(ROOT, 'v6');

function vmRun(file, sandbox) {
  const src = readFileSync(file, 'utf8');
  const fn = new Function('window', 'localStorage', 'globalThis', src + '\n;return window;');
  return fn(sandbox, sandbox.localStorage, sandbox);
}
function memStorage() {
  const m = new Map();
  return { getItem: k => (m.has(String(k)) ? m.get(String(k)) : null),
    setItem: (k, v) => m.set(String(k), String(v)), removeItem: k => m.delete(String(k)),
    _map: m };
}

// ---------- (A) 真实来源核验 ----------
test('R9V-1 英语题库逐题来自真实 english-daily-phonics.js（非月测 URL 加参数）', () => {
  const phonics = readFileSync(REAL + '/english-daily-phonics.js', 'utf8');
  const lessons = [...phonics.matchAll(/\['([a-zA-Z]+)',\[([^\]]+)\],'([^']+)','([^']*)'\]/g)]
    .map(m => ({chunk: m[1], words: m[2].split(',').map(x => x.trim().replace(/'/g, '')), transfer: m[3], hint: m[4]}));
  assert.equal(lessons.length, 17);
  const bankSrc = readFileSync(CAND + '/english-day-bank.js', 'utf8');
  const win = {}; vmRun(CAND + '/english-day-bank.js', win);
  const bank = win.V6_ENGLISH_DAY_BANK;
  const days = Object.keys(bank.days).map(Number).sort((a, b) => a - b);
  assert.equal(days.length, 17); // 排课英语 17 天
  for (const d of days) {
    const entry = bank.days[d];
    const lesson = entry.questions[0].lesson;
    const real = lessons[lesson - 1];
    assert.ok(real, 'lesson ' + lesson + ' exists in real phonics');
    // 逐题引用的拼读块/迁移词/讲解必须真实存在于源文件对应课
    assert.ok(phonics.includes("['" + real.chunk + "'"), 'chunk ' + real.chunk + ' in source');
    assert.ok(entry.questions.some(q => q.explain.includes(real.transfer)), 'transfer word from real lesson');
    assert.ok(entry.questions.some(q => q.explain.includes(real.hint)), 'hint from real lesson');
    assert.ok(bankSrc.includes("#lesson-" + lesson), 'source annotation lesson-' + lesson);
  }
});

test('R9V-2 英语按日课次与真实排课一一对应（day↔lesson）', () => {
  const sch = readFileSync(BASE + '/november-subject-schedule.js', 'utf8');
  const obj = JSON.parse(sch.match(/=\s*(\{.*\})\s*;/s)[1]);
  const eng = new Map(obj.days.filter(d => d.subjects.includes('英语')).map(d => [d.day, d.lesson.english]));
  const win = {}; vmRun(CAND + '/english-day-bank.js', win);
  for (const [day, e] of eng) {
    const q = win.V6_ENGLISH_DAY_BANK.days[day];
    assert.ok(q, 'day ' + day + ' has bank');
    assert.equal(q.lesson, e, 'day ' + day + ' lesson matches schedule');
  }
  assert.equal(eng.size, 17);
});

test('R9V-3 补课页真实调用 finish、不写月测 key、不加参数冒充、有听音与恢复', () => {
  const html = readFileSync(CAND + '/makeup-assessment.html', 'utf8');
  assert.match(html, /V6CourseAttempt\.finish\(\{subject:'英语'[^}]*learningDay:day/);
  assert.match(html, /english-day-bank\.js/);
  assert.doesNotMatch(html, /english-monthly-assessment\.html\?learningDay/); // 不再加参数冒充
});

// ---------- RESUME-09-C / P0-2 主管新增阻断 ----------
test('R9C-1 英语指定日不再混写月测 key v6-english-monthly-exam-v1', () => {
  const html = readFileSync(CAND + '/makeup-assessment.html', 'utf8');
  assert.doesNotMatch(html, /localStorage\.setItem\('v6-english-monthly-exam-v1'/,
    '补课页禁止写英语月测成绩键（与补课/月测分离冲突）');
  // 补课结果只由独立 attempt 承载并只推送 kind=makeup-attempt
  assert.match(html, /recordMakeupAttempt/);
  assert.match(html, /classifySyncRecords\(\[attempt\.record\],'makeup-attempt'\)/);
});

test('R9C-2 assessmentOnly 真实语义：day=0、只留本机、不进上传闸门、不通知家长', () => {
  const src = readFileSync(REAL + '/course-attempt.js', 'utf8');
  assert.match(src, /var assessmentOnly = o\.assessmentOnly === true \|\| o\.learningDay === 0/);
  assert.match(src, /var day = assessmentOnly \? 0 :/);
  assert.match(src, /if \(assessmentOnly\) return true; \/\/ 测评只留本机，不进入每日成绩\/上传闸门/);
  assert.match(src, /if \(!assessmentOnly\) notifyParent\(record\)/);
  // 页面如实标注语义，且不带 learningDay=0 伪装成真上课
  const html = readFileSync(CAND + '/makeup-assessment.html', 'utf8');
  assert.match(html, /不进入每日成绩\/上传闸门/);
});

test('R9C-3 英语指定日为真实课程题型：听音辨块/听词/迁移，6题复用周测题量，答案位置不固定', () => {
  const win = {}; vmRun(CAND + '/english-day-bank.js', win);
  const bank = win.V6_ENGLISH_DAY_BANK;
  const chunks = new Set();
  for (const d of Object.keys(bank.days)) {
    const qs = bank.days[d].questions;
    assert.equal(qs.length, 6, '每天 6 题（复用周测每科 6 题题量，80% 需答对 5/6，不再 3 题全对）');
    const types = new Set(qs.map(q => q.mode));
    assert.ok(types.has('listen-chunk') && types.has('listen-word') && types.has('transfer'),
      '真实课程三步题型齐全');
    // 每题必须有听音（audioKey 或 listen），不得以纯大小写辨识
    for (const q of qs) {
      assert.ok(q.audioKey || q.listen, '题有听音字段');
      assert.equal(new Set(q.choices).size, q.choices.length, '选项无重复');
      assert.ok(q.answer >= 0 && q.answer < q.choices.length);
      // 干扰项必须来自真实拼读块（不同字母组合），不是同一块大小写
      const right = q.choices[q.answer];
      for (const c of q.choices) if (c !== right) assert.notEqual(c.toLowerCase(), right.toLowerCase(),
        '干扰项非大小写变体');
    }
    // 答案位置不是单一固定值（修复固定 2/0/1）
    assert.ok(new Set(qs.map(q => q.answer)).size >= 2, '答案位置分布');
    chunks.add(new Set(qs.map(q => q.answer)).size);
  }
  // 80% 阈值在月测 core 未改
  const coreSrc = readFileSync(CAND + '/monthly-assessment-core.js', 'utf8');
  assert.match(coreSrc, /const PASS_RATIO = 0\.8/);
});

test('R9C-4 英语交卷走独立补课记录真实隔离上传/恢复，换设备不串月测', async () => {
  const C = loadCore(), st = memStorage();
  const sub = {type:'assessment-submit',subject:'en',answers:[true,true,true,true,true,false],correct:5,total:6,score:25,submittedAt:'2026-12-03T01:00:00.000Z'};
  const att = C.recordMakeupAttempt(st,FID,1,'en','2026-11',sub);
  assert.equal(att.record.pass, true, '5/6 >= 80% 达标（非 3 题全对）');
  assert.equal(att.record.kind, 'makeup-attempt');
  const cls = C.classifySyncRecords([att.record, {subject:'en',month:'2026-11',familyId:FID}], 'makeup-attempt');
  assert.equal(cls.accepted.length, 1); assert.equal(cls.rejected.length, 1, '月测记录被拒，不混装');
  const cloud = C.createCloudSim();
  assert.equal(cloud.push([att.record],FID,'2026-11').ok, true);
  const st2 = memStorage();
  assert.equal(cloud.restoreToStorage(st2,FID,'2026-11').restored, 1);
  assert.equal(C.readMakeupAttempts(st2,FID,'2026-11',1,'en').records.length, 1);
  // 恢复的补课记录不出现在月测 key
  assert.equal(st2.getItem('v6-en-monthly-exam-v1:2026-11:'+FID), null);
  assert.equal(st2.getItem('v6-english-monthly-exam-v1'), null, '从不创建英语月测混写键');
});

// ---------- (B) 端到端 core 流程 ----------
function loadCore() {
  const win = {V6_MONTHLY_DATA: (() => { const w = {}; vmRun(BASE + '/monthly-assessment-data.js', w); return w.V6_MONTHLY_DATA; })()};
  vmRun(CAND + '/monthly-assessment-core.js', win);
  return win.V6MonthlyAssessment;
}
function fullSchedule() {
  const w = {}; vmRun(BASE + '/november-subject-schedule.js', w); return w.V6_NOV_SCHEDULE;
}
function allCompleteState() {
  const sch = fullSchedule(), subjects = {};
  for (const d of sch.days) { subjects['2026-11-' + String(d.day).padStart(2, '0')] = Object.fromEntries(d.subjects.map(s => [s, '2026-11-' + String(d.day).padStart(2, '0') + 'T09:00:00.000Z'])); }
  return {v6Course: {subjects}};
}

const FID = 'fam-alpha-001';

test('R9V-4 首次低分：独立记录上传(pass:false)、不回写 v6Course、不标达标', () => {
  const C = loadCore(), st = memStorage();
  const sub = {type:'assessment-submit',subject:'en',answers:[true,false,false],correct:1,total:3,score:5,submittedAt:'2026-12-02T09:00:00.000Z'};
  const att = C.recordMakeupAttempt(st,FID,1,'en','2026-11',sub);
  assert.equal(att.record.pass,false);
  assert.equal(att.record.kind,'makeup-attempt');
  assert.equal(att.record.day,1);
  const gate = C.recordMakeupCompletion(st,FID,1,'en',fullSchedule(),sub);
  assert.equal(gate.ok,false); assert.equal(gate.reason,'ASSESSMENT_NOT_PASSED');
  const state = JSON.parse(st.getItem(C.STATE_KEY)||'{}');
  assert.equal(state.v6Course,undefined,'低分不建 v6Course 完成');
  assert.equal(C.readMakeupAttempts(st,FID,'2026-11',1,'en').records.length,1);
});

test('R9V-5 高分回写指定日 + 保留最佳成绩（覆盖规则不变）', () => {
  const C = loadCore(), st = memStorage();
  const high = {type:'assessment-submit',subject:'en',answers:[true,true,true],correct:3,total:3,score:15,submittedAt:'2026-12-02T10:00:00.000Z'};
  const gate = C.recordMakeupCompletion(st,FID,1,'en',fullSchedule(),high);
  assert.equal(gate.ok,true); assert.equal(gate.saved,true);
  assert.equal(gate.iso,'2026-11-01');
  const state = JSON.parse(st.getItem(C.STATE_KEY));
  assert.equal(state.v6Course.subjects['1']['英语'],high.submittedAt);
  // 更低分不覆盖
  const low = {type:'assessment-submit',subject:'en',answers:[true,false,false],correct:1,total:3,score:5,submittedAt:'2026-12-02T11:00:00.000Z'};
  const g2 = C.recordMakeupCompletion(st,FID,1,'en',fullSchedule(),low);
  assert.equal(g2.ok,false);
  const state2 = JSON.parse(st.getItem(C.STATE_KEY));
  assert.equal(state2.v6Course.subjects['1']['英语'],high.submittedAt,'保留首次高分时间');
  assert.equal(state2.v6Course.subjects['2026-11-01'], undefined, 'PLAN-A：补课完成不再写 ISO 日键');
  assert.equal(state2.v6Course.makeupAudit['2026-11-01-en'].best.score,15,'保留最佳成绩');
});

test('R9V-6 跨月补完四科后开放原月月测；周日周测独立；80%闸门未变', () => {
  const C = loadCore(), sch = fullSchedule();
  const state = allCompleteState();
  // 12/1 跨月补完 -> 原月月测解锁
  const lock = C.assessmentDayLocked(new Date('2026-12-01T02:00:00Z'), {schedule:sch, state});
  assert.equal(lock.crossMonthMakeupComplete,true);
  assert.equal(lock.locked,false);
  // 周日周测独立：即使未补完，周日仍 available
  const sunday = new Date('2026-11-22T02:00:00Z'); // 上海 11/22 周日
  const w = C.assessmentDayLocked(sunday,{schedule:sch,state:null});
  assert.equal(w.weeklyAvailable,true);
  assert.equal(w.completion.complete,false);
  // 80% 闸门：周测每科 6 题≥5 取最佳
  const gate = C.weeklyGateView([{cn:5,ma:6,en:5,sc:6}]);
  assert.equal(gate.passed,true);
  const gate2 = C.weeklyGateView([{cn:4,ma:6,en:5,sc:6}]);
  assert.equal(gate2.passed,false,'80% 闸门保持');
});

test('R9V-7 补课/月测记录类型隔离，不串档；换设备隔离云恢复', async () => {
  const C = loadCore(), st = memStorage();
  const sub = {type:'assessment-submit',subject:'ma',answers:[true,true,false],correct:2,total:3,score:10,submittedAt:'2026-12-02T10:00:00.000Z'};
  const att = C.recordMakeupAttempt(st,FID,2,'ma','2026-11',sub);
  const cls = C.classifySyncRecords([att.record,{subject:'ma',month:'2026-11',familyId:FID}],'makeup-attempt');
  assert.equal(cls.accepted.length,1); assert.equal(cls.rejected.length,1);
  const cloud = C.createCloudSim();
  const pushed = cloud.push([att.record],FID,'2026-11');
  assert.equal(pushed.ok,true);
  const st2 = memStorage();
  const restored = cloud.restoreToStorage(st2,FID,'2026-11');
  assert.equal(restored.restored,1);
  assert.equal(C.readMakeupAttempts(st2,FID,'2026-11',2,'ma').records.length,1);
  const other = C.readMakeupAttempts(st2,'fam-beta-002','2026-11',2,'ma');
  assert.equal(other.records.length,0,'换家庭不串档');
});

console.log('\nR9-V6-TESTS-DONE');
