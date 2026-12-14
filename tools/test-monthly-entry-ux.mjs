#!/usr/bin/env node
/**
 * AGO-WB-REAL-002 / MONTHLY-ENTRY-UX —— 真实 Chromium 定向验证（本地静态站，零生产写入）
 *
 * 授权：
 *   · `7683883662`「月测入口从成长中心移至测评页，取消重复的独立英语月末入口；与周测同页、清晰区分」
 *   · `7683947141` / `7683950865`「点击学科无反应 → 必须明确显示原因与下一步，不可无响应」
 *
 * 只验四件可见的事（不验闸门逻辑、不验题库、不连生产）：
 *   T1 成长中心：月测卡片与独立英语月末横幅都不在了（未删其他内容）
 *   T2 测评页：月测卡片就在测评屏里，文案区分「周测」与「月底测评」，且没有第 4 个导航 tab
 *   T3 hub 无身份：四科卡片逐张写「🔒 已锁定」+ 原因（未识别家庭身份）
 *   T4 hub 点击/键盘：被拦时弹出含原因的提示层与「去登录家长账号」，且不发生跳转
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const V6 = path.join(ROOT, 'v6');
const PW = process.env.PW_MODULE ||
  'C:/Users/Administrator/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/node_modules/playwright';
const OUT = path.resolve(ROOT, process.env.ENTRY_UX_EVIDENCE || 'evidence/MONTHLY-ENTRY-UX-20261214.json');
const PORT = Number(process.env.ENTRY_UX_PORT || 8791);

const MIME = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

const CHECKS = [];
function check(id, name, pass, detail) {
  CHECKS.push({ id, name, pass: pass === true, detail: detail === undefined ? null : detail });
  console.log((pass ? 'PASS ' : 'FAIL ') + id + ' ' + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 380)));
  return pass === true;
}

function serve() {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent((req.url || '/').split('?')[0]);
    let file = path.join(V6, url === '/' ? 'index.html' : url);
    if (!file.startsWith(V6)) { res.writeHead(403); res.end('no'); return; }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'cache-control': 'no-store' });
      res.end(buf);
    });
  });
  return new Promise((resolve) => server.listen(PORT, '127.0.0.1', () => resolve(server)));
}

(async () => {
  const require = createRequire(import.meta.url);
  const { chromium } = require(PW);
  const server = await serve();
  const base = `http://127.0.0.1:${PORT}`;
  const CHROME = process.env.CHROME_EXE || 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';
  const browser = await chromium.launch({ headless: true, executablePath: CHROME });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
  const startedAt = new Date().toISOString();
  const notes = [];

  try {
    /* ---------- T1/T2：首页入口位置 ---------- */
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
    await page.goto(base + '/index.html', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(3500);

    const growth = await page.evaluate(() => {
      const sec = document.getElementById('growth');
      return { cardInGrowth: !!(sec && sec.querySelector('#v6MonthlyEntryCard')),
        englishBanner: !!document.getElementById('englishMonthlyGrowth') };
    });
    check('T1', '成长中心不再承载月测入口：无 #v6MonthlyEntryCard、无独立英语月末横幅（其他内容未动）',
      growth.cardInGrowth === false && growth.englishBanner === false, growth);

    const nav = await page.evaluate(() => {
      const tabs = Array.from(document.querySelectorAll('nav.tabs button')).map((b) => b.textContent.trim());
      return { tabs, monthlyTab: !!document.querySelector('nav.tabs [data-v6-nav="monthly"]') };
    });
    check('T2a', '底部导航仍是 3 个 tab（首页/测评/成长中心），没有多出来的「月末」tab',
      nav.monthlyTab === false && nav.tabs.length === 3, nav);

    // 真实点击底部导航：今天（2026-12-14 周一）不是周日/月末 → 既有学习日闸门必须照旧拦住（不改闸门）
    await page.evaluate(() => { const t = document.querySelector('nav.tabs [data-tab="assessment"]'); t && t.click(); });
    await page.waitForTimeout(800);
    const gate = await page.evaluate(() => {
      const n = document.getElementById('assessmentHoursNotice');
      return { noticeShown: !!(n && !n.hidden), text: n ? n.textContent.replace(/\s+/g, ' ').trim().slice(0, 60) : null };
    });
    check('T2b', '既有「学习日不开测评」闸门未被改动：非周日/月末点击测评仍弹原提示、不进入测评屏',
      gate.noticeShown === true && /学习日/.test(gate.text || ''), gate);
    // 只在「测评屏被打开时」的样子：把测评屏置为 active 后再断言卡片可见（不改任何闸门逻辑）
    await page.evaluate(() => { document.getElementById('assessment').classList.add('active'); });
    await page.waitForTimeout(300);
    const inAssessment = await page.evaluate(() => {
      const sec = document.getElementById('assessment');
      const card = document.getElementById('v6MonthlyEntryCard');
      const link = document.getElementById('v6MonthlyEntryLink');
      return {
        active: !!(sec && sec.classList.contains('active')),
        inAssessment: !!(sec && card && sec.contains(card)),
        text: card ? card.textContent.replace(/\s+/g, ' ').trim().slice(0, 160) : null,
        href: link ? link.getAttribute('href') : null,
        visible: card ? !!(card.offsetWidth || card.offsetHeight) : false,
      };
    });
    check('T2c', '月测卡片就挂在「测评」屏内、测评屏打开时可见可点，文案同时写明周测与月底测评',
      inAssessment.active && inAssessment.inAssessment && inAssessment.visible
      && /月底测评/.test(inAssessment.text || '') && /周测/.test(inAssessment.text || '')
      && inAssessment.href === './monthly-assessment-hub.html', inAssessment);
    notes.push({ at: 'index-errors', errors: errors.slice(0, 6) });

    /* ---------- T3/T4：hub 锁定原因（无家庭身份的真实默认态） ---------- */
    const hub = await ctx.newPage();
    const hubErrors = [];
    hub.on('pageerror', (e) => hubErrors.push(String(e && e.message || e)));
    await hub.goto(base + '/monthly-assessment-hub.html', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await hub.waitForTimeout(3000);

    const cards = await hub.evaluate(() => Array.from(document.querySelectorAll('#papers a[data-v6-subject]')).map((a) => {
      const card = a.closest('.card');
      return {
        subject: a.getAttribute('data-v6-subject'),
        badge: (card.querySelector('[data-v6-card-badge]') || {}).textContent || null,
        note: (card.querySelector('[data-v6-card-note]') || {}).textContent || null,
        allowed: a.getAttribute('aria-disabled'),
        lockCode: a.getAttribute('data-v6-lock-code'),
        navAllowed: a.getAttribute('data-v6-nav-allowed'),
      };
    }));
    const allLocked = cards.length === 4 && cards.every((c) => /已锁定/.test(c.badge || '')
      && (c.note || '').length > 8 && c.allowed === 'true');
    check('T3', '四科卡片逐张写明「🔒 已锁定」+ 具体原因（未识别家庭身份），不再只是看起来能点',
      allLocked, { cards });

    const urlBefore = hub.url();
    await hub.evaluate(() => { const a = document.querySelector('#papers a[data-v6-subject="ma"]'); a && a.click(); });
    await hub.waitForTimeout(400);
    const notice = await hub.evaluate(() => {
      const el = document.getElementById('v6MonthlyLockNotice');
      if (!el) return null;
      const link = el.querySelector('a');
      return { text: el.textContent.replace(/\s+/g, ' ').trim().slice(0, 220),
        nextLabel: link ? link.textContent : null, nextHref: link ? link.getAttribute('href') : null,
        visible: !!(el.offsetWidth || el.offsetHeight) };
    });
    check('T4a', '点击被锁定的学科：出现提示层，写明「未识别家庭身份」原因 + 「去登录家长账号」下一步，且未跳转',
      !!notice && notice.visible && /未识别家庭身份/.test(notice.text)
      && notice.nextLabel === '去登录家长账号' && notice.nextHref === './family-sync.html'
      && hub.url() === urlBefore, { notice, url: hub.url() });

    // 键盘 Enter 同样要有解释（网页端键盘可达性）
    await hub.evaluate(() => { const el = document.getElementById('v6MonthlyLockNotice'); if (el) el.remove(); });
    await hub.evaluate(() => {
      const a = document.querySelector('#papers a[data-v6-subject="cn"]');
      a.focus();
      a.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    await hub.waitForTimeout(300);
    const keyNotice = await hub.evaluate(() => {
      const el = document.getElementById('v6MonthlyLockNotice');
      return el ? el.textContent.replace(/\s+/g, ' ').trim().slice(0, 120) : null;
    });
    check('T4b', '键盘 Enter 触发同样给出原因提示（不是静默拦截）',
      !!keyNotice && /未识别家庭身份|锁定/.test(keyNotice), { keyNotice });
    notes.push({ at: 'hub-errors', errors: hubErrors.slice(0, 6) });

    await page.screenshot({ path: path.join(ROOT, 'evidence/monthly-entry-assessment-page.png'), fullPage: false }).catch(() => {});
    await hub.screenshot({ path: path.join(ROOT, 'evidence/monthly-hub-locked.png'), fullPage: false }).catch(() => {});
  } finally {
    await browser.close();
    await new Promise((r) => server.close(r));
  }

  const passed = CHECKS.filter((c) => c.pass).length;
  const evidence = {
    api: 'monthly-entry-ux-browser', instruction_comment_ids: ['7683883662', '7683947141', '7683950865'],
    started_at: startedAt, finished_at: new Date().toISOString(),
    engine: '真实 Chromium（Playwright headless）+ 本地静态服务 127.0.0.1:' + PORT,
    executed_in_production: false, production_writes: 0,
    hashes: {
      entry: crypto.createHash('sha256').update(fs.readFileSync(path.join(V6, 'v6-monthly-hub-entry.mjs'))).digest('hex'),
      lock: crypto.createHash('sha256').update(fs.readFileSync(path.join(V6, 'monthly-lock-notice.mjs'))).digest('hex'),
      hub: crypto.createHash('sha256').update(fs.readFileSync(path.join(V6, 'monthly-assessment-hub.html'))).digest('hex'),
      sw: crypto.createHash('sha256').update(fs.readFileSync(path.join(V6, 'sw.js'))).digest('hex'),
    },
    summary: { total: CHECKS.length, passed, failed: CHECKS.length - passed },
    checks: CHECKS, notes,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(evidence, null, 2), 'utf8');
  console.log(`\n${passed}/${CHECKS.length} PASS → ${path.relative(ROOT, OUT)}`);
  if (passed !== CHECKS.length) process.exit(1);
})().catch((e) => { console.error('ERROR', e && e.message); process.exit(1); });
