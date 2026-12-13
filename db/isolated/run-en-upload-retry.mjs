/**
 * db/isolated/run-en-upload-retry.mjs —— 英语月测「上传失败 → 保留原作答 → 重试提交，不重答整卷」
 *
 * 指令：SUPERVISOR-MONTHLY-CONDITIONAL-RELEASE `7671702940`（2026-12-13T11:53:21Z）
 * 要求「独立核实英语上传失败后能保留原作答并重试提交，而非要求重答整卷，若确有缺陷仅修该处并定向验证」。
 *
 * 本脚本用**真实页面代码**（v6/english-monthly-assessment.html + 真实 r5/assessment-page-rpc.mjs）
 * 跑一次真实的失败—重试链路：
 *   E1 本机成绩已落盘（v6-english-monthly-exam-v1 1 条）
 *   E2 上传失败时界面如实说「未保存」，不谎报已保存
 *   E3 结果页出现「重新交卷」控件（不要求重答整卷）
 *   E4 点「重新交卷」→ 网关收到第 2 次提交，且**没有回到题目页**
 *   E5 成功后 pending 记录被清除
 *   E6 刷新页面（pending 仍在）→ 仍可「重新交卷」，仍不重答
 *
 * 边界：CloudBase 会话是测试替身（注入 window.cloudbase），网关是本脚本内存 stub，
 * 不连生产、不读生产数据、不写任何真实成绩。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const V6 = path.join(ROOT, 'v6');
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

function loadMonthlyData() {
  const code = fs.readFileSync(path.join(V6, 'monthly-assessment-data.js'), 'utf8');
  const sandbox = {};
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

/** 英语原卷 20 题的正确选项文案（页面只打乱选项顺序、不打乱题序；按文案点选才与真孩子作答等价） */
function englishAnswerLabels() {
  const html = fs.readFileSync(path.join(V6, 'english-monthly-assessment.html'), 'utf8');
  const block = (html.match(/const items=\[([\s\S]*?)\n\];/) || [])[1] || '';
  const out = [];
  for (const m of block.matchAll(/choices:\[(.*?)\],answer:(\d)/gs)) {
    let choices;
    // 源码里选项是单引号 JS 字面量（不是 JSON），用 Function 求值而不是 JSON.parse
    try { choices = new Function('return [' + m[1] + '];')(); } catch { choices = null; }
    if (!choices) continue;
    const cell = choices[Number(m[2])];
    out.push(Array.isArray(cell) ? String(cell[1]) : String(cell));
  }
  return out;
}
const KEY = englishAnswerLabels();

/** 英语卷的「正确答案载荷」：字符串，或情景题的 [emoji, 中文] 用 | 连接（与 RPC 载荷形态一致） */
function englishExpected() {
  const html = fs.readFileSync(path.join(V6, 'english-monthly-assessment.html'), 'utf8');
  const block = (html.match(/const items=\[([\s\S]*?)\n\];/) || [])[1] || '';
  const out = [];
  for (const m of block.matchAll(/choices:\[(.*?)\],answer:(\d)/gs)) {
    let choices;
    try { choices = new Function('return [' + m[1] + '];')(); } catch { choices = null; }
    if (!choices) continue;
    const cell = choices[Number(m[2])];
    out.push(Array.isArray(cell) ? cell.join('|') : String(cell));
  }
  return out;
}
const EN_EXPECT = englishExpected();

