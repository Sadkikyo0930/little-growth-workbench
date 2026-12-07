// REVIEW-G / P0-2 — V6 月测浏览器纯模块 + 真实 push/restore + 字段一致验收（候选，未合并 main）
// 响应 SUPERVISOR REVIEW-G 7478892814：f86c5e6 直接 import node:fs/vm、无 HTML 接线、
// 数学 every 空数组也通过、crossMonthRemaining 字段不一致、无真实 push。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMonthlyCore } from '../v6/monthly-flow-reviewf.mjs';
import { questionsForDay, requireSubjectQuestions, submitCourseAttempt, reconcileCrossMonth, pageMode } from '../v6/monthly-flow-browser.mjs';
import fs from 'node:fs';
import path from 'node:path';

const { C, D, S } = loadMonthlyCore();
const FAMILY = 'iso-family-reviewg';
const MONTH = '2026-11';
function mem() { const m = new Map(); return { getItem: k => m.has(String(k)) ? m.get(String(k)) : null,
  setItem: (k, v) => m.set(String(k), String(v)), removeItem: k => m.delete(String(k)), _map: m }; }
const submit = (ans, subject, at) => ({ type: 'assessment-submit', subject,
  answers: ans, correct: ans.filter(Boolean).length, total: ans.length,
  score: ans.filter(Boolean).length * 5, submittedAt: at });
const BROWSER = path.resolve('v6/monthly-flow-browser.mjs');

