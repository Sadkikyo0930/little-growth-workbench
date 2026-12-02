// REWORK-07 / P0-2 — 紧急阻断回归：删除「点击即达标」，只有真实测评提交且达 80% 才回写。
// 全部内存 storage / 模拟隔离网关，绝不写生产 V6 / 云 / ledger。
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sandbox = {window:{}, console, Date, Math, JSON, Number, Array, Object, String, Set, Map,
  parseInt, parseFloat, Response};
sandbox.globalThis = sandbox;
runInNewContext(readFileSync(path.join(ROOT, 'v6', 'monthly-assessment-data.js'), 'utf8'), sandbox);
runInNewContext(readFileSync(path.join(ROOT, 'v6', 'monthly-assessment-core.js'), 'utf8'), sandbox);
const C = sandbox.window.V6MonthlyAssessment;
const schedule = {month: '2026-11', days: [
  {day: 28, subjects: ['语文'], lesson: {chinese: 'L1'}},
  {day: 29, subjects: ['数学'], lesson: {math: 'L2'}},
]};
function mem() { const m = new Map(); return {getItem: k => m.has(k) ? m.get(k) : null,
  setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), _m: m}; }
function seeded(family = 'fam-alpha') {
  const s = mem();
  s.setItem('v6-family-scope:active', family);
  s.setItem(C.STATE_KEY, JSON.stringify({v6Course: {subjects: {'2026-11-28': {语文: '2026-11-28T09:00:00.000Z'}}}}));
  return s;
}
function submission(subject, answers, correct, total, at='2026-12-02T10:00:00.000Z') {
  return {type:'assessment-submit', subject, answers, correct, total,
    score: correct*5, submittedAt: at, familyId:'fam-alpha', day:29, sourceUrl:'makeup-assessment.html'};
}

test('R7-1 构造 passed:true / 点击写入 一律拒绝（零完成写入）', () => {
  const s = seeded();
  assert.equal(C.recordMakeupCompletion(s,'fam-alpha',29,'ma',schedule,{passed:true}).reason, 'NOT_ASSESSMENT_SUBMIT');
  assert.equal(C.recordMakeupCompletion(s,'fam-alpha',29,'ma',schedule,{completion:{passed:true}}).reason, 'NOT_ASSESSMENT_SUBMIT');
  assert.equal(C.recordMakeupCompletion(s,'fam-alpha',29,'ma',schedule,undefined).reason, 'NOT_ASSESSMENT_SUBMIT');
  const state = JSON.parse(s.getItem(C.STATE_KEY));
  assert.equal(state.v6Course.subjects['2026-11-29'], undefined, '拒绝路径零写入');
});

test('R7-2 未提交/答案为空/correct 自报不符 一律拒绝', () => {
  const s = seeded();
  assert.equal(C.recordMakeupCompletion(s,'fam-alpha',29,'ma',schedule,{type:'assessment-submit',subject:'ma',answers:[],correct:0,total:0}).reason,'SUBMISSION_INCOMPLETE');
  const ans=[true,true,true,true,true,true,true,true,true,true];
  assert.equal(C.recordMakeupCompletion(s,'fam-alpha',29,'ma',schedule,submission('ma',ans,99,10)).reason,'CORRECT_MISMATCH');
  const wrongSubject=submission('cn',ans,10,10);
  assert.equal(C.recordMakeupCompletion(s,'fam-alpha',29,'ma',schedule,wrongSubject).reason,'SUBJECT_MISMATCH');
  const state = JSON.parse(s.getItem(C.STATE_KEY));
  assert.equal(state.v6Course.subjects['2026-11-29'], undefined);
});

test('R7-3 低分（<80%）零完成写入，且不动既有记录', () => {
  const s = seeded();
  const ans=[true,true,true,true,true,false,false,false,false,false]; // 5/10 = 50%
  const r = C.recordMakeupCompletion(s,'fam-alpha',29,'ma',schedule,submission('ma',ans,5,10));
  assert.equal(r.ok,false); assert.equal(r.reason,'ASSESSMENT_NOT_PASSED');
  const state = JSON.parse(s.getItem(C.STATE_KEY));
  assert.equal(state.v6Course.subjects['2026-11-29'], undefined, '低分零写入');
});

