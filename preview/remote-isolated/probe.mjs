/**
 * probe.mjs —— 外网隔离试玩服务的**本机真浏览器**自检（不部署、只验本服务）
 *
 * 验的是一件事：把「能交卷、能出分、不漏答案、不连生产」变成可复现断言。
 *   P1 数学 18 题渲染（图形题容器存在）
 *   P2 全对交卷 → 服务端 18/18 · 100 分 · 达标（页面文本）
 *   P3 全错交卷 → 服务端算出低分 · 未达标（不是「凭空满分」）
 *   P4 语文 10 题 / 科学 5 题渲染并可交卷
 *   P5 页面 DOM 不含答案键；CSP 生效时浏览器不发跨域请求（记录请求源）
 *   P6 审阅模式 ?lan=1 明确「不判分」
 *
 * 用法：node probe.mjs [--base http://127.0.0.1:8791]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REG = JSON.parse(fs.readFileSync(path.join(HERE, 'site/data/day-papers.json'), 'utf8'));
const argOf = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const BASE = argOf('--base', 'http://127.0.0.1:8791');
const SHARECODE = argOf('--sharecode', '');

const PW = ['C:/Users/Administrator/WorkBuddy/2026-12-01-23-06-44/golden-harbour-3d/node_modules/playwright-core',
  'C:/Users/Administrator/WorkBuddy/B10-production-workbench/_tools/node_modules/playwright-core'].filter((p) => fs.existsSync(p));
const CHROME = ['C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe',
  process.env.CHROME_BIN].filter((p) => p && fs.existsSync(p));

let pass = 0; const fails = [];
const ok = (id, desc, cond, detail) => {
  if (cond) { pass += 1; console.log('  PASS ' + id + ' ' + desc); } else {
    fails.push(id + ' ' + desc + (detail ? ' :: ' + JSON.stringify(detail).slice(0, 240) : ''));
    console.log('  FAIL ' + id + ' ' + desc + (detail ? ' :: ' + JSON.stringify(detail).slice(0, 240) : ''));
  }
};

const paperOf = (subject, day) => REG.papers.find((p) => p.subject === subject && Number(p.day) === Number(day));

const pw = await (async () => {
  for (const c of PW) {
    try {
      const m = await import(pathToFileURL(path.join(c, 'index.js')).href);
      const api = m.chromium ? m : (m.default || null);
      if (api && api.chromium) return api;
    } catch { /* next */ }
  }
  return null;
})();
if (!pw || !CHROME.length) { console.log('BROWSER_UNAVAILABLE (不安装软件)'); process.exit(2); }

const IPHONE = {
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
};

console.log('PROBE_BASE ' + BASE + (SHARECODE ? ' (sharecode present)' : '') + '  at ' + new Date().toISOString());

const browser = await pw.chromium.launch({ executablePath: CHROME[0], headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'] });

async function openPhone() {
  const ctx = await browser.newContext(IPHONE);
  ctx.setDefaultTimeout(30000);
  const page = await ctx.newPage();
  const external = [];
  const errors = [];
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(BASE) || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
    external.push(u.slice(0, 120));
    return route.abort();
  });
  page.on('pageerror', (e) => errors.push(String((e && e.message) || e).slice(0, 200)));
  if (SHARECODE) {
    // 分享链接需要先带 sharecode 打开一次换取同源 cookie（与手机首次打开同一路径）
    await page.goto(BASE + '/?sharecode=' + SHARECODE, { waitUntil: 'domcontentloaded' });
  }
  return { ctx, page, external, errors };
}

/** 逐题点选项：correct=true 点正确项，false 点第一个非正确项。 */
async function answerAll(page, paper, correct) {
  const opts = page.locator('#paper .opt');
  const n = await opts.count();
  let cursor = 0; const clicked = [];
  for (const item of paper.answers) {
    const k = Array.isArray(item.choices) ? item.choices.length : Number(item.opt);
    const want = correct ? item.choices.findIndex((c) => String(c) === String(item.correct))
      : 0 + (item.choices.findIndex((c) => String(c) === String(item.correct)) === 0 ? 1 : 0);
    const idx = cursor + (correct ? (want < 0 ? 0 : want) : want);
    if (idx >= n) break;
    await opts.nth(idx).click();
    clicked.push(idx);
    cursor += k;
  }
  return clicked.length;
}

