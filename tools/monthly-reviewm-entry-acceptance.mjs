#!/usr/bin/env node
/**
 * AGO-WB-REAL-002 / SUPERVISOR REVIEW-M 7513762717 — V6 月测「统一入口 / 直接 URL 锁定 / 四科交卷后开下月」
 * 隔离可操作入口 + 真实浏览器证据。
 *
 *   --serve ：起 127.0.0.1 静态页 + 隔离夹具网关，打印人工可操作入口（Ctrl+C 退出）。
 *   无参数  ：Playwright 真实 Chromium 物理点击，产出 B1–B6 断言 + JSON + PNG。
 *
 * 覆盖（对应 REVIEW-M 三点）：
 *   B1 直接 URL 打开英语原卷、课程未完成 → 锁定（PENDING→LOCKED:COURSE_NOT_COMPLETE），开始按钮禁用，
 *      点开始不进入答题，且不写任何成绩键；
 *   B2 monthly-assessment.html?subject=en 在未解锁时不得跳转到英语卷（此前先 replace 后判锁）；
 *   B3 课程全部完成后同一直接 URL → 解锁；真实点击 20 题交卷后，
 *      英语与语/数/科统一写入 core 月测记录（v6-en-monthly-exam-v1:月:家庭）；
 *   B4 Hub：只有 1/4 科交卷 → enterNextMonthAllowed=false（MONTHLY_PAPERS_NOT_ALL_SUBMITTED），
 *      月测链接可点（解锁后 mode=MONTHLY_ASSESSMENT），下月仍锁；
 *   B5 Hub：四科全部交卷 → 4/4、enterNextMonthAllowed=true；
 *   B6 preview=1 → 可看卷但不保存（四科一致，既有规则未改）；全程夹具网关零生产路径请求。
 *
 * 边界：仅 127.0.0.1 + 隔离 localStorage + 隔离夹具文件；不写生产 DB/正式存档/ledger；
 * 未合并 main；不安装软件（复用本机既有 Playwright + Chromium 1148）；不改任何月测阈值。
 */
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.V6_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const V6 = path.join(ROOT, 'v6');
const EVID = process.env.V6_EVIDENCE_DIR || path.join(ROOT, 'evidence');
fs.mkdirSync(EVID, { recursive: true });
const STORE = path.join(EVID, 'reviewm-fixture-store.json');
const MODULE_BASE = process.env.V6_PW_MODULE || 'C:/Users/Administrator/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/';
const require = createRequire(MODULE_BASE.endsWith('/') ? MODULE_BASE : MODULE_BASE + '/');
const CHROME = process.env.V6_CHROME || 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css' };
const FAMILY = 'iso-family-reviewm-accept';
const MONTH = '2026-11';
const NOW = '2026-12-08T12:00:00Z'; // 跨月（2026-12 > 2026-11）：课程补完即可开原月份月测
const SERVE = process.argv.includes('--serve');

