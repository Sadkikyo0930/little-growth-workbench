// REVIEW-I / P0-2 — V6 月测「初始化后唯一渲染入口 + 交卷闸门」验收（候选，未合并 main）
// 响应 SUPERVISOR REVIEW-I 7483217015 第 2 项。真实 DOM 链路用最小 DOM 实现执行渲染模块；
// 并回读真实 HTML 原文断言接线存在（非仅模块单测）。80%/最佳覆盖/阈值未定全部不改。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadMonthlyCore, requireSubjectQuestions } from '../v6/monthly-flow-reviewf.mjs';
import { fullMonthQuestionCounts, initHub, submitMakeupAttempt, installWiring } from '../v6/monthly-flow-wiring.mjs';
import { renderHubAfterInit, guardedSubmit, installRenderGate } from '../v6/monthly-flow-render.mjs';

const { C, D, S } = loadMonthlyCore();
import fs0 from 'node:fs'; import vm from 'node:vm';
const covSrc = fs0.readFileSync(path.resolve('v6/real-course-coverage.js'), 'utf8');
const covCtx = { window: {} }; vm.createContext(covCtx); vm.runInContext(covSrc, covCtx);
const REAL_COVERAGE = covCtx.window.V6_REAL_COVERAGE;
const FAMILY = 'iso-family-reviewi';
const MONTH = '2026-11';
function mem() { const m = new Map(); return { getItem: k => m.has(String(k)) ? m.get(String(k)) : null,
  setItem: (k, v) => m.set(String(k), String(v)), removeItem: k => m.delete(String(k)), _map: m }; }
const submit = (ans) => ({ type: 'assessment-submit', subject: 'sc', answers: ans,
  correct: ans.filter(Boolean).length, total: ans.length, score: ans.filter(Boolean).length * 5,
  submittedAt: '2026-12-05T02:00:00Z' });
// REVIEW-J-ADDENDUM: 按真实题库题数构造答案（禁止自报题数/伪造成绩）。
const submitReal = (subject, day, correctCount, data = D) => {
  const count = requireSubjectQuestions(C, subject, day, data).count;
  assert.ok(count > 0, '真实题数非空');
  const ans = Array.from({ length: count }, (_, i) => i < correctCount);
  return { type: 'assessment-submit', subject, answers: ans, correct: ans.filter(Boolean).length,
    total: ans.length, score: ans.filter(Boolean).length * 5, submittedAt: '2026-12-05T02:00:00Z' };
};
const V6 = path.resolve('v6');

// 最小 DOM：支持 getElementById / querySelectorAll('a.primary,button.primary') / createElement / append / replaceChildren。
function makeDoc(ids) {
  const nodes = new Map();
  for (const id of ids) nodes.set(id, mkEl('div', id));
  const all = [];
  return {
    _nodes: nodes, _all: all,
    getElementById: id => nodes.get(id) || null,
    querySelectorAll: sel => {
      if (!/a\.primary|button\.primary/.test(sel)) return [];
      return all.filter(e => (e.className || '').includes('primary'));
    },
    createElement: tag => { const e = mkEl(tag); all.push(e); return e; },
  };
}
function mkEl(tag, id) {
  const children = [];
  return { tagName: tag, id: id || '', className: '', _text: '', disabled: false, style: {},
    attrs: {},
    set textContent(v) { this._text = String(v); }, get textContent() { return this._text; },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'class') this.className = String(v); },
    removeAttribute(k) { delete this.attrs[k]; },
    append(...cs) { for (const c of cs) { children.push(c); c.parentNode = this; } },
    replaceChildren(...cs) { children.length = 0; for (const c of cs) { children.push(c); c.parentNode = this; } },
    get children() { return children; },
  };
}

