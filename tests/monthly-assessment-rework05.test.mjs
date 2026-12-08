// REWORK-05 / P0-2 regression for指令 7338156791. Node-only, no network/GitHub writes.
// Covers: independent Sunday weekly exam; real排课逐课达标; 11/30 incomplete;
// 12/1 cross-month make-up immediate unlock; family+month isolation; English;
// cloud sync simulated real transfer + device restore; hub entry (no threshold input).
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sandbox = {window:{}, console, Date, Math, JSON, Number, Array, Object, String, Set, Map, parseInt, parseFloat};
sandbox.globalThis = sandbox;
runInNewContext(readFileSync(path.join(root,'v6/monthly-assessment-data.js'),'utf8'), sandbox);
runInNewContext(readFileSync(path.join(root,'v6/monthly-assessment-core.js'),'utf8'), sandbox);
const D = sandbox.window.V6_MONTHLY_DATA, C = sandbox.window.V6MonthlyAssessment;
let pass = 0; const ok = n => {pass++; console.log('  PASS', n);};
const schedule = (() => {
  const src = readFileSync(path.join(root,'v6/november-subject-schedule.js'),'utf8');
  return JSON.parse(src.slice(src.indexOf('{'), src.lastIndexOf('}') + 1));
})();

// 达标记录必须是真实完成时间或 passed/score 对象，不是任意 truthy。
assert.equal(C.lessonPassed(true),false);
assert.equal(C.lessonPassed('yes'),false);
assert.equal(C.lessonPassed(1),false);
assert.equal(C.lessonPassed('2026-11-30T10:00:00.000Z'),true);
assert.equal(C.lessonPassed({passed:true}),true);
assert.equal(C.lessonPassed({score:5,total:6}),true);
assert.equal(C.lessonPassed({score:4,total:6}),false);
ok('逐课达标：任意 truthy 与未达标分数被拒绝（80% 线未改）');

function makeState(entries) {
  const subjects = {};
  for (const [day, list] of entries) subjects['2026-11-'+String(day).padStart(2,'0')] =
    Object.fromEntries(list.map(x => [typeof x === 'string' ? x : x.cn,
      typeof x === 'string' || !x.record ? '2026-11-25T10:00:00.000Z' : x.record]));
  return {records:[], v6Course:{subjects, completedDays:{}, remoteRestored:{}}};
}
function fullState() {
  const map = new Map();
  for (const d of schedule.days) map.set(d.day, [...d.subjects]);
  return makeState([...map.entries()]);
}

// ===== 周日周测独立保留 =====
const sunday = new Date('2026-11-22T10:00:00+08:00');
assert.equal(C.weeklyExamAvailable(sunday),true);
assert.equal(C.weeklyExamAvailable(new Date('2026-11-23T10:00:00+08:00')),false);
const lockSunIncomplete = C.assessmentDayLocked(sunday,{state:makeState([]),schedule});
assert.equal(lockSunIncomplete.weeklyAvailable,true,'周日周测仍开放');
assert.equal(lockSunIncomplete.locked,true,'月测未达标仍锁定');
ok('周日周测独立保留，不因月课程未完成取消；月测仍按达标判定');

// ===== 11/30 未完成仍锁定 =====
const endMonth = new Date('2026-11-30T10:00:00+08:00');
const g0 = C.assessmentDayLocked(endMonth,{state:makeState([]),schedule});
assert.equal(g0.locked,true); assert.equal(g0.reason,'COURSE_NOT_COMPLETE'); assert.equal(g0.calendar,true);
const partial = makeState([[1,[{cn:'英语',record:{score:4,total:6}}],[{cn:'科学'}]],[2,['语文','数学']]]);
const g1 = C.assessmentDayLocked(endMonth,{state:partial,schedule});
assert.equal(g1.locked,true,'未达标科目不计入完成');
ok('11/30 月末但逐课未达标 -> 月测仍锁定');

// ===== 非排课科目不计数 =====
const bogus = makeState([]);
bogus.v6Course.subjects['2026-11-01'] = {'音乐':'2026-11-01T09:00:00.000Z'};
assert.equal(C.allSubjectsComplete(bogus,schedule).complete,false);
ok('非排课科目（音乐）不计入四科完成');

// ===== 四科达标后月末开放 =====
const full = fullState();
const g2 = C.assessmentDayLocked(endMonth,{state:full,schedule});
assert.equal(g2.locked,false); assert.equal(g2.reason,'UNLOCKED');
for (const id of C.SUBJECT_IDS) assert.equal(g2.completion.subjects[id].complete,true);
ok('按真实排课逐课达标后月末开放月测；英语统一适配');

// ===== 12/1 跨月补完立即开放原月份月测 =====
const dec1 = new Date('2026-12-01T10:00:00+08:00');
const g3 = C.assessmentDayLocked(dec1,{state:full,schedule});
assert.equal(g3.crossMonthMakeupComplete,true);
assert.equal(g3.locked,false,'跨月补完立即开放原月份月测');
assert.equal(g3.calendar,false,'12/1 不是周日/月末');
const g4 = C.assessmentDayLocked(dec1,{state:makeState([]),schedule});
assert.equal(g4.locked,true,'12/1 未补完仍锁定');
ok('12/1 补完立即开放原月份月测；未补完继续学习');

