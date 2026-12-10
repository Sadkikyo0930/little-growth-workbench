/**
 * MONTHLY-80 hub 接线探针：确认月测中心页面加载新增「四科 80% 达标与下月准入」区块且不报错。
 * 只做只读加载 + DOM 文本核验；不点交卷、不写成绩、不联网（无外部请求）。
 * 用法：node tools/monthly80-hub-probe.mjs [--out evidence]
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const require = createRequire(import.meta.url);
const PW = process.env.MONTHLY80_PLAYWRIGHT
  || 'E:/塔防/2026-11-16/2d-phaser-3-typescript-vite-2d/outputs/tv-factory/node_modules/playwright-core';
const EXE = process.env.MONTHLY80_CHROME
  || 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';
const args = process.argv.slice(2);
const outDir = (() => { const i = args.indexOf('--out'); return i >= 0 ? args[i + 1] : path.join(ROOT, 'evidence'); })();
fs.mkdirSync(outDir, { recursive: true });

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/favicon.ico') { res.writeHead(204).end(); return; }
  const abs = path.join(ROOT, url.replace(/^\/+/, ''));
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
const bad = [];
page.on('response', r => { if (r.status() >= 400) bad.push(r.status() + ' ' + r.url()); });

const out = { api: 'monthly-80-hub-probe', base, startedAt: new Date().toISOString(), checks: [] };
const check = (id, ok, detail) => out.checks.push({ id, ok: !!ok, detail: detail === undefined ? null : detail });
try {
  await page.addInitScript(([fam, month]) => {
    localStorage.clear();
    localStorage.setItem('v6-family-id', fam);
    // 课程不完整：hub 应显示只读「课程未完成」，且不生成补测链接（不绕过学习）。
    localStorage.setItem('growth-workbench-v6-adaptive-2', JSON.stringify({ v6Course: { subjects: {} } }));
    localStorage.setItem('v6-monthly-probe-month', month);
  }, ['iso-hub-m80', '2026-11']);
  await page.goto(base + '/v6/monthly-assessment-hub.html', { waitUntil: 'load' });
  await page.waitForTimeout(2500);
  const info = await page.evaluate(() => {
    const box = document.getElementById('monthly80');
    const rule = document.getElementById('monthly80Rule');
    return {
      sectionExists: !!box,
      text: box ? box.innerText : null,
      rule: rule ? rule.innerText : null,
      hasRetestLinks: box ? box.querySelectorAll('[data-v6-retest]').length : -1,
      titleInDom: /四科月测 · 80% 达标与下月准入/.test(document.body.innerText),
    };
  });
  await page.screenshot({ path: path.join(outDir, 'MONTHLY80-HUB.png'), fullPage: true });
  out.hub = info;
  check('H1 新增区块存在', info.sectionExists === true);
  check('H2 区块标题可见', info.titleInDom === true);
  check('H3 规则文字标注老板裁决来源', /7571170481/.test(info.rule || ''), info.rule);
  check('H4 课程未完成 → 明确显示不可进下月', /暂不可进入下月/.test(info.text || ''), info.text);
  check('H5 课程未完成 → 不给补测链接', info.hasRetestLinks === 0, info.hasRetestLinks);
  check('H6 页面无 JS 错误', errors.length === 0, errors);
} finally {
  out.endedAt = new Date().toISOString();
  out.errors = errors; out.badResponses = bad;
  out.pass = out.checks.filter(c => c.ok).length; out.fail = out.checks.filter(c => !c.ok).length;
  out.ok = out.fail === 0 && errors.length === 0 && bad.length === 0;
  fs.writeFileSync(path.join(outDir, 'MONTHLY80-HUB-PROBE.json'), JSON.stringify(out, null, 2));
  await browser.close();
  await new Promise(r => server.close(r));
}
console.log(JSON.stringify({ ok: out.ok, pass: out.pass, fail: out.fail,
  checks: out.checks.map(c => (c.ok ? 'PASS ' : 'FAIL ') + c.id + (c.ok ? '' : ' :: ' + JSON.stringify(c.detail))),
  errors, badResponses: bad, hubText: out.hub }, null, 2));
process.exit(out.ok ? 0 : 1);
