// REWORK-08 / P0-2 — 指定日课程题 + 补课/月测记录分离 + 四科覆盖 + 低分上传不标达标。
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
runInNewContext(readFileSync(path.join(ROOT,'v6','monthly-assessment-data.js'),'utf8'), sandbox);
runInNewContext(readFileSync(path.join(ROOT,'v6','monthly-assessment-core.js'),'utf8'), sandbox);
const C = sandbox.window.V6MonthlyAssessment;
const sched = JSON.parse(readFileSync(path.join(ROOT,'v6','november-subject-schedule.js'),'utf8').replace(/^window\.V6_NOV_SCHEDULE=/,'').replace(/;$/,''));
function mem(){const m=new Map();return{getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k),_m:m};}
function seeded(fam='fam-alpha'){const s=mem();s.setItem('v6-family-scope:active',fam);
  s.setItem(C.STATE_KEY,JSON.stringify({v6Course:{subjects:{}}}));return s;}
function subj(subject,answers,at='2026-12-02T10:00:00.000Z',day=2){
  return{type:'assessment-submit',subject,answers,correct:answers.filter(Boolean).length,total:answers.length,
    score:answers.filter(Boolean).length*5,submittedAt:at,familyId:'fam-alpha',day,sourceUrl:'makeup-assessment.html'};}

test('R8-1 指定日选题：只取该日课程题，不拿整月卷（语/数/科）',()=>{
  for(const [id,day] of [['cn',2],['ma',2],['sc',1]]){
    const qs=C.makeupQuestionsForDay(id,day);
    assert.ok(qs.length>0,id+' day'+day+' 有题');
    assert.ok(qs.every(q=>Number(q.day)===day),id+' 全部为 day'+day+' 题');
    const fromBank=sandbox.window.V6_MONTHLY_DATA.subjects[id].questions.filter(q=>Number(q.day)===day);
    assert.equal(qs.length,fromBank.length,id+' 数量与题库按日筛选一致');
  }
  // 题库某日无该科题时必须拒绝（返回空），不拿整月卷替代。
  assert.equal(C.makeupQuestionsForDay('sc',2).length,0,'科学 day2 无题 -> 空，不虚构');
  assert.equal(C.makeupQuestionsForDay('cn',2).map(q=>q.q).sort().join('\n'),
    sandbox.window.V6_MONTHLY_DATA.subjects.cn.questions.filter(q=>q.day===2).map(q=>q.q).sort().join('\n'));
});

test('R8-2 两日同科不串：day2 与 day4 语文题集合不同且不混',()=>{
  const d2=C.makeupQuestionsForDay('cn',2),d4=C.makeupQuestionsForDay('cn',4);
  assert.ok(d2.length>0&&d4.length>0);
  const s2=new Set(d2.map(q=>q.q)),s4=new Set(d4.map(q=>q.q));
  assert.ok([...s2].every(q=>!s4.has(q)),'day2 与 day4 语文题无交集');
  // 记录也按日隔离
  const s=seeded();
  C.recordMakeupAttempt(s,'fam-alpha',2,'cn','2026-11',subj('cn',[true,true,true,true,true],'2026-12-02T10:00:00.000Z',2));
  C.recordMakeupAttempt(s,'fam-alpha',4,'cn','2026-11',subj('cn',[true,true,true,true],'2026-12-02T10:01:00.000Z',4));
  const a2=C.readMakeupAttempts(s,'fam-alpha','2026-11',2,'cn');
  const a4=C.readMakeupAttempts(s,'fam-alpha','2026-11',4,'cn');
  assert.equal(a2.records.length,1);assert.equal(a4.records.length,1);
  assert.equal(a2.records[0].day,2);assert.equal(a4.records[0].day,4);
  assert.notEqual(a2.records[0].attemptId,a4.records[0].attemptId);
});

