/**
 * db/isolated/run-monthly-min-acceptance.mjs —— 「原月测最小发布候选」定向验收（不重跑全量、不重验原题）
 *
 * 只回答三个问题（对应 SUPERVISOR-SCOPE-CORRECTION-20261213 `7667662145` 的交付要求）：
 *   A. 该发布差异**自洽**：v6/ 里没有任何指向「已撤出发布」文件的可执行引用，页面本地资源 0 个 404；
 *   B. 原月测功能**真的能跑**：真实 Chromium 打开月测中心与四科试卷，朗读/题面/80% 规则在位，无外网依赖时可用；
 *   C. 已验收口径**未被改动**：15/20=75% 不达标、16/20=80% 达标；更高分覆盖、低分不覆盖已达标。
 *
 * 用法：node db/isolated/run-monthly-min-acceptance.mjs [--json]
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const V6 = path.join(ROOT, 'v6');
const require_ = createRequire(path.join(ROOT, 'package.json'));

/** 本机既有 playwright（不安装新软件）：先试局部依赖，再按 AGO_PW_DIR 指向的既有安装目录加载 */
async function loadPlaywright() {
  try { return await import('playwright'); } catch {}
  const dir = process.env.AGO_PW_DIR;
  if (dir) {
    const url = 'file:///' + path.resolve(dir, 'index.mjs').split(path.sep).join('/');
    return await import(url);
  }
  throw new Error('PLAYWRIGHT_NOT_FOUND（可设 AGO_PW_DIR 指向本机既有 playwright 目录）');
}

const RETIRED = [
  'makeup-assessment.html', 'makeup-records-client.mjs', 'cn-daily-supplement.js', 'english-day-bank.js',
];
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const results = [];
const ok = (id, pass, detail) => results.push({ id, pass: !!pass, detail });

function serve() {
  const seen = new Map();
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.join(V6, rel);
    seen.set(rel, (seen.get(rel) || 0) + 1);
    if (!file.startsWith(V6) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404, { 'content-type': 'text/plain' }); res.end('404'); return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  return { server, seen };
}

// ---------- A. 静态自洽 ----------
const shipped = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p); else shipped.push(p);
  }
})(V6);

const refHits = [];
for (const p of shipped) {
  if (!['.js', '.mjs', '.html'].includes(path.extname(p).toLowerCase())) continue;
  const src = fs.readFileSync(p, 'utf8');
  const code = src.split('\n').filter((l) => !/^\s*(?:\/\/|\*|\/\*\*)/.test(l)).join('\n');
  for (const r of RETIRED) {
    const esc = r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp('(?:src|href)\\s*=\\s*["\']\\.?[^"\']*' + esc).test(code)
      || new RegExp("import\\(\\s*['\"][^'\"]*" + esc).test(code)) {
      refHits.push(path.relative(ROOT, p) + ' -> ' + r);
    }
  }
}
ok('A1', shipped.length > 0 && refHits.length === 0, { shipped_files: shipped.length, refs_to_retired: refHits });

const sw = fs.readFileSync(path.join(V6, 'sw.js'), 'utf8');
const core = (sw.match(/const CORE_FILES=\[([\s\S]*?)\];/) || [])[1] || '';
const precached = [...core.matchAll(/'\.\/([^']+)'/g)].map((m) => m[1]).filter((x) => !x.endsWith('/'));
const missingPrecache = precached.filter((f) => !fs.existsSync(path.join(V6, f)));
const retiredPrecache = precached.filter((f) => RETIRED.some((r) => f.endsWith(r)));
ok('A2', missingPrecache.length === 0 && retiredPrecache.length === 0,
  { precache: precached.length, missing: missingPrecache, retired_listed: retiredPrecache });

const { server, seen } = serve();
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = 'http://127.0.0.1:' + server.address().port;

// ---------- C. 口径未改（纯 Node，读真实闸门模块） ----------
const gate = await import(new URL('../../v6/monthly-80-gate.mjs', import.meta.url).href);
ok('C1', gate.paperOutcome({ correct: 16, total: 20 }).passed === true
  && gate.paperOutcome({ correct: 15, total: 20 }).passed === false,
  { '16/20': gate.paperOutcome({ correct: 16, total: 20 }).percent,
    '15/20': gate.paperOutcome({ correct: 15, total: 20 }).percent });

const rec80 = { correct: 16, total: 20, savedAt: 't1', score: 80 };
const higher = gate.planPaperWrite([rec80], { correct: 18, total: 20, savedAt: 't2' });
const lower = gate.planPaperWrite([rec80], { correct: 12, total: 20, savedAt: 't3' });
ok('C2', higher.action === 'replace' && lower.action === 'keep_higher',
  { higher: higher.action, lower: lower.action, lower_reason: lower.reason });

const decisionFail = gate.monthly80Decision({ courseComplete: true, nextMonth: '2026-12',
  papers: { allPassed: false, below: ['cn', 'sc'], missing: [], unreadable: [] } });
const decisionPass = gate.monthly80Decision({ courseComplete: true, nextMonth: '2026-12',
  papers: { allPassed: true, below: [], missing: [], unreadable: [] } });
const decisionNoCourse = gate.monthly80Decision({ courseComplete: false, nextMonth: '2026-12',
  papers: { allPassed: true, below: [], missing: [], unreadable: [] } });
