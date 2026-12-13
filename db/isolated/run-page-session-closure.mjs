/**
 * db/isolated/run-page-session-closure.mjs — 「真实页面会话 + 无直写 + 可交卷/读回」最小闭环
 *
 * SUPERVISOR-RELEASE-FINAL `7670120270`（2026-12-13）：批准在隔离候选上完成最后两处接线修复，
 * 只跑**一次**最小闭环，不重跑隔离数据库全套、不新建试玩、不要求老板答题。
 *
 * 这个脚本验证的就是「页面真实代码路径」，不是模块单测：
 *   1) 身份：页面 → `v6-family-identity#ensureFamilyIdForPage` → `r5/identity#currentAuth`
 *      → `__V6_R5_AUTH__` → `rdb-client` 的 `Authorization: Bearer`（**没有** `__V6_R5_TOKEN__` 注入）；
 *   2) 交卷：页面点「交卷」→ `assessment-page-rpc#submitPicks` → `POST /rpc/r5_child_record_assessment`；
 *      分数只显示服务端返回的值；
 *   3) 读回：hub 与首页入口各自恢复云端 best（同一条 auth 入口）；
 *   4) 无直写：任何 `POST/PATCH /rest/v1/growth_learning_records` 都必须为 0 次；
 *   5) 失败可重试：无会话 → 界面「成绩未保存」且按钮恢复「重试交卷」，恢复会话后重试可保存。
 *
 * 边界：CloudBase 会话是**测试替身**（注入 `window.cloudbase`），因为本机没有老板的登录凭据；
 * 网关是本脚本内的内存 stub，按 PostgREST/RPC 契约应答（不连生产、不读生产数据）。
 * 因此本脚本证明的是**接线与失败语义**，不证明真实账号端到端（那需要老板真机登录）。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const V6 = path.join(ROOT, 'v6');
const requireFrom = createRequire(path.join(ROOT, 'node_modules', 'noop.js'));
let playwright = null;
const CHROME = process.env.V6_CHROME || 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';
for (const base of [
  path.join(ROOT, 'node_modules'),
  'E:/塔防/2026-11-16/2d-phaser-3-typescript-vite-2d/outputs/tv-factory/node_modules',
  'E:/塔防/work/v6-verify-0916/node_modules',
]) {
  try { playwright = createRequire(path.join(base, 'noop.js'))('playwright'); break; } catch { /* 继续找 */ }
}
if (!playwright) { console.error('PLAYWRIGHT_NOT_AVAILABLE'); process.exit(2); }

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.svg': 'image/svg+xml',
};

/* ------------------------------------------------------------ 月测答案键（真实题库） */
function loadMonthlyData() {
  const code = fs.readFileSync(path.join(V6, 'monthly-assessment-data.js'), 'utf8');
  const sandbox = {};
  // eslint-disable-next-line no-new-func
  new Function('window', code)(sandbox);
  return sandbox.V6_MONTHLY_DATA;
}
function loadSchedule() {
  const code = fs.readFileSync(path.join(V6, 'november-subject-schedule.js'), 'utf8');
  const sandbox = {};
  new Function('window', code)(sandbox);
  return sandbox.V6_NOV_SCHEDULE;
}
const DATA = loadMonthlyData();
const SCHEDULE = loadSchedule();

/** 让「四科课程全部完成」：按真实排课表逐日逐科写完成时间（跨月 → 原月份月测开放）。 */
function seedState() {
  const subjects = {};
  for (const d of SCHEDULE.days) {
    const iso = '2026-11-' + String(d.day).padStart(2, '0');
    const row = {};
    for (const cn of d.subjects) row[cn] = iso + 'T10:00:00.000Z';
    subjects[String(d.day)] = row;
  }
  return { v6Course: { subjects } };
}