async function runSubject({ subject, day, correct, tag }) {
  const paper = paperOf(subject, day);
  const { ctx, page, external, errors } = await openPhone();
  await page.goto(BASE + '/makeup-assessment.html?day=' + day + '&subject=' + subject, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const t = document.getElementById('title');
    return t && /题/.test(t.textContent || '');
  }, null, { timeout: 30000 });
  const title = await page.textContent('#title');
  const opts = await page.locator('#paper .opt').count();
  const expectedOpts = paper.answers.reduce((s, a) => s + (a.choices ? a.choices.length : Number(a.opt)), 0);
  if (tag === 'render') {
    ok('R-' + subject, subject + ' 渲染 ' + paper.item_count + ' 题（选项 ' + expectedOpts + '）标题含题数',
      opts === expectedOpts && title.includes(String(paper.item_count)), { opts, expectedOpts, title: title.slice(0, 80) });
    if (subject === 'ma') {
      const vis = await page.locator('#paper .vis').count();
      ok('R-ma-visual', '数学图形题容器实际渲染（>0）', vis > 0, { vis });
    }
  }
  if (tag === 'grade') {
    const clicked = await answerAll(page, paper, correct);
    await page.click('#paper button.primary');
    await page.waitForFunction(() => {
      const o = document.getElementById('result');
      return o && !o.hidden && /分/.test(o.textContent || '');
    }, null, { timeout: 40000 });
    const result = (await page.textContent('#result')) || '';
    const m = /(\d+(?:\.\d+)?)\s*\/\s*100\s*分/.exec(result);
    const score = m ? Number(m[1]) : null;
    const wantCorrect = correct ? paper.item_count : 0;
    const wantScore = correct ? 100 : 0;
    ok('G-' + subject + '-' + (correct ? 'all' : 'none'),
      subject + ' 交卷 ' + clicked + ' 题 → 服务端 ' + wantCorrect + '/' + paper.item_count + ' · ' + wantScore + ' 分',
      score !== null && Math.abs(score - wantScore) < 0.01 && result.includes(wantCorrect + ' / ' + paper.item_count),
      { score, snippet: result.slice(0, 160) });
    ok('G-' + subject + '-' + (correct ? 'all' : 'none') + '-gate',
      subject + ' 达标结论与服务端一致（' + (correct ? '已达到' : '未达到') + '）',
      correct ? result.includes('已达到') : result.includes('未达到'), { snippet: result.slice(0, 200) });
    const dom = await page.content();
    ok('L-' + subject, '页面 DOM 不含答案键（"correct"/"answer_key"）',
      !/"correct"\s*:/.test(dom) && !dom.includes('answer_key'), {});
  }
  ok('X-' + subject + '-' + tag, '无跨域请求（CSP + 路由双拦）', external.length === 0, { external: external.slice(0, 5) });
  ok('E-' + subject + '-' + tag, '无页面脚本错误', errors.filter((e) => !/favicon/i.test(e)).length === 0, { errors: errors.slice(0, 4) });
  await ctx.close();
}

await runSubject({ subject: 'ma', day: 20, tag: 'render' });
await runSubject({ subject: 'ma', day: 20, correct: true, tag: 'grade' });
await runSubject({ subject: 'ma', day: 20, correct: false, tag: 'grade' });
await runSubject({ subject: 'cn', day: 20, correct: true, tag: 'grade' });
await runSubject({ subject: 'sc', day: 15, correct: true, tag: 'grade' });

/* 入口页：必须讲清隔离边界，且不能把判分说成审阅 */
{
  const { ctx, page } = await openPhone();
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  const txt = (await page.textContent('body')) || '';
  const links = await page.locator('a.btn').count();
  ok('P6-landing', '入口页三条可交卷链接 + 隔离声明（合成身份/内存/不写生产）',
    links === 3 && /合成身份/.test(txt) && /不写/.test(txt) && /80%/.test(txt), { links });
  ok('P6-landing-truth', '入口页不把判分说成「不判分审阅」',
    !/不判分/.test(txt) || /不存在/.test(txt), { hit: /不判分/.test(txt) });
  await ctx.close();
}

/* ?lan=1 在外网预览下不能变成「一边说不判分一边判分」：注入优先 → 仍走判分模式（页面文案须与服务端一致） */
{
  const { ctx, page } = await openPhone();
  await page.goto(BASE + '/makeup-assessment.html?day=20&subject=ma&lan=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const t = document.getElementById('title');
    return t && /题/.test(t.textContent || '');
  }, null, { timeout: 30000 });
  const mode = (await page.textContent('#mode')) || '';
  ok('P7-lan-param', '?lan=1 在外网预览仍是判分口径（不出现「本模式不判分」的假审阅）',
    !/不判分/.test(mode) && /判分/.test(mode), { mode: mode.slice(0, 120) });
  await ctx.close();
}

/* 服务端审阅题卷路由：答案键必须剥干净（LAN 候选同一条路由，本预览也保留） */
{
  let status = 0; let body = {}; let raw = '';
  if (/127\.0\.0\.1|localhost/.test(BASE)) {
    const r = await fetch(BASE + '/__day-paper/2026-11/ma/20');
    status = r.status; body = await r.json(); raw = JSON.stringify(body);
  } else {
    const { ctx, page } = await openPhone();
    const got = await page.evaluate(async () => {
      const r = await fetch('/__day-paper/2026-11/ma/20', { cache: 'no-store' });
      return { status: r.status, body: await r.json() };
    });
    status = got.status; body = got.body; raw = JSON.stringify(body);
    await ctx.close();
  }
  ok('P8-day-paper', '审阅题卷路由 200 / 18 题 / 无 answer·correct·tip',
    status === 200 && body.item_count === 18 && !/"answer"/.test(raw) && !/"correct"/.test(raw) && !/"tip"/.test(raw),
    { status, items: body.item_count });
}


await browser.close();
console.log('\nRESULT ' + pass + ' PASS / ' + fails.length + ' FAIL');
if (fails.length) { fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }
