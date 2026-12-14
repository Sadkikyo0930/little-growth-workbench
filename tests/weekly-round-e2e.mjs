/**
 * tests/weekly-round-e2e.mjs
 *
 * Issue #15 周测轮次修复的真实 Chromium 验收（本机隔离静态站，零生产请求、零云端写入）。
 *
 * 覆盖工单要求第 4 条：11/22、11/29、12/06、12/13 及后续周日；
 * 题目顶部日期/正式次序、旧周次文案不得复活、未发布卷不得冒充正式卷、
 * 本机未完成轮次（旧键）在换键后仍可继续且 attempt_id 不变。
 *
 * 只改“今天”的测试钩子由页面自身限制：仅 localhost/127.0.0.1 生效。
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..', 'v6');
const require = createRequire('file:///E:/塔防/work/frag-20261213/');
const PW = ['C:/Users/Administrator/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/node_modules/playwright',
  'C:/Users/Administrator/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright'];
let playwright = null;
for (const p of PW) { try { playwright = require(p); break; } catch (e) {} }
if (!playwright) { console.log('E2E_SKIP no playwright'); process.exit(0); }
const CHROMIUM = 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.css': 'text/css', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent((req.url || '/').split('?')[0]);
  let f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; res.end('nf'); return; }
  res.setHeader('content-type', MIME[path.extname(f)] || 'application/octet-stream');
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = 'http://127.0.0.1:' + server.address().port + '/index.html';

const browser = await playwright.chromium.launch({ executablePath: fs.existsSync(CHROMIUM) ? CHROMIUM : undefined, headless: true });
const results = [];
function chk(name, cond, detail) { results.push({ name, ok: !!cond, detail: detail === undefined ? '' : String(detail) }); }

async function openDay(today, seed) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(({ today, seed }) => {
    window.__V6_WEEKLY_TEST_TODAY__ = today;
    if (seed) { try { localStorage.setItem('growth-workbench-v6-adaptive-2', JSON.stringify(seed)); } catch (e) {} }
  }, { today, seed });
  const page = await ctx.newPage();
  const posts = [];
  await page.route('**/v1/child/**', async route => {
    posts.push({ url: route.request().url(), body: route.request().postData() });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'NOT_STARTED' }) });
  });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e && e.message || e)));
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForTimeout(600);
  return { ctx, page, posts, errors };
}
async function goExam(page) {
  const box = await page.$('#goAssessment');
  if (!box) return false;
  await page.evaluate(() => { const b = document.getElementById('goAssessment'); if (b) b.click(); });
  await page.waitForTimeout(300);
  return page.evaluate(() => document.getElementById('weeklyExam').classList.contains('active'));
}
const txt = (page, sel) => page.evaluate(s => (document.querySelector(s) || {}).textContent || '', sel);
const hidden = (page, sel) => page.evaluate(s => { const e = document.querySelector(s); if (!e) return null; return e.hidden; }, sel);

/* ---------------- E1–E3 已发布卷：真实日期 + 第 N 次 ---------------- */
for (const [day, want] of [['2026-11-22', '11月22日 · 第 1 次正式周测'], ['2026-11-29', '11月29日 · 第 2 次正式周测'], ['2026-12-06', '12月6日 · 第 3 次正式周测']]) {
  const { ctx, page, errors } = await openDay(day);
  const onExam = await goExam(page);
  chk(day + ' 进入周测页', onExam === true, String(onExam));
  chk(day + ' 入口文案为真实日期', (await txt(page, '#weeklyIntro')).includes(want.split(' · ')[0]), await txt(page, '#weeklyIntro'));
  chk(day + ' 开始按钮可用', (await hidden(page, '#weeklyStart')) === false, 'hidden=' + await hidden(page, '#weeklyStart'));
  await page.evaluate(() => document.getElementById('weeklyStart').click());
  await page.waitForTimeout(300);
  const prog = await txt(page, '#weeklyProgress');
  chk(day + ' 题目顶部 = ' + want, prog.startsWith(want), prog);
  chk(day + ' 顶部不再出现旧周次', !/第一周|第二周|第三周/.test(prog), prog);
  chk(day + ' 标记为本周正式测评', prog.includes('本周正式测评'), prog);
  chk(day + ' 无脚本错误', errors.length === 0, errors.join('|'));
  await ctx.close();
}