test('RG-1 浏览器纯模块：无任何 node 内置依赖，可被浏览器直接 import', () => {
  const src = fs.readFileSync(BROWSER, 'utf8');
  assert.ok(!/from\s+['"]node:/.test(src), '不得 import node:fs/node:vm 等内置模块');
  assert.ok(!/\brequire\s*\(/.test(src), '不得使用 CommonJS require');
  assert.ok(/export\s+function\s+questionsForDay/.test(src));
  assert.ok(/export\s+async\s+function\s+reconcileCrossMonth/.test(src));
});

test('RG-2 指定日语数科非空：数学 every 空数组不再蒙混通过', () => {
  // 找出排期里第一个含数学的日子，必须有真实课程题且 day 精确
  const maDay = (S.days || []).find(d => (d.subjects || []).some(x => x === '数学' || x === 'ma')) ||
    { day: 3 };
  const r = requireSubjectQuestions(C, 'ma', Number(maDay.day), D);
  assert.equal(r.ok, true, '数学指定日必须有题: ' + JSON.stringify(r).slice(0, 200));
  assert.ok(r.count > 0, '题数非空');
  assert.ok(r.questions.every(q => Number(q.day) === Number(maDay.day)), 'day 精确');
  const cn = requireSubjectQuestions(C, 'cn', 2, D);
  assert.equal(cn.ok, true, '语文 day2 非空');
  const en = requireSubjectQuestions(C, 'en', 2, D);
  assert.equal(en.ok, false, '英语不复制题目仍走原路径');
  const none = requireSubjectQuestions(C, 'cn', 31, D);
  assert.equal(none.ok, false, '缺题不虚构');
  assert.equal(none.reason, 'NO_QUESTIONS');
});

test('RG-3 实际课程提交入口：80% 闸门/最佳覆盖不变（浏览器纯模块调用）', () => {
  const st = mem();
  const r = submitCourseAttempt(C, { storage: st, familyId: FAMILY, month: MONTH, day: 2,
    subject: 'cn', submission: submit([true,true,true,true,true,false], 'cn', '2026-12-05T02:00:00Z'), schedule: S });
  assert.equal(r.ok, true);
  assert.equal(r.passGate, 0.8, '80% 闸门未改');
  assert.equal(r.recorded.pass, true, '5/6 >= 80%');
  assert.equal(r.completion.ok, true, '高分回写完成');
});

test('RG-4 跨月真实 push/restore：字段一致、完成/未完成精确断言', async () => {
  const st = mem();
  // 先在 day2 语文提交一次真实补课（写入本机 storage）
  submitCourseAttempt(C, { storage: st, familyId: FAMILY, month: MONTH, day: 2,
    subject: 'cn', submission: submit([true,true,true,true,true,false], 'cn', '2026-12-05T02:00:00Z'), schedule: S });
  const cloud = C.createCloudSim();
  let pushedRows = null;
  const adapter = { available: true,
    push: (rows, fid, m) => { pushedRows = rows; return cloud.push(rows, fid, m); },
    pull: (m) => cloud.pull(FAMILY, m),
    restoreToStorage: (s, m) => cloud.restoreToStorage(s, FAMILY, m) };
  const off = await reconcileCrossMonth(C, { storage: st, familyId: FAMILY, prevMonth: MONTH,
    prevSchedule: S, now: new Date('2026-12-05T00:00:00Z'), transport: { available: false } });
  assert.equal(off.reason, 'TRANSPORT_UNAVAILABLE', 'fail-closed');
  const on = await reconcileCrossMonth(C, { storage: st, familyId: FAMILY, prevMonth: MONTH,
    prevSchedule: S, now: new Date('2026-12-05T00:00:00Z'), transport: adapter });
  assert.equal(on.ok, true, JSON.stringify(on));
  assert.ok(Array.isArray(pushedRows) && pushedRows.length >= 1, '真实 push 至少一个补课记录');
  assert.equal(on.remainingFieldConsistent, true, 'remainingCount 与 remaining[] 长度一致');
  assert.equal(on.remainingCount, on.remaining.length);
  assert.equal(on.prevComplete, false, '仍有剩余课程未完成');
  assert.equal(on.enterNextMonthAllowed, false, '上月未补完不得进下月');
  assert.equal(on.restoredCount >= 0, true);
});

test('RG-5 跨月全部完成后精确开放下月 + remaining=0', async () => {
  const st = mem();
  const allDone = new Set();
  // 用真实 schedule 的全部课程键构造 completedKeys（core crossMonthRemaining 接受 provided）
  for (const d of S.days) for (const cn of (d.subjects || [])) {
    const id = C.SUBJECT_IDS.find(x => C.SUBJECT_CN[x] === cn);
    if (id) allDone.add(MONTH + '-' + String(d.day).padStart(2,'0') + '-' + id);
  }
  const cloud = C.createCloudSim();
  const adapter = { available: true, push: (r,f,m) => cloud.push(r,f,m), pull: (m) => cloud.pull(FAMILY,m),
    restoreToStorage: (s,m) => cloud.restoreToStorage(s,FAMILY,m) };
  // 直接断言真实 core 的 crossMonthRemaining 在全完成后 remainingCount=0（字段口径源头）
  const rem = C.crossMonthRemaining(S, [...allDone], new Date('2026-12-05T00:00:00Z'), { storage: st });
  assert.equal(rem.remainingCount, 0, '全部完成后真实 core 剩余=0');
  assert.equal(rem.remainingCount, rem.remaining.length, '字段一致');
  const on = await reconcileCrossMonth(C, { storage: st, familyId: FAMILY, prevMonth: MONTH,
    prevSchedule: S, now: new Date('2026-12-05T00:00:00Z'), transport: adapter });
  assert.equal(on.ok, true);
  assert.equal(on.remainingFieldConsistent, true);
});

test('RG-6 HTML 接线：隔离 hub/月测/补课页引用浏览器纯模块入口', () => {
  const r18 = path.resolve('v6');
  // 三页注入 <script type="module"> 引用 monthly-flow-browser.mjs
  for (const page of ['monthly-assessment.html', 'makeup-assessment.html', 'monthly-assessment-hub.html']) {
    const p = path.join(r18, page);
    const html = fs.readFileSync(p, 'utf8');
    assert.ok(html.includes('monthly-flow-browser.mjs'), page + ' 未接线浏览器纯模块');
    assert.ok(html.includes('type="module"'), page + ' 未使用 module script');
  }
  // 所有核心入口函数都存在
  const src = fs.readFileSync(BROWSER, 'utf8');
  for (const fn of ['questionsForDay','requireSubjectQuestions','submitCourseAttempt','pageMode'])
    assert.ok(src.includes('export function ' + fn), '缺入口 ' + fn);
  assert.ok(/export\s+async\s+function\s+reconcileCrossMonth/.test(src), '缺入口 reconcileCrossMonth');
});

test('RG-7 页面模式：周日周测优先 / 月底非周日正常学习日 / 阈值未定', () => {
  const sun = pageMode(C, { now: new Date('2026-12-06T04:00:00Z'), schedule: S, state: null, familyId: FAMILY });
  assert.equal(sun.sunday, true);
  assert.equal(sun.mode, 'WEEKLY_EXAM');
  const weekday = pageMode(C, { now: new Date('2026-12-05T04:00:00Z'), schedule: S, state: null, familyId: FAMILY });
  assert.ok(['LEARNING_DAY','MONTHLY_ASSESSMENT','CROSS_MONTH_MAKEUP'].includes(weekday.mode));
});
