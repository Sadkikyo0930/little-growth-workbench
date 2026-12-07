// RESUME-10 / P0-2 — real-course ten-question rule, corrected 5/6 ratio, repo-relative paths,
// cross-month make-up / weekly independence / score overwrite / low-score upload / 80% gate.
// Supervisor 7396640103. All data read from THIS repository; no machine-specific absolute path.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const V6 = path.join(ROOT, 'v6');
function vmRun(file, sandbox) {
  const src = readFileSync(file, 'utf8');
  const fn = new Function('window', 'localStorage', 'globalThis', src + '\n;return window;');
  return fn(sandbox, sandbox.localStorage, sandbox);
}
function loadCore() { const w = {}; vmRun(path.join(V6,'monthly-assessment-core.js'), w); return w.V6MonthlyAssessment; }
function loadData() {
  const w = {};
  for (const f of ['monthly-assessment-data.js','november-subject-schedule.js','real-course-coverage.js',
                   'cn-daily-supplement.js','english-day-bank.js']) vmRun(path.join(V6,f), w);
  return w;
}
function mem() { const m=new Map(); return {getItem:k=>m.has(String(k))?m.get(String(k)):null,
  setItem:(k,v)=>m.set(String(k),String(v)),removeItem:k=>m.delete(String(k)),_map:m}; }
const FAMILY='iso-family-r10';
const submit=(ans,at)=>({type:'assessment-submit',subject:'cn',answers:ans,
  correct:ans.filter(Boolean).length,total:ans.length,score:ans.filter(Boolean).length*5,submittedAt:at});

// ---- R10-V1: repo-relative paths; no E: absolute path in any test ----
test('R10-V1 测试不含机器绝对路径（修复 RESUME-10 指出的缺陷）', () => {
  for (const f of ['monthly-assessment-rework09.test.mjs','monthly-assessment-rework09d.test.mjs']) {
    const s=readFileSync(path.join(ROOT,'tests',f),'utf8');
    assert.doesNotMatch(s, /E:\/塔防|E:\\塔防/, f + ' must be repo-relative');
  }
});