/* ---------------- E4–E5 未发布卷：fail-closed + 旧卷试做 ---------------- */
for (const day of ['2026-12-13', '2026-12-20']) {
  const { ctx, page, errors } = await openDay(day);
  const onExam = await goExam(page);
  chk(day + ' 进入周测页', onExam === true, String(onExam));
  const intro = await txt(page, '#weeklyIntro');
  chk(day + ' 明确告知正式卷未发布', intro.includes('尚未发布') && intro.includes('第 ' + (day === '2026-12-13' ? 4 : 5) + ' 次'), intro);
  chk(day + ' 不允许开始新正式测评', (await hidden(page, '#weeklyStart')) === true, 'hidden=' + await hidden(page, '#weeklyStart'));
  chk(day + ' 无新卷时不得出“第 1 / 24 题”', (await txt(page, '#weeklyProgress')).includes('/') === false, await txt(page, '#weeklyProgress'));
  // 旧卷试做仍可用，且标为家长试做
  await page.evaluate(() => document.getElementById('weeklyPreview').click());
  await page.waitForTimeout(300);
  const prog = await txt(page, '#weeklyProgress');
  chk(day + ' 旧卷试做标注家长试做', prog.includes('家长试做'), prog);
  chk(day + ' 旧卷试做不冒充正式周', !prog.includes('正式测评'), prog);
  chk(day + ' 无脚本错误', errors.length === 0, errors.join('|'));
  await ctx.close();
}

/* ---------------- E6 非周日：入口不开 ---------------- */
{
  const { ctx, page, errors } = await openDay('2026-12-16');
  const onExam = await goExam(page);
  chk('2026-12-16 非周日不进周测', onExam === false, String(onExam));
  chk('2026-12-16 无脚本错误', errors.length === 0, errors.join('|'));
  await ctx.close();
}

/* ---------------- E7 旧键未完成轮次：换键后可继续、attempt_id 不变 ---------------- */
{
  const legacyAttempt = 'legacy-attempt-1213';
  const seed = {
    records: [],
    finished: {},
    sessions: {},
    started: null,
    weeklyExams: {
      // 旧代码下 12/13 的轮次键 = key() = 考试当天周日；题目按 base 题库取，24 题未答完
      '2026-12-13': { week: '2026-12-13', examDate: '2026-12-13', attemptId: legacyAttempt, createdAt: '2026-12-13T11:54:00.000Z',
        questions: Array.from({ length: 24 }, (_, i) => ({ id: ['cn', 'ma', 'en', 'sc'][i % 4], idx: 0, bank: '' })), answers: {}, finishedAt: null }
    }
  };
  const { ctx, page, posts, errors } = await openDay('2026-12-13', seed);
  await goExam(page);
  const startText = await txt(page, '#weeklyStart');
  chk('E7 旧键轮次被识别为可继续', startText.includes('继续本机未完成的复习卷'), startText);
  chk('E7 继续按钮可见', (await hidden(page, '#weeklyStart')) === false, 'hidden=' + await hidden(page, '#weeklyStart'));
  await page.evaluate(() => document.getElementById('weeklyStart').click());
  await page.waitForTimeout(300);
  const prog = await txt(page, '#weeklyProgress');
  chk('E7 继续后标注复习卷', prog.includes('复习卷（正式卷未发布）'), prog);
  const kept = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}');
    const we = s.weeklyExams || {};
    return { legacy: we['2026-12-13'] && we['2026-12-13'].attemptId, shifted: we['2026-12-06'] && we['2026-12-06'].attemptId };
  });
  chk('E7 旧键 attempt_id 未被删除/改写', kept.legacy === legacyAttempt, JSON.stringify(kept));
  chk('E7 新卷周键指向同一轮次（补登记）', kept.shifted === legacyAttempt, JSON.stringify(kept));
  chk('E7 未发布卷不上传云端', posts.length === 0, JSON.stringify(posts).slice(0, 200));
  chk('E7 无脚本错误', errors.length === 0, errors.join('|'));
  await ctx.close();
}

await browser.close();
server.close();
const bad = results.filter(r => !r.ok);
for (const r of results) console.log((r.ok ? 'ok  ' : 'FAIL') + ' ' + r.name + (r.ok ? '' : '  << ' + r.detail));
console.log('\nRESULT ' + (results.length - bad.length) + '/' + results.length + (bad.length ? ' FAILED' : ' ALL_OK'));
process.exit(bad.length ? 1 : 0);
