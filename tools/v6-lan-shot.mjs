/**
 * tools/v6-lan-shot.mjs —— 给手机验收留证：按 430×932 手机视口截候选页（LAN 服务，非正式站）
 * 输出 evidence/lan-candidate/*.png
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT = path.join(ROOT, 'evidence/lan-candidate');
fs.mkdirSync(OUT, { recursive: true });

const pwDir = 'C:/Users/Administrator/WorkBuddy/2026-12-01-23-06-44/golden-harbour-3d/node_modules/playwright-core';
const chrome = 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';
const mod = await import(pathToFileURL(path.join(pwDir, 'index.js')).href);
const pw = mod.chromium ? mod : mod.default;

const BASE = process.env.LAN_BASE || 'http://127.0.0.1:8088';
const browser = await pw.chromium.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 430, height: 932 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', deviceScaleFactor: 2 });
await ctx.addInitScript(() => {
  try {
    localStorage.setItem('v6-family-id', 'e2e-family-a01');
    localStorage.setItem('v6-device-id', 'e2e-device-a0001');
  } catch (e) { /* noop */ }
});
const page = await ctx.newPage();

const shots = [
  ['makeup-ma-day20.png', '/makeup-assessment.html?day=20&subject=ma&lan=1'],
  ['makeup-ma-day16-sudoku.png', '/makeup-assessment.html?day=16&subject=ma&lan=1'],
  ['makeup-cn-day20.png', '/makeup-assessment.html?day=20&subject=cn&lan=1'],
  ['makeup-sc-day15.png', '/makeup-assessment.html?day=15&subject=sc&lan=1'],
];

const out = [];
for (const [name, url] of shots) {
  await page.goto(BASE + url, { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const cards = await page.locator('#paper > div.card').count();
  const vis = await page.locator('#paper .vis').count();
  const title = await page.locator('#title').innerText().catch(() => '');
  const file = path.join(OUT, name);
  await page.screenshot({ path: file, fullPage: false });
  await page.screenshot({ path: path.join(OUT, name.replace('.png', '-full.png')), fullPage: true });
  out.push({ name, url, title, cards, vis, bytes: fs.statSync(file).size });
  console.log(name, '| cards=' + cards, '| vis=' + vis, '| ' + title);
}
fs.writeFileSync(path.join(OUT, 'shots.json'), JSON.stringify({ base: BASE, at: new Date().toISOString(), shots: out }, null, 2) + '\n', 'utf8');
await browser.close();
console.log('LAN_SHOTS_OK');
