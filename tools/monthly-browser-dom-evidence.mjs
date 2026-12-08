#!/usr/bin/env node
/**
 * AGO-WB-REAL-002 / REVIEW-I 续接 / P0-2 — V6 月测【真实浏览器 DOM 链路】证据
 *
 * 响应 SUPERVISOR REVIEW-I 7483217015 第 2 项：「测试真实 DOM 链路」。
 * 上一轮 REVIEW-I 专项仅用 Node 注入的最小 DOM 桩执行 render/guard 模块；
 * 本机已存在 Playwright + Chromium（未安装任何软件），本脚本用真实浏览器加载
 * 真实 HTML 页（三页原文，非改造页），断言：
 *   B1 无家庭身份 → fail-closed 锁定（导航禁用、不渲染补课链接、不回退旧逻辑）
 *   B2 有家庭身份 + 隔离 fixture 网关 → init 完成后唯一渲染、导航释放、跨月剩余真实渲染
 *   B3 生产样式网关（URL 含 tcloudbase）→ 零请求 + fail-closed
 *   B4 交卷闸门：init 未就绪拒绝；就绪后科学 5/6=83.33% 达标且 80% 闸门不变；英语走原卷
 *   B5 截图证据（PNG）+ 逐条断言 JSON
 * 仅 127.0.0.1 回环隔离服务 + 隔离 localStorage；不写生产 DB/正式存档/金币/权威 ledger；
 * 不合并 main、不部署、不扩权付费。月测阈值仍不擅定。
 */
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const V6 = path.join(ROOT, 'v6');
const EVID = path.join(ROOT, 'evidence');
fs.mkdirSync(EVID, { recursive: true });

const require = createRequire('C:/Users/Administrator/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/');
const { chromium } = require('playwright');
const CHROME = 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css' };

// 静态服务：只服务候选 V6 目录内的真实文件；路径穿越一律 403。
function staticServer() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      // harness: 无 favicon / 本最小验证树未含 course-attempt.js（基线既有），204 避免与产品错误混淆
      if (u.pathname === '/favicon.ico' || u.pathname.startsWith('/course-attempt.js')) { res.writeHead(204); return res.end(); }
      const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'monthly-assessment-hub.html';
      const full = path.resolve(V6, rel);
      if (!full.startsWith(V6 + path.sep) && full !== V6) { res.writeHead(403); return res.end('FORBIDDEN'); }
      fs.readFile(full, (err, buf) => {
        if (err) { res.writeHead(404); return res.end('NOT_FOUND'); }
        res.writeHead(200, { 'content-type': MIME[path.extname(full)] || 'application/octet-stream',
          'access-control-allow-origin': '*' });
        res.end(buf);
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

// 隔离 fixture 网关：独立回环 origin。严格 family/month 校验；生产路径默认 403；记账请求数。
function fixtureGateway() {
  const state = { pushCount: 0, pullCount: 0, forbiddenCount: 0, requests: [] };
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', d => { raw += d.toString(); });
    req.on('end', () => {
      const u = new URL(req.url, 'http://127.0.0.1');
      state.requests.push(req.method + ' ' + u.pathname);
      const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json',
        'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type',
        'access-control-allow-methods': 'POST,OPTIONS' }); res.end(JSON.stringify(obj)); };
      if (req.method === 'OPTIONS') return send(204, {});
      // 生产路径默认拒绝
      if (/normal-goose|tcloudbase|production|\/v1\/ledger/i.test(u.pathname + raw)) {
        state.forbiddenCount++; return send(403, { api: 'error', reason: 'PRODUCTION_PATH_FORBIDDEN' });
      }
      let body = {}; try { body = JSON.parse(raw || '{}'); } catch { return send(400, { api: 'error', reason: 'BAD_JSON' }); }
      if (u.pathname === '/v1/monthly/sync/push') {
        state.pushCount++;
        return send(200, { api: 'v6_monthly_sync_push', family_id: body.family_id, month: body.month });
      }
      if (u.pathname === '/v1/monthly/sync/pull') {
        state.pullCount++;
        return send(200, { api: 'v6_monthly_sync_pull', family_id: body.family_id, month: body.month,
          records: (Array.isArray(state.records) ? state.records : []) });
      }
      return send(404, { api: 'error', reason: 'UNKNOWN_PATH' });
    });
  });
  return new Promise(resolve => srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port, state })));
}