test('RI-1 安装渲染闸门：initHub 完成前所有 .primary 禁用，完成后唯一渲染并释放', async () => {
  const doc = makeDoc(['coverage', 'makeup', 'makeupSummary', 'scores']);
  const link = mkEl('a'); link.className = 'primary'; link.setAttribute('href', './monthly-assessment.html?subject=sc');
  doc._all.push(link);
  assert.equal(link.disabled, false);
  // initHub 未完成：用一个 pending Promise，渲染函数应 await 再动作
  let resolve;
  const pending = new Promise(r => { resolve = r; });
  const task = renderHubAfterInit({ doc, wiring: {}, initPromise: pending });
  // await 一个 microtask：闸门应已装上、link 被禁用（渲染尚未完成）
  await Promise.resolve(); await Promise.resolve();
  assert.equal(link.disabled, true, 'initHub 未完成时链接禁用（阻止导航）');
  assert.equal(link.getAttribute('data-v6-render-gate'), 'blocked');
  resolve({ ok: true, mode: { mode: 'LEARNING_DAY' }, coverage: { allCovered: true, missing: [] },
    reconcile: { ok: true, pushedCount: 1, restoredCount: 0, remainingCount: 0, remaining: [] },
    enterNextMonthAllowed: false });
  const r = await task;
  assert.equal(r.rendered, true, 'initHub 完成后唯一渲染');
  assert.equal(r.locked, false);
  assert.equal(link.disabled, false, '成功后释放导航');
  assert.match(doc.getElementById('makeupSummary').textContent, /页面模式=LEARNING_DAY/);
});

test('RI-2 initHub 失败：明确锁定（fail-closed），链接不释放，不回退旧逻辑', async () => {
  const doc = makeDoc(['coverage', 'makeup', 'makeupSummary', 'scores']);
  const link = mkEl('a'); link.className = 'primary'; link.setAttribute('href', './x'); doc._all.push(link);
  const r = await renderHubAfterInit({ doc, wiring: {}, initPromise: Promise.resolve({ ok: false, reason: 'TRANSPORT_UNAVAILABLE' }) });
  assert.equal(r.rendered, false);
  assert.equal(r.locked, true, '失败即锁定');
  assert.equal(r.reason, 'TRANSPORT_UNAVAILABLE');
  assert.equal(link.disabled, true, '锁定态链接保持禁用');
  assert.match(doc.getElementById('makeupSummary').textContent, /初始化失败.*已锁定/);
  assert.match(doc.getElementById('scores').textContent, /拒绝读取.*fail-closed/);
});

test('RI-3 交卷闸门：未就绪拒绝；就绪后补课科目走 submitMakeupAttempt，英语走原卷', async () => {
  const wiring = installWiring({ window: {}, C, D, S, storage: mem(), familyId: FAMILY, month: MONTH,
    doc: null, now: new Date(), transport: null, realCoverage: REAL_COVERAGE });
  // 未就绪
  const notReady = await guardedSubmit({ wiring, initPromise: Promise.resolve({ ok: false, reason: 'NO_FAMILY' }),
    args: { day: 1, subject: 'sc', submission: submitReal('sc', 1, 2) } });
  assert.equal(notReady.ok, false);
  assert.equal(notReady.stage, 'init');
  // 就绪 + 科学指定日真实题 + 80% 闸门
  const scCount = requireSubjectQuestions(C, 'sc', 1, D).count;
  const ok = await guardedSubmit({ wiring, initPromise: Promise.resolve({ ok: true }),
    args: { day: 1, subject: 'sc', submission: submitReal('sc', 1, scCount), schedule: S } });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ok.passGate, 0.8, '80% 闸门未改');
  assert.equal(ok.recorded.pass, true, '真实题数全对达标');
  // 英语：原卷路径，不复制题目
  const en = await guardedSubmit({ wiring, initPromise: Promise.resolve({ ok: true }),
    args: { day: 1, subject: 'en', submission: submit([true]) } });
  assert.equal(en.ok, false);
  assert.equal(en.reason, 'ENGLISH_EXISTING_PAPER');
});