/* ------------------------------------------------------------- 内存网关（RPC 契约） */
function createGateway() {
  const stats = { familyCalls: 0, submitCalls: 0, bestCalls: 0, directWrites: 0, unauthorized: 0, other: [] };
  const ledger = { attempts: 0, best: null };
  function json(res, code, body) {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  }
  function payloadOf(q, idx) {
    const choices = q && q.choices;
    return Array.isArray(choices) ? choices[idx] : null;
  }
  async function handle(req, res, raw) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const auth = req.headers.authorization || '';
    if (auth !== 'Bearer e2e-access-token') { stats.unauthorized++; return json(res, 401, { code: '401', message: 'no session' }); }
    if (req.method === 'GET' && url.pathname === '/v1/rdb/rest/growth_family_members') {
      stats.familyCalls++;
      return json(res, 200, [{ family_id: 'e2e-family-a01', user_id: 'u-e2e-1', member_role: 'parent' }]);
    }
    if (req.method === 'POST' && url.pathname === '/v1/rdb/rest/rpc/r5_child_record_assessment') {
      stats.submitCalls++;
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch { body = {}; }
      const paperId = String(body.p_paper || '');
      const month = paperId.startsWith('month-') ? paperId.slice(6, 13) : null;
      const subject = String(body.p_subject || '');
      const answers = (body.p_answers && typeof body.p_answers === 'object' && !Array.isArray(body.p_answers)) ? body.p_answers : {};
      const paper = DATA && DATA.subjects && DATA.subjects[subject];
      if (!month || !paper || !Array.isArray(paper.questions)) {
        return json(res, 200, { status: 'BAD_PAPER' });
      }
      if (body.p_kind !== 'monthly') return json(res, 200, { status: 'KIND_NOT_IN_THIS_RELEASE' });
      let correct = 0;
      paper.questions.forEach((q, i) => {
        const got = answers[String(i + 1)];
        const exp = payloadOf(q, q.answer);
        const expNorm = Array.isArray(exp) ? exp.join('|') : String(exp);
        const gotNorm = Array.isArray(got) ? got.join('|') : String(got);
        if (gotNorm === expNorm) correct++;
      });
      const total = paper.questions.length;
      const score = Math.round((correct / total) * 10000) / 100;
      const passed = correct * 100 >= total * 80;
      ledger.attempts++;
      const rec = { score, correct, total, passed };
      if (!ledger.best || score > ledger.best.score) ledger.best = rec;
      return json(res, 200, {
        status: 'RECORDED', month, correct, total, score, passed, gate: 0.8,
        record_id: 'e2e-monthly-' + subject, best_score: ledger.best.score,
      });
    }
    if (req.method === 'POST' && url.pathname === '/v1/rdb/rest/rpc/r5_child_assessment_best') {
      stats.bestCalls++;
      return json(res, 200, { status: 'OK', best: ledger.best, attempts: ledger.attempts, gate: 0.8 });
    }
    if (url.pathname === '/v1/rdb/rest/growth_learning_records' && req.method !== 'GET') {
      stats.directWrites++;   // 旧直写路径：生产 authenticated 只有 SELECT
      return json(res, 403, { code: '42501', message: 'permission denied for table growth_learning_records' });
    }
    stats.other.push(req.method + ' ' + url.pathname);
    return json(res, 404, { code: '404', message: 'not found' });
  }
  return { stats, handle };
}

function startStatic() {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(V6, rel.replace(/^\/+/, ''));
    if (!file.startsWith(V6)) { res.writeHead(403); res.end('no'); return; }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
      res.end(buf);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail === undefined ? null : detail });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
}

const GATEWAY_HOST = 'https://normal-goose-d5g4qyzr8bb389a4a.api.tcloudbasegateway.com';

function initScript({ authOk, state }) {
  return `(() => {
    const state = ${JSON.stringify(state)};
    try { localStorage.setItem('growth-workbench-v6-adaptive-2', JSON.stringify(state)); } catch (e) {}
    try { localStorage.setItem('v6-family-id', 'e2e-family-a01'); } catch (e) {}
    window.__V6_ASSESSMENT_RPC__ = true;
    window.__V6_ASSESSMENT_RPC_ENABLED__ = true;
    window.__V6_MONTHLY_PROD_SYNC__ = true;
    const okNow = () => (window.__E2E_AUTH_OK__ !== false) && ${authOk ? 'true' : 'true'};
    window.cloudbase = { init() { return { auth: {
      getSession: async () => {
        if (!okNow()) throw new Error('NO_SESSION');
        return { data: { session: { user: { id: 'u-e2e-1' }, access_token: 'e2e-access-token' } } };
      },
      getAccessToken: async () => {
        if (!okNow()) throw new Error('NO_SESSION');
        return { accessToken: 'e2e-access-token' };
      },
    } }; } };
    ${authOk ? '' : "window.__E2E_AUTH_OK__ = false;"}
  })();`;
}

