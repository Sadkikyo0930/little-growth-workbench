#!/usr/bin/env node
/**
 * AGO-WB-REAL-002 / LEARNING-CYCLE-ROUND —— 真实 Chromium 定向验证（本地静态站，零生产写入、零网络请求）
 *
 * 授权：OWNER-RULING-LEARNING-CYCLE-NOT-CALENDAR-20261214 `7696149446`（领取回执 `7696427759`）
 *
 * 只验四件**页面上看得见**的事：
 *   V1 无服务端回执：仍 fail-closed 锁定，但文案不再要求「月末测评日」，改说「第 30 天当天课程 → 次日」
 *   V2 回执 sub_reason=PAPER_NOT_PUBLISHED：显示「本轮 30 天测评卷尚未准备」，且不出现日历月措辞
 *   V3 回执 sub_reason=PROGRESS_NOT_30 / progress_day=18：显示「学习第 18/30 天」
 *   V4 回执 qualified=true（今天是 2026-12-14 周一，**不是**月末日）：页面解锁并渲染 20 题
 *      —— 这是「不再按日历月份决定能否开考」的关键反证：旧逻辑在这一天必然拦住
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
const OUT = path.resolve(ROOT, process.env.CYCLE_UX_EVIDENCE || 'evidence/LEARNING-CYCLE-ROUND-UX-20261214.json');
const PORT = Number(process.env.CYCLE_UX_PORT || 8795);

const MIME = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.mp3': 'audio/mpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

const CHECKS = [];
function check(id, name, pass, detail) {
  CHECKS.push({ id, name, pass: pass === true, detail: detail === undefined ? null : detail });
  console.log((pass ? 'PASS ' : 'FAIL ') + id + ' ' + name +
    (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 420)));
  return pass === true;
}

function serve() {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent((req.url || '/').split('?')[0]);
    const file = path.join(V6, url === '/' ? 'index.html' : url);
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

const SH_TODAY = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);

(async () => {
  const require = createRequire(import.meta.url);
  const { chromium } = require(PW);
  const server = await serve();
  const base = `http://127.0.0.1:${PORT}`;
  const CHROME = process.env.CHROME_EXE ||
    'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';
  const browser = await chromium.launch({ headless: true, executablePath: CHROME });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
  const startedAt = new Date().toISOString();
  const pageErrors = [];

  async function openWith(qual) {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e).slice(0, 200)));
    if (qual) await p.addInitScript((q) => { globalThis.__V6_MONTHLY_QUAL__ = q; }, qual);
    await p.goto(base + '/monthly-assessment.html?subject=ma', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await p.waitForTimeout(1200);
    const snap = await p.evaluate(() => {
      const t = document.getElementById('title');
      const m = document.getElementById('mode');
      const holder = document.getElementById('paper');
      return {
        title: t ? t.textContent.replace(/\s+/g, ' ').trim() : null,
        mode: m ? m.textContent.replace(/\s+/g, ' ').trim() : null,
        questionCards: holder ? holder.querySelectorAll('.card').length : -1,
        lockedHint: holder ? holder.textContent.replace(/\s+/g, ' ').trim().slice(0, 220) : null,
      };
    });
    await p.close();
    return snap;
  }

  try {
    /* V1 无回执：fail-closed，但不再用日历措辞 */
    const v1 = await openWith(null);
    check('V1', '无服务端回执：页面仍锁定（不放行），但文案说「第 30 天当天课程 → 次日」，不再要求「月末测评日」',
      /已锁定/.test(v1.title || '') && v1.questionCards === 0
      && /第 30 天/.test(v1.lockedHint || '') && /次日/.test(v1.lockedHint || '')
      && !/月末测评日/.test(v1.lockedHint || ''),
      v1);

    /* V2 无卷：只在本轮确实没有已发布卷时出现 */
    const v2 = await openWith({ qualified: false, reason: 'PAPER_NOT_PUBLISHED', sub_reason: 'PAPER_NOT_PUBLISHED', round: 1 });
    check('V2', '回执 PAPER_NOT_PUBLISHED：显示「本轮 30 天测评卷尚未准备」，且不出现日历月措辞',
      /尚未准备/.test(v2.lockedHint || '') && /不是课程没学完/.test(v2.lockedHint || '')
      && /PAPER_NOT_PUBLISHED/.test(v2.lockedHint || '')
      && !/月末测评日|当前月/.test(v2.lockedHint || '') && v2.questionCards === 0,
      v2);

    /* V3 进度不足：显示第 X/30 天 */
    const v3 = await openWith({ qualified: false, reason: 'COURSE_INCOMPLETE', sub_reason: 'PROGRESS_NOT_30', progress_day: 18, gate_day: 30, round: 1 });
    check('V3', '回执 PROGRESS_NOT_30：显示「学习第 18/30 天」（生产真值 18/30）',
      /学习第 18\/30 天/.test(v3.lockedHint || '') && v3.questionCards === 0, v3);

    /* V3b 已完成第 30 天、次日才开放：写明准确开放日期，不提前放行 */
    const v3b = await openWith({ qualified: false, reason: 'COURSE_INCOMPLETE', sub_reason: 'DAY30_DONE_UNLOCK_NEXT_DAY',
      day30_done_on: '2026-12-13', unlock_on: '2026-12-14', progress_day: 30, round: 1 });
    check('V3b', '回执 DAY30_DONE_UNLOCK_NEXT_DAY：写明「次日开放」与准确日期（不提前放行）',
      /次日开放/.test(v3b.lockedHint || '') && /2026-12-14/.test(v3b.lockedHint || '')
      && v3b.questionCards === 0, v3b);

    /* V4 服务端判定已开放：今天不是月末日也必须能开考 */
    const v4 = await openWith({ qualified: true, reason: 'PROGRAM_30DAY_COMPLETE', round: 1, round_label: '第1轮30天学习测评',
      progress_day: 30, gate_day: 30, four_subjects_open: true });
    check('V4', '★回执 qualified=true（今天 ' + SH_TODAY + ' 不是月末日）：页面解锁并渲染 20 题 —— 日历月份不再决定能否开考',
      v4.questionCards === 20 && !/已锁定/.test(v4.title || '')
      && /20题/.test(v4.title || '') && !/月末测评日/.test(v4.mode || ''),
      v4);

    check('V5', '四页全程零脚本错误（页面级异常会让「能开」变成假象）',
      pageErrors.length === 0, { errors: pageErrors.slice(0, 5) });
  } finally {
    await browser.close();
    server.close();
  }

  const passed = CHECKS.filter((c) => c.pass).length;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({
    task: 'AGO-WB-REAL-002 / LEARNING-CYCLE-ROUND-UX',
    instruction: '7696149446', ack: '7696427759',
    startedAt, finishedAt: new Date().toISOString(), today: SH_TODAY,
    browser: 'Chromium (real, headless) · iPhone viewport 390x844',
    total: CHECKS.length, passed, checks: CHECKS,
  }, null, 1), 'utf8');
  console.log('\n=== LEARNING-CYCLE-ROUND-UX ' + passed + '/' + CHECKS.length + ' PASS ===');
  process.exit(passed === CHECKS.length ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