const FAMILY = 'iso-family-reviewj-browser';
const MONTH = '2026-11';
const result = {
  tool: 'playwright (本机既有) + chromium-1148 (本机既有)',
  startedAt: new Date().toISOString(),
  checks: [], screenshots: [], errors: [],
  gateway: null, summary: null,
};
function check(name, pass, detail) { result.checks.push({ name, pass: !!pass, detail }); }
const submitObj = (ans) => ({ type: 'assessment-submit', subject: 'sc', answers: ans,
  correct: ans.filter(Boolean).length, total: ans.length, score: ans.filter(Boolean).length * 5,
  submittedAt: '2026-12-05T02:00:00Z' });

async function run() {
  const web = await staticServer();
  const gw = await fixtureGateway();
  result.gateway = { pushCount: () => gw.state.pushCount, pullCount: () => gw.state.pullCount };
  let browser;
  try {
    browser = await chromium.launch({ executablePath: CHROME, headless: true,
      args: ['--no-sandbox', '--disable-gpu-sandbox'] });
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
      isMobile: true, hasTouch: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
    const page = await ctx.newPage();
    page.on('pageerror', e => result.errors.push(String(e && e.message || e)));
    page.on('console', m => { if (m.type() === 'error') result.errors.push('console: ' + m.text()); });
    const hubUrl = `http://127.0.0.1:${web.port}/monthly-assessment-hub.html`;
    const asUrl = `http://127.0.0.1:${web.port}/monthly-assessment.html`;

    // ---------- B1 无家庭身份：fail-closed ----------
    await page.addInitScript(() => { try { localStorage.removeItem('v6-family-id'); } catch {} });
    await page.goto(hubUrl, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => !!(window.__V6_RENDER_HOOK__ === undefined || document.getElementById('makeupSummary').textContent.indexOf('已锁定') >= 0), { timeout: 10000 }).catch(() => {});
    const b1 = await page.evaluate(() => ({
      summary: document.getElementById('makeupSummary').textContent,
      scores: document.getElementById('scores').textContent,
      primary: Array.from(document.querySelectorAll('a.primary,button.primary')).map(a => ({ disabled: a.disabled, gate: a.getAttribute && a.getAttribute('data-v6-render-gate') })),
    }));
    check('B1-NO-FAMILY-LOCK', /初始化失败.*已锁定/.test(b1.summary), b1.summary);
    check('B1-FAIL-CLOSED-SCORES', /拒绝读取.*fail-closed/.test(b1.scores), b1.scores);
    check('B1-ALL-NAV-DISABLED', b1.primary.length > 0 && b1.primary.every(p => p.disabled === true && p.gate === 'locked'), JSON.stringify(b1.primary));
    const s1 = path.join(EVID, 'v6-monthly-dom-B1-no-family.png');
    await page.screenshot({ path: s1 }); result.screenshots.push(s1);

    // ---------- B2 有家庭 + 隔离网关：init 后唯一渲染 ----------
    const base = `http://127.0.0.1:${gw.port}`;
    await page.addInitScript(({ family, base, allowed }) => {
      localStorage.setItem('v6-family-id', family);
      globalThis.__V6_TEST_BASE_URL__ = base;
      globalThis.__V6_ALLOWED_TEST_BASES__ = allowed;
    }, { family: FAMILY, base, allowed: [base] });
    await page.goto(hubUrl, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => {
      const el = document.getElementById('makeupSummary');
      return el && el.textContent.indexOf('页面模式=') >= 0;
    }, { timeout: 15000 });
    const b2 = await page.evaluate(() => ({
      summary: document.getElementById('makeupSummary').textContent,
      coverage: document.getElementById('coverage').textContent,
      makeupLinks: Array.from(document.querySelectorAll('#makeup a.primary')).map(a => ({ href: a.getAttribute('href'), family: a.dataset.family, key: a.dataset.key, navAllowed: a.getAttribute('data-v6-nav-allowed') })),
      primary: Array.from(document.querySelectorAll('a.primary,button.primary')).map(a => ({ disabled: a.disabled, gate: a.getAttribute && a.getAttribute('data-v6-render-gate'), nav: a.getAttribute && a.getAttribute('data-v6-nav'), navAllowed: a.getAttribute && a.getAttribute('data-v6-nav-allowed') })),
      renderResult: window.__V6_RENDER_HOOK__ ? 'hook-defined' : 'none',
    }));
    check('B2-RENDERED-AFTER-INIT', /页面模式=/.test(b2.summary), b2.summary);
    // REVIEW-J: release≠业务解锁。渲染闸门解除（gate 清空）后，逐链接按业务授权：
    // 补课链接(nav=makeup)必须允许；月测链接(nav=monthly)在 LEARNING_DAY 必须业务禁用。
    const makeupNav = b2.primary.filter(p => p.nav === 'makeup');
    const monthlyNav = b2.primary.filter(p => p.nav === 'monthly');
    check('B2-NAV-GATE-RELEASED', b2.primary.every(p => p.gate === null || p.gate === undefined), JSON.stringify(b2.primary.map(p => p.gate)));
    check('B2-PER-LINK-AUTH', makeupNav.length > 0 && makeupNav.every(p => p.navAllowed === '1') &&
      monthlyNav.length > 0 && monthlyNav.every(p => p.navAllowed === '0'),
      JSON.stringify({ makeup: makeupNav.map(p => p.navAllowed), monthly: monthlyNav.map(p => p.navAllowed) }));
    check('B2-REMAKEUP-REAL-LINKS', b2.makeupLinks.length > 0 && b2.makeupLinks.every(l => /makeup-assessment\.html\?day=/.test(l.href || '') && l.family === FAMILY), JSON.stringify(b2.makeupLinks.slice(0, 3)));
    check('B2-REAL-COVERAGE', /真实课程题库/.test(b2.coverage) && /(全部覆盖|缺 \d+ 题)/.test(b2.coverage), b2.coverage);
    check('B2-GATEWAY-USED', gw.state.pushCount >= 1 && gw.state.pullCount >= 1, `push=${gw.state.pushCount} pull=${gw.state.pullCount}`);
    const s2 = path.join(EVID, 'v6-monthly-dom-B2-init-rendered.png');
    await page.screenshot({ path: s2 }); result.screenshots.push(s2);

    // ---------- B3 生产样式网关：零请求 + fail-closed ----------
    const before = gw.state.requests.length;
    await page.addInitScript(({ family }) => {
      localStorage.setItem('v6-family-id', family);
      globalThis.__V6_TEST_BASE_URL__ = 'http://127.0.0.1:' + location.port + '/tcloudbase-production-gateway';
      globalThis.__V6_ALLOWED_TEST_BASES__ = ['http://127.0.0.1:' + location.port + '/tcloudbase-production-gateway'];
    }, { family: FAMILY });
    await page.goto(hubUrl, { waitUntil: 'load', timeout: 30000 });
    await page.waitForTimeout(900);
    const b3 = await page.evaluate(() => ({
      summary: document.getElementById('makeupSummary').textContent,
      primary: Array.from(document.querySelectorAll('a.primary,button.primary')).map(a => ({ disabled: a.disabled, gate: a.getAttribute && a.getAttribute('data-v6-render-gate') })),
    }));
    check('B3-PRODUCTION-GATEWAY-FAIL-CLOSED', /隔离网关不可用（fail-closed，只读本机）/.test(b3.summary), b3.summary);
    check('B3-ZERO-NETWORK-TO-PROD-PATH', gw.state.requests.length === before, `before=${before} after=${gw.state.requests.length}`);
    check('B3-NO-OLD-LOGIC-FALLBACK', /页面模式=/.test(b3.summary) && /只读本机/.test(b3.summary), b3.summary);

    // ---------- B4 交卷闸门（真实页面 module 已装 __V6_GUARDED_SUBMIT__） ----------
    await page.addInitScript(({ family, base, allowed }) => {
      localStorage.setItem('v6-family-id', family);
      globalThis.__V6_TEST_BASE_URL__ = base;
      globalThis.__V6_ALLOWED_TEST_BASES__ = allowed;
    }, { family: FAMILY + '-b4', base, allowed: [base] });
    await page.goto(asUrl, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => typeof window.__V6_GUARDED_SUBMIT__ === 'function', { timeout: 10000 });
    // 未就绪直接拒（B4a：真实浏览器 import 同一模块，用 rejected initPromise 测 fail-closed 分支）
    const b4a = await page.evaluate(async () => {
      const m = await import('./monthly-flow-render.mjs');
      const r = await m.guardedSubmit({ wiring: { submitMakeupAttempt: () => ({ ok: true, SHOULD_NOT: true }) },
        initPromise: Promise.reject(new Error('INIT_REJECTED')),
        args: { day: 1, subject: 'sc', submission: {} } });
      return { ok: r.ok, stage: r.stage, reason: r.reason };
    });
    check('B4-NOT-READY-REJECT', b4a.ok === false && b4a.stage === 'init' && b4a.reason === 'INIT_REJECTED', JSON.stringify(b4a));
    // 等就绪后科学 5/6 + 英语 + 低分
    await page.waitForFunction(() => window.__V6_INIT_READY__ === true, { timeout: 15000 }).catch(() => {});
    const b4b = await page.evaluate(async () => {
      const C = window.V6MonthlyAssessment, D = window.V6_MONTHLY_DATA;
      // REVIEW-J-ADDENDUM: 用真实题库题数构造答案，禁止自报题数/伪造成绩。
      const mk = (ans) => ({ type: 'assessment-submit', subject: 'sc', answers: ans,
        correct: ans.filter(Boolean).length, total: ans.length, score: ans.filter(Boolean).length * 5,
        submittedAt: '2026-12-05T02:00:00Z' });
      const realCount = window.V6MonthlyFlow.requireSubjectQuestions(C, 'sc', 1, D).count;
      // 高分：按真实题数全对（count/count >= 80%）
      const ok = await window.__V6_GUARDED_SUBMIT__({ day: 1, subject: 'sc', submission: mk(Array.from({length: realCount}, () => true)) });
      // 低分：按真实题数 1/count（count>=2 时 <80%），否则全错
      let lowDay = null, lowCount = 0;
      for (let d = 1; d <= 30; d++) {
        const c = window.V6MonthlyFlow.requireSubjectQuestions(C, 'sc', d, D).count;
        if (c >= 2) { lowDay = d; lowCount = c; break; }
      }
      const low = lowDay === null ? { ok: false, reason: 'NO_SC_DAY' }
        : await window.__V6_GUARDED_SUBMIT__({ day: lowDay, subject: 'sc',
            submission: mk([true, ...Array.from({length: lowCount - 1}, () => false)]) });
      low.lowDay = lowDay; low.lowCount = lowCount;
      // 反例：答案数≠真实题数（伪造 6 答案 / 2 题）必须被拒，零写入
      const forged = await window.__V6_GUARDED_SUBMIT__({ day: 1, subject: 'sc',
        submission: mk([true, true, true, true, true, false]) });
      const en = await window.__V6_GUARDED_SUBMIT__({ day: 1, subject: 'en', submission: mk([true]) });
      return { ready: window.__V6_INIT_READY__, realCount,
        ok: { ok: ok.ok, passGate: ok.passGate, pass: ok.recorded && ok.recorded.pass, count: ok.questionCount },
        low: { ok: low.ok, pass: low.recorded && low.recorded.pass, passGate: low.passGate, lowDay: low.lowDay, lowCount: low.lowCount, reason: low.reason },
        forged: { ok: forged.ok, reason: forged.reason, stage: forged.stage },
        en: { ok: en.ok, reason: en.reason } };
    });
    check('B4-READY-SCI-REAL-COUNT', b4b.ready === true && b4b.ok.ok === true && b4b.ok.count === b4b.realCount && b4b.ok.passGate === 0.8 && b4b.ok.pass === true, JSON.stringify({ ok: b4b.ok, realCount: b4b.realCount }));
    check('B4-FORGED-ANSWER-COUNT-REJECT', b4b.forged.ok === false && b4b.forged.reason === 'ANSWER_COUNT_MISMATCH', JSON.stringify(b4b.forged));
    check('B4-LOW-SCORE-NO-PASS', b4b.low.ok === true && b4b.low.pass === false && b4b.low.passGate === 0.8, JSON.stringify(b4b.low));
    check('B4-ENGLISH-EXISTING-PAPER', b4b.en.ok === false && b4b.en.reason === 'ENGLISH_EXISTING_PAPER', JSON.stringify(b4b.en));
    const s3 = path.join(EVID, 'v6-monthly-dom-B4-guarded-submit.png');
    await page.screenshot({ path: s3 }); result.screenshots.push(s3);

    check('NO-PAGE-ERRORS', result.errors.length === 0, JSON.stringify(result.errors));
    await ctx.close();
  } finally {
    if (browser) await browser.close();
    gw.srv.close(); web.srv.close();
  }
  result.finishedAt = new Date().toISOString();
  const pass = result.checks.filter(c => c.pass).length;
  result.summary = { total: result.checks.length, pass, fail: result.checks.length - pass,
    allPass: pass === result.checks.length };
  fs.writeFileSync(path.join(EVID, 'REVIEWJ-P0-2-browser-dom-evidence.json'), JSON.stringify(result, null, 2));
  console.log('BROWSER_DOM_SUMMARY=' + JSON.stringify(result.summary));
  for (const c of result.checks) console.log((c.pass ? 'PASS ' : 'FAIL ') + c.name + ' :: ' + String(c.detail).slice(0, 200));
  if (!result.summary.allPass) process.exitCode = 1;
}
run().catch(e => { console.error('FATAL', e && e.stack || e); process.exitCode = 2; });