async function runHappy(browser, base, gateway) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.route(GATEWAY_HOST + '/**', async (route) => {
    const req = route.request();
    const raw = req.postData() || '';
    const fakeRes = {
      writeHead(code, headers) { this._code = code; this._headers = headers; },
      end(body) { route.fulfill({ status: this._code || 200, headers: this._headers || {}, body: body || '' }); },
    };
    await gateway.handle({ url: req.url().replace(GATEWAY_HOST, ''), method: req.method(), headers: req.headers() }, fakeRes, raw);
  });
  await ctx.route('https://static.cloudbase.net/**', (r) => r.abort());
  await ctx.route('https://imgcache.qq.com/**', (r) => r.abort());
  const page = await ctx.newPage();
  if (process.env.V6_DEBUG) page.on('console', (m) => console.log('[console]', m.type(), m.text().slice(0, 200)));
  await page.addInitScript(initScript({ authOk: true, state: seedState() }));
  await page.goto(base + '/monthly-assessment.html?subject=cn', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.getElementById('title') && /语文月末测评/.test(document.getElementById('title').textContent), null, { timeout: 15000 });
  check('A1 页面解锁（跨月补完 → 原月份月测开放）', true);

  const answers = await page.evaluate(() => window.V6_MONTHLY_DATA.subjects.cn.questions.map((q) => q.answer));
  const cards = await page.$$('#paper > .card');
  for (let i = 0; i < answers.length; i++) {
    const opts = await cards[i].$$('.opt');
    await opts[answers[i]].click();
  }
  await page.click('button.primary');
  try {
    await page.waitForFunction(() => /100 \/ 100/.test((document.getElementById('result') || {}).textContent || ''), null, { timeout: 15000 });
  } catch (e) {
    console.log('DEBUG result=', await page.$eval('#result', (n) => n.textContent).catch(() => null));
    console.log('DEBUG stats=', JSON.stringify(gateway.stats));
    throw e;
  }
  const resText = await page.$eval('#result', (n) => n.textContent);
  check('A2 交卷后显示服务端分数（20/20 → 100/100）', /100 \/ 100/.test(resText), resText.slice(0, 80));
  check('A3 网关收到 1 次 RPC 交卷且带 Bearer（非匿名、非 __V6_R5_TOKEN__）', gateway.stats.submitCalls === 1, gateway.stats);
  check('A4 直写 growth_learning_records 次数 = 0', gateway.stats.directWrites === 0, gateway.stats.directWrites);
  check('A5 页面写入 __V6_R5_AUTH__（auth 句柄已由唯一入口赋值）', await page.evaluate(() => !!globalThis.__V6_R5_AUTH__));

  // hub：禁止旧直写 + 读云端 best
  const hub = await ctx.newPage();
  await hub.addInitScript(initScript({ authOk: true, state: seedState() }));
  await hub.goto(base + '/monthly-assessment-hub.html', { waitUntil: 'domcontentloaded' });
  await hub.waitForFunction(() => !!window.__V6_MONTHLY_TRANSPORT__, null, { timeout: 15000 });
  const hubT = await hub.evaluate(() => window.__V6_MONTHLY_TRANSPORT__);
  check('A6 hub 传输标记：directWriteDisabled=true 且无生产直写传输', hubT && hubT.directWriteDisabled === true && hubT.available === false, hubT);
  const hubBest = await hub.evaluate(() => window.__V6_MONTHLY_BEST_RESTORE__);
  check('A7 hub 从云端读回 best（同一条 auth 入口）', !!(hubBest && hubBest.ok === true && hubBest.restored >= 1), hubBest && { ok: hubBest.ok, status: hubBest.status, restored: hubBest.restored });

  // 首页入口：best 恢复走同一接口
  const home = await ctx.newPage();
  await home.addInitScript(initScript({ authOk: true, state: seedState() }));
  await home.goto(base + '/index.html', { waitUntil: 'domcontentloaded' });
  await home.waitForFunction(() => !!(window.__V6_M80_ENTRY__ && window.__V6_M80_ENTRY__.bestRestore), null, { timeout: 20000 });
  const entry = await home.evaluate(() => window.__V6_M80_ENTRY__);
  check('A8 首页 best 恢复 attempted=true 且 ok=true', !!(entry.bestRestore && entry.bestRestore.attempted === true && entry.bestRestore.ok === true), entry.bestRestore);

  await ctx.close();
}