// ===== 跨月补课清单含真实入口链接 =====
const rem = C.crossMonthRemaining(schedule,[],dec1,{state:partial,schedule});
assert.equal(rem.source,'v6-store');
// REWORK-07 强化契约：入口指向真实可运行补课页 ./makeup-assessment.html?day=N&subject=X，
// 旧 '#day-XX' 锚点在隔离候选目录不存在，已被真实 URL 取代。
assert.ok(rem.remaining.every(r => r.makeupUrl && r.makeupUrl.includes('makeup-assessment.html?day=')));
assert.ok(rem.remaining.every(r => r.makeupUrl && r.makeupUrl.includes('subject=')));
assert.equal(rem.remaining.some(r => r.subject==='en' && r.day===1),true,'未达标英语课次应出现在补课清单');
ok('补课清单逐课列出并可点击进入既有学习记录入口');

function mem() { const m=new Map(); return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k),_m:m}; }
const storage = mem();
const paper = D.subjects.cn;
const result = C.scorePaper('cn', paper.questions.map(()=>true), paper);

// ===== 缺家庭身份拒绝保存/读取 =====
assert.equal(C.monthlyRecord('cn',result,{storage}).saved,false);
assert.equal(C.monthlyRecord('cn',result,{storage,familyId:'bad id!'}).saved,false);
assert.equal(C.readMonthlyScores(storage,null).error,'FAMILY_ID_REQUIRED');
ok('缺身份/非法家庭 ID：拒绝保存与读取，不混入无 family 记录');

// ===== 家庭+月份双重隔离 =====
const savedA = C.monthlyRecord('cn',result,{storage,familyId:'fam-A',parentConfiguredPassGate:undefined});
assert.ok(savedA.key.endsWith(':2026-11:fam-A'));
assert.equal(savedA.record.passGate,undefined);
assert.equal(savedA.record.conflict,'PASS_GATE_UNDEFINED_IN_V6');
C.monthlyRecord('cn',result,{storage,familyId:'fam-B'});
assert.equal(C.readMonthlyScores(storage,'fam-A','2026-11').cn.familyId,'fam-A');
assert.equal(C.readMonthlyScores(storage,'fam-B','2026-11').cn.familyId,'fam-B');
assert.equal(C.readMonthlyScores(storage,'fam-A','2026-12').cn,null,'月份隔离');
ok('月测按真实家庭 + 月份隔离；阈值保持 undefined');

// ===== 隔离云同步模拟实际传输 + 换设备恢复 =====
const cloud = C.createCloudSim();
const deviceA = mem(), deviceB = mem();
C.monthlyRecord('ma',C.scorePaper('ma',D.subjects.ma.questions.map(()=>true),D.subjects.ma),{storage:deviceA,familyId:'fam-A'});
const rowsA = JSON.parse(deviceA.getItem('v6-ma-monthly-exam-v1:2026-11:fam-A')||'[]');
const pushed = cloud.push(rowsA,'fam-A','2026-11');
assert.equal(pushed.ok,true); assert.equal(pushed.transmitted,1);
const pulled = cloud.pull('fam-A','2026-11');
assert.equal(pulled.records.length,1); assert.equal(pulled.records[0].familyId,'fam-A');
const restored = cloud.restoreToStorage(deviceB,'fam-A','2026-11');
assert.equal(restored.restored,1);
assert.equal(C.readMonthlyScores(deviceB,'fam-A','2026-11').ma.score,100,'换设备恢复成绩');
assert.equal(cloud.push(rowsA,null,'2026-11').ok,false,'缺身份拒绝云同步');
ok('隔离云同步模拟真实传输与换设备恢复（非仅声明 plan）');

// ===== hub 真实入口：无阈值设置、补课可进入、缺家庭拒绝 =====
const hub = readFileSync(path.join(root,'v6/monthly-assessment-hub.html'),'utf8');
assert.equal(/id="gate"|家长设置|passGate/i.test(hub),false,'阈值设置入口已移除');
assert.equal(hub.includes('进入补课'),true,'补课入口存在');
assert.equal(hub.includes("localStorage.getItem('v6-family-id')"),true);
ok('hub 入口：阈值设置移除、补课可进入、家庭身份缺失拒绝');

// 80% 周测闸门未改
const best = C.weeklyGateView([{cn:6,ma:5,en:4,sc:6},{cn:4,ma:6,en:6,sc:5}],[{subject:'英语',correct:5}]);
assert.deepEqual(best.best,{cn:6,ma:6,en:6,sc:6}); assert.equal(best.passed,true);
assert.equal(C.weeklyGateView([{cn:5,ma:5,en:4,sc:5}]).passed,false);
ok('80% 周测闸门与取最佳/不降低规则未改');

console.log(`\nPASS: REWORK-05 P0-2 V6 candidate ${pass}/${pass} checks`);