function createGateway() {
  const stats = { submitCalls: 0, failNext: 1, familyCalls: 0, directWrites: 0, unauthorized: 0, other: [] };
  const ledger = { attempts: 0, best: null };
  function json(res, code, body) {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  }
  function payloadOf(q, idx) {
    const choices = q && q.choices;
    if (!Array.isArray(choices)) return null;
    const cell = choices[idx];
    return Array.isArray(cell) ? cell.join('|') : cell;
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
      if (stats.failNext > 0) {
        stats.failNext--;
        return json(res, 500, { code: '500', message: 'simulated upload failure' });
      }
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch { body = {}; }
      const answers = (body.p_answers && typeof body.p_answers === 'object' && !Array.isArray(body.p_answers)) ? body.p_answers : {};
      if (body.p_kind !== 'monthly') return json(res, 200, { status: 'KIND_NOT_IN_THIS_RELEASE' });
      // 英语月测是独立 20 题原卷（不在 V6_MONTHLY_DATA.subjects.en 里），按页面源码答案键判分
      const subject = String(body.p_subject || '');
      const expected = subject === 'en' ? EN_EXPECT : null;
      if (!expected) return json(res, 200, { status: 'BAD_PAPER' });
      let correct = 0;
      expected.forEach((exp, i) => {
        const got = answers[String(i + 1)];
        const gotNorm = Array.isArray(got) ? got.join('|') : String(got);
        if (gotNorm === String(exp)) correct++;
      });
      const total = expected.length;
      const score = Math.round((correct / total) * 10000) / 100;
      const passed = correct * 100 >= total * 80;
      ledger.attempts++;
      const rec = { score, correct, total, passed };
      if (!ledger.best || score > ledger.best.score) ledger.best = rec;
      return json(res, 200, {
        status: 'RECORDED', month: '2026-11', correct, total, score, passed, gate: 0.8,
        record_id: 'e2e-monthly-en', best_score: ledger.best.score,
      });
    }
    if (req.method === 'POST' && url.pathname === '/v1/rdb/rest/rpc/r5_child_assessment_best') {
      return json(res, 200, { status: 'OK', best: ledger.best, attempts: ledger.attempts, gate: 0.8 });
    }
    if (url.pathname === '/v1/rdb/rest/growth_learning_records' && req.method !== 'GET') {
      stats.directWrites++;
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

function initScript({ state }) {
  return `(() => {
    const state = ${JSON.stringify(state)};
    try { localStorage.setItem('growth-workbench-v6-adaptive-2', JSON.stringify(state)); } catch (e) {}
    try { localStorage.setItem('v6-family-id', 'e2e-family-a01'); } catch (e) {}
    window.__V6_ASSESSMENT_RPC__ = true;
    window.__V6_ASSESSMENT_RPC_ENABLED__ = true;
    window.__V6_MONTHLY_PROD_SYNC__ = true;
    window.cloudbase = { init() { return { auth: {
      getSession: async () => ({ data: { session: { user: { id: 'u-e2e-1' }, access_token: 'e2e-access-token' } } }),
      getAccessToken: async () => ({ accessToken: 'e2e-access-token' }),
    } }; } };
  })();`;
}

async function answerAll(page) {
  await page.click('#start');
  await page.waitForSelector('#quiz:not(.hidden)', { timeout: 10000 });
  for (let i = 0; i < KEY.length; i++) {
    const hit = await page.evaluate((label) => {
      const opts = [...document.querySelectorAll('#options .option')];
      const el = opts.find((o) => (o.textContent || '').trim().endsWith(String(label).trim()));
      if (!el) return false;
      el.click();
      return true;
    }, KEY[i]);
    if (!hit) throw new Error('option not found for label: ' + KEY[i]);
    await page.click('#submit');
    await page.waitForSelector('#next:not(.hidden)', { timeout: 5000 });
    await page.click('#next');
    if (process.env.V6_DEBUG) console.log('[step]', i, await page.evaluate(() => document.getElementById('counter').textContent));
    if (i < KEY.length - 1) await page.waitForFunction((n) => document.getElementById('counter').textContent.includes(String(n + 2)), i, { timeout: 5000 });
  }
  try {
    await page.waitForSelector('#results:not(.hidden)', { timeout: 10000 });
  } catch (e) {
    const st = await page.evaluate(() => ({
      counter: (document.getElementById('counter') || {}).textContent,
      quizHidden: document.getElementById('quiz').classList.contains('hidden'),
      resultsHidden: document.getElementById('results').classList.contains('hidden'),
      nextText: (document.getElementById('next') || {}).textContent,
      nextHidden: document.getElementById('next').classList.contains('hidden'),
      submitHidden: document.getElementById('submit').classList.contains('hidden'),
      save: (document.getElementById('saveStatus') || {}).textContent,
    }));
    console.log('DEBUG_STALL', JSON.stringify(st));
    throw e;
  }
}

(async () => {
  const gateway = createGateway();
  const { server, port } = await startStatic();
  const base = 'http://127.0.0.1:' + port;
  const browser = await playwright.chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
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
  await page.addInitScript(initScript({ state: seedState() }));
  await page.goto(base + '/english-monthly-assessment.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!window.__V6_EN_ENTRY_STATE__, null, { timeout: 15000 });
  const entryState = await page.evaluate(() => window.__V6_EN_ENTRY_STATE__);
  check('E0 英语页入口状态 ALLOWED（课程全部完成）', entryState === 'ALLOWED', entryState);
  if (entryState !== 'ALLOWED') {
    console.log('DEBUG decision=', JSON.stringify(await page.evaluate(() => window.__V6_EN_ENTRY_DECISION__)).slice(0, 400));
  }

  await answerAll(page);
  const scoreText = await page.$eval('#score', (n) => n.textContent);
  check('E1a 结果页给出本机分数（满分 100 分制）', /\/ 100 分/.test(scoreText), scoreText.slice(0, 60));
  await page.waitForFunction(() => {
    const t = (document.getElementById('saveStatus') || {}).textContent || '';
    return /未保存|未上传|已保存/.test(t) && /云端|保存|未上传|未保存/.test(t);
  }, null, { timeout: 15000 });
  const localRec = await page.evaluate(() => {
    try { return (JSON.parse(localStorage.getItem('v6-english-monthly-exam-v1') || '[]') || []).length; } catch (e) { return -1; }
  });
  check('E1 本机成绩已保留（v6-english-monthly-exam-v1 1 条）', localRec === 1, localRec);

  const statusText = await page.$eval('#saveStatus', (n) => n.textContent);
  check('E2 上传失败时界面如实显示未保存（不谎报已保存到云端）',
    /未保存|未上传|提交失败/.test(statusText) && !/云端已保存/.test(statusText), statusText.slice(0, 160));
  check('E2b 网关确实收到过 1 次失败的提交尝试', gateway.stats.submitCalls === 1, gateway.stats.submitCalls);

  const retryBtn = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('#results button')];
    return btns.map((b) => ({ id: b.id, text: (b.textContent || '').trim(), hidden: b.classList.contains('hidden') }));
  });
  const reupload = retryBtn.find((b) => /重新交卷|重试交卷|重新上传/.test(b.text) && !b.hidden);
  check('E3 结果页有「重新交卷」控件（无需重答）', !!reupload, retryBtn);

  const pendingRaw = await page.evaluate(() => localStorage.getItem('v6-en-monthly-pending-upload-v1:2026-11'));
  check('E2c 失败时把「待上传的题目+选项」持久化（关页面也不丢）', !!pendingRaw && pendingRaw.length > 50, pendingRaw ? pendingRaw.length : null);

  if (reupload) {
    await page.click('#' + reupload.id);
    await page.waitForFunction(() => {
      const t = (document.getElementById('saveStatus') || {}).textContent || '';
      return /云端已保存|云端未保存/.test(t);
    }, null, { timeout: 15000 }).catch(() => {});
    const quizVisible = await page.evaluate(() => !document.getElementById('quiz').classList.contains('hidden'));
    check('E4a 点「重新交卷」没有回到题目页（不重答整卷）', quizVisible === false, quizVisible);
    check('E4b 网关收到第 2 次提交', gateway.stats.submitCalls === 2, gateway.stats.submitCalls);
    const after = await page.$eval('#saveStatus', (n) => n.textContent);
    check('E4c 重试后显示服务端已保存', /云端已保存/.test(after), after);
    const pending = await page.evaluate(() => localStorage.getItem('v6-en-monthly-pending-upload-v1:2026-11'));
    check('E5 提交成功后 pending 记录被清除', pending === null, pending);
  }

  // E6：把刚才的 pending 原样写回（模拟「上传失败后关掉页面」），重新打开仍可重试且不重答
  if (pendingRaw) {
    const page2 = await ctx.newPage();
    await page2.addInitScript(initScript({ state: seedState() }));
    await page2.goto(base + '/english-monthly-assessment.html', { waitUntil: 'domcontentloaded' });
    await page2.waitForFunction(() => !!window.__V6_EN_ENTRY_STATE__, null, { timeout: 15000 });
    await page2.evaluate((raw) => localStorage.setItem('v6-en-monthly-pending-upload-v1:2026-11', raw), pendingRaw);
    await page2.reload({ waitUntil: 'domcontentloaded' });
    await page2.waitForFunction(() => !!window.__V6_EN_ENTRY_STATE__, null, { timeout: 15000 });
    const reloadBtn = await page2.evaluate(() => {
      const btns = [...document.querySelectorAll('button')].filter((b) => !b.classList.contains('hidden'));
      const hit = btns.find((b) => /重新交卷|重试交卷|重新上传/.test((b.textContent || '').trim()));
      return hit ? { id: hit.id, text: hit.textContent.trim() } : null;
    });
    check('E6a 重新打开页面（有 pending）仍提供「重新交卷」入口', !!reloadBtn, reloadBtn);
    if (reloadBtn) {
      const before = gateway.stats.submitCalls;
      await page2.click('#' + reloadBtn.id);
      await page2.waitForFunction(() => /云端已保存|云端未保存/.test((document.getElementById('saveStatus') || {}).textContent || document.getElementById('pendingNote') && (document.getElementById('pendingNote').textContent || '') || ''), null, { timeout: 15000 }).catch(() => {});
      const quizVisible2 = await page2.evaluate(() => !document.getElementById('quiz').classList.contains('hidden'));
      check('E6b 重开页面后重试也不回到题目页', quizVisible2 === false, quizVisible2);
      check('E6c 重开页面后重试确实发出提交', gateway.stats.submitCalls === before + 1, gateway.stats.submitCalls - before);
      const pending2 = await page2.evaluate(() => localStorage.getItem('v6-en-monthly-pending-upload-v1:2026-11'));
      check('E6d 成功后再清 pending', pending2 === null, pending2);
    }
    await page2.close();
  }
  await browser.close();
  await new Promise((r) => server.close(r));

  const pass = results.filter((r) => r.ok).length;
  console.log('EN_RETRY_RESULT', pass + '/' + results.length);
  fs.writeFileSync(path.join(ROOT, 'evidence/en-upload-retry-report.json'), JSON.stringify({ results, stats: gateway.stats }, null, 1));
  process.exit(pass === results.length ? 0 : 1);
})().catch((e) => { console.error('CRASH', e && e.stack || e); process.exit(3); });
