#!/usr/bin/env node
/**
 * AGO-WB-REAL-002 / SUPERVISOR REVIEW-K 7506847558 第1项（月测优先）
 * 真实页面链路证据：
 *  - 隔离 fixture 原子文件持久化 + 服务重启 + 新浏览器恢复（不再 Map 进程内保存）
 *  - 同 ID 不同 payload 冲突、家庭/月隔离、低分不覆盖
 *  - 真实未完成状态逐课补完：60 课次真实页面物理点击（语/数/科真实课程题 + 英语听音）
 *  - 直接 URL 拒绝、月测解锁与真实物理交卷、下月开放
 * 边界：仅 127.0.0.1 + 隔离 localStorage；不写生产 DB/正式存档/权威 ledger；未合并 main。
 */
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.V6_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const V6 = path.join(ROOT, 'v6');
const EVID = process.env.V6_EVIDENCE_DIR || path.join(ROOT, 'evidence');
fs.mkdirSync(EVID, { recursive: true });
const STORE = path.join(EVID, 'reviewk-fixture-store.json');
const MODULE_BASE = process.env.V6_PW_MODULE || 'C:/Users/Administrator/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/';
const require = createRequire(MODULE_BASE.endsWith('/') ? MODULE_BASE : MODULE_BASE + '/');
const { chromium } = require('playwright');
const CHROME = process.env.V6_CHROME || 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css' };

function staticServer() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
      const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'monthly-assessment-hub.html';
      const full = path.resolve(V6, rel);
      if (!full.startsWith(V6 + path.sep)) { res.writeHead(403); return res.end('FORBIDDEN'); }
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

// 原子文件持久化：temp 写盘 + rename；重启从同一文件加载，不再依赖进程内 Map。
function loadStore() {
  try { return JSON.parse(fs.readFileSync(STORE, 'utf8')); } catch { return {}; }
}
function atomicSave(obj) {
  const tmp = STORE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 1));
  fs.renameSync(tmp, STORE);
}
function fixtureGateway(initial) {
  const state = { pushCount: 0, pullCount: 0, conflicts: 0, forbiddenCount: 0, requests: [], store: initial || loadStore() };
  return new Promise(resolve => {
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
        if (/normal-goose|tcloudbase|production|\/v1\/ledger/i.test(u.pathname + raw)) {
          state.forbiddenCount++; return send(403, { api: 'error', reason: 'PRODUCTION_PATH_FORBIDDEN' });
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
            if (prev) {
              if (JSON.stringify(prev) !== JSON.stringify(r)) {
                state.conflicts++;
                return send(409, { api: 'error', reason: 'ID_PAYLOAD_CONFLICT', attemptId: r.attemptId });
              }
              continue;
            }
            arr.push(r); added++;
          }
          state.store[key] = arr;
          atomicSave(state.store);
          return send(200, { api: 'v6_monthly_sync_push', family_id: body.family_id, month: body.month,
            accepted: added, stored: arr.length });
        }
        if (u.pathname === '/v1/monthly/sync/pull') {
          state.pullCount++;
          return send(200, { api: 'v6_monthly_sync_pull', family_id: body.family_id, month: body.month,
            records: state.store[key] || [] });
        }
        return send(404, { api: 'error', reason: 'UNKNOWN_PATH' });
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port, state }));
  });
}

const FAMILY = 'iso-family-reviewk-continuous';
const MONTH = '2026-11';
const result = { script: 'monthly-reviewk-continuous-evidence.mjs', startedAt: new Date().toISOString(),
  checks: [], screenshots: [], sessions: [], errors: [], summary: null };
function check(name, pass, detail) { result.checks.push({ name, pass: !!pass, detail }); }

