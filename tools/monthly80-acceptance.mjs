/**
 * MONTHLY-80 隔离验收（真实浏览器，非静态断言）
 * 用真实 Chromium 打开 v6/monthly80-isolated.html，按顺序真实点击 4 个按钮，
 * 读取页面里由真实模块（monthly-80-gate.mjs + monthly-assessment-core.js）产生的 13 项断言。
 *
 * 用法：node tools/monthly80-acceptance.mjs [--out evidence-dir] [--port 0]
 * 只监听 127.0.0.1，不写生产、不联网（页面无外部请求）。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const V6 = path.join(ROOT, 'v6');
const require = createRequire(import.meta.url);
const PW = process.env.MONTHLY80_PLAYWRIGHT
  || 'E:/塔防/2026-11-16/2d-phaser-3-typescript-vite-2d/outputs/tv-factory/node_modules/playwright-core';
const EXE = process.env.MONTHLY80_CHROME
  || 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';

const args = process.argv.slice(2);
const outDir = (() => { const i = args.indexOf('--out'); return i >= 0 ? args[i + 1] : path.join(ROOT, 'evidence'); })();
fs.mkdirSync(outDir, { recursive: true });

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png' };

const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  const rel = url === '/' ? '/v6/monthly80-isolated.html' : url;
  if (rel === '/favicon.ico') { res.writeHead(204).end(); return; }
  const abs = path.join(ROOT, rel.replace(/^\/+/, ''));
  if (!abs.startsWith(ROOT)) { res.writeHead(403).end('forbidden'); return; }
  fs.readFile(abs, (err, buf) => {
    if (err) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(abs).toLowerCase()] || 'application/octet-stream' });
    res.end(buf);
  });
});

const port = await new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const base = `http://127.0.0.1:${port}`;
const { chromium } = require(PW);
const browser = await chromium.launch({ executablePath: EXE, args: ['--disable-gpu', '--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 390, height: 900 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
const notFound = [];
page.on('response', r => { if (r.status() >= 400) notFound.push(r.status() + ' ' + r.url()); });

const result = { api: 'monthly-80-gate', base, startedAt: new Date().toISOString(), checks: [], errors, screenshots: [] };
try {
  await page.goto(base + '/v6/monthly80-isolated.html', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__V6_M80_ACCEPT__ && window.__V6_M80_ACCEPT__.ready === true, { timeout: 15000 });
  const initial = await page.evaluate(() => window.__V6_M80_LAST__);
  result.initial = { decision: initial.decision, papers: initial.papers.subjects };

  for (const [id, label] of [['#s1', 'scenario'], ['#s2', 'retest-pass'], ['#s3', 'retest-low'], ['#s4', 'direct-url']]) {
    await page.click(id);
    await page.waitForTimeout(120);
    const shot = path.join(outDir, 'MONTHLY80-' + label + '.png');
    await page.screenshot({ path: shot, fullPage: true });
    result.screenshots.push(shot);
  }
  const checks = await page.evaluate(() => window.__V6_M80_CHECKS__ || []);
  result.checks = checks;
  result.finalState = await page.evaluate(() => window.__V6_M80_LAST__);
  result.badResponses = notFound;
} finally {
  result.endedAt = new Date().toISOString();
  result.pass = result.checks.filter(c => c.ok).length;
  result.fail = result.checks.filter(c => !c.ok).length;
  result.ok = result.fail === 0 && result.checks.length >= 13 && result.errors.length === 0
    && (result.badResponses || []).length === 0;
  fs.writeFileSync(path.join(outDir, 'MONTHLY80-ACCEPTANCE.json'), JSON.stringify(result, null, 2));
  await browser.close();
  await new Promise(r => server.close(r));
}

console.log(JSON.stringify({ ok: result.ok, pass: result.pass, fail: result.fail,
  checks: result.checks.map(c => (c.ok ? 'PASS ' : 'FAIL ') + c.id + (c.ok ? '' : ' :: ' + JSON.stringify(c.detail))),
  errors: result.errors, badResponses: result.badResponses, evidence: path.join(outDir, 'MONTHLY80-ACCEPTANCE.json'),
  screenshots: result.screenshots.map(s => path.basename(s)) }, null, 2));
process.exit(result.ok ? 0 : 1);