test('R8-3 英语走原测评提交路径，候选页不复制英语题目',()=>{
  // RESUME-09-A 强化契约：英语不得用月测卷加 ?learningDay= 参数冒充指定日课程；
  // 必须用 english-day-bank 真实指定日课程题作答，再走 course-attempt.finish({subject:'英语',assessmentOnly:true})。
  // 旧断言要求 ?learningDay= URL 跳转，已被"不使用月测卷加 learningDay 参数冒充"的契约取代。
  const html=readFileSync(path.join(ROOT,'v6','makeup-assessment.html'),'utf8');
  assert.match(html,/subject==='en'/, '存在英语分支');
  assert.match(html,/V6_ENGLISH_DAY_BANK/, '英语使用真实 english-day-bank 指定日课程题');
  assert.match(html,/V6CourseAttempt\.finish\(\{subject:'英语'/, '英语走原 course-attempt.finish 提交路径');
  assert.match(html,/assessmentOnly:true/, '英语 assessmentOnly=true：day=0、只留本机');
  assert.ok(!/english-monthly-assessment\.html\?learningDay=/.test(html), '不得用 ?learningDay= 月测卷冒充指定日课程');
  assert.equal(C.makeupQuestionsForDay('en',2).length,0,'英语不在候选页复制题目');
});

test('R8-4 低分：单独记录上传(pass:false)但不回写 v6Course 达标',()=>{
  const s=seeded();
  const low=[true,true,true,false,false]; // 3/5=60%
  const at='2026-12-02T10:02:00.000Z';
  const a=C.recordMakeupAttempt(s,'fam-alpha',2,'cn','2026-11',subj('cn',low,at,2));
  assert.equal(a.ok,true);assert.equal(a.record.pass,false);
  assert.match(a.attemptId,/^fam-alpha\|2026-11\|2\|cn\|/);
  const gate=C.recordMakeupCompletion(s,'fam-alpha',2,'cn',sched,subj('cn',low,at,2));
  assert.equal(gate.ok,false);assert.equal(gate.reason,'ASSESSMENT_NOT_PASSED');
  const state=JSON.parse(s.getItem(C.STATE_KEY));
  assert.equal(state.v6Course.subjects['2026-11-02'],undefined,'低分零完成写入');
  const rows=C.readMakeupAttempts(s,'fam-alpha','2026-11',2,'cn').records;
  assert.equal(rows.length,1);assert.equal(rows[0].pass,false,'低分已单独记录');
});

test('R8-5 高分：独立记录 pass:true 且回写指定日完成',()=>{
  const s=seeded();
  const hi=[true,true,true,true,true],at='2026-12-02T10:03:00.000Z';
  const a=C.recordMakeupAttempt(s,'fam-alpha',2,'cn','2026-11',subj('cn',hi,at,2));
  assert.equal(a.record.pass,true);
  const gate=C.recordMakeupCompletion(s,'fam-alpha',2,'cn',sched,subj('cn',hi,at,2));
  // day2 排课为语文+数学，语文在排课内 -> 可回写
  assert.ok(gate.ok||gate.reason==='ALREADY_COMPLETE');
});

test('R8-6 退出/构造点击不写入：候选页无退出写入、core 拒绝非提交',()=>{
  const html=readFileSync(path.join(ROOT,'v6','makeup-assessment.html'),'utf8');
  assert.doesNotMatch(html,/beforeunload[\s\S]{0,120}recordMakeup/,'退出不写入');
  assert.doesNotMatch(html,/pagehide[\s\S]{0,120}recordMakeup/,'pagehide 不写入');
  const s=seeded();
  assert.equal(C.recordMakeupCompletion(s,'fam-alpha',2,'cn',sched,{passed:true}).reason,'NOT_ASSESSMENT_SUBMIT');
  assert.equal(C.recordMakeupAttempt(s,'fam-alpha',2,'cn','2026-11',{passed:true}).reason,'NOT_ASSESSMENT_SUBMIT');
});

test('R8-7 补课/月测记录物理分离：key 前缀不同，transport 类型隔离',()=>{
  assert.notEqual(C.MAKEUP_KEY_PREFIX,'v6-');
  const mk=C.classifySyncRecords([{kind:C.MAKEUP_KIND,attemptId:'a1'},
    {familyId:'f',month:'2026-11',subject:'cn'}],C.MAKEUP_KIND);
  assert.equal(mk.accepted.length,1);assert.equal(mk.rejected.length,1);
  assert.equal(mk.rejected[0].reason,'KIND_MISMATCH');
  const mo=C.classifySyncRecords([{kind:C.MAKEUP_KIND,attemptId:'a1'},
    {familyId:'f',month:'2026-11',subject:'cn'}],'monthly');
  assert.equal(mo.accepted.length,1);assert.equal(mo.accepted[0].subject,'cn');
  assert.equal(mo.rejected[0].attemptId,'a1');
});

test('R8-8 幂等 attemptId：重复提交同一时间不生成第二份',()=>{
  const s=seeded(),at='2026-12-02T10:04:00.000Z';
  const one=subj('cn',[true,true,true,true,true],at,2);
  C.recordMakeupAttempt(s,'fam-alpha',2,'cn','2026-11',one);
  C.recordMakeupAttempt(s,'fam-alpha',2,'cn','2026-11',one);
  assert.equal(C.readMakeupAttempts(s,'fam-alpha','2026-11',2,'cn').records.length,1);
});

test('R8-9 既有 80% 闸门与成绩覆盖规则未改',()=>{
  assert.equal(C.weeklyGateView([{cn:5,ma:6,en:5,sc:4}]).passed,false);
  assert.equal(C.weeklyGateView([{cn:6,ma:6,en:5,sc:5}]).passed,true);
  assert.match(C.weeklyGateView([]).rule,/80%/);
});

console.log('\nR8-V6-TESTS-DONE');
