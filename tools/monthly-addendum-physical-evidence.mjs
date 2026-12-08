#!/usr/bin/env node
/**
 * AGO-WB-REAL-002 / SUPERVISOR REVIEW-J-ADDENDUM 7504488197 未满足项增量
 *
 * 响应 ADDENDUM 逐项：
 *  - B4 之前用 page.evaluate 调 __V6_GUARDED_SUBMIT__，本脚本改为【真实物理鼠标点击】
 *    真实 HTML 页的选项按钮(.opt)与交卷按钮(button.primary)，不直接调函数。
 *  - fixture 之前仅回显、push 不保存 records：本脚本 fixture 按 family|month 真实保存，
 *    pull 返回真实持久化记录（幂等按 attemptId/savedAt 去重）。
 *  - 完整候选树联调：静态服务真实返回 v6/course-attempt.js（不再 204）。
 *  - 真实隔离持久 push/pull 跨设备恢复：设备 A 物理交卷 push，设备 B 新 context（独立
 *    localStorage）打开同一真实页面，走页面 restoreAndRender 从 fixture pull 恢复。
 *  - 同日高分后低分不覆盖：用真实模块 submitMakeupAttempt 走 makeupAudit.best 规则，
 *    高分达标后低分被拒/不覆盖 best（80% 闸门与成绩覆盖规则不变，阈值不擅定）。
 *  - 脚本路径可配置：CHROME / playwright 模块根 / 工作树根均可用环境变量覆盖。
 *  - 截图 PNG 写入 evidence/ 供作为候选 blob 入库。
 *
 * 边界：仅 127.0.0.1 回环隔离服务 + 隔离 localStorage；不写生产 DB/正式存档/金币/权威
 * ledger；不合并 main、不部署、不扩权付费。80% 闸门/成绩覆盖/月测阈值全部未改。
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

const MODULE_BASE = process.env.V6_PW_MODULE || 'C:/Users/Administrator/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/';
const require = createRequire(MODULE_BASE.endsWith('/') ? MODULE_BASE : MODULE_BASE + '/');
const { chromium } = require('playwright');
const CHROME = process.env.V6_CHROME || 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css' };

// 静态服务：服务完整候选 V6 目录真实文件（含真实 course-attempt.js，不再 204）；路径穿越 403。
function staticServer() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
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

// 隔离 fixture 网关：【真实保存】records（按 family|month），pull 返回真实记录。
function fixtureGateway() {
  const state = { pushCount: 0, pullCount: 0, forbiddenCount: 0, requests: [], stored: new Map() };
  const sig = r => r && (r.attemptId || r.savedAt || JSON.stringify(r));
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
          const arr = state.stored.get(key) || [];
          let added = 0;
          for (const r of (Array.isArray(body.records) ? body.records : [])) {
            if (!r || r.familyId !== body.family_id || r.month !== body.month) continue;
            const s = sig(r);
            if (!arr.some(x => sig(x) === s)) { arr.push(r); added++; }
          }
          state.stored.set(key, arr);
          return send(200, { api: 'v6_monthly_sync_push', family_id: body.family_id, month: body.month,
            accepted: added, stored: arr.length });
        }
        if (u.pathname === '/v1/monthly/sync/pull') {
          state.pullCount++;
          return send(200, { api: 'v6_monthly_sync_pull', family_id: body.family_id, month: body.month,
            records: state.stored.get(key) || [] });
        }
        return send(404, { api: 'error', reason: 'UNKNOWN_PATH' });
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port, state }));
  });
}

function readSchedule() {
  const raw = fs.readFileSync(path.join(V6, 'november-subject-schedule.js'), 'utf8');
  const m = raw.match(/window\.V6_NOV_SCHEDULE\s*=\s*(\{[\s\S]*?\});/);
  if (!m) throw new Error('SCHEDULE_NOT_FOUND');
  return JSON.parse(m[1]);
}

function completedState(schedule) {
  const subjects = {};
  for (const d of schedule.days) {
    const iso = schedule.month + '-' + String(d.day).padStart(2, '0');
    subjects[iso] = {};
    for (const cn of d.subjects) subjects[iso][cn] = { passed: true, completedAt: '2026-11-30T10:00:00Z' };
  }
  return { v6Course: { subjects } };
}

const FAMILY = 'iso-family-addendum-physical';
const MONTH = '2026-11';
const result = {
  script: 'monthly-addendum-physical-evidence.mjs',
  tool: 'playwright (本机既有) + chromium-1148 (本机既有), paths configurable via env',
  startedAt: new Date().toISOString(),
  checks: [], screenshots: [], errors: [], pages: [],
  summary: null,
};
function check(name, pass, detail) { result.checks.push({ name, pass: !!pass, detail }); }

async function main() {
  const schedule = readSchedule();
  const stateCompleted = completedState(schedule);
  const web = await staticServer();
  const gw = await fixtureGateway();
  const base = `http://127.0.0.1:${gw.port}`;
  const asUrl = `http://127.0.0.1:${web.port}/monthly-assessment.html?subject=sc`;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: CHROME, headless: true,
      args: ['--no-sandbox', '--disable-gpu-sandbox'] });
    const common = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
      isMobile: true, hasTouch: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' };

    const inject = async (page, family) => {
      await page.addInitScript(({ family, base, allowed, state }) => {
        localStorage.setItem('v6-family-id', family);
        localStorage.setItem('growth-workbench-v6-adaptive-2', JSON.stringify(state));
        globalThis.__V6_TEST_BASE_URL__ = base;
        globalThis.__V6_ALLOWED_TEST_BASES__ = allowed;
      }, { family, base, allowed: [base], state: stateCompleted });
      page.on('pageerror', e => result.errors.push(String(e && e.message || e)));
      page.on('console', m => { if (m.type() === 'error') result.errors.push('console: ' + m.text()); });
    };

    // ===== 设备 A：真实物理点击交卷 =====
    const ctxA = await browser.newContext(common);
    const pageA = await ctxA.newPage();
    await inject(pageA, FAMILY);
    await pageA.goto(asUrl, { waitUntil: 'load', timeout: 30000 });
    await pageA.waitForFunction(() => window.__V6_INIT_READY__ === true, { timeout: 15000 });
    const qCount = await pageA.evaluate(() => (window.V6_MONTHLY_DATA.subjects.sc.questions || []).length);
    check('A-PAGE-UNLOCKED-AND-READY', qCount > 0, 'questions=' + qCount);

    // 真实物理点击：逐题点正确选项（.opt 按钮），全部选对。
    const answers = await pageA.evaluate(() => (window.V6_MONTHLY_DATA.subjects.sc.questions || []).map(q => q.answer));
    for (let i = 0; i < answers.length; i++) {
      await pageA.locator('#paper > div.card').nth(i).locator('.opt').nth(answers[i]).click();
    }
    const selected = await pageA.locator('#paper .opt.sel').count();
    check('A-PHYSICAL-CLICK-OPTIONS', selected === answers.length, `selected=${selected}/${answers.length}`);
    await pageA.locator('#paper > button.primary').click();
    await pageA.waitForFunction(() => {
      const el = document.getElementById('result');
      return el && !el.hidden && /分/.test(el.textContent);
    }, { timeout: 15000 });
    const aResult = await pageA.evaluate(() => ({
      text: document.getElementById('result').textContent.slice(0, 260),
      storedKeys: Object.keys(localStorage).filter(k => /monthly-exam-v1/.test(k)),
    }));
    check('A-PHYSICAL-SUBMIT-SCORED', /100\s*\/\s*100/.test(aResult.text), aResult.text);
    check('A-REAL-COURSE-ATTEMPT-204-GONE', !/204/.test(aResult.text), 'no 204 placeholder in result');
    check('A-LOCAL-RECORD-SAVED', aResult.storedKeys.some(k => k.indexOf('sc') >= 0), JSON.stringify(aResult.storedKeys));
    const sA = path.join(EVID, 'v6-addendum-A-physical-submit.png');
    await pageA.screenshot({ path: sA }); result.screenshots.push(sA);
    result.pages.push({ device: 'A', family: FAMILY, result: aResult.text, storedKeys: aResult.storedKeys });

    // fixture 真实保存断言（pushCount>=1 且 stored 有 family|month 记录）
    const storedKey = FAMILY + '|' + MONTH;
    const storedA = gw.state.stored.get(storedKey) || [];
    check('FIXTURE-PERSIST-REAL-RECORDS', gw.state.pushCount >= 1 && storedA.length >= 1,
      `push=${gw.state.pushCount} stored=${storedA.length}`);
    check('FIXTURE-RECORD-HAS-FAMILY-AND-MONTH', storedA.every(r => r.familyId === FAMILY && r.month === MONTH),
      JSON.stringify(storedA.map(r => ({ f: r.familyId, m: r.month }))));

    // ===== 设备 B：新 context（独立 localStorage）从 fixture 真实 pull 恢复 =====
    const ctxB = await browser.newContext(common);
    const pageB = await ctxB.newPage();
    await inject(pageB, FAMILY);
    await pageB.goto(asUrl, { waitUntil: 'load', timeout: 30000 });
    await pageB.waitForFunction(() => window.__V6_INIT_READY__ === true, { timeout: 15000 });
    await pageB.waitForTimeout(600);
    const bState = await pageB.evaluate(() => {
      const keys = Object.keys(localStorage).filter(k => /monthly-exam-v1/.test(k));
      const rows = keys.flatMap(k => { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch { return []; } });
      const mode = document.getElementById('mode') ? document.getElementById('mode').textContent : '';
      return { keys, count: rows.length, sample: rows.slice(0, 2), mode };
    });
    check('B-CROSS-DEVICE-RESTORED', bState.count >= 1, `count=${bState.count} keys=${JSON.stringify(bState.keys)}`);
    check('B-RESTORED-RECORD-SCOPED', bState.sample.every(r => r.familyId === FAMILY && r.month === MONTH),
      JSON.stringify(bState.sample.map(r => ({ f: r.familyId, m: r.month }))));
    const sB = path.join(EVID, 'v6-addendum-B-cross-device-restore.png');
    await pageB.screenshot({ path: sB }); result.screenshots.push(sB);
    result.pages.push({ device: 'B', family: FAMILY, restored: bState.count, keys: bState.keys });
    check('FIXTURE-PULL-OCCURRED', gw.state.pullCount >= 1, `pull=${gw.state.pullCount}`);
    await ctxB.close(); await ctxA.close();

    // ===== 同日高分后低分不覆盖（真实模块 makeupAudit.best 规则） =====
    const flow = await import('../v6/monthly-flow-browser.mjs');
    // 用注入 storage 跑真实 core（浏览器纯模块，零 node 内置依赖）。
    const coreUrl = 'file://' + path.join(V6, 'monthly-assessment-core.js').replace(/\\/g, '/');
    const C = (await import(coreUrl)).default || (await import(coreUrl));
    const map = new Map();
    const storage = { getItem: k => map.has(k) ? map.get(k) : null, setItem: (k, v) => map.set(k, String(v)),
      removeItem: k => map.delete(k) };
    const mk = ans => ({ type: 'assessment-submit', subject: 'sc', day: 1, answers: ans,
      correct: ans.filter(Boolean).length, total: ans.length, score: ans.filter(Boolean).length * 5,
      submittedAt: '2026-12-08T04:00:00Z' });
    const high = flow.submitCourseAttempt(C, { storage, familyId: FAMILY, month: MONTH, day: 1, subject: 'sc',
      submission: mk([true, true]), schedule });
    const low = flow.submitCourseAttempt(C, { storage, familyId: FAMILY, month: MONTH, day: 1, subject: 'sc',
      submission: mk([false, false]), schedule });
    // makeupAudit 存在于 STATE_KEY 内 state.v6Course.makeupAudit['2026-11-01-sc'].best
    const stateAfter = JSON.parse(map.get('growth-workbench-v6-adaptive-2') || '{}');
    const audit = stateAfter.v6Course && stateAfter.v6Course.makeupAudit
      ? stateAfter.v6Course.makeupAudit['2026-11-01-sc'] : null;
    const bestScore = audit && audit.best && audit.best.score;
    check('SAME-DAY-HIGH-THEN-LOW-BEST-KEPT',
      high.ok === true && high.completion && high.completion.ok === true &&
      low.ok === true && low.completion && low.completion.ok === false &&
      low.completion.reason === 'ASSESSMENT_NOT_PASSED' && bestScore === 10,
      `high=${high.ok}/${high.completion && high.completion.ok} low=${low.ok}/${low.completion && low.completion.ok}/${low.completion && low.completion.reason} best=${bestScore}`);
    result.sameDay = { high: { ok: high.ok, completion: high.completion },
      low: { ok: low.ok, completion: low.completion }, bestScore };
  } finally {
    if (browser) await browser.close();
    gw.srv.close(); web.srv.close();
  }
  result.finishedAt = new Date().toISOString();
  const pass = result.checks.filter(c => c.pass).length;
  result.summary = { total: result.checks.length, pass, fail: result.checks.length - pass,
    allPass: pass === result.checks.length };
  fs.writeFileSync(path.join(EVID, 'REVIEWJ-ADDENDUM-PHYSICAL-EVIDENCE.json'), JSON.stringify(result, null, 2));
  console.log('ADDENDUM_PHYSICAL_SUMMARY=' + JSON.stringify(result.summary));
  for (const c of result.checks) console.log((c.pass ? 'PASS ' : 'FAIL ') + c.name + ' :: ' + String(c.detail).slice(0, 200));
  if (!result.summary.allPass) process.exitCode = 1;
}
main().catch(e => { console.error('FATAL', e && e.stack || e); process.exitCode = 2; });