test('RI-4 跨月未完成/完成 + 低分最佳覆盖：真实 core 结果，80% 与覆盖规则不变', async () => {
  const st = mem();
  const cloud = C.createCloudSim();
  const adapter = { available: true,
    push: (rows, fid, m) => cloud.push(rows, fid, m),
    pull: (m) => cloud.pull(FAMILY, m),
    restoreToStorage: (s, m) => cloud.restoreToStorage(s, FAMILY, m) };
  // 未完成时 remainingCount>0，不开放下月
  const partial = await initHub(C, { storage: st, familyId: FAMILY, prevMonth: MONTH, prevSchedule: S,
    now: new Date('2026-12-05T00:00:00Z'), transport: adapter, D, realCoverage: REAL_COVERAGE });
  assert.equal(partial.ok, true);
  assert.equal(partial.enterNextMonthAllowed, false, '有剩余不开放下月');
  // 低分/高分按真实题库题数：全对达标覆盖；仅 1 题正确（count>=2 时 <80%）不达标仅记录。
  // 找一个真实题数>=2 的数学日，否则 1/1=100% 无法构造低分反例。
  let maDay = null, maCount = 0;
  for (let d = 1; d <= 30; d++) {
    const c = requireSubjectQuestions(C, 'ma', d, D).count;
    if (c >= 2) { maDay = d; maCount = c; break; }
  }
  assert.ok(maDay !== null, '存在真实题数>=2 的数学日');
  const low = submitMakeupAttempt(C, { storage: st, familyId: FAMILY, month: MONTH, day: maDay,
    subject: 'ma', submission: submitReal('ma', maDay, 1), schedule: S, D });
  assert.equal(low.ok, true);
  assert.equal(low.recorded.pass, false, '1/' + maCount + ' < 80% 仅记录');
  const high = submitMakeupAttempt(C, { storage: st, familyId: FAMILY, month: MONTH, day: maDay,
    subject: 'ma', submission: submitReal('ma', maDay, maCount), schedule: S, D });
  assert.equal(high.ok, true);
  assert.equal(high.recorded.pass, true, maCount + '/' + maCount + ' >= 80% 达标覆盖');
  assert.equal(high.passGate, 0.8);
  // 逐日题源：科学/语文指定日非空，走真实课程题库
  const counts = fullMonthQuestionCounts(C, S, D, REAL_COVERAGE);
  assert.equal(counts.allCovered, true);
  assert.ok(counts.rows.filter(x => x.subject === 'sc').every(x => x.ok && x.count > 0));
});

test('RI-5 真实 HTML 原文断言：hub 唯一渲染入口 + assessment 交卷闸门接线存在', () => {
  const hub = fs.readFileSync(path.join(V6, 'monthly-assessment-hub.html'), 'utf8');
  const ass = fs.readFileSync(path.join(V6, 'monthly-assessment.html'), 'utf8');
  assert.match(hub, /renderHubAfterInit\(\{ doc: document, wiring, initPromise: wiring\.hubInit,/,
    'hub 调用唯一渲染入口并传入 initHub Promise');
  assert.match(hub, /import \{ renderHubAfterInit, installRenderGate \}/, 'hub 导入渲染闸门');
  assert.ok(!/makeupSummary'\]\.textContent='完成来源：'/.test(hub), 'hub 原 IIFE 不再抢先渲染锁态/补课链接');
  assert.match(ass, /window\.__V6_INIT_READY__!==true/, 'assessment 交卷前检查 init 就绪标志');
  assert.match(ass, /window\.__V6_GUARDED_SUBMIT__ = \(args\) => guardedSubmit/, 'assessment 接线 guardedSubmit');
  assert.match(ass, /wiring\.hubInit\.then\(r => \{ window\.__V6_INIT_READY__/, 'init 成功才置 ready，失败 fail-closed');
});