// ---- R10-V2: authoritative ten-question rule on real Chinese lesson sources ----
test('R10-V2 语文不足10题按真实 extend 规则补足到10题（非6/7题替代）', () => {
  const w={}; vmRun(path.join(V6,'chinese-daily-questions.js'), w);
  const Q=w.V6ChineseDailyQuestions;
  const cases=[
    {day:25, file:'chinese-day14-no-leak-20261115.html'},
    {day:27, file:'chinese-day15-no-leak-20261115.html'},
    {day:28, file:'chinese-day16-no-leak-20261115.html'},
  ];
  for (const c of cases) {
    const html=readFileSync(path.join(V6,c.file),'utf8');
    const m=html.match(/const LESSON_DATA=(\{[\s\S]*?\});\(function lesson/);
    assert.ok(m, c.file + ' LESSON_DATA present');
    const data=eval('('+m[1]+')');
    assert.ok(Array.isArray(data.questions) && data.questions.length>0, 'real lesson questions');
    const out=Q.extend(c.day,data.questions);
    assert.equal(out.length,10, 'day '+c.day+' extended to exactly 10');
    assert.equal(Q.additions[c.day].length,10-data.questions.length,
      'additions length matches 10 - original (authoritative rule)');
    for (const q of out) { assert.ok(q[0] && Array.isArray(q[1]) && Number.isInteger(q[2])); }
  }
});

// ---- R10-V3: corrected ratio: 5/6 = 83.33%, not 80%; gate stays 0.8 ----
test('R10-V3 纠正 5/6=83.33% 而非 80% 的报告错误；80% 闸门不变', () => {
  const C=loadCore();
  const correct=5,total=6;
  const ratio=correct/total;
  assert.equal(Math.round(ratio*10000)/100,83.33,'5/6 = 83.33%');
  assert.ok(ratio>=0.8,'83.33% >= 80% gate');
  const st=mem();
  const rec=C.recordMakeupAttempt(st,FAMILY,2,'cn','2026-11',
    {type:'assessment-submit',subject:'cn',answers:[true,true,true,true,true,false],
      correct:5,total:6,score:25,submittedAt:'2026-12-04T01:00:00Z'});
  assert.equal(rec.record.pass,true,'5/6 passes');
  const coreSrc=readFileSync(path.join(V6,'monthly-assessment-core.js'),'utf8');
  assert.match(coreSrc,/PASS_RATIO\s*=\s*0\.8/,'80% gate unchanged');
  assert.ok(!/5\/6\s*[:=]\s*80%/.test(coreSrc),'no 5/6=80% mislabel in core');
  const bank=readFileSync(path.join(V6,'english-day-bank.js'),'utf8');
  assert.match(bank,/83\.33%/,'english bank states exact 5/6 ratio');
});

// ---- R10-V4: four-subject coverage from real schedule ----
test('R10-V4 四科覆盖核对：语数英科排课日均有真实题源', () => {
  const w=loadData();
  const sched=w.V6_NOV_SCHEDULE;
  const counts={};for(const d of sched.days)for(const s of d.subjects)counts[s]=(counts[s]||0)+1;
  assert.deepEqual(Object.keys(counts).sort(),['数学','科学','英语','语文']);
  const CV=w.V6_REAL_COVERAGE, EN=w.V6_ENGLISH_DAY_BANK;
  assert.equal(CV.coverage.filter(x=>x.subject==='cn').length,counts['语文']);
  assert.equal(CV.coverage.filter(x=>x.subject==='ma').length,counts['数学']);
  assert.equal(CV.coverage.filter(x=>x.subject==='sc').length,counts['科学']);
  assert.equal(Object.keys(EN.days).length,counts['英语']);
});

// ---- R10-V5: isolated page behaviours ----
test('R10-V5 跨月补测立即开放；周日周测独立', () => {
  const C=loadCore(), w=loadData(), sched=w.V6_NOV_SCHEDULE;
  const state={v6Course:{subjects:{}}};
  for(const d of sched.days){const iso='2026-11-'+String(d.day).padStart(2,'0');
    state.v6Course.subjects[iso]={};for(const cn of d.subjects)state.v6Course.subjects[iso][cn]='2026-12-01T09:00:00Z';}
  const lock=C.assessmentDayLocked(new Date('2026-12-05T02:00:00Z'),{schedule:sched,state});
  assert.equal(lock.crossMonthMakeupComplete,true);
  assert.equal(lock.locked,false);
  const sunday=new Date('2026-11-22T02:00:00Z');
  assert.equal(C.weeklyExamAvailable(sunday),true);
  assert.equal(C.assessmentDayLocked(sunday,{schedule:sched,state:{v6Course:{subjects:{}}}}).weeklyAvailable,true);
});

test('R10-V6 低分上传 pass=false、高分覆盖保留最佳、80% 日闸门不变', () => {
  const C=loadCore(), w=loadData(), sched=w.V6_NOV_SCHEDULE, st=mem();
  const low=C.recordMakeupAttempt(st,FAMILY,14,'cn','2026-11',submit([true,false,false,false,false,false],'2026-12-04T02:00:00Z'));
  assert.equal(low.record.pass,false,'low score uploaded with pass=false');
  const high=C.recordMakeupAttempt(st,FAMILY,14,'cn','2026-11',submit([true,true,true,true,true,false],'2026-12-04T03:00:00Z'));
  assert.equal(high.record.pass,true);
  const rows=C.readMakeupAttempts(st,FAMILY,'2026-11',14,'cn').records;
  assert.equal(rows.length,2,'both kept');
  const again=C.recordMakeupCompletion(st,FAMILY,2,'cn',sched,submit([true,true,true,true,false,false],'2026-12-04T04:00:00Z'));
  assert.equal(again.saved,false,'4/6 below 80% gate');
  const passed=C.recordMakeupCompletion(st,FAMILY,2,'cn',sched,submit([true,true,true,true,true,false],'2026-12-04T05:00:00Z'));
  assert.equal(passed.saved,true);
  const again2=C.recordMakeupCompletion(st,FAMILY,2,'cn',sched,submit([true,true,true,true,true,false],'2026-12-04T06:00:00Z'));
  assert.equal(again2.already,true,'best kept idempotently');
});

console.log('\nRESUME10-V6-TESTS-DONE');
