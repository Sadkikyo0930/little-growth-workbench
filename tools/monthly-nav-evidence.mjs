#!/usr/bin/env node
/**
 * AGO-WB-REAL-002 / REVIEW-J / P0-2 — V6 月测【真实浏览器键鼠导航 + 直接 URL】证据
 * 响应 SUPERVISOR REVIEW-J 7503080900 第 2 项：
 *   「真实浏览器验证初始化前/失败/成功的鼠标、键盘、直接 URL 导航；
 *     a.disabled 非原生禁用，pointerEvents 不能防键盘；按 mode/lock/enterNextMonthAllowed 逐链接授权」。
 * 本机既有 Playwright + Chromium-1148（未安装软件）。仅 127.0.0.1 回环 + 隔离 localStorage；
 * 不写生产 DB/存档/金币/权威 ledger；不合并 main、不部署、不扩权付费；80%/覆盖/阈值不改。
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
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8' };

function staticServer() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname === '/favicon.ico' || u.pathname.startsWith('/course-attempt.js')) { res.writeHead(204); return res.end(); }
      const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'monthly-assessment-hub.html';
      const full = path.resolve(V6, rel);
      if (!full.startsWith(V6 + path.sep)) { res.writeHead(403); return res.end('FORBIDDEN'); }
      fs.readFile(full, (err, buf) => {
        if (err) { res.writeHead(404); return res.end('NOT_FOUND'); }
        res.writeHead(200, { 'content-type': MIME[path.extname(full)] || 'application/octet-stream' });
        res.end(buf);
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}
function fixtureGateway() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      let raw = '';
      req.on('data', d => { raw += d; });
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*',
          'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST,OPTIONS' });
        const u = new URL(req.url, 'http://127.0.0.1');
        let body = {}; try { body = JSON.parse(raw || '{}'); } catch {}
        const fid = body.family_id || 'iso-family-reviewj-nav', m = body.month || '2026-11';
        if (u.pathname === '/v1/monthly/sync/push') return res.end(JSON.stringify({ api: 'v6_monthly_sync_push', family_id: fid, month: m }));
        if (u.pathname === '/v1/monthly/sync/pull') return res.end(JSON.stringify({ api: 'v6_monthly_sync_pull', family_id: fid, month: m, records: [] }));
        res.end(JSON.stringify({ api: 'error', reason: 'UNKNOWN_PATH' }));
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

const result = { tool: 'playwright + chromium-1148 (本机既有)', startedAt: new Date().toISOString(), checks: [], errors: [] };
const check = (name, pass, detail) => result.checks.push({ name, pass: !!pass, detail });
const FAMILY = 'iso-family-reviewj-nav';

async function run() {
  const web = await staticServer();
  const gw = await fixtureGateway();
  let browser;
  try {
    browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-gpu-sandbox'] });
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    page.on('pageerror', e => result.errors.push(String(e && e.message || e)));
    const hubUrl = `http://127.0.0.1:${web.port}/monthly-assessment-hub.html`;
    const base = `http://127.0.0.1:${gw.port}`;

    // N1：有家庭 + 网关，LEARNING_DAY（上月未完）→ 月测链接键盘 Enter 不导航
    await page.addInitScript(({ family, base }) => {
      localStorage.setItem('v6-family-id', family);
      globalThis.__V6_TEST_BASE_URL__ = base;
      globalThis.__V6_ALLOWED_TEST_BASES__ = [base];
    }, { family: FAMILY, base });
    await page.goto(hubUrl, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => !!window.__V6_NAV_GUARD__, { timeout: 15000 });
    const urlBefore = page.url();
    const navAllowed = await page.evaluate(() => { const a = document.querySelector('a[data-v6-nav="monthly"]'); return a && a.getAttribute('data-v6-nav-allowed'); });
    await page.evaluate(() => { const a = document.querySelector('a[data-v6-nav="monthly"]'); if (a) a.focus(); });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    check('N1-LEARNING-DAY-MONTHLY-KEYBOARD-BLOCKED',
      navAllowed === '0' && page.url() === urlBefore,
      `navAllowed=${navAllowed} urlChanged=${page.url() !== urlBefore}`);

    // N2：鼠标点击同样被拦截（a.disabled 非原生也拦得住）
    const blockedBefore = await page.evaluate(() => { const a = document.querySelector('a[data-v6-nav="monthly"]'); return a && a.getAttribute('data-v6-nav-blocked'); });
    await page.evaluate(() => { const a = document.querySelector('a[data-v6-nav="monthly"]'); if (a) a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
    await page.waitForTimeout(200);
    const blockedAfter = await page.evaluate(() => { const a = document.querySelector('a[data-v6-nav="monthly"]'); return a && a.getAttribute('data-v6-nav-blocked'); });
    check('N2-MONTHLY-CLICK-BLOCKED', page.url() === urlBefore && blockedAfter !== null,
      `urlChanged=${page.url() !== urlBefore} blockedBefore=${blockedBefore} blockedAfter=${blockedAfter}`);

    // N3：补课链接（业务允许）键盘 Enter 可导航
    const makeupInfo = await page.evaluate(() => { const a = document.querySelector('a[data-v6-nav="makeup"]'); return a ? { allowed: a.getAttribute('data-v6-nav-allowed'), href: a.getAttribute('href') } : null; });
    const makeupAllowed = makeupInfo && makeupInfo.allowed, makeupHref = makeupInfo && makeupInfo.href;
    await page.evaluate(() => { const a = document.querySelector('a[data-v6-nav="makeup"]'); if (a) a.focus(); });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
    check('N3-MAKEUP-KEYBOARD-NAVIGATES',
      makeupAllowed === '1' && decodeURIComponent(page.url()).includes('makeup-assessment.html'),
      `navAllowed=${makeupAllowed} href=${makeupHref} url=${page.url()}`);

    // N4：直接 URL 导航到月测页——有家庭但 LEARNING_DAY，页面自身闸门应 fail-closed/锁定
    await page.goto(`http://127.0.0.1:${web.port}/monthly-assessment.html?subject=sc`, { waitUntil: 'load', timeout: 30000 });
    await page.waitForTimeout(600);
    const direct = await page.evaluate(() => ({
      ready: window.__V6_INIT_READY__,
      submit: typeof window.__V6_GUARDED_SUBMIT__,
      body: document.body.textContent.slice(0, 200),
    }));
    // REVIEW-J: 直接 URL 到月测页，课程未全部完成 → 页面自身闸门显示「月测尚未解锁」并拒绝，
    // 交卷入口即使挂载也不得越过业务锁；这是 fail-closed 正确行为，不是缺陷。
    check('N4-DIRECT-URL-LOCKED-FAIL-CLOSED', /尚未解锁|尚未全部完成|continue|继续学习/.test(direct.body),
      JSON.stringify(direct));

    // N5：init 失败（无家庭）→ 所有链接 fail-closed（键盘也不放行）
    await page.addInitScript(() => { try { localStorage.removeItem('v6-family-id'); } catch {} });
    await page.goto(hubUrl, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => !!window.__V6_NAV_GUARD__, { timeout: 15000 });
    const urlBeforeFail = page.url();
    const failState = await page.evaluate(() => ({
      makeupCount: document.querySelectorAll('a[data-v6-nav="makeup"]').length,
      navStates: Array.from(document.querySelectorAll('a[data-v6-nav]')).map(a => a.getAttribute('data-v6-nav-allowed')),
      summary: document.getElementById('makeupSummary').textContent,
    }));
    // 无家庭：classic IIFE 直接 return，不渲染补课链接；渲染闸门锁定、所有存在的 nav 链接 fail-closed。
    const firstNav = await page.evaluate(() => { const a = document.querySelector('a[data-v6-nav]'); if (a) a.focus(); return !!a; });
    if (firstNav) await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    check('N5-NO-FAMILY-ALL-KEYBOARD-BLOCKED',
      failState.makeupCount === 0 && failState.navStates.every(s => s === '0') && page.url() === urlBeforeFail,
      JSON.stringify({ ...failState, urlChanged: page.url() !== urlBeforeFail }));

    check('NO-PAGE-ERRORS', result.errors.length === 0, JSON.stringify(result.errors));
    await ctx.close();
  } finally {
    if (browser) await browser.close();
    gw.srv.close(); web.srv.close();
  }
  const pass = result.checks.filter(c => c.pass).length;
  result.summary = { total: result.checks.length, pass, fail: result.checks.length - pass,
    allPass: pass === result.checks.length };
  fs.writeFileSync(path.join(EVID, 'REVIEWJ-P0-2-nav-keyboard-evidence.json'), JSON.stringify(result, null, 2));
  console.log('NAV_EVIDENCE_SUMMARY=' + JSON.stringify(result.summary));
  for (const c of result.checks) console.log((c.pass ? 'PASS ' : 'FAIL ') + c.name + ' :: ' + String(c.detail).slice(0, 180));
  if (!result.summary.allPass) process.exitCode = 1;
}
run().catch(e => { console.error('FATAL', e && e.stack || e); process.exitCode = 2; });
