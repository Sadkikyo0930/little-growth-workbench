/**
 * 老板手机试玩 · 浏览器侧种子（由 tools/v6-monthly-owner-entry.mjs 在 HTML 响应里内联注入，不是生产页面脚本）
 *
 * 目的：让老板在自己手机上直接进「四科月末测评」答题，不必先学完 11 月 30 天课程。
 *   · 预置的是**测试数据**：家庭身份 = 隔离家庭（v6-family-id），11 月排课全部标记完成；
 *   · 只写本 origin 的 localStorage（LAN 地址 origin ≠ 生产 origin），不写生产存档/金币/权威 ledger；
 *   · 已经存在的月测成绩**不覆盖**（老板答的分数保留），只补课程完成度；
 *   · `?reset=1` 可把试玩数据清回初始态（仅清本 origin 的两把键）。
 *
 * 时序要求：必须注入到 <head> 靠前位置 —— monthly-assessment.html 的云传输 base 在页面解析时就读取
 * `globalThis.__V6_TEST_BASE_URL__`，晚注入会让隔离网关失效（不是本文件的目的，但会被误读成缺陷）。
 *
 * 注入时由服务端替换两个占位：__SEED_FAMILY__ / __SEED_SCHEDULE_JSON__。
 */
(function () {
  'use strict';
  var FAMILY = '__SEED_FAMILY__';
  var SCHEDULE = __SEED_SCHEDULE_JSON__;
  var KEY = 'growth-workbench-v6-adaptive-2';
  var SUBJECTS = { '语文': 1, '数学': 1, '英语': 1, '科学': 1 };
  var q;
  try { q = new URLSearchParams(location.search); } catch (e) { q = null; }
  var reset = !!(q && q.get('reset') === '1');

  try {
    // 1) 隔离网关地址：同源（CSP connect-src 'self' 已允许），且不在生产域名黑名单里。
    window.__V6_TEST_BASE_URL__ = location.origin;
    window.__V6_ALLOWED_TEST_BASES__ = [location.origin];

    // 2) 家庭身份（隔离家庭；不是老板真实家庭）
    var curFam = null;
    try { curFam = localStorage.getItem('v6-family-id'); } catch (e) { curFam = null; }
    if (reset) {
      // 只清本 origin 的试玩键：课程状态 + 四科月测成绩 + 家庭作用域指针。
      try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
      var ids = ['cn', 'ma', 'en', 'sc'];
      for (var k = 0; k < ids.length; k++) {
        try { localStorage.removeItem('v6-' + ids[k] + '-monthly-exam-v1:2026-11:' + FAMILY); } catch (e) { /* ignore */ }
      }
      try { localStorage.removeItem('v6-family-scope:active'); } catch (e) { /* ignore */ }
    }
    if (reset || !curFam) {
      try { localStorage.setItem('v6-family-id', FAMILY); } catch (e) { /* ignore */ }
      // PLAN-A: 隔离夹具必须显式标注来源，页面只在隔离宿主下才认这个标记（正式站不认）。
      try { localStorage.setItem('v6-family-id-source', 'isolated-fixture'); } catch (e) { /* ignore */ }
      try { localStorage.setItem('v6-family-id-at', new Date().toISOString()); } catch (e) { /* ignore */ }
      curFam = FAMILY;
    }

    // 3) 课程完成度：按真实排课（服务端从 v6/november-subject-schedule.js 读出的同一份数据）逐日逐科补齐。
    var state = null;
    try { state = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { state = null; }
    if (!state || typeof state !== 'object') state = {};
    if (!state.v6Course || typeof state.v6Course !== 'object') state.v6Course = {};
    if (!state.v6Course.subjects || typeof state.v6Course.subjects !== 'object') state.v6Course.subjects = {};

    var seeded = 0;
    var days = (SCHEDULE && Array.isArray(SCHEDULE.days)) ? SCHEDULE.days : [];
    for (var i = 0; i < days.length; i++) {
      var d = days[i] || {};
      var dayNum = Number(d.day);
      if (!Number.isFinite(dayNum)) continue;
      var dd = String(dayNum).padStart(2, '0');
      var iso = '2026-11-' + dd;
      var cur = state.v6Course.subjects[iso];
      if (!cur || typeof cur !== 'object') cur = {};
      var subs = Array.isArray(d.subjects) ? d.subjects : [];
      for (var j = 0; j < subs.length; j++) {
        var cn = subs[j];
        if (!SUBJECTS[cn]) continue;                       // 只认四科，其他不种子
        var rec = cur[cn];
        var done = false;
        if (rec === true) done = true;
        else if (rec && typeof rec === 'object') {
          if (rec.passed === true) done = true;
          else if (typeof rec.completedAt === 'string' && Number.isFinite(Date.parse(rec.completedAt))) done = true;
          else if (Number(rec.total) > 0 && Number(rec.score) / Number(rec.total) >= 0.8) done = true;
        }
        if (done) continue;
        cur[cn] = {
          passed: true, score: 100, total: 100,
          completedAt: iso + 'T10:00:00.000Z',
          seeded: 'owner-try-20261210',
        };
        seeded++;
      }
      state.v6Course.subjects[iso] = cur;
    }
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }

    window.__OWNER_TRY_SEED__ = {
      api: 'owner-try-seed-v1', family: curFam, seededLessons: seeded,
      reset: reset, origin: location.origin, month: '2026-11',
      scheduleDays: days.length, baseUrl: window.__V6_TEST_BASE_URL__,
    };
  } catch (e) {
    window.__OWNER_TRY_SEED__ = { api: 'owner-try-seed-v1', error: String((e && e.message) || e) };
  }

  // 4) 页面顶部非浮动提示条（不覆盖内容、不遮插画；可收起）
  function banner() {
    try {
      if (!document.body || document.getElementById('ownerTryBar')) return;
      var bar = document.createElement('div');
      bar.id = 'ownerTryBar';
      bar.setAttribute('data-owner-try', 'banner');
      bar.style.cssText = 'position:relative;z-index:5;margin:0;padding:8px 12px;background:#fff7e6;'
        + 'border-bottom:1px solid #f0c987;color:#7a4b00;font:13px/1.5 -apple-system,BlinkMacSystemFont,'
        + '"PingFang SC","Microsoft YaHei",sans-serif;text-align:left';
      var s = window.__OWNER_TRY_SEED__ || {};
      var line = document.createElement('div');
      line.style.cssText = 'font-weight:800';
      line.textContent = '🧪 隔离试玩 · 测试数据（非生产）';
      var sub = document.createElement('div');
      sub.style.cssText = 'font-size:12px;color:#8a6a2a;margin-top:1px';
      sub.textContent = '11月课程已预置完成（' + (s.seededLessons || 0) + ' 课次）· 家庭 ' + (s.family || '-');
      var links = document.createElement('div');
      links.style.cssText = 'margin-top:6px;font-size:13px;display:flex;align-items:center;gap:10px';
      var a1 = document.createElement('a');
      a1.href = './monthly-assessment-hub.html';
      a1.textContent = '进四科月测 →';
      a1.style.cssText = 'background:#c47b00;color:#fff;font-weight:800;text-decoration:none;'
        + 'padding:8px 12px;border-radius:10px';
      var a2 = document.createElement('a');
      a2.href = location.pathname + '?reset=1';
      a2.textContent = '重置';
      a2.style.cssText = 'color:#a05a00;text-decoration:underline';
      var a3 = document.createElement('a');
      a3.href = '#';
      a3.textContent = '收起';
      a3.style.cssText = 'color:#8a6a2a;text-decoration:underline';
      a3.onclick = function (ev) { ev.preventDefault(); bar.remove(); };
      links.append(a1, a2, a3);
      bar.append(line, sub, links);
      document.body.insertBefore(bar, document.body.firstChild);
    } catch (e) { /* banner 失败不影响页面 */ }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', banner, {once: true});
  else banner();
})();