async function runRetry(browser, base, gateway) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.route(GATEWAY_HOST + '/**', async (route) => {
    const req = route.request();
    const raw = req.postData() || '';
    const fakeRes = {
      writeHead(code, headers) { this._code = code; this._headers = headers; },
      end(body) { route.fulfill({ status: this._code || 200, headers: this._headers || {}, body: body || '' }); },
    };
    await gateway.handle({ url: req.url().replace(GATEWAY_HOST, ''), method: req.method(), headers: req.headers() }, fakeRes, raw);
  });
  const page = await ctx.newPage();
  await page.addInitScript(initScript({ authOk: false, state: seedState() }));
  await page.goto(base + '/monthly-assessment.html?subject=cn', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => /语文月末测评/.test(document.getElementById('title').textContent), null, { timeout: 15000 });
  const answers = await page.evaluate(() => window.V6_MONTHLY_DATA.subjects.cn.questions.map((q) => q.answer));
  const cards = await page.$$('#paper > .card');
  for (let i = 0; i < answers.length; i++) {
    const opts = await cards[i].$$('.opt');
    await opts[answers[i]].click();
  }
  const before = gateway.stats.submitCalls;
  await page.click('button.primary');
  await page.waitForFunction(() => /未保存|未上传/.test(document.getElementById('result').textContent), null, { timeout: 15000 });
  const failText = await page.$eval('#result', (n) => n.textContent);
  const btn = await page.$eval('button.primary', (n) => ({ disabled: n.disabled, text: n.textContent }));
  check('B1 无会话：界面如实显示未保存（不谎报已保存）', /成绩未保存|成绩未上传|未取得家长登录身份/.test(failText), failText.slice(0, 90));
  check('B2 无会话：提交按钮恢复为可点的「重试交卷」', btn.disabled === false && /重试/.test(btn.text), btn);
  check('B3 无会话：网关没有收到任何交卷请求（无匿名提交）', gateway.stats.submitCalls === before, gateway.stats.submitCalls - before);

  await page.evaluate(() => { window.__E2E_AUTH_OK__ = true; });
  await page.click('button.primary');
  await page.waitForFunction(() => /100 \/ 100/.test(document.getElementById('result').textContent), null, { timeout: 15000 });
  check('B4 恢复会话后重试 → 服务端判分保存成功', gateway.stats.submitCalls === before + 1, gateway.stats.submitCalls);
  await ctx.close();
}

function staticChecks() {
  const pages = ['monthly-assessment.html', 'monthly-assessment-hub.html', 'english-monthly-assessment.html'];
  const texts = pages.map((p) => [p, fs.readFileSync(path.join(V6, p), 'utf8')]);
  const direct = texts.filter(([, t]) => /openProductionMonthlySync\s*\(/.test(t)).map(([p]) => p);
  check('C1 三个页面均不再调用生产直写装配 openProductionMonthlySync', direct.length === 0, direct);
  const submitCallers = texts.filter(([, t]) => /submitPicks\s*\(/.test(t)).map(([p]) => p);
  check('C2 三科页 + 英语页交卷仍走同一 submitPicks（三科页 hub 不含提交）', submitCallers.length === 2, submitCallers);
  const authUse = texts.filter(([, t]) => /ensurePageAuth/.test(t)).map(([p]) => p);
  check('C3 页面交卷/恢复路径显式使用统一 auth 入口', authUse.length === 3, authUse);
  const rpc = fs.readFileSync(path.join(V6, 'r5/assessment-page-rpc.mjs'), 'utf8');
  check('C4 RPC 模块无内置令牌字面量（无 gho_/Bearer 常量）', !/Bearer\s+[A-Za-z0-9]/.test(rpc) && !/gho_[A-Za-z0-9]{8,}/.test(rpc));
}

(async () => {
  const gateway = createGateway();
  const { server, port } = await startStatic();
  const base = 'http://127.0.0.1:' + port;
  const browser = await playwright.chromium.launch({ headless: true, executablePath: fs.existsSync(CHROME) ? CHROME : undefined });
  try {
    await runHappy(browser, base, gateway);
    await runRetry(browser, base, gateway);
    staticChecks();
  } finally {
    await browser.close();
    server.close();
  }
  const pass = results.filter((r) => r.ok).length;
  console.log('SUMMARY', pass + '/' + results.length,
    'submit=' + gateway.stats.submitCalls, 'best=' + gateway.stats.bestCalls,
    'family=' + gateway.stats.familyCalls, 'directWrites=' + gateway.stats.directWrites,
    'unauthorized=' + gateway.stats.unauthorized, 'other=' + JSON.stringify(gateway.stats.other));
  console.log('RESULT ' + (pass === results.length ? 'ALL_PASS' : 'FAILED'));
  process.exit(pass === results.length ? 0 : 1);
})();