test('R7-4 高分（>=80%）才回写既有 v6Course，来源=assessment-submit', () => {
  const s = seeded();
  const ans=[true,true,true,true,true,true,true,true,false,false]; // 8/10 = 80%
  const r = C.recordMakeupCompletion(s,'fam-alpha',29,'ma',schedule,submission('ma',ans,8,10,'2026-12-02T10:05:00.000Z'));
  assert.equal(r.ok,true); assert.equal(r.saved,true);
  const state = JSON.parse(s.getItem(C.STATE_KEY));
  assert.equal(state.v6Course.subjects['2026-11-29']['数学'],'2026-12-02T10:05:00.000Z');
  assert.equal(state.v6Course.makeupAudit['2026-11-29-ma'].source,'assessment-submit');
  assert.equal(state.v6Course.makeupAudit['2026-11-29-ma'].best.correct,8);
});

test('R7-5 幂等：已完成后再次达标不覆盖完成时间，保留最佳成绩', () => {
  const s = seeded();
  const hi=[true,true,true,true,true,true,true,true,true,true]; // 10/10
  C.recordMakeupCompletion(s,'fam-alpha',29,'ma',schedule,submission('ma',hi,10,10,'2026-12-02T10:05:00.000Z'));
  const ok=[true,true,true,true,true,true,true,true,false,false]; // 8/10 低一点
  const r2=C.recordMakeupCompletion(s,'fam-alpha',29,'ma',schedule,submission('ma',ok,8,10,'2026-12-02T11:00:00.000Z'));
  assert.equal(r2.already,true); assert.equal(r2.saved,false);
  const state=JSON.parse(s.getItem(C.STATE_KEY));
  assert.equal(state.v6Course.subjects['2026-11-29']['数学'],'2026-12-02T10:05:00.000Z','完成时间不被覆盖');
  assert.equal(state.v6Course.makeupAudit['2026-11-29-ma'].best.correct,10,'保留最佳成绩');
});

test('R7-6 hub 页面点击不再构造 passed:true、不调用 recordMakeupCompletion', () => {
  const hub=readFileSync(path.join(ROOT,'v6','monthly-assessment-hub.html'),'utf8');
  assert.doesNotMatch(hub,/recordMakeupCompletion\(/,'hub 不得调用回写函数');
  assert.doesNotMatch(hub,/passed:\s*true/,'hub 不得构造 passed:true');
  assert.match(hub,/link\.href=row\.makeupUrl/,'点击进入 row.makeupUrl 导航到真实测评页');
});

test('R7-7 入口 URL 修正：指向真实可运行补课测评页，非不存在的 #day 锚点', () => {
  const s=mem();
  const r=C.crossMonthRemaining(schedule,[],new Date(),{schedule,storage:s});
  assert.ok(r.remaining.length>0);
  assert.ok(r.remaining.every(x=>x.makeupUrl.includes('makeup-assessment.html?day=')),'入口指向真实页');
  assert.ok(r.remaining.every(x=>!x.makeupUrl.includes('index.html#day-')),'不再用不存在的锚点');
});

test('R7-8 transport 实际接入提交/恢复流程（非仅导出）', () => {
  // 月测页与补课页均调用 submitAndSync / recordMakeupCompletion + transport.push。
  const exam=readFileSync(path.join(ROOT,'v6','monthly-assessment.html'),'utf8');
  assert.match(exam,/C\.submitAndSync\(/,'月测页调用 submitAndSync');
  assert.match(exam,/C\.restoreAndRender\(/,'月测页调用恢复流程');
  const makeup=readFileSync(path.join(ROOT,'v6','makeup-assessment.html'),'utf8');
  assert.match(makeup,/recordMakeupCompletion\(localStorage,familyId,day,subject/,'补课页达标后回写');
  assert.match(makeup,/transport\.push\(/,'补课页接入 transport push');
  assert.doesNotMatch(makeup,/addEventListener\('click'[\s\S]{0,200}recordMakeupCompletion/,'补课页无点击即回写');
});

test('R7-9 80% 闸门与周测取最佳规则未改', () => {
  const v=C.weeklyGateView([{cn:5,ma:6,en:5,sc:4}],[]);
  assert.equal(v.passed,false);
  const v2=C.weeklyGateView([{cn:5,ma:6,en:5,sc:4},{cn:6,ma:6,en:5,sc:5}],[]);
  assert.equal(v2.passed,true);
  assert.match(v2.rule,/80%/);
});

console.log('\nR7-V6-TESTS-DONE');