/* ---------------- 隔离静态服务器（夹具注入只发生在响应期，不改候选源码） ---------------- */
function staticServer(gwBase) {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
      const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'reviewm-acceptance-entry.html';
      const full = path.resolve(V6, rel);
      if (!full.startsWith(V6 + path.sep)) { res.writeHead(403); return res.end('FORBIDDEN'); }
      fs.readFile(full, (err, buf) => {
        if (err) { res.writeHead(404); return res.end('NOT_FOUND'); }
        const type = MIME[path.extname(full)] || 'application/octet-stream';
        if (type.startsWith('text/html')) {
          const fam = /^[A-Za-z0-9_-]{4,60}$/.test(u.searchParams.get('family') || '') ? u.searchParams.get('family') : FAMILY;
          const inject = '<script>(function(){try{var P=new URLSearchParams(location.search);' +
            'if(P.get("reset")==="1"){Object.keys(localStorage).filter(function(k){return /^(v6-|growth-workbench-v6)/.test(k);}).forEach(function(k){localStorage.removeItem(k);});}' +
            'if(!localStorage.getItem("v6-family-id"))localStorage.setItem("v6-family-id",' + JSON.stringify(fam) + ');' +
            'if(!localStorage.getItem("growth-workbench-v6-adaptive-2"))localStorage.setItem("growth-workbench-v6-adaptive-2",JSON.stringify({v6Course:{}}));' +
            'localStorage.setItem("v6-family-scope:active",localStorage.getItem("v6-family-id"));' +
            'globalThis.__V6_TEST_BASE_URL__=' + JSON.stringify(gwBase) + ';' +
            'globalThis.__V6_ALLOWED_TEST_BASES__=[' + JSON.stringify(gwBase) + '];' +
            'globalThis.__V6_TEST_NOW__=' + JSON.stringify(NOW) + ';}catch(e){}})();<\/script>';
          let html = buf.toString('utf8');
          html = /<body[^>]*>/i.test(html) ? html.replace(/<body[^>]*>/i, m => m + inject) : inject + html;
          res.writeHead(200, { 'content-type': type, 'access-control-allow-origin': '*' });
          return res.end(html);
        }
        res.writeHead(200, { 'content-type': type, 'access-control-allow-origin': '*' });
        res.end(buf);
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

/* ---------------- 隔离夹具网关（原子文件持久化，拒绝生产路径） ---------------- */
function loadStore() { try { return JSON.parse(fs.readFileSync(STORE, 'utf8')); } catch { return {}; } }
function atomicSave(obj) { const tmp = STORE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(obj, null, 1)); fs.renameSync(tmp, STORE); }
function fixtureGateway() {
  const state = { pushCount: 0, pullCount: 0, forbidden: 0, requests: [], store: loadStore() };
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      let raw = ''; req.on('data', d => { raw += d.toString(); });
      req.on('end', () => {
        const u = new URL(req.url, 'http://127.0.0.1');
        state.requests.push(req.method + ' ' + u.pathname);
        const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json',
          'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type',
          'access-control-allow-methods': 'POST,OPTIONS' }); res.end(JSON.stringify(obj)); };
        if (req.method === 'OPTIONS') return send(204, {});
        if (/normal-goose|tcloudbase|production|\/v1\/ledger/i.test(u.pathname + raw)) {
          state.forbidden++; return send(403, { api: 'error', reason: 'PRODUCTION_PATH_FORBIDDEN' });
        }
        let body = {}; try { body = JSON.parse(raw || '{}'); } catch { return send(400, { api: 'error', reason: 'BAD_JSON' }); }
        const key = (body.family_id || '') + '|' + (body.month || '');
        if (u.pathname === '/v1/monthly/sync/push') {
          state.pushCount++;
          const arr = state.store[key] || [];
          let added = 0;
          for (const r of (Array.isArray(body.records) ? body.records : [])) {
            if (!r || r.familyId !== body.family_id || r.month !== body.month || !r.attemptId) continue;
            const prev = arr.find(x => x && x.attemptId === r.attemptId);
            if (prev) continue;
            arr.push(r); added++;
          }
          state.store[key] = arr; atomicSave(state.store);
          return send(200, { api: 'v6_monthly_sync_push', family_id: body.family_id, month: body.month, accepted: added, stored: arr.length });
        }
        if (u.pathname === '/v1/monthly/sync/pull') {
          state.pullCount++;
          return send(200, { api: 'v6_monthly_sync_pull', family_id: body.family_id, month: body.month, records: state.store[key] || [] });
        }
        return send(404, { api: 'error', reason: 'UNKNOWN_PATH' });
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port, state }));
  });
}

/* ---------------- 英语原卷题目解析（只读原文，用于确定性点击） ---------------- */
function englishItems() {
  const src = fs.readFileSync(path.join(V6, 'english-monthly-assessment.html'), 'utf8');
  const start = src.indexOf('const items=[');
  const end = src.indexOf('\n];', start);
  if (start < 0 || end < 0) throw new Error('ENGLISH_ITEMS_NOT_FOUND');
  return vm.runInNewContext('(' + src.slice(start + 'const items='.length, end + 2) + ')', {});
}
/** 复刻页面 freshQuestions 洗牌：Math.random 固定 0 → j 恒为 0（与 reviewl 同一口径）。 */
function shuffledIndex(len, answerIdx) {
  const arr = Array.from({ length: len }, (_, i) => i);
  for (let i = len - 1; i > 0; i--) { const t = arr[i]; arr[i] = arr[0]; arr[0] = t; }
  return arr.indexOf(answerIdx);
}

