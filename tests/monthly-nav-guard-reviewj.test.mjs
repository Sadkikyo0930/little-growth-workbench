/**
 * AGO-WB-REAL-002 / REVIEW-J P0-2 逐链接键鼠导航闸门专项（候选，未合并 main）
 * 响应 SUPERVISOR REVIEW-J 7503080900 第 2 项。
 * K1 默认判定按 mode/lock/enterNextMonthAllowed 逐链接授权（release≠业务解锁）
 * K2 <a disabled> 非原生：捕获期 click 拦截（鼠标不可绕过）
 * K3 键盘 Enter/Space 捕获期拦截（pointer-events:none 挡不住键盘）
 * K4 init 失败/ NO_FAMILY → fail-closed 全部拒绝
 * K5 跨月全部完成才开放 next-month；未完拒绝
 * 80%/覆盖/阈值不改。零 node 内置依赖以外仅 node:test。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installNavGuard, defaultNavDecision } from '../v6/monthly-nav-guard.mjs';

// 最小 DOM 桩：支持捕获期监听派发、preventDefault/stopImmediatePropagation 计数。
function fakeDoc(specs) {
  const listeners = { click: [], keydown: [] };
  const links = specs.map(s => ({
    attrs: { 'data-v6-nav': s.nav, href: s.href || ('#' + s.nav) },
    textContent: s.text || s.nav,
    parentElement: null,
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    removeAttribute(k) { delete this.attrs[k]; },
  }));
  const doc = {
    addEventListener(t, fn) { (listeners[t] ||= []).push(fn); },
    removeEventListener(t, fn) { listeners[t] = (listeners[t] || []).filter(f => f !== fn); },
    querySelectorAll() { return links; },
    dispatch(type, target, key) {
      let prevented = false, stopped = false;
      const ev = { target, key,
        preventDefault() { prevented = true; },
        stopImmediatePropagation() { stopped = true; } };
      for (const fn of listeners[type] || []) fn(ev);
      return { prevented, stopped };
    },
  };
  return { doc, links, listeners };
}
const INIT_OK = { ok: true, mode: { mode: 'MONTHLY_ASSESSMENT', lock: { monthlyUnlocked: true } }, enterNextMonthAllowed: true };

test('K1 逐链接授权：release 成功也不等于全部放行', () => {
  const { doc, links } = fakeDoc([
    { nav: 'makeup' }, { nav: 'monthly' }, { nav: 'weekly' },
    { nav: 'next-month' }, { nav: 'unknown-x' },
  ]);
  const g = installNavGuard({ doc });
  const state = g.authorize({ ok: true, mode: { mode: 'LEARNING_DAY', lock: {} }, enterNextMonthAllowed: false });
  assert.equal(state['makeup:#makeup'], true, '补课开放');
  assert.equal(state['monthly:#monthly'], false, '学习日月测链接不放行');
  assert.equal(state['weekly:#weekly'], false);
  assert.equal(state['next-month:#next-month'], false, '跨月未完不放行');
  assert.equal(state['unknown-x:#unknown-x'], false, '未知标记 fail-closed');
  assert.equal(links[1].getAttribute('aria-disabled'), 'true');
  g.dispose();
});

test('K2 鼠标 click 被捕获期拦截（a.disabled 非原生也拦得住）', () => {
  const { doc, links } = fakeDoc([{ nav: 'monthly' }]);
  const g = installNavGuard({ doc });
  g.authorize({ ok: true, mode: { mode: 'LEARNING_DAY', lock: {} }, enterNextMonthAllowed: false });
  const r = doc.dispatch('click', links[0]);
  assert.equal(r.prevented, true, 'click 被 preventDefault');
  assert.equal(r.stopped, true);
  assert.equal(links[0].getAttribute('data-v6-nav-blocked'), 'click');
  g.dispose();
});

test('K3 键盘 Enter/Space 被拦截（pointer-events:none 挡不住键盘）', () => {
  const { doc, links } = fakeDoc([{ nav: 'next-month' }]);
  const g = installNavGuard({ doc });
  g.authorize({ ok: true, mode: { mode: 'MONTHLY_ASSESSMENT', lock: { monthlyUnlocked: true } }, enterNextMonthAllowed: false });
  for (const key of ['Enter', ' ']) {
    const r = doc.dispatch('keydown', links[0], key);
    assert.equal(r.prevented, true, key + ' 被拦截');
    assert.equal(r.stopped, true);
  }
  // 非激活键不拦
  const other = doc.dispatch('keydown', links[0], 'ArrowDown');
  assert.equal(other.prevented, false);
  g.dispose();
});

test('K4 init 失败全部 fail-closed；成功授权链接不拦', () => {
  const { doc, links } = fakeDoc([{ nav: 'makeup' }, { nav: 'monthly' }]);
  const g = installNavGuard({ doc });
  g.authorize({ ok: false, reason: 'NO_FAMILY' });
  assert.equal(doc.dispatch('click', links[0]).prevented, true);
  assert.equal(doc.dispatch('keydown', links[1], 'Enter').prevented, true);
  g.authorize(INIT_OK);
  const m = doc.dispatch('click', links[0]);
  assert.equal(m.prevented, false, '成功后 makeup 鼠标放行');
  assert.equal(links[0].getAttribute('aria-disabled'), 'false');
  g.dispose();
});

test('K5 跨月全部完成才开放 next-month', () => {
  const { doc, links } = fakeDoc([{ nav: 'next-month' }, { nav: 'monthly' }]);
  const g = installNavGuard({ doc });
  const incomplete = { ok: true, mode: { mode: 'CROSS_MONTH_MAKEUP', lock: { crossMonthMakeupOpen: true } }, enterNextMonthAllowed: false };
  g.authorize(incomplete);
  assert.equal(g.permits(links[0]), false, '未全完成不开放');
  assert.equal(doc.dispatch('keydown', links[0], 'Enter').prevented, true);
  const complete = { ok: true, mode: { mode: 'MONTHLY_ASSESSMENT', lock: { monthlyUnlocked: true } }, enterNextMonthAllowed: true };
  g.authorize(complete);
  assert.equal(g.permits(links[0]), true, '全部完成后开放');
  assert.equal(doc.dispatch('keydown', links[0], 'Enter').prevented, false);
  assert.equal(g.permits(links[1]), true);
  g.dispose();
});

test('K6 默认判定契约直接可测', () => {
  const link = { getAttribute: k => (k === 'data-v6-nav' ? 'monthly' : null) };
  assert.equal(defaultNavDecision(link, { init: INIT_OK }), true);
  assert.equal(defaultNavDecision(link, { init: { ok: true, mode: { mode: 'LEARNING_DAY', lock: {} } } }), false);
  assert.equal(defaultNavDecision(link, { init: { ok: false } }), false);
});
