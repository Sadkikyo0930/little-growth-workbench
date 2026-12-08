#!/usr/bin/env node
/**
 * AGO-WB-REAL-002 / SUPERVISOR REVIEW-L 7510791476 第1项（V6 月测收尾）
 *
 * 交付「独立隔离验收包/入口 + 可复跑证据」：
 *  1) `--serve`：起 127.0.0.1 静态页 + 本地夹具网关（原子文件持久化），
 *     打印可操作入口 reviewl-acceptance-entry.html，供人工点击验收；Ctrl+C 退出。
 *  2) 默认（无参数）：Playwright 真实页面物理点击证据，产出 JSON + PNG。
 *
 * 本脚本覆盖 REVIEW-L 第1项：
 *  - L1 完成标识修复：真实补课交卷后页面显示真实 key，不再出现 `undefined`；
 *  - L2 同课次重复达标：already 分支生效（保留最佳），completedAt 不被覆盖；
 *  - L3 低分（<80%）不写完成、仅单独记录；
 *  - L4 60 课次补课真实点击（category=MAKEUP，逐条计数）；
 *  - L5 四科月底卷各自真实点击交卷（category=MONTH_END_PAPER，20 题/科），
 *    与补课记录分键、互不覆盖；
 *  - L6 补完 60 课次后下月解锁（initHub 真实返回）；
 *  - L7 80% 日闸门边界（5/6=83.33% 通过、4/6 拒绝）与最佳覆盖不变；
 *  - L8 月测阈值未定义（唯一待老板决策点）：pass=undefined + conflict 标记，不自定。
 *
 * 边界：仅 127.0.0.1 与隔离 localStorage / 隔离夹具文件；不写生产 DB、正式存档、权威 ledger；
 * 未合并 main；不安装软件（复用本机既有 Playwright + Chromium 1148）。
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
const STORE = path.join(EVID, 'reviewl-fixture-store.json');
const MODULE_BASE = process.env.V6_PW_MODULE || 'C:/Users/Administrator/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/';
const require = createRequire(MODULE_BASE.endsWith('/') ? MODULE_BASE : MODULE_BASE + '/');
const CHROME = process.env.V6_CHROME || 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css' };
const FAMILY = 'iso-family-reviewl-acceptance';
const MONTH = '2026-11';
const SERVE = process.argv.includes('--serve');

/* ---------------- 静态页（含夹具注入，注入只发生在隔离服务器，不改候选源码） ---------------- */
function staticServer(gwBase) {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
      const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'reviewl-acceptance-entry.html';
      const full = path.resolve(V6, rel);
      if (!full.startsWith(V6 + path.sep)) { res.writeHead(403); return res.end('FORBIDDEN'); }
      fs.readFile(full, (err, buf) => {
        if (err) { res.writeHead(404); return res.end('NOT_FOUND'); }
        const type = MIME[path.extname(full)] || 'application/octet-stream';
        if (type.startsWith('text/html')) {
          // 夹具注入：家庭身份 + 隔离网关地址 + 可选 reset。只在本隔离服务器响应期生效，
          // 不写进任何候选 HTML 源码，也不接受任意远端网关（仅注入本机回环地址）。
          const fam = /^[A-Za-z0-9_-]{4,60}$/.test(u.searchParams.get('family') || '') ? u.searchParams.get('family') : FAMILY;
          const inject = '<script>(function(){try{var P=new URLSearchParams(location.search);' +
            'if(P.get("reset")==="1"){Object.keys(localStorage).filter(function(k){return /^(v6-|growth-workbench-v6)/.test(k);}).forEach(function(k){localStorage.removeItem(k);});}' +
            'if(!localStorage.getItem("v6-family-id"))localStorage.setItem("v6-family-id",' + JSON.stringify(fam) + ');' +
            'if(!localStorage.getItem("growth-workbench-v6-adaptive-2"))localStorage.setItem("growth-workbench-v6-adaptive-2",JSON.stringify({v6Course:{}}));' +
            'localStorage.setItem("v6-family-scope:active",localStorage.getItem("v6-family-id"));' +
            'globalThis.__V6_TEST_BASE_URL__=' + JSON.stringify(gwBase) + ';' +
            'globalThis.__V6_ALLOWED_TEST_BASES__=[' + JSON.stringify(gwBase) + '];}catch(e){}})();<\/script>';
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

/* ---------------- 夹具网关（原子文件持久化，重启可恢复；拒绝生产路径） ---------------- */
function loadStore() { try { return JSON.parse(fs.readFileSync(STORE, 'utf8')); } catch { return {}; } }
function atomicSave(obj) { const tmp = STORE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(obj, null, 1)); fs.renameSync(tmp, STORE); }
function fixtureGateway(initial) {
  const state = { pushCount: 0, pullCount: 0, conflicts: 0, forbidden: 0, requests: [], store: initial || loadStore() };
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
        if (/normal-goose|tcloudbase|production|\/v1\/ledger/i.test(u.pathname + raw)) { state.forbidden++; return send(403, { api: 'error', reason: 'PRODUCTION_PATH_FORBIDDEN' }); }
        let body = {}; try { body = JSON.parse(raw || '{}'); } catch { return send(400, { api: 'error', reason: 'BAD_JSON' }); }
        const key = (body.family_id || '') + '|' + (body.month || '');
        if (u.pathname === '/v1/monthly/sync/push') {
          state.pushCount++;
          const arr = state.store[key] || [];
          let added = 0;
          for (const r of (Array.isArray(body.records) ? body.records : [])) {
            if (!r || r.familyId !== body.family_id || r.month !== body.month || !r.attemptId) continue;
            const prev = arr.find(x => x && x.attemptId === r.attemptId);
            if (prev) { if (JSON.stringify(prev) !== JSON.stringify(r)) { state.conflicts++; return send(409, { api: 'error', reason: 'ID_PAYLOAD_CONFLICT', attemptId: r.attemptId }); } continue; }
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

/* ---------------- 英语原卷题目解析（只读 main 原文，用于确定性点击） ---------------- */
function englishItems() {
  const file = path.join(V6, 'english-monthly-assessment.html');
  const src = fs.readFileSync(file, 'utf8');
  const start = src.indexOf('const items=[');
  const end = src.indexOf('\n];', start);
  if (start < 0 || end < 0) throw new Error('ENGLISH_ITEMS_NOT_FOUND');
  const literal = src.slice(start + 'const items='.length, end + 2);
  return vm.runInNewContext('(' + literal + ')', {});
}
/** 复刻页面 freshQuestions 的洗牌：Math.random 被夹具固定为 0 → j 恒为 0。 */
function shuffledIndex(len, answerIdx) {
  const arr = Array.from({ length: len }, (_, i) => i);
  for (let i = len - 1; i > 0; i--) { const j = 0; const t = arr[i]; arr[i] = arr[j]; arr[j] = t; }
  return arr.indexOf(answerIdx);
}

/* ---------------- serve 模式 ---------------- */
async function serve() {
  const gw = await fixtureGateway({});
  const gwBase = 'http://127.0.0.1:' + gw.port;
  const web = await staticServer(gwBase);
  const entry = 'http://127.0.0.1:' + web.port + '/reviewl-acceptance-entry.html';
  console.log('REVIEWL_ACCEPTANCE_ENTRY=' + entry);
  console.log('REVIEWL_FIXTURE_GATEWAY=' + gwBase);
  console.log('REVIEWL_FIXTURE_STORE=' + STORE);
  console.log('按 Ctrl+C 结束；只监听 127.0.0.1，不写生产。');
}

/* ---------------- 证据模式 ---------------- */
const result = { script: 'monthly-reviewl-acceptance.mjs', startedAt: new Date().toISOString(),
  checks: [], sessions: [], papers: [], screenshots: [], errors: [], summary: null };
const check = (name, pass, detail) => result.checks.push({ name, pass: !!pass, detail });

async function main() {
  atomicSave({});
  const gw = await fixtureGateway({});
  let base = 'http://127.0.0.1:' + gw.port;
  const web = await staticServer(base);
  const webBase = 'http://127.0.0.1:' + web.port;
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-gpu-sandbox'] });
  const common = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' };
  const newPage = async (family) => {
    const ctx = await browser.newContext(common);
    const page = await ctx.newPage();
    page.on('pageerror', e => result.errors.push(String(e && e.message || e)));
    const f = family ? '?family=' + encodeURIComponent(family) : '';
    return { ctx, page, f };
  };
  const readyWiring = async (page) => {
    await page.waitForFunction(() => !!window.__V6_FLOW_WIRING__, { timeout: 20000 });
    await page.evaluate(async () => { const w = window.__V6_FLOW_WIRING__; if (w && w.hubInit) await w.hubInit.catch(() => null); });
  };
  initial: try {
    const A = await newPage(FAMILY);
    const day1 = webBase + '/makeup-assessment.html?day=1&subject=cn';
    const pickInfo = async (page, day, subject) => page.evaluate(({ day, subject }) => {
      const D = window.V6_MONTHLY_DATA, C = window.V6MonthlyAssessment, SUP = window.V6_CN_DAILY_SUPPLEMENT;
      let data = D;
      if (subject === 'cn' && SUP && SUP.days && SUP.days[String(day)]) {
        data = { ...D, subjects: { ...D.subjects, cn: { ...(D.subjects.cn || {}), questions: [...((D.subjects.cn || {}).questions || []), ...(SUP.days[String(day)].questions || [])] } } };
      }
      let qs = [];
      if (subject === 'en') { const b = window.V6_ENGLISH_DAY_BANK && window.V6_ENGLISH_DAY_BANK.days; qs = b && b[String(day)] ? (b[String(day)].questions || []) : []; }
      else qs = C.makeupQuestionsForDay(subject, day, data);
      const cards = [...document.querySelectorAll('#paper > div.card')];
      return qs.map((q, i) => {
        const label = String.fromCharCode(65 + Number(q.answer)) + '．' + q.choices[q.answer];
        const opts = [...cards[i].querySelectorAll('.opt')];
        return { index: opts.findIndex(b => (b.textContent || '').includes(label)), listen: !!q.listen, answer: Number(q.answer) };
      });
    }, { day, subject });

    const doMakeup = async (page, day, subject, correctCount, fam) => {
      await page.goto(webBase + '/makeup-assessment.html?day=' + day + '&subject=' + subject +
        (fam ? '&family=' + encodeURIComponent(fam) : ''), { waitUntil: 'load' });
      await readyWiring(page);
      const info = await pickInfo(page, day, subject);
      if (!info.length || info.some(x => x.index < 0)) throw new Error('PICK_INDEX_NOT_FOUND ' + subject + '-' + day);
      const choose = correctCount === -1 ? info.length : correctCount;
      for (let i = 0; i < info.length; i++) {
        const want = i < choose ? info[i].index : (info[i].index + 1) % (await page.locator('#paper > div.card').nth(i).locator('.opt').count());
        await page.locator('#paper > div.card').nth(i).locator('.opt').nth(want).click();
      }
      await page.locator('#paper > button.primary').click();
      await page.waitForFunction(() => { const el = document.getElementById('result'); return el && !el.hidden && /分/.test(el.textContent || ''); }, { timeout: 20000 });
      return { info, text: await page.locator('#result').textContent() };
    };

    // L1 完成标识：真实 key，不再 undefined
    // 11-02 语文（排课含语文、真实 4 题；11-01 只有英语/科学，不能当语文补课）
    const l1 = await doMakeup(A.page, 2, 'cn', -1);
    check('L1-COMPLETION-KEY-NOT-UNDEFINED', /已回写指定日完成：2026-11-02-cn/.test(l1.text) && !/undefined/.test(l1.text),
      (l1.text || '').slice(0, 160));
    const c1 = await A.page.evaluate(() => (JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}').v6Course?.subjects?.['2026-11-02'] || {})['语文'] || null);

    // L2 最佳覆盖不变：11-23 语文真实 6 题，先 5/6=83.33% 达标，再 6/6 → already 分支、
    // completedAt 保持首次时间、审计 best 提升到 100 分，完成记录不被重复覆盖。
    await A.page.waitForTimeout(1100);
    const l2a = await doMakeup(A.page, 23, 'cn', 5);
    const firstAt = await A.page.evaluate(() => (JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}').v6Course?.subjects?.['2026-11-23'] || {})['语文'] || null);
    await A.page.waitForTimeout(1100);
    const l2b = await doMakeup(A.page, 23, 'cn', -1);
    const afterAt = await A.page.evaluate(() => (JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}').v6Course?.subjects?.['2026-11-23'] || {})['语文'] || null);
    const best23 = await A.page.evaluate(() => {
      const st = JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}');
      return (st.v6Course?.makeupAudit?.['2026-11-23-cn'] || {}).best || null;
    });
    check('L2-ALREADY-COMPLETE-BRANCH', /该课次已完成，保留最佳成绩（2026-11-23-cn）/.test(l2b.text) && !!firstAt && firstAt === afterAt &&
      !!best23 && best23.score === 30 && best23.correct === 6,
      JSON.stringify({ first5of6: (l2a.text || '').slice(0, 60), redo: (l2b.text || '').slice(0, 60), before: firstAt, after: afterAt, best: best23 }));

    // L3 低分不写完成
    const lowDay = 4, lowSubject = 'cn';
    const l3 = await doMakeup(A.page, lowDay, lowSubject, 1);
    const c3 = await A.page.evaluate(d => (JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}').v6Course?.subjects?.['2026-11-0' + d] || {}).chinese || null, lowDay);
    check('L3-LOW-SCORE-NO-COMPLETION', /未达既有 80%/.test(l3.text) && c3 === null, (l3.text || '').slice(0, 160));

    // L4 60 课次补课真实点击（跳过已完成的 11-01 语文）
    const days = await A.page.evaluate(() => window.V6_NOV_SCHEDULE.days.map(d => ({ day: d.day, subjects: d.subjects.slice() })));
    let makeupOk = 0, makeupTotal = 0;
    for (const d of days) for (const cnName of d.subjects) {
      const subject = { '语文': 'cn', '数学': 'ma', '英语': 'en', '科学': 'sc' }[cnName];
      if (!subject) continue;
      makeupTotal++;
      if (d.day === 2 && subject === 'cn') { makeupOk++; result.sessions.push({ day: d.day, subject, ok: true, via: 'L1' }); continue; }
      if (d.day === 23 && subject === 'cn') { makeupOk++; result.sessions.push({ day: d.day, subject, ok: true, via: 'L2' }); continue; }
      try {
        const r = await doMakeup(A.page, d.day, subject, -1);
        const done = await A.page.evaluate(({ day, subject }) => {
          const C = window.V6MonthlyAssessment;
          const st = JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}');
          const iso = '2026-11-' + String(day).padStart(2, '0');
          return (st.v6Course?.subjects?.[iso] || {})[C.SUBJECT_CN[subject]] || null;
        }, { day: d.day, subject });
        const ok = !/真实交卷被拒/.test(r.text || '') && !!done && !/undefined/.test(r.text || '');
        if (ok) makeupOk++;
        result.sessions.push({ day: d.day, subject, ok, questions: r.info.length, completedAt: done, via: 'click' });
      } catch (e) { result.sessions.push({ day: d.day, subject, ok: false, error: String(e && e.message || e) }); }
    }
    check('L4-MAKEUP-60-SESSIONS', makeupOk === 60 && makeupTotal === 60, `pass=${makeupOk} total=${makeupTotal}`);
    const noUndef = result.sessions.every(s => !/undefined/.test(JSON.stringify(s)));
    check('L4c-NO-UNDEFINED-MARKER-IN-SESSIONS', noUndef, 'sessions=' + result.sessions.length);

    // L5 四科月底卷真实点击（20 题/科）
    const paperDefs = [
      { id: 'cn', url: '/monthly-assessment.html?subject=cn' },
      { id: 'ma', url: '/monthly-assessment.html?subject=ma' },
      { id: 'sc', url: '/monthly-assessment.html?subject=sc' },
    ];
    for (const p of paperDefs) {
      await A.page.goto(webBase + p.url, { waitUntil: 'load' });
      await A.page.waitForFunction(() => window.__V6_INIT_READY__ === true, { timeout: 20000 });
      const cards = await A.page.locator('#paper > div.card').count();
      const answers = await A.page.evaluate(id => (window.V6_MONTHLY_DATA.subjects[id].questions || []).map(q => Number(q.answer)), p.id);
      for (let i = 0; i < answers.length; i++) await A.page.locator('#paper > div.card').nth(i).locator('.opt').nth(answers[i]).click();
      await A.page.locator('#paper > button.primary').click();
      await A.page.waitForFunction(() => { const el = document.getElementById('result'); return el && !el.hidden && /分/.test(el.textContent || ''); }, { timeout: 20000 });
      const text = await A.page.locator('#result').textContent();
      const saved = await A.page.evaluate(({ id, month }) => JSON.parse(localStorage.getItem('v6-' + id + '-monthly-exam-v1:' + month + ':iso-family-reviewl-acceptance') || '[]'), { id: p.id, month: MONTH });
      const ok = cards === 20 && /100\s*\/\s*100/.test(text || '') && saved.length === 1 && saved[0].score === 100 && saved[0].familyId === FAMILY;
      result.papers.push({ subject: p.id, cards, text: (text || '').slice(0, 120), saved: saved.length, ok });
    }
    // 英语原卷：Math.random 固定为 0 → 洗牌确定，按原卷答案点击
    // 英语原卷在同一设备上下文内跑（成绩与其它三科同属家庭 A 的 localStorage），
    // 仅把 Math.random 固定为 0 使洗牌确定；不修改原卷源码。
    const enPage = A.page;
    await enPage.addInitScript(() => { Math.random = () => 0; });
    await enPage.goto(webBase + '/english-monthly-assessment.html', { waitUntil: 'load' });
    const items = englishItems();
    await enPage.locator('#start').click();
    for (let i = 0; i < items.length; i++) {
      const q = items[i];
      const idx = shuffledIndex(q.choices.length, Number(q.answer));
      await enPage.locator('#options .option').nth(idx).click();
      await enPage.locator('#submit').click();
      await enPage.locator('#next').click();
    }
    await enPage.waitForFunction(() => { const el = document.getElementById('score'); return el && /100/.test(el.textContent || ''); }, { timeout: 20000 });
    const enText = await enPage.locator('#score').textContent();
    const enSaved = await enPage.evaluate(() => JSON.parse(localStorage.getItem('v6-english-monthly-exam-v1') || '[]'));
    result.papers.push({ subject: 'en', cards: items.length, text: (enText || '').slice(0, 120), saved: enSaved.length, ok: /100\s*\/\s*100/.test(enText || '') && enSaved.length === 1 && enSaved[0].score === 100 });
    check('L5-FOUR-SUBJECT-PAPERS-CLICKED', result.papers.length === 4 && result.papers.every(p => p.ok && p.cards === 20),
      JSON.stringify(result.papers.map(p => ({ s: p.subject, cards: p.cards, saved: p.saved, ok: p.ok, text: p.text }))));

    // 区分计数：60 补课 vs 4 月底卷，键不混
    const counts = await A.page.evaluate(() => {
      const keys = Object.keys(localStorage);
      const mk = keys.filter(k => k.indexOf('v6-makeup-attempt-v1:') === 0).reduce((n, k) => n + JSON.parse(localStorage.getItem(k) || '[]').length, 0);
      const monthly = keys.filter(k => /^v6-(cn|ma|sc)-monthly-exam-v1:\d{4}-\d{2}:[^:]+$/.test(k));
      const en = JSON.parse(localStorage.getItem('v6-english-monthly-exam-v1') || '[]').length;
      return { makeupAttempts: mk, monthlyKeys: monthly, enMonthly: en,
        v6CourseDone: Object.keys(JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}').v6Course?.subjects || {}).reduce((n, d) => n + Object.keys(JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}').v6Course.subjects[d] || {}).length, 0) };
    });
    check('L5b-SEPARATE-RECORD-CLASSES', counts.monthlyKeys.length === 3 && counts.enMonthly === 1 && counts.v6CourseDone === 60 && counts.makeupAttempts === 62,
      JSON.stringify(counts).slice(0, 300));
    result.counts = counts;

    // L6 下月解锁
    await A.page.goto(webBase + '/monthly-assessment-hub.html', { waitUntil: 'load' });
    await readyWiring(A.page);
    const hub = await A.page.evaluate(() => window.__V6_FLOW_WIRING__.initHub());
    check('L6-NEXT-MONTH-UNLOCK', hub.ok === true && hub.enterNextMonthAllowed === true && hub.reconcile.remainingCount === 0 && hub.lock.locked === false,
      JSON.stringify({ ok: hub.ok, enter: hub.enterNextMonthAllowed, remaining: hub.reconcile?.remainingCount, locked: hub.lock?.locked, mode: hub.mode?.mode }).slice(0, 300));
    const shot1 = path.join(EVID, 'reviewl-hub-unlocked.png');
    await A.page.screenshot({ path: shot1, fullPage: true }); result.screenshots.push(shot1);

    // L8 阈值未定义（唯一待老板决策点）
    const thr = await A.page.evaluate(() => {
      const C = window.V6MonthlyAssessment;
      const r = C.monthlyRecord('cn', { month: '2026-11', score: 80, correct: 16, total: 20 }, { familyId: 'iso-family-reviewl-acceptance' });
      return { pass: r.record ? r.record.pass : 'NO_RECORD', conflict: r.record ? r.record.conflict : null, hasGateKey: !!localStorage.getItem('v6-monthly-pass-gate') };
    });
    check('L8-PASS-GATE-UNDEFINED-SINGLE-DECISION', thr.pass === undefined && thr.conflict === 'PASS_GATE_UNDEFINED_IN_V6' && thr.hasGateKey === false,
      JSON.stringify(thr));

    // L7 80% 边界与最佳覆盖：独立家庭 B（不污染 60 课次计数）
    // L7 80% 日闸门边界（真实页面点击，独立家庭 B）：11-25 语文 6 题 → 4/6=66.7% 拒绝
    const B = await newPage('iso-family-reviewl-gate');
    const l7 = await doMakeup(B.page, 25, 'cn', 4, 'iso-family-reviewl-gate');
    const b25 = await B.page.evaluate(() => (JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}').v6Course?.subjects?.['2026-11-25'] || {})['语文'] || null);
    const paperScore = await B.page.evaluate(() => {
      const C = window.V6MonthlyAssessment;
      const r = C.scorePaper('cn', Array.from({ length: 20 }, () => true), { questions: Array.from({ length: 20 }, () => ({})) });
      return { score: r.score, total: r.total };
    });
    check('L7-80PCT-BOUNDARY-4OF6-REJECTED', /未达既有 80%/.test(l7.text) && b25 === null && paperScore.score === 100 && paperScore.total === 20,
      JSON.stringify({ text: (l7.text || '').slice(0, 100), completed: b25, paperScore }));

    check('L9-NO-PAGE-ERRORS', result.errors.length === 0, JSON.stringify(result.errors).slice(0, 300));
    await B.ctx.close(); await A.ctx.close();
  } catch (e) {
    result.fatal = String(e && e.stack || e);
    console.error('FATAL', result.fatal);
  } finally {
    await browser.close(); gw.srv.close(); web.srv.close();
  }
  result.finishedAt = new Date().toISOString();
  const pass = result.checks.filter(c => c.pass).length;
  result.summary = { total: result.checks.length, pass, fail: result.checks.length - pass, allPass: pass === result.checks.length, fatal: result.fatal || null };
  fs.writeFileSync(path.join(EVID, 'REVIEWL-MONTHLY-EVIDENCE.json'), JSON.stringify(result, null, 2));
  console.log('REVIEWL_SUMMARY=' + JSON.stringify(result.summary));
  for (const c of result.checks) console.log((c.pass ? 'PASS ' : 'FAIL ') + c.name + ' :: ' + String(c.detail).slice(0, 220));
  if (!result.summary.allPass) process.exitCode = 1;
}

if (SERVE) serve().catch(e => { console.error('SERVE_FATAL', e && e.stack || e); process.exitCode = 2; });
else main().catch(e => { console.error('FATAL', e && e.stack || e); process.exitCode = 2; });