async function serve() {
  const gw = await fixtureGateway();
  const gwBase = 'http://127.0.0.1:' + gw.port;
  const web = await staticServer(gwBase);
  console.log('REVIEWM_ACCEPTANCE_ENTRY=http://127.0.0.1:' + web.port + '/reviewm-acceptance-entry.html');
  console.log('REVIEWM_FIXTURE_GATEWAY=' + gwBase);
  console.log('REVIEWM_FIXTURE_STORE=' + STORE);
  console.log('只监听 127.0.0.1；Ctrl+C 结束；不写生产。');
}

/* ---------------- 真实浏览器证据 ---------------- */
async function run() {
  const { chromium } = require('playwright');
  const gw = await fixtureGateway();
  const gwBase = 'http://127.0.0.1:' + gw.port;
  const web = await staticServer(gwBase);
  const base = 'http://127.0.0.1:' + web.port;
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 900, height: 1200 } });
  await ctx.addInitScript(() => { Math.random = () => 0; });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e && e.message || e)));
  page.on('console', m => { if (m.type() === 'error') errors.push('console:' + m.text()); });

  const checks = [];
  const check = (id, ok, detail) => { checks.push({ id, ok: !!ok, detail: detail === undefined ? null : detail });
    console.log((ok ? 'PASS ' : 'FAIL ') + id + (detail === undefined ? '' : ' :: ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 300))); };

  const seedCompleteCourses = () => page.evaluate(() => {
    const S = window.V6_NOV_SCHEDULE;
    const subs = {};
    for (const d of S.days) {
      const iso = '2026-11-' + String(d.day).padStart(2, '0');
      subs[iso] = {};
      for (const cn of d.subjects) subs[iso][cn] = iso + 'T09:00:00.000Z';
    }
    localStorage.setItem('growth-workbench-v6-adaptive-2', JSON.stringify({ v6Course: { subjects: subs } }));
    return Object.keys(subs).length;
  });

  /* B1 直接 URL + 课程未完成 → 锁定 */
  await page.goto(base + '/english-monthly-assessment.html?reset=1', { waitUntil: 'load' });
  await page.waitForFunction(() => typeof window.__V6_EN_ENTRY_STATE__ === 'string' && window.__V6_EN_ENTRY_STATE__ !== 'PENDING', null, { timeout: 20000 });
  const b1 = await page.evaluate(() => ({
    state: window.__V6_EN_ENTRY_STATE__,
    reason: window.__V6_EN_ENTRY_DECISION__ && window.__V6_EN_ENTRY_DECISION__.reason,
    blocks: window.__V6_EN_ENTRY_DECISION__ && window.__V6_EN_ENTRY_DECISION__.blocksStart,
    startDisabled: document.getElementById('start').disabled,
    saveAllowed: window.__V6_EN_ENTRY_DECISION__ && window.__V6_EN_ENTRY_DECISION__.saveAllowed,
    keys: Object.keys(localStorage).filter(k => /monthly-exam-v1/.test(k)),
  }));
  await page.click('#start', { force: true }).catch(() => {});
  const b1b = await page.evaluate(() => ({
    quizHidden: document.getElementById('quiz').classList.contains('hidden'),
    keys: Object.keys(localStorage).filter(k => /monthly-exam-v1/.test(k)),
  }));
  check('B1 直接URL课程未完成→锁定且不可开始', b1.state === 'LOCKED:COURSE_NOT_COMPLETE' && b1.blocks === true &&
    b1.startDisabled === true && b1.saveAllowed === false && b1b.quizHidden === true && b1b.keys.length === 0,
    { ...b1, clickStart: b1b });
  await page.screenshot({ path: path.join(EVID, 'REVIEWM-B1-EN-LOCKED.png'), fullPage: false });

  /* B2 ?subject=en 未解锁不得跳转 */
  await page.goto(base + '/monthly-assessment.html?subject=en', { waitUntil: 'load' });
  await page.waitForTimeout(800);
  const b2 = await page.evaluate(() => ({
    path: location.pathname,
    title: document.getElementById('title').textContent,
    paper: document.getElementById('paper').textContent,
  }));
  check('B2 英语跳转入口未解锁不外跳', b2.path.endsWith('/monthly-assessment.html') &&
    /已锁定/.test(b2.title) && /未解锁/.test(b2.paper), b2);

  /* B3 课程完成后解锁 + 真实点击 20 题交卷 → 统一 core 记录 */
  await page.goto(base + '/english-monthly-assessment.html', { waitUntil: 'load' });
  const seeded = await seedCompleteCourses();
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => typeof window.__V6_EN_ENTRY_STATE__ === 'string' && window.__V6_EN_ENTRY_STATE__ !== 'PENDING', null, { timeout: 20000 });
  const b3a = await page.evaluate(() => ({ state: window.__V6_EN_ENTRY_STATE__,
    startDisabled: document.getElementById('start').disabled,
    save: window.__V6_EN_ENTRY_DECISION__ && window.__V6_EN_ENTRY_DECISION__.saveAllowed }));
  await page.click('#start');
  const items = englishItems();
  for (let i = 0; i < items.length; i++) {
    const idx = shuffledIndex(items[i].choices.length, items[i].answer);
    const opts = await page.$$('#options .option');
    await opts[idx].click();
    await page.click('#submit');
    if (i < items.length - 1) await page.click('#next');
    else await page.click('#next'); // 最后一题 → 查看结果
  }
  await page.waitForFunction(() => !document.getElementById('results').classList.contains('hidden'), null, { timeout: 15000 });
  await page.waitForTimeout(600);
  const b3b = await page.evaluate(() => {
    const fid = localStorage.getItem('v6-family-id');
    const rec = JSON.parse(localStorage.getItem('v6-en-monthly-exam-v1:2026-11:' + fid) || '[]');
    const legacy = JSON.parse(localStorage.getItem('v6-english-monthly-exam-v1') || '[]');
    return { fid, coreRecords: rec.length, coreScore: rec.length ? rec[rec.length - 1].score : null,
      legacyRecords: legacy.length, saveStatus: document.getElementById('saveStatus').textContent };
  });
  check('B3 完成后解锁并统一写入 core 月测记录', b3a.state === 'ALLOWED' && b3a.startDisabled === false &&
    b3a.save === true && b3b.coreRecords >= 1 && b3b.coreScore === 100 && b3b.legacyRecords >= 1,
    { seededDays: seeded, entry: b3a, store: b3b });
  await page.screenshot({ path: path.join(EVID, 'REVIEWM-B3-EN-SUBMITTED.png'), fullPage: false });

  /* B4 Hub：只有 1/4 交卷 → 不得进入下月，但月测链接可点（mode 修正验证） */
  await page.goto(base + '/monthly-assessment-hub.html', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__V6_FLOW_WIRING__ && window.__V6_RENDER_HOOK__ !== undefined || true, null, { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const b4 = await page.evaluate(async () => {
    const w = window.__V6_FLOW_WIRING__;
    const r = await (w && w.hubInit);
    const guard = window.__V6_NAV_GUARD__;
    return { ok: r && r.ok, enter: r && r.enterNextMonthAllowed,
      papers: r && r.papers && { submitted: r.papers.submitted, missing: r.papers.missing },
      nextReason: r && r.nextMonth && r.nextMonth.reason,
      mode: r && r.mode && r.mode.mode,
      nav: guard ? guard.state().links : null };
  });
  const monthlyNav = (b4.nav || []).filter(x => x.nav === 'monthly').map(x => x.allowed);
  check('B4 仅英语交卷→下月仍锁、月测链接已可点', b4.ok === true && b4.enter === false &&
    b4.papers && b4.papers.submitted.length === 1 && b4.papers.missing.includes('cn') &&
    b4.nextReason === 'MONTHLY_PAPERS_NOT_ALL_SUBMITTED' && b4.mode === 'MONTHLY_ASSESSMENT' &&
    monthlyNav.length > 0 && monthlyNav.every(v => v === '1'), b4);

  /* B5 Hub：补交语/数/科 → 4/4 → 允许下月 */
  await page.evaluate(() => {
    const C = window.V6MonthlyAssessment, D = window.V6_MONTHLY_DATA;
    const fid = localStorage.getItem('v6-family-id');
    for (const s of ['cn', 'ma', 'sc']) {
      const paper = D.subjects[s];
      const answers = paper.questions.map(() => true);
      const result = C.scorePaper(s, answers, paper);
      C.submitAndSync(null, localStorage, s, result, { familyId: fid, storage: localStorage });
    }
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(1800);
  const b5 = await page.evaluate(async () => {
    const w = window.__V6_FLOW_WIRING__;
    const r = await (w && w.hubInit);
    const summary = document.getElementById('makeupSummary').textContent;
    return { ok: r && r.ok, enter: r && r.enterNextMonthAllowed,
      papers: r && r.papers && { submitted: r.papers.submitted, missing: r.papers.missing, all: r.papers.allSubmitted },
      nextReason: r && r.nextMonth && r.nextMonth.reason, summary };
  });
  check('B5 四科全部交卷→允许进入下月', b5.ok === true && b5.enter === true && b5.papers &&
    b5.papers.all === true && b5.papers.submitted.length === 4 && b5.nextReason === 'ALLOWED' &&
    /4\/4/.test(b5.summary), b5);
  await page.screenshot({ path: path.join(EVID, 'REVIEWM-B5-HUB-4OF4.png'), fullPage: false });

  /* B6 preview 不保存 */
  const ctx2 = await browser.newContext({ viewport: { width: 900, height: 1000 } });
  const p2 = await ctx2.newPage();
  await p2.goto(base + '/english-monthly-assessment.html?preview=1&reset=1', { waitUntil: 'load' });
  await p2.waitForFunction(() => typeof window.__V6_EN_ENTRY_STATE__ === 'string' && window.__V6_EN_ENTRY_STATE__ !== 'PENDING', null, { timeout: 20000 });
  const b6 = await p2.evaluate(() => ({ state: window.__V6_EN_ENTRY_STATE__,
    reason: window.__V6_EN_ENTRY_DECISION__ && window.__V6_EN_ENTRY_DECISION__.reason,
    saveAllowed: window.__V6_EN_ENTRY_DECISION__ && window.__V6_EN_ENTRY_DECISION__.saveAllowed,
    startDisabled: document.getElementById('start').disabled }));
  check('B6 家长预览可看卷但不保存', b6.state === 'ALLOWED' && b6.reason === 'PREVIEW_NO_SAVE' &&
    b6.saveAllowed === false && b6.startDisabled === false, b6);

  /* 生产路径零请求 */
  const prod = gw.state.requests.filter(r => !/^POST \/v1\/monthly\/sync\/(push|pull)$/.test(r) && !/^GET \/v1\/monthly\/sync/.test(r));
  check('B7 夹具网关零生产路径请求', gw.state.forbidden === 0 &&
    gw.state.requests.every(r => /\/v1\/monthly\/sync\//.test(r)), { forbidden: gw.state.forbidden, requests: gw.state.requests.slice(0, 8) });

  const result = { instruction: 7513762717, family: FAMILY, month: MONTH, nowUsed: NOW,
    generatedAt: new Date().toISOString(), checks, pageErrors: errors,
    gateway: { push: gw.state.pushCount, pull: gw.state.pullCount, forbidden: gw.state.forbidden },
    notes: ['课程完成状态由隔离 fixture 按真实排课种子写入（不经生产、不改完成规则）',
      '英语 20 题真实物理点击；Math.random 固定 0 仅为确定性，不改业务逻辑',
      '月测通过阈值 V6 未定义：本脚本只核验「已交卷」，不判通过/不达标'] };
  fs.writeFileSync(path.join(EVID, 'REVIEWM-MONTHLY-ENTRY-EVIDENCE.json'), JSON.stringify(result, null, 2));
  const pass = checks.filter(c => c.ok).length;
  console.log('REVIEWM_SUMMARY=' + pass + '/' + checks.length + ' PASS');
  await browser.close();
  gw.srv.close(); web.srv.close();
  if (pass !== checks.length || errors.length) process.exitCode = 1;
}

if (SERVE) await serve(); else await run();
