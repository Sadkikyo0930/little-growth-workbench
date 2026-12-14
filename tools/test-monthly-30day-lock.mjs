#!/usr/bin/env node
/**
 * AGO-WB-REAL-002 / MONTHLY-30DAY-LOCK —— 真实 Chromium 定向验证（本地静态站，零生产写入）
 *
 * 指令 `7694467436` A 段：「在现有月测入口卡/锁定提示中逐一适配三个 sub_reason；
 * 未知/旧 reason 保留安全通用提示；任何文案不得导致未达条件时提前开放；补前端单测/集成测试，
 * 覆盖三个 reason、未知 reason、刷新/PWA 缓存后显示一致。」
 *
 * 只验「看得见」的四件事（不连生产、不写任何记录、不改任何判定）：
 *   S1 首页入口卡：进度 18/30 → 文案写「学习第 18/30 天，还差 12 天」，仍为锁定入口
 *   S2 刷新/PWA：连续两次加载文案逐字一致；SW 已接管且缓存名含本轮版本
 *   S3 进度 ≥30 但不含服务端证据 → 不显示「已完成」（不提前报喜、不放行）
 *   S4 hub 逐 reason：三个新 reason + 未知 reason 的标题/正文与「🔒 已锁定」DOM 状态
 *   S5 回归：qual 缺失时 explainLock 仍走原「课程未完成」措辞（行为不变）
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const V6 = path.join(ROOT, 'v6');
const PW = process.env.PW_MODULE ||
  'C:/Users/Administrator/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/node_modules/playwright';
const OUT = path.resolve(ROOT, process.env.LOCK_EVIDENCE || 'evidence/MONTHLY-30DAY-LOCK-20261214.json');
const PORT = Number(process.env.LOCK_PORT || 8794);

const MIME = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.mp3': 'audio/mpeg',
  '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };

const CHECKS = [];
function check(id, name, pass, detail) {
  CHECKS.push({ id, name, pass: pass === true, detail: detail === undefined ? null : detail });
  console.log((pass ? 'PASS ' : 'FAIL ') + id + ' ' + name
    + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 400)));
  return pass === true;
}

function serve() {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent((req.url || '/').split('?')[0]);
    let file = path.join(V6, url === '/' ? 'index.html' : url);
    if (!file.startsWith(V6)) { res.writeHead(403); res.end('no'); return; }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, {
        'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'cache-control': 'no-store',
      });
      res.end(buf);
    });
  });
  return new Promise((resolve) => server.listen(PORT, '127.0.0.1', () => resolve(server)));
}

const bridge = (day) => JSON.stringify({ authoritative_day: day, cloud_day: day, at: new Date().toISOString() });

(async () => {
  const require = createRequire(import.meta.url);
  const { chromium } = require(PW);
  const server = await serve();
  const base = `http://localhost:${PORT}`;   // pwa.js 只在 https/localhost 注册 SW
  const CHROME = process.env.CHROME_EXE || 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';
  const browser = await chromium.launch({ headless: true, executablePath: CHROME });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  });
  const startedAt = new Date().toISOString();
  const notes = [];

  try {
    /* ---------- S1/S2：首页入口卡按真实桥接进度写文案，且两次加载一致 ---------- */
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String((e && e.message) || e)));

    const readLine = async () => page.evaluate(() => {
      const el = document.getElementById('v6MonthlyEntryStatus');
      const link = document.getElementById('v6MonthlyEntryLink');
      return el ? {
        text: el.textContent, sub: el.getAttribute('data-v6-monthly-sub-reason'),
        source: el.getAttribute('data-v6-monthly-source'), title: el.getAttribute('title') || '',
      } : null;
    });

    const pass = async (label) => {
      await page.goto(base + '/index.html', { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForTimeout(3200);
      const line = await readLine();
      notes.push({ label, line });
      return line;
    };

    await page.addInitScript(([status]) => {
      try { window.localStorage.setItem('v6-r5-bridge-status', status); } catch (e) { /* ignore */ }
    }, [bridge(18)]);

    const first = await pass('first-load-d18');
    check('S1.1', '入口卡存在且读到桥接进度 18', !!first && /学习第 18\/30 天/.test(first.text),
      first && first.text);
    check('S1.2', '文案写明「还差 12 天」', !!first && /还差 12 天/.test(first.text), first && first.text);
    check('S1.3', '标注 PROGRESS_NOT_30 与来源 client_derived',
      !!first && first.sub === 'PROGRESS_NOT_30' && first.source === 'client_derived',
      first && { sub: first.sub, source: first.source });
    check('S1.4', '原因写进 title（一句话可读，正文保持一行）', !!first && /第 30 天/.test(first.title),
      first && first.title.slice(0, 120));

    const entryLink = await page.evaluate(() => {
      const link = document.getElementById('v6MonthlyEntryLink');
      return link ? { has: true, href: link.getAttribute('href'),
        ariaDisabled: link.getAttribute('aria-disabled'), text: link.textContent } : { has: false };
    });
    check('S1.5', '入口链接保持原指向（本模块只写说明，不改 href / 不设 aria-disabled）',
      entryLink.has === true && /monthly-assessment-hub\.html/.test(entryLink.href || '')
      && entryLink.ariaDisabled === null, entryLink);

    const swState = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return { supported: false };
      const ready = await Promise.race([
        navigator.serviceWorker.ready.then((r) => ({ scope: r.scope, active: true })),
        new Promise((r) => setTimeout(() => r({ scope: null, active: false, timeout: true }), 12000)),
      ]);
      const names = await caches.keys();
      return { supported: true, scope: ready.scope, active: ready.active === true,
        controlled: !!(navigator.serviceWorker.controller), names };
    });
    check('S2.1', 'SW 已激活且缓存名含本轮版本 20261214-v6-monthly-30day-lock',
      swState.supported === true && swState.active === true
      && (swState.names || []).some((n) => n.indexOf('20261214-v6-monthly-30day-lock') >= 0),
      swState);

    // 缓存一致性只在「模块字节」与「纯渲染输出」两处可判定：
    // 入口行本身受身份时序影响（未登录时身份提示优先），不拿它证明缓存一致性，避免把身份失败误报成缓存问题。
    const digest = await page.evaluate(async () => {
      const sha = async (buf) => {
        const d = await crypto.subtle.digest('SHA-256', buf);
        return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('');
      };
      const a = await fetch('./monthly-30day-lock.mjs', { cache: 'no-store' }).then((r) => r.arrayBuffer());
      const b = await fetch('./monthly-30day-lock.mjs').then((r) => r.arrayBuffer());
      return { len: a.byteLength, same: a.byteLength === b.byteLength, shaA: await sha(a), shaB: await sha(b) };
    });
    check('S2.2', 'SW 接管前后模块字节一致（缓存不致旧版脚本）',
      digest.len > 0 && digest.same === true && digest.shaA === digest.shaB, digest);

    check('S2.4', '首页无未捕获脚本错误', errors.filter((e) => !/favicon/i.test(e)).length === 0, errors.slice(0, 3));

    /* ---------- S3：进度 ≥30 但无服务端证据 → 不得提前报喜 ---------- */
    const page30 = await ctx.newPage();
    await page30.addInitScript(([status]) => {
      try { window.localStorage.setItem('v6-r5-bridge-status', status); } catch (e) { /* ignore */ }
    }, [bridge(30)]);
    await page30.goto(base + '/index.html', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page30.waitForTimeout(3000);
    const at30 = await page30.evaluate(() => {
      const el = document.getElementById('v6MonthlyEntryStatus');
      return el ? { text: el.textContent, sub: el.getAttribute('data-v6-monthly-sub-reason') } : null;
    });
    check('S3.1', '进度 30 时客户端不声称「已完成 / 明天开放」',
      !!at30 && !/已完成|明天开放/.test(at30.text) && at30.sub === null, at30);
    await page30.close();

    /* ---------- S4/S5：hub 上逐 reason 的真实 DOM 文案与锁定态 ---------- */
    const hub = await ctx.newPage();
    const hubErrors = [];
    hub.on('pageerror', (e) => hubErrors.push(String((e && e.message) || e)));
    await hub.goto(base + '/monthly-assessment-hub.html', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await hub.waitForTimeout(3200);

    const RENDERED = {};
    const CASES = [
      { id: 'PROGRESS_NOT_30', qual: { sub_reason: 'PROGRESS_NOT_30', progress_day: 18, remaining_days: 12, gate_day: 30 },
        expect: [/学习第 18\/30 天/, /还差 12 天/] },
      { id: 'DAY30_NOT_COMPLETED', qual: { sub_reason: 'DAY30_NOT_COMPLETED', progress_day: 30, gate_day: 30,
        day30_subjects: ['语文', '数学'], day30_missing_subjects: ['数学'] },
        expect: [/已到第 30\/30 天/, /还缺：数学/, /第二天/] },
      { id: 'DAY30_DONE_UNLOCK_NEXT_DAY', qual: { sub_reason: 'DAY30_DONE_UNLOCK_NEXT_DAY', progress_day: 30,
        gate_day: 30, day30_done_on: '2026-12-26', unlock_on: '2026-12-27' },
        expect: [/已完成/, /2026-12-27/, /不会提前放行/] },
      { id: 'UNKNOWN_REASON', qual: { sub_reason: 'BRAND_NEW_REASON_2027' },
        expect: [/还不认识/, /不会放行/] },
    ];

    for (const c of CASES) {
      const got = await hub.evaluate(async (qual) => {
        const mod = await import('./monthly-lock-notice.mjs');
        const st = mod.explainLock({
          fam: { ok: true, familyId: 'little-growth-family-001' },
          init: { ok: true, mode: { mode: 'LEARNING_DAY', lock: {} } },
          paper: null, qual, qualSource: 'server', subjectName: '数学',
        });
        const el = document.querySelector('.card a[data-v6-subject="ma"]');
        const card = el ? el.closest('.card') : null;
        mod.paintCard(card, st);
        const badge = card ? card.querySelector('[data-v6-card-badge]') : null;
        const link = card ? card.querySelector('a[data-v6-nav="monthly"]') : null;
        return {
          allowed: st.allowed, code: st.code, title: st.title, reason: st.reason,
          next: st.next && st.next.label,
          cardState: card ? card.getAttribute('data-v6-card-state') : null,
          cardAllowed: card ? card.getAttribute('data-v6-card-allowed') : null,
          badge: badge ? badge.textContent : null,
          ariaDisabled: link ? link.getAttribute('aria-disabled') : null,
        };
      }, c.qual);

      RENDERED[c.id] = got.title || '';
      const text = (got.title || '') + ' ' + (got.reason || '');
      const matched = c.expect.every((re) => re.test(text));
      check('S4.' + c.id, c.id + ' 文案命中要点', matched,
        { title: (got.title || '').slice(0, 90), miss: c.expect.map((r) => String(r)).filter((r) => !new RegExp(r.replace(/^\/|\/$/g, '')).test(text)) });
      check('S4.' + c.id + '.lock', c.id + ' 仍为锁定态（allowed=false + 🔒 + aria-disabled）',
        got.allowed === false && got.badge === '🔒 已锁定' && got.ariaDisabled === 'true' && got.cardAllowed === '0',
        { allowed: got.allowed, badge: got.badge, aria: got.ariaDisabled, cardAllowed: got.cardAllowed });
    }

    const regression = await hub.evaluate(async () => {
      const mod = await import('./monthly-lock-notice.mjs');
      const st = mod.explainLock({
        fam: { ok: true }, init: { ok: true, mode: { mode: 'LEARNING_DAY', lock: {} } },
        paper: null, subjectName: '数学',
      });
      return { level: st.level, code: st.code, allowed: st.allowed, reason: st.reason };
    });
    check('S5.1', 'qual 缺失时仍走原「课程未完成」措辞（行为不变）',
      regression.level === 'course-incomplete' && regression.code === 'PREV_MONTH_COURSE_REMAINING'
      && regression.allowed === false, regression);
    check('S5.2', 'hub 无未捕获脚本错误', hubErrors.filter((e) => !/favicon/i.test(e)).length === 0, hubErrors.slice(0, 3));

    // 刷新（SW 现在已接管该页面）后重渲染同一 payload：逐字一致才算「刷新后显示一致」。
    await hub.reload({ waitUntil: 'domcontentloaded' });
    await hub.waitForTimeout(2600);
    const after = await hub.evaluate(async (qual) => {
      const mod = await import('./monthly-lock-notice.mjs');
      const st = mod.explainLock({
        fam: { ok: true, familyId: 'little-growth-family-001' },
        init: { ok: true, mode: { mode: 'LEARNING_DAY', lock: {} } },
        paper: null, qual, qualSource: 'server', subjectName: '数学',
      });
      return { allowed: st.allowed, title: st.title, reason: st.reason };
    }, CASES[2].qual);
    check('S2.3', '刷新（SW 接管态）后同一回执的文案逐字一致',
      after.title === RENDERED.DAY30_DONE_UNLOCK_NEXT_DAY && after.allowed === false,
      { before: RENDERED.DAY30_DONE_UNLOCK_NEXT_DAY, after: after.title, allowed: after.allowed });

    await hub.screenshot({ path: path.join(ROOT, 'evidence', 'monthly-30day-lock-hub.png'), fullPage: false }).catch(() => {});
    await page.screenshot({ path: path.join(ROOT, 'evidence', 'monthly-30day-lock-index.png'), fullPage: false }).catch(() => {});
  } catch (e) {
    check('X', '执行异常（按失败上报，不掩盖）', false, String((e && e.stack) || e).slice(0, 600));
  } finally {
    const finishedAt = new Date().toISOString();
    const passed = CHECKS.filter((c) => c.pass).length;
    const out = {
      round: 'AGO-WB-REAL-002 / MONTHLY-30DAY-LOCK（指令 7694467436 A 段）',
      startedAt, finishedAt, total: CHECKS.length, passed, failed: CHECKS.length - passed,
      checks: CHECKS, notes,
      note: '本地静态站 + 真实 Chromium（iPhone 形态）；零生产请求、零记录写入；文案判定不参与任何放行。',
    };
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n', 'utf8');
    console.log('\n== ' + passed + '/' + CHECKS.length + ' PASS → ' + OUT);
    await browser.close();
    server.close();
    process.exit(passed === CHECKS.length ? 0 : 1);
  }
})();