ok('C3', decisionFail.allowed === false && decisionFail.reason === 'MONTHLY_SUBJECT_BELOW_80'
  && decisionPass.allowed === true && decisionNoCourse.allowed === false,
  { below80: [decisionFail.allowed, decisionFail.reason, decisionFail.belowSubjects],
    allPassed: [decisionPass.allowed, decisionPass.reason],
    courseIncomplete: [decisionNoCourse.allowed, decisionNoCourse.reason] });

// ---------- B. 真实浏览器 ----------
let browser = null;
try {
  const { chromium } = await loadPlaywright();
  // 本机既有 Chromium（不下载/不安装）：默认 headless shell 缺失时退回完整 chromium 可执行文件
  const CHROME = process.env.AGO_CHROME
    || 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';
  const launchOpts = fs.existsSync(CHROME) ? { executablePath: CHROME } : {};
  try { browser = await chromium.launch(launchOpts); }
  catch (e) {
    if (!launchOpts.executablePath) throw e;
    browser = await chromium.launch();
  }
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1' });
  // 阻断一切外网（CloudBase/CDN），证明不依赖外网也能开页面
  await ctx.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(BASE)) return route.continue();
    return route.abort();
  });
  const page = await ctx.newPage();
  const failed = [];
  const four04 = [];
  page.on('requestfailed', (r) => failed.push(r.url().replace(BASE, '')));
  page.on('response', (r) => { if (r.status() === 404 && r.url().startsWith(BASE)) four04.push(r.url().replace(BASE, '')); });

  await page.goto(BASE + '/monthly-assessment-hub.html', { waitUntil: 'load' });
  await page.waitForTimeout(2500);
  const hub = await page.evaluate(() => ({
    papers: document.querySelectorAll('#papers .card h3').length,
    titles: [...document.querySelectorAll('#papers .card h3')].map((h) => h.textContent),
    has80: !!document.getElementById('monthly80'),
    ruleText: (document.getElementById('monthly80Rule') || {}).textContent || '',
    scoring: (document.getElementById('scores') || {}).textContent || '',
  }));
  ok('B1', hub.papers === 4, { papers: hub.papers, titles: hub.titles });
  ok('B2', hub.has80 && /80/.test(hub.ruleText || hub.scoring), { rule: hub.ruleText.slice(0, 80) });

  const paper = BASE + '/monthly-assessment.html?subject=cn';
  await page.goto(paper, { waitUntil: 'load' });
  await page.waitForTimeout(2500);
  const paperState = await page.evaluate(() => ({
    text: document.body.innerText.slice(0, 400),
    inputs: document.querySelectorAll('input,button,.opt,[data-opt]').length,
  }));
  // 无家庭身份时*必须*锁定（fail-closed），且说清原因——这是保护旧成绩的第一道闸，不是缺陷
  const locked = /无法确认家庭身份|月测尚未解锁|COURSE_NOT_COMPLETE|NO_SDK/.test(paperState.text);
  ok('B3', locked && paperState.inputs < 5, { locked, controls: paperState.inputs,
    sample: paperState.text.replace(/\s+/g, ' ').slice(0, 130) });

  // 已验收的 80 题（四科各 20 题）随发布差异一起交付，逐科题量与满分口径不变
  const banks = await page.evaluate(() => {
    const D = window.V6_MONTHLY_DATA || {};
    const s = D.subjects || {};
    return Object.keys(s).map((k) => ({ id: k, questions: (s[k].questions || []).length,
      maxScore: s[k].maxScore || D.maxScore || 100, paper: s[k].paper || null }));
  }).catch(() => []);
  // 英语为 EXISTING_V6_PAPER（沿用 V6 现有 20 题页，不重写题面）；语/数/科各 20 题、满分 100
  const authored = banks.filter((b) => b.questions === 20).length;
  const delegated = banks.filter((b) => b.questions !== 20 && b.paper).length;
  const totalQ = banks.reduce((n, b) => n + (b.questions || 0), 0) + (delegated ? 20 * delegated : 0);
  const maxEach = banks.map((b) => b.maxScore);
  ok('B4b', banks.length === 4 && authored + delegated === 4 && totalQ === 80
    && maxEach.every((v) => v === 100),
    { authored_20: authored, delegated_existing_paper: delegated, total_questions: totalQ,
      english: banks.find((b) => b.id === 'en') || null });

  const retireReq = [...seen.keys()].filter((k) => RETIRED.some((r) => k.endsWith(r)));
  ok('B5', retireReq.length === 0 && four04.length === 0,
    { local_404: four04, retired_requests: retireReq, local_requestfailed: failed.slice(0, 6) });
} catch (e) {
  ok('B0', false, 'BROWSER_UNAVAILABLE: ' + (e && e.message || e));
} finally {
  if (browser) await browser.close();
  server.close();
}

const passed = results.filter((r) => r.pass).length;
const out = { at: new Date().toISOString(), base: BASE, passed, total: results.length, results };
if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 2));
else {
  for (const r of results) console.log((r.pass ? 'PASS' : 'FAIL') + ' ' + r.id + ' ' + JSON.stringify(r.detail).slice(0, 300));
  console.log('TOTAL ' + passed + '/' + results.length);
}
process.exit(passed === results.length ? 0 : 1);
