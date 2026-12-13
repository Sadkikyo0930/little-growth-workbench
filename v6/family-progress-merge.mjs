/**
 * V6 family cloud progress restore: additive, explicit user-approved, no server writes.
 * This does NOT advance authoritative learning day or modify quiz/course answers.
 * Input must already be verified for family membership and authorized row scope.
 */
export const STATE_KEY = 'growth-workbench-v6-adaptive-2';
const SUBJECTS = new Set(['语文','数学','英语','科学']);
const VALID_TIME = v => typeof v === 'string' && Number.isFinite(Date.parse(v)) &&
  Date.parse(v) >= Date.parse('2026-01-01T00:00:00Z') &&
  Date.parse(v) <= Date.now() + 86400000;
/** 排课月份：数字日键 `subjects[5]` 只表示这个月的第 5 天（与 monthly-assessment-core 一致）。 */
export const DEFAULT_BASE_MONTH = '2026-11';
const MONTH = x => typeof x === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(x) ? x : null;
const DAY = x => { const n = Number(x); return Number.isInteger(n) && n >= 1 && n <= 31 ? n : null; };
/** 数字日键只归排课月份；其它月份必须写作用域键 `2026-12:5`，否则 12 月第 5 天会覆盖 11 月第 5 天。 */
const scopeKey = (month, day, baseMonth) => month === baseMonth ? String(day) : month + ':' + day;
const plain = x => x && typeof x === 'object' && !Array.isArray(x);

export function planMerge(localState, remoteRows, familyId, options) {
  if(!plain(localState) || !Array.isArray(localState.records) ||
    !Array.isArray(remoteRows) || typeof familyId !== 'string' || !familyId) {
    throw new Error('本机数据或云端列表格式异常，停止合并');
  }
  if(remoteRows.some(r=>!plain(r) || r.family_id!==familyId)) {
    throw new Error('云端返回其他家庭的数据，拒绝恢复');
  }
  const baseMonth = MONTH(options && options.baseMonth) || DEFAULT_BASE_MONTH;
  const completed=(plain(localState.v6Course) && plain(localState.v6Course.subjects))
    ? localState.v6Course.subjects : {};
  const additions = [], skipped=[];
  for(const row of remoteRows) {
    if(row.record_type!=='course-complete' || row.record_type==='sync-test')continue;
    const d=DAY(row.learning_day);
    const subject=String(row.subject||'');
    let payload=row.record_data;
    if(typeof payload==='string'){try{payload=JSON.parse(payload)}catch{payload=null}}
    const at=plain(payload) && payload.completed_at;
    if(!row.record_id || String(row.record_id).length>160 || !d || !SUBJECTS.has(subject) || !VALID_TIME(at) ||
      !plain(payload) || payload.source!=='v6' || Number(payload.day)!==d){
      skipped.push(row.record_id);continue;
    }
    // 月份作用域：缺省=排课月份（历史行行为不变）；显式给了非法月份则拒绝，不猜测。
    let month = baseMonth;
    if(payload.month !== undefined && payload.month !== null){
      month = MONTH(payload.month);
      if(!month){skipped.push(row.record_id);continue;}
    }
    // record_id 自证：形状为 v6-<16hex>-course-<日号>-<科目码>[-m<YYYYMM>] 时，
    // 日号与月份必须和载荷一致，避免伪造行把成绩写进别的月份。
    const shape=/^v6-([a-f0-9]{16})-course-(\d{1,2})-([a-z]{2})(-m(\d{6}))?$/.exec(String(row.record_id));
    if(shape){
      const wantMonth = month === baseMonth ? '' : month.replace('-','');
      if(Number(shape[2])!==d || (shape[5]||'')!==wantMonth){skipped.push(row.record_id);continue;}
    }
    const key = scopeKey(month, d, baseMonth);
    if(completed[key] && completed[key][subject])continue;
    if(!additions.some(x=>x.key===key && x.subject===subject)) {
      additions.push({day:d,month,key,subject,completed_at:at,record_id:String(row.record_id||'')});
    }
  }
  additions.sort((a,b)=>a.key.localeCompare(b.key)||a.subject.localeCompare(b.subject));
  return {additions,skipped,localCount:localState.records.length,remoteCount:remoteRows.length};
}

export function applyMerge(localState, plan) {
  if(!plain(localState)||!Array.isArray(localState.records)||!plain(plan)||!Array.isArray(plan.additions))
    throw new Error('恢复计划无效');
  const next=structuredClone(localState);
  if(!plain(next.v6Course))next.v6Course={};
  if(!plain(next.v6Course.subjects))next.v6Course.subjects={};
  if(!plain(next.v6Course.completedDays))next.v6Course.completedDays={};
  if(!plain(next.v6Course.remoteRestored))next.v6Course.remoteRestored={};
  let count=0;
  for(const item of plan.additions){
    const d=DAY(item.day);
    const month=MONTH(item.month)||DEFAULT_BASE_MONTH;
    const key = typeof item.key==='string' && /^(?:\d{1,2}|\d{4}-\d{2}:\d{1,2})$/.test(item.key)
      ? item.key : scopeKey(month, d, DEFAULT_BASE_MONTH);
    if(!d||!SUBJECTS.has(item.subject)||!VALID_TIME(item.completed_at))continue;
    if(!plain(next.v6Course.subjects[key]))next.v6Course.subjects[key]={};
    if(!next.v6Course.subjects[key][item.subject]){
      next.v6Course.subjects[key][item.subject]=item.completed_at;
      if(!plain(next.v6Course.remoteRestored[key]))next.v6Course.remoteRestored[key]={};
      next.v6Course.remoteRestored[key][item.subject]=String(item.record_id);
      count++;
    }
  }
  // Do not import answer rows or completedDays. Those require authoritative
  // server reconciliation and must not advance local curriculum/day counters.
  return {state:next,added:count};
}
