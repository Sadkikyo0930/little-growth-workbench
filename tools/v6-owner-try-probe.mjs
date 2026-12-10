#!/usr/bin/env node
/**
 * 老板手机试玩入口 · 验收探针（V6 四科月测）
 *
 * 响应 SUPERVISOR 7583291366「先交付四科真实月测给老板手机亲自答题」与
 *       SUPERVISOR 7582756843「realpath 真实边界 / LAN 禁止关 CSP / 同口径」。
 *
 * 只做两件事，都针对**真实入口命令**（子进程跑 `v6-monthly-owner-entry.mjs --serve --lan --owner-try`）：
 *   A. 服务边界：CSP 头在、注入种子在、词法越界与 **Windows junction / 符号链接界外逃逸**一律 403；
 *   B. 手机流程：真实 Chromium 390×844 走 首页→成长中心卡片→四科月测中心→语文原卷→交卷→
 *      低分重考保留原成绩→四科全部 ≥80%→下月链接→英语页语音按钮，并统计外网请求。
 *
 * 用法：node tools/v6-owner-try-probe.mjs [--out evidence] [--port 8123]
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const argv = process.argv.slice(2);
const arg = (f, d) => { const i = argv.indexOf('--' + f); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const OUT = path.resolve(REPO, arg('out', 'evidence/owner-try'));
const PORT = Number(arg('port', 0)) || 8123;
fs.mkdirSync(OUT, {recursive: true});

const require = createRequire('C:/Users/Administrator/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/');
const {chromium} = require('playwright');
const CHROME = 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';

const R = {api: 'v6-owner-try-probe-v1', startedAt: new Date().toISOString(), checks: [], notes: {}, errors: []};
let failures = 0;
function check(name, ok, detail) {
  R.checks.push({name, ok: !!ok, detail: detail === undefined ? null : detail});
  if (!ok) failures += 1;
  const d = detail && typeof detail === 'object' ? JSON.stringify(detail).slice(0, 220) : (detail === undefined ? '' : String(detail).slice(0, 220));
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (d ? ' :: ' + d : ''));
}

/* ---------------- 裸 HTTP（options 形式，避开客户端把 `..` 规范化） ---------------- */
function raw(port, p, opts = {}) {
  return new Promise((resolve) => {
    const req = http.request({host: '127.0.0.1', port, path: p, method: opts.method || 'GET',
      headers: Object.assign({'accept': '*/*'}, opts.headers || {})}, (res) => {
      const bufs = [];
      res.on('data', c => bufs.push(c));
      res.on('end', () => resolve({status: res.statusCode, headers: res.headers,
        body: Buffer.concat(bufs).toString('utf8')}));
    });
    req.on('error', e => resolve({status: 0, error: String(e && e.message)}));
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

/* ---------------- A. 真实边界：junction / symlink 界外 ---------------- */
async function boundaryCase() {
  const {createLanStaticServer, listen} = await import('file://' + path.join(HERE, 'lan-static-server.mjs').replace(/\\/g, '/'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v6-iso-bound-'));
  const root = path.join(tmp, 'root'); const outside = path.join(tmp, 'outside');
  fs.mkdirSync(path.join(root, 'inner'), {recursive: true});
  fs.mkdirSync(outside, {recursive: true});
  fs.writeFileSync(path.join(root, 'inner', 'ok.txt'), 'OK_INSIDE');
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'SECRET_OUTSIDE');
  const linkResults = {};
  let junction = null, symlink = null;
  try {
    junction = path.join(root, 'inner', 'junc');
    fs.symlinkSync(outside, junction, 'junction');
    linkResults.junction = 'created';
  } catch (e) { linkResults.junction = 'not-created: ' + (e && e.code || e && e.message); junction = null; }
  try {
    symlink = path.join(root, 'inner', 'sym');
    fs.symlinkSync(outside, symlink, 'dir');
    linkResults.symlink = 'created';
  } catch (e) { linkResults.symlink = 'not-created: ' + (e && e.code || e && e.message); symlink = null; }
  R.notes.linkFixture = linkResults;

  const {server, log} = createLanStaticServer({mounts: [{prefix: '/', dir: root}]});
  const port = await listen(server, '127.0.0.1', 0);
  const inside = await raw(port, '/inner/ok.txt');
  check('A1 正常文件可读（对照组）', inside.status === 200 && inside.body === 'OK_INSIDE', {status: inside.status});
  if (junction) {
    const j = await raw(port, '/inner/junc/secret.txt');
    check('A2 junction 指向界外 → 403（真实路径边界）', j.status === 403 && j.body === 'PATH_OUTSIDE_ROOT', {status: j.status, body: j.body});
  } else {
    check('A2 junction 指向界外 → 403（真实路径边界）', false, 'junction 未创建，未验：' + linkResults.junction);
  }
  if (symlink) {
    const s = await raw(port, '/inner/sym/secret.txt');
    check('A3 符号链接指向界外 → 403', s.status === 403 && s.body === 'PATH_OUTSIDE_ROOT', {status: s.status, body: s.body});
  } else {
    R.checks.push({name: 'A3 符号链接指向界外 → 403', ok: null, detail: '未验（Windows 无权限创建 symlink）：' + linkResults.symlink});
    console.log('SKIP A3 symlink 未创建，未验');
  }
  const lex = await raw(port, '/inner/../outside/secret.txt');
  check('A4 词法 ../ 越界 → 403', lex.status === 403, {status: lex.status, body: lex.body.slice(0, 40)});
  const enc = await raw(port, '/inner/%2e%2e/outside/secret.txt');
  check('A5 编码 %2e%2e 越界 → 403', enc.status === 403, {status: enc.status, body: enc.body.slice(0, 40)});
  const missing = await raw(port, '/inner/nope.txt');
  check('A6 不存在文件 → 404（不误报越界）', missing.status === 404 && missing.body === 'NOT_FOUND', {status: missing.status, body: missing.body});
  const denied = log.filter(x => x.status === 403 && x.reason === 'PATH_OUTSIDE_ROOT').length;
  R.notes.boundaryLog = {requests: log.length, pathOutside: denied};
  await new Promise(r => server.close(r));
  for (const p of [junction, symlink]) {
    if (!p) continue;
    try { fs.unlinkSync(p); } catch { try { fs.rmdirSync(p); } catch { /* ignore */ } }
  }
  try { fs.rmSync(tmp, {recursive: true, force: true}); } catch { /* 沙箱可能拦批量删除：忽略，路径在临时目录 */ }
}

/* ---------------- 主服务：子进程跑真实入口命令 ---------------- */
function startEntry() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath,
      ['tools/v6-monthly-owner-entry.mjs', '--serve', '--lan', '--owner-try', '--port', String(PORT)],
      {cwd: REPO, env: process.env});
    let out = '';
    const timer = setTimeout(() => { try { child.kill(); } catch {} reject(new Error('ENTRY_START_TIMEOUT: ' + out.slice(-400))); }, 20000);
    const onData = (b) => {
      out += b.toString();
      const all = Array.from(out.matchAll(/http:\/\/(\d+\.\d+\.\d+\.\d+):(\d+)\//g));
      const lan = all.find(m => m[1] !== '127.0.0.1');
      if (lan && !child.__resolved) {
        child.__resolved = true; clearTimeout(timer);
        resolve({child, lanIp: lan[1], port: Number(lan[2]), log: () => out});
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', b => { out += b.toString(); });
    child.on('exit', code => { if (!child.__resolved) { clearTimeout(timer); reject(new Error('ENTRY_EXIT ' + code + ': ' + out.slice(-400))); } });
  });
}

async function httpChecks(port) {
  const home = await raw(port, '/');
  check('B1 首页 200 + 注入种子脚本', home.status === 200 && home.body.includes('data-owner-try="seed"'), {status: home.status});
  const csp = String(home.headers['content-security-policy'] || '');
  check('B2 CSP 头在（LAN 不可关）', /connect-src 'self'/.test(csp) && /script-src 'self'/.test(csp), csp.slice(0, 80));
  check('B3 无 --no-csp 反向开关生效（无 unsafe-eval/CDN 放行）', !/unsafe-eval/.test(csp) && !/https:/.test(csp), csp.slice(0, 80));
  const hub = await raw(port, '/monthly-assessment-hub.html');
  check('B4 月测中心页 200', hub.status === 200 && hub.body.includes('四科月测 · 80% 达标与下月准入'), {status: hub.status});
  const cn = await raw(port, '/monthly-assessment.html?subject=cn');
  check('B5 语文原卷页 200 + 种子注入', cn.status === 200 && cn.body.includes('data-owner-try="seed"'), {status: cn.status});
  const git = await raw(port, '/.git/config');
  check('B6 .git 不可读', git.status === 403 || git.status === 404, {status: git.status, body: git.body});
  const pkg = await raw(port, '/package.json');
  check('B7 package.json 不可读', pkg.status === 403 || pkg.status === 404, {status: pkg.status});
  const trav = await raw(port, '/%2e%2e/package.json');
  check('B8 编码上跳越界拒绝', trav.status === 403, {status: trav.status, body: trav.body});
  const badFam = await raw(port, '/v1/monthly/sync/pull', {method: 'POST', headers: {'content-type': 'application/json'},
    body: JSON.stringify({family_id: 'real-family-prod', month: '2026-11'})});
  check('B9 网关拒绝未登记家庭 403', badFam.status === 403 && /FAMILY_NOT_ISOLATED/.test(badFam.body), {status: badFam.status, body: badFam.body.slice(0, 80)});
  const withTok = await raw(port, '/v1/monthly/sync/pull', {method: 'POST', headers: {'content-type': 'application/json', authorization: 'Bearer x'},
    body: JSON.stringify({family_id: 'm80try20261210', month: '2026-11'})});
  check('B10 带 Authorization → 401 不收真实凭据', withTok.status === 401, {status: withTok.status});
}

/* ---------------- C. 手机流程（真实 Chromium 390×844） ---------------- */
async function phoneFlow(lanIp, port) {
  const browser = await chromium.launch({executablePath: CHROME, headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none']});
  const ctx = await browser.newContext({
    viewport: {width: 390, height: 844}, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    locale: 'zh-CN',
  });
  const origin = `http://${lanIp}:${port}`;
  const external = {attempts: [], finished: 0};
  const sameOriginAssets = new Set();
  ctx.on('response', (res) => {
    const u = res.url();
    if (u.startsWith(origin) && res.status() < 400) {
      try { sameOriginAssets.add(new URL(u).pathname); } catch { /* ignore */ }
    }
  });
  await ctx.route('**/*', async (route) => {
    const u = route.request().url();
    if (u.startsWith(origin) || u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('about:')) return route.continue();
    external.attempts.push(u);
    return route.abort();
  });
  const page = await ctx.newPage();
  ctx.on('requestfinished', (req) => {
    const u = req.url();
    if (!(u.startsWith(origin) || u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('about:'))) external.finished += 1;
  });
  const pageErrors = [];
  const blockedByCsp = [];
  page.on('pageerror', e => pageErrors.push(String(e && e.message || e).slice(0, 200)));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text();
    // CSP 主动拒绝生产 CDN（static.cloudbase.net / imgcache.qq.com）是**预期硬阻断证据**，不是页面缺陷。
    if (/Content Security Policy|Refused to load/.test(t)) { blockedByCsp.push(t.slice(0, 120)); return; }
    if (/Failed to load resource|ERR_FAILED|net::/i.test(t)) return;
    pageErrors.push('console: ' + t.slice(0, 160));
  });

  await page.goto(origin + '/', {waitUntil: 'load', timeout: 45000});
  await page.waitForTimeout(1200);
  const seed = await page.evaluate(() => window.__OWNER_TRY_SEED__ || null);
  check('C1 种子写入（隔离家庭 + 60 课次）', !!seed && seed.seededLessons === 60 && /^(m80|iso)/.test(seed.family || ''),
    seed && {family: seed.family, seeded: seed.seededLessons, origin: seed.origin});
  const bannerText = await page.evaluate(() => {
    const el = document.getElementById('ownerTryBar');
    return el ? el.textContent.replace(/\s+/g, ' ').trim() : null;
  });
  check('C2 顶部隔离提示条（非浮动）', !!bannerText && /隔离试玩/.test(bannerText), bannerText);
  const navTab = await page.evaluate(() => {
    const btn = document.querySelector('nav.tabs [data-v6-nav="monthly"]');
    if (!btn) return null;
    const cs = getComputedStyle(btn);
    return {text: btn.textContent.trim(), visible: cs.display !== 'none' && cs.visibility !== 'hidden'};
  });
  const bannerLink = await page.evaluate(() => {
    const a = document.querySelector('#ownerTryBar a[href="./monthly-assessment-hub.html"]');
    if (!a) return null;
    const r = a.getBoundingClientRect();
    return {text: a.textContent.trim(), box: {w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top)}};
  });
  R.notes.entryPoints = {navTab, bannerLink};
  check('C3 手机可见入口（顶部提示条链接可达）', !!bannerLink && bannerLink.box.w > 40 && bannerLink.box.h > 10, {bannerLink, navTab});
  check('C3b 底部导航 tab 已挂载（art-mode 下按既有 CSS 隐藏）', !!navTab, navTab);
  await page.screenshot({path: path.join(OUT, '01-home-entry.png')});

  await page.click('#ownerTryBar a[href="./monthly-assessment-hub.html"]');
  await page.waitForURL(/monthly-assessment-hub/, {timeout: 15000});
  await page.waitForTimeout(1500);
  const hubs = await page.evaluate(() => ({
    papers: Array.from(document.querySelectorAll('#papers a')).map(a => ({text: a.textContent.trim(), href: a.getAttribute('href'), disabled: a.disabled})),
    scores: document.getElementById('scores').textContent,
    monthly80: document.getElementById('monthly80').textContent,
    monthly80State: document.getElementById('monthly80') ? document.getElementById('monthly80').getAttribute('data-state') : null,
  }));
  check('C4 月测中心列出四科原卷', hubs.papers.length === 4, hubs.papers.map(p => p.text));
  check('C5 四科未交卷状态如实显示', /未测评/.test(hubs.scores) && /0\/4|未交卷/.test(hubs.monthly80), {scores: hubs.scores.slice(0, 60), m80: hubs.monthly80.slice(0, 80)});
  await page.screenshot({path: path.join(OUT, '02-hub-before.png')});

  async function answerPaper(subject, correctCount) {
    const target = '/monthly-assessment.html?subject=' + subject;
    await page.goto(origin + target, {waitUntil: 'load'});
    await page.waitForTimeout(300);
    const plan = await page.evaluate(({s, want}) => {
      const D = window.V6_MONTHLY_DATA;
      return D.subjects[s].questions.map((q, i) => (i < want ? q.answer : (q.answer + 1) % q.choices.length));
    }, {s: subject, want: correctCount});
    const cards = await page.$$('#paper .card');
    if (!cards.length) throw new Error('NO_CARDS ' + subject);
    for (let i = 0; i < cards.length; i++) {
      const opts = await cards[i].$$('.opt');
      if (!opts.length) continue;
      let idx = plan[i];
      if (idx >= opts.length) idx = 0;
      await opts[idx].click();
    }
    await page.evaluate(() => {
      const b = Array.from(document.querySelectorAll('button.primary')).find(x => /交卷/.test(x.textContent));
      if (b) b.click();
    });
    await page.waitForTimeout(1800);
    const res = await page.evaluate(() => {
      const out = document.getElementById('result');
      return out && !out.hidden ? out.textContent.replace(/\s+/g, ' ').trim().slice(0, 400) : null;
    });
    return {res, cards: cards.length};
  }

  /**
   * 英语页：题目在进入时用 Fisher-Yates 打乱选项，正确答案位置随机。
   * 为了「真实按键作答且能到 80%」，这里先在页面把 Math.random 换成**确定性 PRNG（mulberry32）**，
   * 再点开始；Node 侧用同一 PRNG 复现打乱顺序，从而知道该点第几个选项。
   * 题目原文从 english-monthly-assessment.html 的 `const items=[...]` 读出（同一份文件，不复制题库内容）。
   */
  function loadEnItems() {
    const src = fs.readFileSync(path.join(REPO, 'v6', 'english-monthly-assessment.html'), 'utf8');
    const m = /const items\s*=\s*(\[[\s\S]*?\n\]);/.exec(src);
    if (!m) throw new Error('EN_ITEMS_PARSE_FAILED');
    const items = new Function('return (' + m[1] + ');')();
    if (!Array.isArray(items) || items.length !== 20) throw new Error('EN_ITEMS_LEN ' + (items && items.length));
    return items;
  }
  function mulberry32(seed) {
    let a = seed | 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function enPlan(correctCount) {
    const items = loadEnItems();
    const rnd = mulberry32(0x5eed1234);
    return items.map((original, qi) => {
      const choices = original.choices.slice();
      const correct = choices[original.answer];
      for (let i = choices.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        const t = choices[i]; choices[i] = choices[j]; choices[j] = t;
      }
      const right = choices.indexOf(correct);
      if (qi < correctCount) return right;
      return (right + 1) % choices.length;
    });
  }

  async function answerEnglish(correctCount) {
    await page.goto(origin + '/english-monthly-assessment.html', {waitUntil: 'load'});
    await page.waitForTimeout(400);
    // 同一 PRNG 契约：页面侧与 Node 侧必须是同一实现、同一 seed。
    await page.evaluate(() => {
      let a = 0x5eed1234 | 0;
      Math.random = function () {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    });
    const picks = enPlan(correctCount);
    await page.click('#start');
    await page.waitForTimeout(400);
    for (let i = 0; i < picks.length; i++) {
      const opts = await page.$$('#options .option');
      if (opts.length !== 4) throw new Error('EN_OPT_COUNT ' + opts.length + ' @' + i);
      await opts[picks[i]].click();
      await page.click('#submit');
      await page.waitForTimeout(60);
      await page.click('#next');
      await page.waitForTimeout(120);
    }
    await page.waitForTimeout(1200);
    const res = await page.evaluate(() => {
      const el = document.getElementById('score');
      const save = document.getElementById('saveStatus');
      return {score: el ? el.textContent.replace(/\s+/g, ' ').trim() : null,
        save: save ? save.textContent.replace(/\s+/g, ' ').trim() : null};
    });
    return res;
  }

  const cn = await answerPaper('cn', 16);
  check('C6 语文交卷出分 16/20 = 80 分', !!cn.res && /80 \/ 100/.test(cn.res) && /答对 16 \/ 20/.test(cn.res), cn.res);
  check('C7 语文成绩写入独立月测键（非学习记录）', !!cn.res && /成绩已保存到独立月测记录 v6-cn-monthly-exam-v1/.test(cn.res), cn.res && cn.res.slice(0, 120));
  check('C8 隔离网关同步成功（同源 /v1，无生产）', !!cn.res && /隔离网关同步：已提交 1 条/.test(cn.res), cn.res && cn.res.slice(0, 140));
  await page.screenshot({path: path.join(OUT, '03-cn-result.png')});

  const cn2 = await answerPaper('cn', 5);
  check('C9 低分重考不覆盖原成绩（5/20 被拒）', !!cn2.res && /已保留原成绩不动/.test(cn2.res), cn2.res && cn2.res.slice(0, 160));

  await page.goto(origin + '/monthly-assessment-hub.html', {waitUntil: 'load'});
  await page.waitForTimeout(1200);
  const afterCn = await page.evaluate(() => ({
    scores: document.getElementById('scores').textContent.replace(/\s+/g, ' ').trim(),
    m80: document.getElementById('monthly80').textContent.replace(/\s+/g, ' ').trim(),
  }));
  check('C10 月测中心回显 16/20 且标达标', /16\/20|80%/.test(afterCn.scores) && /达标/.test(afterCn.m80), afterCn);

  const en = await answerEnglish(17);
  check('C11 英语原卷可作答并出分 17/20 = 85 分', !!en.score && /85 \/ 100/.test(en.score) && /答对 17/.test(en.score), en);
  check('C11b 英语写入四科统一月测记录（非仅本地旧键）', /已写入四科统一月测记录|成绩已保存/.test(en.save || ''), en.save);
  await page.screenshot({path: path.join(OUT, '04-en-result.png')});

  /* 语音：英语页 speechSynthesis 调用计数（真机音色依赖设备，此处只验「按钮存在且真的调用语音」） */
  await page.goto(origin + '/english-monthly-assessment.html', {waitUntil: 'load'});
  await page.click('#start');
  await page.waitForTimeout(500);
  const tts = await page.evaluate(async () => {
    const buttons = Array.from(document.querySelectorAll('button')).filter(b => /🔊/.test(b.textContent));
    const supported = typeof window.speechSynthesis !== 'undefined';
    let calls = 0;
    if (supported) {
      const orig = window.speechSynthesis.speak.bind(window.speechSynthesis);
      window.speechSynthesis.speak = function (u) { calls += 1; try { return orig(u); } catch (e) { return undefined; } };
    }
    if (buttons.length) buttons[0].click();
    await new Promise(r => setTimeout(r, 400));
    return {buttons: buttons.length, supported, calls, voices: supported ? window.speechSynthesis.getVoices().length : 0};
  });
  check('C12 英语语音按钮存在', tts.buttons >= 3, tts);
  check('C13 点击语音真的调用 speechSynthesis', !tts.supported || tts.calls >= 1, tts);
  R.notes.tts = Object.assign({deviceVoices: 'null（真机音色依赖设备，未验）'}, tts);

  for (const s of ['ma', 'sc']) {
    const r = await answerPaper(s, 16);
    check('C14-' + s + ' 科目交卷出分 80/100', !!r.res && /80 \/ 100/.test(r.res), r.res && r.res.slice(0, 100));
  }

  await page.goto(origin + '/monthly-assessment-hub.html', {waitUntil: 'load'});
  await page.waitForTimeout(1500);
  const final = await page.evaluate(() => ({
    scores: document.getElementById('scores').textContent.replace(/\s+/g, ' ').trim(),
    m80: document.getElementById('monthly80').textContent.replace(/\s+/g, ' ').trim(),
    nextLink: (() => { const a = document.querySelector('[data-v6-next-month]'); return a ? {href: a.getAttribute('href'), text: a.textContent.trim()} : null; })(),
    retest: Array.from(document.querySelectorAll('[data-v6-retest]')).map(a => a.getAttribute('data-v6-retest')),
  }));
  R.notes.finalHub = final;
  check('C15 四科成绩在中心汇齐（4 科有分）', (final.scores.match(/\d+\/20/g) || []).length >= 4, final.scores);
  check('C15b 四科均 ≥80% → 下月入口出现', !!final.nextLink && /2026-12/.test(final.nextLink.href || ''), final.nextLink);
  await page.screenshot({path: path.join(OUT, '05-hub-final.png'), fullPage: true});

  /* 重置：?reset=1 回初始态（清本 origin 试玩键） */
  await page.goto(origin + '/?reset=1', {waitUntil: 'load'});
  await page.waitForTimeout(900);
  const reset = await page.evaluate(() => ({seed: window.__OWNER_TRY_SEED__, state: (() => {
    try { return JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || 'null'); } catch (e) { return null; }
  })()}));
  check('C16 ?reset=1 复位并重新种子 60 课次', reset.seed && reset.seed.reset === true && reset.seed.seededLessons === 60, reset.seed);

  const finishedExternal = external.finished;
  check('C17 零外网请求完成（CSP + 浏览器层双阻断）', finishedExternal === 0, {attempts: external.attempts.length, sample: external.attempts.slice(0, 3), finished: finishedExternal});
  R.notes.external = external;
  check('C18 页面零真实错误（排除被主动阻断的资源）', pageErrors.length === 0, pageErrors.slice(0, 5));
  R.notes.cspBlocked = {count: blockedByCsp.length, sample: blockedByCsp.slice(0, 3)};
  check('C19 CSP 实际拒载生产 CDN（硬阻断证据）', blockedByCsp.length >= 1, {count: blockedByCsp.length});
  R.notes.assets = Array.from(sameOriginAssets).sort();
  R.notes.assetsBytes = R.notes.assets.reduce((n, p) => {
    try { return n + fs.statSync(path.join(REPO, 'v6', p.replace(/^\/+/, ''))).size; } catch { return n; }
  }, 0);

  await browser.close();
  return {origin};
}

/* ---------------- 主流程 ---------------- */
const t0 = Date.now();
let child = null;
try {
  await boundaryCase();
  const entry = await startEntry();
  child = entry.child;
  R.notes.entryCmd = 'node tools/v6-monthly-owner-entry.mjs --serve --lan --owner-try --port ' + PORT;
  R.notes.lanIp = entry.lanIp; R.notes.port = entry.port;
  R.notes.entryBanner = entry.log().split('\n').filter(l => /手机请打开|首页|月测中心|语文原卷|老板试玩|CSP|网关只接/.test(l)).slice(0, 14);
  check('B0 入口命令启动并打印局域网地址', !!entry.lanIp && entry.port === PORT, {lanIp: entry.lanIp, port: entry.port});
  await new Promise(r => setTimeout(r, 600));
  await httpChecks(entry.port);
  await phoneFlow(entry.lanIp, entry.port);
} catch (e) {
  R.errors.push(String(e && e.stack || e));
  console.error('PROBE ERROR', e && e.message);
} finally {
  if (child) { try { child.kill(); } catch { /* ignore */ } }
}
R.finishedAt = new Date().toISOString();
R.durationMs = Date.now() - t0;
R.pass = R.checks.filter(c => c.ok === true).length;
R.fail = R.checks.filter(c => c.ok === false).length;
R.skipped = R.checks.filter(c => c.ok === null).length;
R.result = R.fail === 0 && R.errors.length === 0 ? 'PASS' : 'FAIL';
fs.writeFileSync(path.join(OUT, 'owner-try-probe.json'), JSON.stringify(R, null, 2));
console.log('\n=== ' + R.result + ' · ' + R.pass + ' PASS / ' + R.fail + ' FAIL / ' + R.skipped + ' SKIP'
  + ' · ' + (R.durationMs / 1000).toFixed(1) + 's ===');
if (R.errors.length) console.log(R.errors.join('\n').slice(0, 1200));
process.exit(R.result === 'PASS' ? 0 : 1);
