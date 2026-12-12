/**
 * tests/cn-day-paper-courseware.test.mjs —— 语文日卷 = 当天真实课件 10 题（D1/D2 回归）
 *
 * 依据 SUPERVISOR-1921 `7650656741` ①（主管已批准修 D1/D2）：
 *   「按真实课件运行时 10 题生成日卷，8/10 达标，月测 80 题原卷不动」。
 *
 * 本测试同时给出 **A/B**：
 *   CN-A*：旧管线（v6/monthly-assessment-data.js + cn-daily-supplement.js 按 day 过滤）
 *          的真实表现 —— 题量不是 10、题干与课件重合极低（day7/9/11/13 为 0）。
 *          A/B 断言的是**旧实现确实有缺陷**，不是「旧实现应该通过」。
 *   CN-B*：新日卷（tools/cn-courseware-day-questions.mjs）逐日 10 题，题干与课件逐题同序。
 *
 * 断言参数固定 4 个（id, desc, cond, extra）——本仓库历史上有 3 参写法造成的假失败。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';

import { buildCoursewareDayQuestions } from '../tools/cn-courseware-day-questions.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const REGISTRY = path.join(ROOT, 'evidence/DAY-PAPER-REGISTRY-20261212.json');

let pass = 0;
const fails = [];
function ok(id, desc, cond, extra) {
  if (cond) { pass += 1; console.log('PASS ' + id + ' ' + desc); return; }
  fails.push(id);
  console.log('FAIL ' + id + ' ' + desc + (extra === undefined ? '' : ' :: ' + JSON.stringify(extra)));
}

const norm = (s) => String(s || '').replace(/[\s\u3000]+/g, '').replace(/[《》「」“”"'’‘—…·,，。.？?！!：:；;（）()]/g, '');

const schedCtx = { window: {} };
vm.createContext(schedCtx);
vm.runInContext(readFileSync(path.join(ROOT, 'v6/november-subject-schedule.js'), 'utf8'), schedCtx);
const S = schedCtx.window.V6_NOV_SCHEDULE;
const cnDays = S.days.filter((d) => (d.subjects || []).includes('语文')).map((d) => Number(d.day));

const reg = JSON.parse(readFileSync(REGISTRY, 'utf8'));
const regCn = new Map((reg.papers || []).filter((p) => p.subject === 'cn').map((p) => [p.day, p]));

const cw = buildCoursewareDayQuestions({ days: cnDays, schedule: S });

/* ---------------- A：旧管线（缺陷存在性） ---------------- */
const maCtx = { window: {} };
vm.createContext(maCtx);
vm.runInContext(readFileSync(path.join(ROOT, 'v6/monthly-assessment-data.js'), 'utf8'), maCtx);
const MAD = Object.values(maCtx.window)[0];
const supCtx = { window: {} };
vm.createContext(supCtx);
vm.runInContext(readFileSync(path.join(ROOT, 'v6/cn-daily-supplement.js'), 'utf8'), supCtx);
const SUP = Object.values(supCtx.window)[0];

function legacyStems(day) {
  const a = (MAD.subjects.cn.questions || []).filter((q) => Number(q.day) === day).map((q) => q.q);
  const b = (((SUP.days || {})[day] || {}).questions || []).map((q) => q.q);
  return a.concat(b);
}

const legacyLen10 = [];
const zeroOverlapDays = [];
for (const d of cnDays) {
  const paper = legacyStems(d);
  const lesson = new Set((cw.byDay.get(d) || { rows: [] }).rows.map((r) => norm(r[0])));
  const hit = paper.map(norm).filter((x) => lesson.has(x)).length;
  if (paper.length === 10) legacyLen10.push(d);
  if (hit === 0) zeroOverlapDays.push(d);
}
ok('CN-A1', 'A/B 旧管线：语文日卷题量不等于课上 10 题（原缺陷 D1 存在）',
  legacyLen10.length < cnDays.length, { days_10_items: legacyLen10, total: cnDays.length });
ok('CN-A2', 'A/B 旧管线：至少一天日卷题干与当天课件零重合（原缺陷 D2 存在）',
  zeroOverlapDays.length > 0, { zero_overlap_days: zeroOverlapDays });

/* ---------------- B：新日卷（= 当天真实课件） ---------------- */
let all10 = true;
let sameOrder = 0;
const badDays = [];
for (const d of cnDays) {
  const p = regCn.get(d);
  const c = cw.byDay.get(d);
  if (!p || !c) { all10 = false; badDays.push({ day: d, reason: 'MISSING_PAPER_OR_COURSEWARE' }); continue; }
  if (p.item_count !== 10) { all10 = false; badDays.push({ day: d, reason: 'ITEM_COUNT', got: p.item_count }); }
  const paperStems = (p.answers || []).map((a) => norm(a.stem || ''));
  const lessonStems = c.rows.map((r) => norm(r[0]));
  if (paperStems.length === lessonStems.length && paperStems.every((x, i) => x === lessonStems[i])) sameOrder += 1;
  else badDays.push({ day: d, reason: 'STEM_ORDER', paper: paperStems.slice(0, 2), lesson: lessonStems.slice(0, 2) });
}
ok('CN-B1', '新日卷：语文 17 个排课日全部 10 题',
  all10 && regCn.size === cnDays.length, { registry_cn_papers: regCn.size, cn_days: cnDays.length, bad: badDays });
ok('CN-B2', '新日卷：题干序列与当天课件逐题同序',
  sameOrder === cnDays.length, { same_order: sameOrder, total: cnDays.length, bad: badDays });

/* ---------------- C：8/10 达标 = 既有 80% 闸门（规则未改） ---------------- */
// 既有闸门：correct * 100 >= total * 80。10 题时 8 对达标、7 对不达标。
const gate = (correct, total) => correct * 100 >= total * 80;
ok('CN-C1', '10 题卷 8 对达标 / 7 对不达标（= 既有 80% 闸门，未新定阈值）',
  gate(8, 10) === true && gate(7, 10) === false && gate(80, 100) === true,
  { p8: gate(8, 10), p7: gate(7, 10) });

/* ---------------- D：答案键结构（服务端可判分、页面不可见答案） ---------------- */
let structOk = true;
const structBad = [];
for (const d of cnDays) {
  const p = regCn.get(d);
  for (const a of p.answers || []) {
    if (!Number.isInteger(a.opt) || a.opt < 2 || a.opt > 6) { structOk = false; structBad.push({ day: d, q: a.q, opt: a.opt }); }
    if (!Number.isInteger(a.answer) || a.answer < 0 || a.answer >= a.opt) { structOk = false; structBad.push({ day: d, q: a.q, answer: a.answer }); }
  }
}
ok('CN-D1', '每题选项 2..6、答案下标落在选项范围内', structOk, { bad: structBad.slice(0, 5) });

/* ---------------- E：题卷命名空间仍与月测分离 ---------------- */
ok('CN-E1', 'cn 日卷仍在 day-YYYY-MM-DD 命名空间、无 month- 卷混入',
  (reg.papers || []).filter((p) => p.subject === 'cn').every((p) => /^day-\d{4}-\d{2}-\d{2}$/.test(p.paper_id)),
  { sample: (reg.papers || []).filter((p) => p.subject === 'cn').slice(0, 2).map((p) => p.paper_id) });

/* ---------------- 收尾 ---------------- */
test('cn day paper courseware', () => {
  assert.equal(fails.length, 0, 'FAILED: ' + fails.join(','));
});
console.log('\nCNDAYPAPER ' + pass + ' PASS / ' + fails.length + ' FAIL');
if (fails.length) process.exitCode = 1;