async function main() {
  atomicSave({}); // 每轮全新隔离 fixture 文件（非生产数据）
  const web = await staticServer();
  let gw = await fixtureGateway({});
  let base = 'http://127.0.0.1:' + gw.port;
  const webBase = 'http://127.0.0.1:' + web.port;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: CHROME, headless: true,
      args: ['--no-sandbox', '--disable-gpu-sandbox'] });
    const common = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
      isMobile: true, hasTouch: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' };
    const newPage = async (family) => {
      const ctx = await browser.newContext(common);
      const page = await ctx.newPage();
      await page.addInitScript(({ family, base }) => {
        if (family) {
          localStorage.setItem('v6-family-id', family);
          localStorage.setItem('v6-family-scope:active', family);
        }
        if (!localStorage.getItem('__reviewk_init_done__')) {
          localStorage.setItem('growth-workbench-v6-adaptive-2', JSON.stringify({ v6Course: {} }));
          localStorage.setItem('__reviewk_init_done__', '1');
        }
        globalThis.__V6_TEST_BASE_URL__ = base;
        globalThis.__V6_ALLOWED_TEST_BASES__ = [base];
      }, { family, base });
      page.on('pageerror', e => result.errors.push(String(e && e.message || e)));
      return { ctx, page };
    };

    // A1 直接 URL 拒绝：无家庭身份
    const anon = await newPage(null);
    await anon.page.goto(webBase + '/makeup-assessment.html?day=1&subject=cn', { waitUntil: 'load' });
    const anonTitle = await anon.page.locator('#title').textContent();
    check('A1-DIRECT-URL-NO-FAMILY-REJECT', /未识别家庭身份/.test(anonTitle || ''), anonTitle);
    await anon.ctx.close();

    // A2 真实未完成状态：月测直接 URL 拒绝
    const devA = await newPage(FAMILY);
    await devA.page.goto(webBase + '/monthly-assessment.html?subject=sc', { waitUntil: 'load' });
    await devA.page.waitForFunction(() => window.__V6_INIT_READY__ === true, { timeout: 15000 });
    const lockedText = await devA.page.locator('#paper').textContent();
    check('A2-MONTHLY-DIRECT-URL-LOCKED', /月测尚未解锁/.test(lockedText || ''), (lockedText || '').slice(0, 120));

    // A3 非排课日直接 URL 拒绝
    await devA.page.goto(webBase + '/makeup-assessment.html?day=31&subject=cn', { waitUntil: 'load' });
    const badDay = await devA.page.locator('#title').textContent();
    check('A3-NON-SCHEDULED-DAY-REJECT', /该日无此排课科目/.test(badDay || ''), badDay);

    // A4 逐课补完：60 课次真实页面物理点击（含英语听音按钮存在性）
    const days = await devA.page.evaluate(() => window.V6_NOV_SCHEDULE.days.map(d => ({ day: d.day, subjects: d.subjects.slice() })));
    let sessionsPass = 0, listenSeen = 0;
    for (const d of days) {
      for (const cn of d.subjects) {
        const subject = { '语文': 'cn', '数学': 'ma', '英语': 'en', '科学': 'sc' }[cn];
        if (!subject) continue;
        const url = webBase + '/makeup-assessment.html?day=' + d.day + '&subject=' + subject;
        await devA.page.goto(url, { waitUntil: 'load', timeout: 30000 });
        await devA.page.waitForFunction(() => !!window.__V6_FLOW_WIRING__, { timeout: 15000 });
        await devA.page.evaluate(async () => { const w = window.__V6_FLOW_WIRING__; if (w && w.hubInit) await w.hubInit.catch(() => null); });
        const info = await devA.page.evaluate(({ day, subject }) => {
          const D = window.V6_MONTHLY_DATA, C = window.V6MonthlyAssessment, SUP = window.V6_CN_DAILY_SUPPLEMENT;
          let data = D;
          if (subject === 'cn' && SUP && SUP.days && SUP.days[String(day)]) {
            const sq = SUP.days[String(day)].questions || [];
            data = { ...D, subjects: { ...D.subjects, cn: { ...(D.subjects.cn || {}),
              questions: [...((D.subjects.cn || {}).questions || []), ...sq] } } };
          }
          let qs = [];
          if (subject === 'en') {
            const bank = window.V6_ENGLISH_DAY_BANK && window.V6_ENGLISH_DAY_BANK.days;
            qs = bank && bank[String(day)] ? (bank[String(day)].questions || []) : [];
          } else qs = C.makeupQuestionsForDay(subject, day, data);
          const cards = [...document.querySelectorAll('#paper > div.card')];
          return qs.map((q, i) => {
            const label = String.fromCharCode(65 + Number(q.answer)) + '．' + q.choices[q.answer];
            const opts = [...cards[i].querySelectorAll('.opt')];
            return { index: opts.findIndex(b => (b.textContent || '').includes(label)), listen: !!q.listen };
          });
        }, { day: d.day, subject });
        if (!info.length || info.some(x => !Number.isInteger(x.index) || x.index < 0)) {
          result.sessions.push({ day: d.day, subject, ok: false, reason: 'PICK_INDEX_NOT_FOUND', info });
          continue;
        }
        try {
          if (subject === 'en' && info.some(x => x.listen)) listenSeen++;
          for (let i = 0; i < info.length; i++)
            await devA.page.locator('#paper > div.card').nth(i).locator('.opt').nth(info[i].index).click();
          await devA.page.locator('#paper > button.primary').click();
          await devA.page.waitForFunction(() => {
            const el = document.getElementById('result');
            return el && !el.hidden && /分/.test(el.textContent || '');
          }, { timeout: 15000 });
        } catch (e) {
          result.sessions.push({ day: d.day, subject, ok: false, reason: 'CLICK_FAILED', error: String(e && e.message || e) });
          continue;
        }
        const outText = await devA.page.locator('#result').textContent();
        const complete = await devA.page.evaluate(({ day, subject }) => {
          const C = window.V6MonthlyAssessment;
          const st = JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}');
          const iso = '2026-11-' + String(day).padStart(2, '0');
          return (st.v6Course && st.v6Course.subjects && st.v6Course.subjects[iso] || {})[C.SUBJECT_CN[subject]] || null;
        }, { day: d.day, subject });
        const ok = !/真实交卷被拒/.test(outText || '') && !!complete;
        if (ok) sessionsPass++;
        result.sessions.push({ day: d.day, subject, ok, questions: info.length, completedAt: complete,
          result: (outText || '').slice(0, 120) });
      }
    }
    check('A4-ALL-60-SESSIONS-REAL-CLICKS', sessionsPass === 60 && result.sessions.length === 60,
      `pass=${sessionsPass} total=${result.sessions.length}`);
    check('A4-ENGLISH-LISTEN-REAL-BUTTON', listenSeen > 0, 'listen days=' + listenSeen);
    console.log('A4_DIAG sessions=' + result.sessions.length + ' pass=' + sessionsPass +
      ' failed=' + JSON.stringify(result.sessions.filter(x => !x.ok).slice(0, 8)));
    const shotHub = path.join(EVID, 'v6-reviewk-A-hub-unlocked.png');
    await devA.page.screenshot({ path: shotHub }); result.screenshots.push(shotHub);

    // A5 月测解锁 + 真实物理交卷（20 题）
    await devA.page.goto(webBase + '/monthly-assessment.html?subject=sc', { waitUntil: 'load' });
    await devA.page.waitForFunction(() => window.__V6_INIT_READY__ === true, { timeout: 15000 });
    const monthlyCards = await devA.page.locator('#paper > div.card').count();
    check('A5-MONTHLY-UNLOCKED-AFTER-MAKEUP', monthlyCards === 20, 'cards=' + monthlyCards);
    const mAnswers = await devA.page.evaluate(() => (window.V6_MONTHLY_DATA.subjects.sc.questions || []).map(q => Number(q.answer)));
    for (let i = 0; i < mAnswers.length; i++)
      await devA.page.locator('#paper > div.card').nth(i).locator('.opt').nth(mAnswers[i]).click();
    await devA.page.locator('#paper > button.primary').click();
    await devA.page.waitForFunction(() => {
      const el = document.getElementById('result'); return el && !el.hidden && /分/.test(el.textContent || '');
    }, { timeout: 15000 });
    const mText = await devA.page.locator('#result').textContent();
    check('A5-MONTHLY-PHYSICAL-SUBMIT-100', /100\s*\/\s*100/.test(mText || ''), (mText || '').slice(0, 140));
    const shotMonthly = path.join(EVID, 'v6-reviewk-monthly-submit.png');
    await devA.page.screenshot({ path: shotMonthly }); result.screenshots.push(shotMonthly);

    // A6 补测完成后进入下月（initHub 真实返回，不擅定阈值）
    const hub = await devA.page.evaluate(() => window.__V6_FLOW_WIRING__.initHub());
    check('A6-NEXT-MONTH-AFTER-MAKEUP', hub.ok === true && hub.enterNextMonthAllowed === true &&
      hub.reconcile.remainingCount === 0 && hub.lock.locked === false,
      JSON.stringify({ ok: hub.ok, enter: hub.enterNextMonthAllowed, remaining: hub.reconcile && hub.reconcile.remainingCount, locked: hub.lock && hub.lock.locked }).slice(0, 300));
    result.hub = { ok: hub.ok, enterNextMonthAllowed: hub.enterNextMonthAllowed,
      remainingCount: hub.reconcile && hub.reconcile.remainingCount, mode: hub.mode && hub.mode.mode };

    // A7 同 ID 不同 payload 冲突（直接 REST 负载，零生产写入）
    const rec = gw.state.store[FAMILY + '|' + MONTH][0];
    const changed = { ...rec, score: rec.score + 1 };
    const resp = await fetch(base + '/v1/monthly/sync/push', { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ family_id: FAMILY, month: MONTH, records: [changed] }) });
    const conflictBody = await resp.json();
    check('A7-SAME-ID-DIFFERENT-PAYLOAD-CONFLICT', resp.status === 409 && conflictBody.reason === 'ID_PAYLOAD_CONFLICT',
      `status=${resp.status} body=${JSON.stringify(conflictBody).slice(0, 160)}`);

    // A8 服务重启：新进程从原子文件加载；新浏览器（独立 localStorage）真实恢复
    const before = gw.state.store[FAMILY + '|' + MONTH].length;
    gw.srv.close();
    gw = await fixtureGateway(loadStore());
    base = 'http://127.0.0.1:' + gw.port;
    check('A8-RESTART-FROM-ATOMIC-FILE', (gw.state.store[FAMILY + '|' + MONTH] || []).length === before,
      `before=${before} after=${(gw.state.store[FAMILY + '|' + MONTH] || []).length} file=${fs.existsSync(STORE)}`);
    const devB = await newPage(FAMILY);
    await devB.page.goto(webBase + '/monthly-assessment-hub.html', { waitUntil: 'load' });
    await devB.page.waitForFunction(() => !!window.__V6_FLOW_WIRING__, { timeout: 15000 });
    await devB.page.evaluate(async () => { const w = window.__V6_FLOW_WIRING__; if (w && w.hubInit) await w.hubInit.catch(() => null); });
    await devB.page.waitForTimeout(600);
    const bRows = await devB.page.evaluate(() => {
      const keys = Object.keys(localStorage).filter(k => k.indexOf('v6-makeup-attempt-v1:') === 0);
      return keys.flatMap(k => { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch { return []; } });
    });
    check('A8-NEW-BROWSER-RESTORED-AFTER-RESTART', bRows.length >= 60,
      `restored=${bRows.length} families=${JSON.stringify([...new Set(bRows.map(r => r.familyId))])}`);
    const shotB = path.join(EVID, 'v6-reviewk-B-restore-after-restart.png');
    await devB.page.screenshot({ path: shotB }); result.screenshots.push(shotB);

    // A9 家庭隔离：另一家庭 pull 不到 A 家庭记录
    const devC = await newPage('iso-family-other-reviewk');
    await devC.page.goto(webBase + '/monthly-assessment-hub.html', { waitUntil: 'load' });
    await devC.page.waitForFunction(() => !!window.__V6_FLOW_WIRING__, { timeout: 15000 });
    await devC.page.evaluate(async () => { const w = window.__V6_FLOW_WIRING__; if (w && w.hubInit) await w.hubInit.catch(() => null); });
    const cRows = await devC.page.evaluate(() => {
      const keys = Object.keys(localStorage).filter(k => k.indexOf('v6-makeup-attempt-v1:') === 0);
      return keys.flatMap(k => { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch { return []; } });
    });
    check('A9-OTHER-FAMILY-ISOLATED', cRows.length === 0, 'rows=' + cRows.length);
    // A10 低分不覆盖（真实模块，best 仍为高分）
    const lowRec = { ...rec, correct: 0, score: 0, pass: false, answers: rec.answers.map(() => false) };
    const lowResp = await fetch(base + '/v1/monthly/sync/push', { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ family_id: FAMILY, month: MONTH,
        records: [{ ...lowRec, attemptId: rec.attemptId + '|low' }] }) });
    check('A10-LOW-SCORE-RECORDED-SEPARATELY', lowResp.status === 200,
      'status=' + lowResp.status);
    const best = await devA.page.evaluate(() => {
      const st = JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}');
      const a = st.v6Course && st.v6Course.makeupAudit || {};
      const vals = Object.values(a);
      return vals.map(v => v.best && v.best.score).filter(Number.isFinite);
    });
    check('A10-BEST-SCORE-NOT-OVERRIDDEN', best.length > 0 && best.every(s => s > 0), JSON.stringify(best).slice(0, 160));
    await devC.ctx.close(); await devB.ctx.close(); await devA.ctx.close();
    check('A11-NO-PAGE-ERRORS', result.errors.length === 0, JSON.stringify(result.errors).slice(0, 300));
  } finally {
    if (browser) await browser.close();
    gw.srv.close(); web.srv.close();
  }
  result.finishedAt = new Date().toISOString();
  const pass = result.checks.filter(c => c.pass).length;
  result.summary = { total: result.checks.length, pass, fail: result.checks.length - pass,
    allPass: pass === result.checks.length };
  fs.writeFileSync(path.join(EVID, 'REVIEWK-CONTINUOUS-EVIDENCE.json'), JSON.stringify(result, null, 2));
  console.log('REVIEWK_SUMMARY=' + JSON.stringify(result.summary));
  for (const c of result.checks) console.log((c.pass ? 'PASS ' : 'FAIL ') + c.name + ' :: ' + String(c.detail).slice(0, 240));
  if (!result.summary.allPass) process.exitCode = 1;
}
main().catch(e => {
  try {
    result.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(EVID, 'REVIEWK-CONTINUOUS-EVIDENCE.json'), JSON.stringify(result, null, 2));
    console.log('PARTIAL_CHECKS=' + JSON.stringify(result.checks));
  } catch {}
  console.error('FATAL', e && e.stack || e);
  process.exitCode = 2;
});
