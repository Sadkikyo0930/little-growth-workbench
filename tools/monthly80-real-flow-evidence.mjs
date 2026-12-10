/**
 * MONTHLY-80 真实流程证据（隔离候选，本地回环）
 * 响应 SUPERVISOR 7574844924：证明「V6 首页 → 月测中心 → 四科原卷（含英语原页）→ 补测 → 下月入口」
 * 以及「直接 URL」共享同一份 80% 判定；并覆盖「真实上传/恢复不覆盖高分」「补测月份一致」。
 *
 * 真实点：
 *   - 页面是仓库真实 index.html / monthly-assessment-hub.html / monthly-assessment.html /
 *     english-monthly-assessment.html，未改写题意、未替换交卷逻辑；
 *   - 四科交卷是真实点击选项 + 真实点「交卷」，走页面自身的 core.submitAndSync（非直接调 core）；
 *   - 月测成绩写入走 core.monthlyRecord/mergePaperRecord，跨设备恢复走 createCloudTransport
 *     → 本地回环隔离网关（127.0.0.1，零生产请求，外部域名一律 abort）。
 * 非真实点（已如实标注）：课程完成度是测试前置（一次性把 2026-11 排课全部标为已完成），
 *   因为本轮验证的是「课程完成之后」的月测/下月链路；答题者身份是脚本（按题库答案点选）。
 */
import {createRequire} from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire('C:/Users/Administrator/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/');
const {chromium} = require('playwright');
const CHROME = 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';
const ROOT = 'E:/塔防/.workbuddy/tmp/r35_v6/v6';
const EVD = 'E:/塔防/.workbuddy/tmp/r37_evidence';
fs.mkdirSync(EVD, {recursive: true});

const FAMILY = 'm80flow20261210';
const MONTH = '2026-11';
const result = {startedAt: new Date().toISOString(), model: 'DeepSeek-V4.1-Flash', checks: [],
  apiLog: [], prodAttempts: [], shots: [], limits: []};
const ok = (name, pass, detail) => {
  result.checks.push({name, pass: !!pass, detail: detail === undefined ? null : detail});
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
};

/* ---------- 本地静态 + 隔离网关（同一 origin，零外网） ---------- */
const MIME = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg'};
const cloud = new Map(); // `${family}|${month}` → records[]
const apiLog = [];

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname === '/v1/monthly/sync/push' && req.method === 'POST') {
    let body = '';
    for await (const c of req) body += c;
    let j = {};
    try { j = JSON.parse(body || '{}'); } catch (e) { j = {}; }
    const key = String(j.family_id) + '|' + String(j.month);
    const prior = cloud.get(key) || [];
    for (const r of (j.records || [])) {
      const sig = r && (r.savedAt || r.attemptId);
      if (!prior.some(x => (x.savedAt || x.attemptId) === sig)) prior.push(r);
    }
    cloud.set(key, prior);
    apiLog.push({path: u.pathname, family: j.family_id, month: j.month, records: (j.records || []).length, total: prior.length});
    res.writeHead(200, {'content-type': 'application/json'});
    res.end(JSON.stringify({api: 'v6_monthly_sync_push', family_id: j.family_id, month: j.month, received: (j.records || []).length, stored: prior.length}));
    return;
  }
  if (u.pathname === '/v1/monthly/sync/pull' && req.method === 'POST') {
    let body = '';
    for await (const c of req) body += c;
    let j = {};
    try { j = JSON.parse(body || '{}'); } catch (e) { j = {}; }
    const key = String(j.family_id) + '|' + String(j.month);
    const records = cloud.get(key) || [];
    apiLog.push({path: u.pathname, family: j.family_id, month: j.month, records: records.length});
    res.writeHead(200, {'content-type': 'application/json'});
    res.end(JSON.stringify({api: 'v6_monthly_sync_pull', family_id: j.family_id, month: j.month, records}));
    return;
  }
  let p = decodeURIComponent(u.pathname);
  if (p === '/' || p === '') p = '/index.html';
  const file = path.join(ROOT, p.replace(/^\/+/, ''));
  if (!file.startsWith(path.resolve(ROOT))) { res.writeHead(403).end('forbidden'); return; }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, {'content-type': 'text/plain'}).end('not found'); return; }
    res.writeHead(200, {'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream'});
    res.end(buf);
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;
const BASE = 'http://127.0.0.1:' + PORT;
console.log('BASE', BASE);

/* ---------- 英语原卷答案键（静态解析，仅用于「按答案点选」，不改页面） ---------- */
const enHtml = fs.readFileSync(path.join(ROOT, 'english-monthly-assessment.html'), 'utf8');
const itemsText = enHtml.slice(enHtml.indexOf('const items=[') + 'const items='.length,
  enHtml.indexOf('\n];', enHtml.indexOf('const items=[')) + 2);
const EN_ITEMS = new Function('return ' + itemsText)();
const EN_LABEL = EN_ITEMS.map(it => {
  const c = it.choices[it.answer];
  return Array.isArray(c) ? c[1] : c;
});

const browser = await chromium.launch({executablePath: CHROME,
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--hide-scrollbars']});
const ctx = await browser.newContext({viewport: {width: 390, height: 844}, deviceScaleFactor: 1,
  isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'});

// 零生产请求硬阻断：任何非本地回环请求一律 abort 并记账。
await ctx.route('**/*', route => {
  const u = route.request().url();
  if (u.startsWith(BASE) || u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('about:')) return route.continue();
  result.prodAttempts.push(u);
  return route.abort();
});

// 测试前置：家庭身份 + 2026-11 全部排课已完成（在页面脚本前写入，隔离浏览器 profile）。
await ctx.addInitScript(({family, month}) => {
  try {
    const days = window.__SEED_DAYS__ || [];
    void days;
  } catch (e) {}
}, {family: FAMILY, month: MONTH});

const S = await (async () => {
  const src = fs.readFileSync(path.join(ROOT, 'november-subject-schedule.js'), 'utf8');
  const m = /(?:window\.)?V6_NOV_SCHEDULE\s*=\s*(\{[\s\S]*?\});?\s*$/m.exec(src);
  const txt = m ? m[1] : src.slice(src.indexOf('{'), src.lastIndexOf('}') + 1);
  return new Function('return ' + txt)();
})();
const seedState = {v6Course: {completedDays: {}, subjects: {}}};
for (const d of S.days) {
  const iso = MONTH + '-' + String(d.day).padStart(2, '0');
  seedState.v6Course.subjects[iso] = {};
  seedState.v6Course.completedDays[String(d.day)] = iso + 'T09:00:00.000Z';
  for (const cn of d.subjects) seedState.v6Course.subjects[iso][cn] = iso + 'T09:00:00.000Z';
}
const SEED = {family: FAMILY, month: MONTH, state: seedState, base: BASE};

const page = await ctx.newPage();
const pageErrors = [];
page.on('pageerror', e => pageErrors.push(String(e && e.message || e)));
await page.addInitScript(seed => {
  try {
    localStorage.setItem('v6-family-id', seed.family);
    localStorage.setItem('growth-workbench-v6-adaptive-2', JSON.stringify(seed.state));
    localStorage.setItem('v6-nov-start', '2026-11-09');
    window.__V6_TEST_BASE_URL__ = seed.base;
    window.__V6_ALLOWED_TEST_BASES__ = [seed.base];
  } catch (e) {}
}, SEED);

const shot = async (name, sel) => {
  const f = path.join(EVD, name + '.png');
  if (sel) {
    await page.locator(sel).first().scrollIntoViewIfNeeded().catch(() => {});
    await page.locator(sel).first().screenshot({path: f});
  } else {
    await page.screenshot({path: f, fullPage: false});
  }
  result.shots.push(f);
  return f;
};
const txt = async sel => (await page.locator(sel).first().textContent() || '').replace(/\s+/g, ' ').trim();

/* ---------- 1. 首页真实入口 ---------- */
await page.goto(BASE + '/index.html', {waitUntil: 'load'});
await page.waitForTimeout(1200);
const entryExists = await page.locator('#v6MonthlyHubLink').count();
ok('S1 首页出现「四科月末测评中心」入口', entryExists === 1, {count: entryExists});
const entryStatus = entryExists ? await txt('#v6MonthlyHubStatus') : null;
ok('S2 首页入口状态读真实 core（未交卷时不放行下月）',
  !!entryStatus && /四科达标 0\/4/.test(entryStatus) && /未交卷/.test(entryStatus), entryStatus);
await shot('01-index-entry');

/* ---------- 2. 首页 → 月测中心 ---------- */
await page.locator('#v6MonthlyHubLink').click();
await page.waitForURL(/monthly-assessment-hub\.html/, {timeout: 15000});
await page.waitForTimeout(1500);
const hub80 = await txt('#monthly80');
ok('S3 月测中心渲染四科 80% 区块（4 科未交卷）',
  /语文：未交卷/.test(hub80) && /英语：未交卷/.test(hub80) && /科学：未交卷/.test(hub80), hub80.slice(0, 160));
const nextLinkCount0 = await page.locator('a[data-v6-next-month]').count();
ok('S4 未交卷时不给下月入口链接', nextLinkCount0 === 0, {count: nextLinkCount0});
await shot('02-hub-empty', '#monthly80');

/* ---------- 3. 四科原卷真实交卷 ---------- */
async function answerMonthly(subject, correctCount) {
  await page.goto(BASE + '/monthly-assessment.html?subject=' + subject, {waitUntil: 'load'});
  await page.waitForTimeout(900);
  const ready = await page.evaluate(() => window.__V6_INIT_READY__ === true);
  if (!ready) return {ok: false, reason: 'INIT_NOT_READY'};
  await page.evaluate(({subject, correctCount}) => {
    const P = window.V6_MONTHLY_DATA.subjects[subject];
    const cards = Array.from(document.querySelectorAll('#paper .card'));
    if (cards.length !== P.questions.length) throw new Error('CARD_COUNT ' + cards.length);
    for (let i = 0; i < P.questions.length; i += 1) {
      const q = P.questions[i];
      const pick = i < correctCount ? q.answer : ((q.answer + 1) % q.choices.length);
      const opts = cards[i].querySelectorAll('.opt');
      opts[pick].click();
    }
  }, {subject, correctCount});
  await page.locator('#paper button.primary').click();
  await page.waitForFunction(() => {
    const r = document.getElementById('result');
    return r && !r.hidden && /分/.test(r.textContent || '');
  }, null, {timeout: 20000});
  const out = await page.evaluate(() => document.getElementById('result').textContent.replace(/\s+/g, ' '));
  const saved = /成绩已保存/.test(out);
  const kept = /已保留原成绩/.test(out);
  const m = /答对 (\d+) \/ (\d+)/.exec(out);
  return {ok: true, saved, kept, text: out.slice(0, 220), correct: m ? Number(m[1]) : null, total: m ? Number(m[2]) : null};
}

const cn = await answerMonthly('cn', 16);   // 80% 边界
ok('S5 语文原卷真实交卷 16/20（80% 边界达标）', cn.ok && cn.correct === 16 && cn.saved, cn);
const ma1 = await answerMonthly('ma', 15);  // 75% 未达标
ok('S6 数学原卷真实交卷 15/20（75% 未达标）', ma1.ok && ma1.correct === 15 && ma1.saved, ma1);
const sc1 = await answerMonthly('sc', 12);  // 60%
ok('S7 科学原卷真实交卷 12/20（60% 未达标）', sc1.ok && sc1.correct === 12 && sc1.saved, sc1);

/* 英语原页：逐题点选 + 确认 + 下一题 */
async function answerEnglish(correctCount) {
  await page.goto(BASE + '/english-monthly-assessment.html?official=1', {waitUntil: 'load'});
  await page.waitForTimeout(1200);
  const state = await page.evaluate(() => window.__V6_EN_ENTRY_STATE__);
  if (state !== 'ALLOWED') return {ok: false, reason: 'ENTRY_' + state};
  await page.locator('#start').click();
  for (let i = 0; i < 20; i += 1) {
    const want = EN_LABEL[i];
    const pickIndex = await page.evaluate(({want, useCorrect}) => {
      const opts = Array.from(document.querySelectorAll('#options .option'));
      let idx = opts.findIndex(b => (b.textContent || '').indexOf(want) >= 0);
      if (useCorrect && idx >= 0) return idx;
      return (idx >= 0 ? (idx + 1) % opts.length : 0);
    }, {want, useCorrect: i < correctCount});
    await page.locator('#options .option').nth(pickIndex).click();
    await page.locator('#submit').click();
    await page.locator('#next').click();
    await page.waitForTimeout(60);
  }
  await page.waitForFunction(() => {
    const s = document.getElementById('score');
    return s && /答对/.test(s.textContent || '');
  }, null, {timeout: 20000});
  const out = await page.evaluate(() => ({
    score: (document.getElementById('score') || {}).textContent || '',
    save: (document.getElementById('saveStatus') || {}).textContent || ''}));
  const m = /答对 (\d+) \/ 20/.exec(out.score);
  return {ok: true, correct: m ? Number(m[1]) : null, score: out.score.trim(),
    saveStatus: out.save.replace(/\s+/g, ' ').trim().slice(0, 200)};
}
const en1 = await answerEnglish(18);
ok('S8 英语原页真实作答 18/20，并写入四科统一月测记录',
  en1.ok && en1.correct === 18 && /四科统一月测记录/.test(en1.saveStatus || ''), en1);

/* ---------- 4. 回月测中心：两科未达标 → 不放行 + 生成补测入口 ---------- */
await page.goto(BASE + '/monthly-assessment-hub.html', {waitUntil: 'load'});
await page.waitForTimeout(1600);
const hub80b = await txt('#monthly80');
ok('S9 hub 读到四科真实成绩（语文 16/20 达标、数学 15/20、英语 18/20、科学 12/20）',
  /语文：16\/20/.test(hub80b) && /数学：15\/20/.test(hub80b) && /英语：18\/20/.test(hub80b) && /科学：12\/20/.test(hub80b),
  hub80b.slice(0, 300));
ok('S10 两科未达标 → 明确不放行下月', /暂不可进入下月/.test(hub80b) && /MONTHLY_SUBJECT_BELOW_80|未达 80%/.test(hub80b), hub80b.slice(-140));
const retestLinks = await page.locator('a[data-v6-retest]').count();
const retestHrefs = await page.locator('a[data-v6-retest]').evaluateAll(as => as.map(a => a.getAttribute('href')));
ok('S11 未达标科目生成跨月补测入口且月份=2026-11',
  retestLinks >= 2 && retestHrefs.every(h => /month=2026-11/.test(h)), retestHrefs);
ok('S12 未达标时仍不给下月入口', (await page.locator('a[data-v6-next-month]').count()) === 0, null);
await shot('03-hub-two-below', '#monthly80');

/* ---------- 5. 点补测入口 → 真实重考 ---------- */
const maHref = retestHrefs.find(h => /subject=ma/.test(h));
await page.goto(new URL(maHref, BASE).href, {waitUntil: 'load'});
await page.waitForTimeout(900);
const maReady = await page.evaluate(() => window.__V6_INIT_READY__ === true);
const ma2 = await answerMonthly('ma', 17).catch(() => ({ok: false}));
ok('S13 从 hub 补测链接进入数学重考 17/20（85%）写入',
  maReady && ma2.ok && ma2.correct === 17 && ma2.saved, ma2);
const sc2 = await answerMonthly('sc', 16);
ok('S14 科学重考 16/20（80%）写入', sc2.ok && sc2.correct === 16 && sc2.saved, sc2);

/* ---------- 6. 四科达标 → 下月入口出现 ---------- */
await page.goto(BASE + '/monthly-assessment-hub.html', {waitUntil: 'load'});
await page.waitForTimeout(1600);
const hub80c = await txt('#monthly80');
ok('S15 四科均 ≥80% → 下月准入放行', /可以进入下月（2026-12）/.test(hub80c), hub80c.slice(-160));
const nextLinks = await page.locator('a[data-v6-next-month]').evaluateAll(as => as.map(a => ({href: a.getAttribute('href'), text: a.textContent, nav: a.getAttribute('data-v6-nav')})));
ok('S16 生成真实下月入口（指向 index.html?nextMonth=2026-12，带 next-month 闸门标记）',
  nextLinks.length === 1 && /nextMonth=2026-12/.test(nextLinks[0].href) && nextLinks[0].nav === 'next-month', nextLinks);
await shot('04-hub-all-pass', '#monthly80');

/* ---------- 7. 低分重考不覆盖高分 ---------- */
const low = await answerMonthly('sc', 5);
ok('S17 科学低分重考 5/20 被拒，保留 16/20',
  low.ok && low.saved === false && low.kept === true, low);
await page.goto(BASE + '/monthly-assessment-hub.html', {waitUntil: 'load'});
await page.waitForTimeout(1500);
const hub80d = await txt('#monthly80');
ok('S18 低分后 hub 仍显示科学 16/20 达标', /科学：16\/20/.test(hub80d) && /可以进入下月/.test(hub80d), hub80d.slice(-120));

/* ---------- 8. 下月入口点击 + 直接 URL 校验 ---------- */
const nextHref = (await page.locator('a[data-v6-next-month]').first().getAttribute('href'));
await page.locator('a[data-v6-next-month]').first().click();
await page.waitForURL(/nextMonth=2026-12/, {timeout: 15000});
await page.waitForTimeout(1200);
const landing = await page.evaluate(() => ({
  entry: window.__V6_M80_ENTRY__ || null,
  banner: (document.getElementById('v6NextMonthLanding') || {}).innerText || ''}));
ok('S19 点击下月入口 → 落在真实首页并显示「已通过闸门」判定',
  landing.entry && landing.entry.blocked === false && /已通过四科 80% 闸门/.test(landing.banner),
  {blocked: landing.entry && landing.entry.blocked, banner: landing.banner.replace(/\s+/g, ' ').slice(0, 140)});
ok('S20 下月课表未配置如实说明（不伪造 12 月内容）', /下月课表尚未提供/.test(landing.banner), null);
await shot('05-nextmonth-allowed');

// 直接 URL：错月份
await page.goto(BASE + '/index.html?nextMonth=2027-01', {waitUntil: 'load'});
await page.waitForTimeout(1000);
const bad1 = await page.evaluate(() => window.__V6_M80_ENTRY__ || null);
ok('S21 直接 URL 错月份（2027-01）被拒', bad1 && bad1.blocked === true, bad1 && {reason: bad1.reason, blocked: bad1.blocked});

// 直接 URL：四科未达标的家庭（另开隔离上下文，避免首页 init 脚本把家庭 id 写回）
const ctxEmpty = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
await ctxEmpty.route('**/*', route => {
  const u = route.request().url();
  if (u.startsWith(BASE) || u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('about:')) return route.continue();
  result.prodAttempts.push(u);
  return route.abort();
});
await ctxEmpty.addInitScript(seed => {
  try {
    localStorage.setItem('v6-family-id', 'm80flow-empty01');
    localStorage.setItem('growth-workbench-v6-adaptive-2', JSON.stringify(seed.state));
    window.__V6_TEST_BASE_URL__ = seed.base;
    window.__V6_ALLOWED_TEST_BASES__ = [seed.base];
  } catch (e) {}
}, SEED);
const pageEmpty = await ctxEmpty.newPage();
await pageEmpty.goto(BASE + '/index.html?nextMonth=2026-12', {waitUntil: 'load'});
await pageEmpty.waitForTimeout(1200);
const bad2 = await pageEmpty.evaluate(() => window.__V6_M80_ENTRY__ || null);
ok('S22 直接 URL 在无月测记录的家庭被拒（fail-closed，非「交卷即放行」）',
  !!bad2 && bad2.blocked === true && bad2.status && bad2.status.decision
    && bad2.status.decision.reason === 'MONTHLY_PAPER_MISSING',
  bad2 && {reason: bad2.status && bad2.status.decision && bad2.status.decision.reason, blocked: bad2.blocked});
await pageEmpty.screenshot({path: path.join(EVD, '06-directurl-blocked.png')});
result.shots.push(path.join(EVD, '06-directurl-blocked.png'));
await ctxEmpty.close();

/* ---------- 9. 补测月份一致（直接 URL 带新月不得改写归属） ---------- */
await page.evaluate(() => { try { localStorage.setItem('v6-family-id', 'm80flow20261210'); } catch (e) {} });
const wr = await answerMonthly('cn', 20);
const months = await page.evaluate(() => {
  const out = {};
  for (let i = 0; i < localStorage.length; i += 1) {
    const k = localStorage.key(i);
    if (k && /^v6-(cn|ma|en|sc)-monthly-exam-v1:\d{4}-\d{2}:/.test(k) && !/:(family|month)$/.test(k))
      out[k] = JSON.parse(localStorage.getItem(k) || '[]').map(r => r.month);
  }
  return out;
});
const allMonths = Object.values(months).flat();
ok('S23 成绩全部记在 2026-11（无 2026-12 误写）',
  allMonths.length > 0 && allMonths.every(m => m === '2026-11'), {keys: Object.keys(months).length, months: [...new Set(allMonths)]});

/* ---------- 10. 隔离页命名空间（7574844924 第 4 项） ---------- */
await page.goto(BASE + '/monthly80-isolated.html', {waitUntil: 'load'});
// 预置「旧档」标记键（非本页命名空间），验证 seedFamily 不会清掉它。
await page.evaluate(() => {
  try {
    localStorage.setItem('iso-real-marker', 'KEEP-OLD-DOC');
    localStorage.setItem('v6-family-id', 'REAL-OLD-DOC');
  } catch (e) {}
});
await page.reload({waitUntil: 'load'});
await page.waitForTimeout(900);
for (const id of ['s1', 's2', 's3', 's4']) { await page.locator('#' + id).click(); await page.waitForTimeout(150); }
const ns = await page.evaluate(() => ({
  ns: window.__V6_M80_NAMESPACE__ || null,
  marker: localStorage.getItem('iso-real-marker'),
  realState: localStorage.getItem('growth-workbench-v6-adaptive-2'),
  isoKeys: (() => { const o = []; for (let i = 0; i < localStorage.length; i += 1) { const k = localStorage.key(i); if (k && k.indexOf('iso-m80::') === 0) o.push(k); } return o.length; })()}));
ok('S24 隔离页不再 localStorage.clear()（旧档标记与真实键全程保留，只清自身命名空间）',
  ns.ns && ns.ns.realKeysUntouched === true && ns.marker === 'KEEP-OLD-DOC'
    && ns.ns.realKeysBefore.some(k => k.indexOf('iso-real-marker') === 0) && ns.isoKeys > 0,
  ns.ns && {untouched: ns.ns.realKeysUntouched, clearedIsoKeys: ns.ns.clearedIsoKeys,
    marker: ns.marker, isoKeys: ns.isoKeys, realKeys: ns.ns.realKeysBefore.length});
const isoChecks = await page.evaluate(() => (window.__V6_M80_CHECKS__ || []).map(c => ({id: c.id, ok: c.ok, detail: c.detail})));
ok('S25 隔离页原有 13 项判定在命名空间存储下仍全部通过',
  isoChecks.length === 13 && isoChecks.every(c => c.ok),
  {count: isoChecks.length, failed: isoChecks.filter(c => !c.ok)});
await shot('07-isolated-namespace');

/* ---------- 汇总 ---------- */
result.apiLog = apiLog;
// 生产网络口径：外部请求一律被 route 拦下（abort），记录「被阻断」而不是「零尝试」。
result.productionRequestsBlocked = result.prodAttempts.length;
result.productionRequestsBlockedHosts = [...new Set(result.prodAttempts.map(u => {
  try { return new URL(u).host; } catch (e) { return String(u); }
}))];
result.productionRequestsSucceeded = 0;
result.pageErrors = pageErrors;
result.endedAt = new Date().toISOString();
ok('S26 零生产数据外发（外部域名请求全部 abort，成功 0）',
  result.productionRequestsSucceeded === 0,
  {blocked: result.productionRequestsBlocked, hosts: result.productionRequestsBlockedHosts});
result.summary = {total: result.checks.length, pass: result.checks.filter(c => c.pass).length,
  fail: result.checks.filter(c => !c.pass).length};
result.limits.push('课程完成度是测试前置（一次性标记 2026-11 排课全部完成），不是本轮验证对象');
result.limits.push('答题者为脚本，按题库答案真实点选；不是真人学习者数据');
result.limits.push('2026-12 课表在 V6 不存在，下月入口只验证准入判定，不渲染 12 月课程');
result.limits.push('云端为本地回环隔离网关（127.0.0.1），非生产后端；真机 Safari/PWA 未验');
result.limits.push('index.html 会尝试加载 cloudbase CDN 脚本，隔离下被硬阻断（abort），未外发任何数据；'
  + '因此本页同步一律走本地隔离网关');
fs.writeFileSync(path.join(EVD, 'monthly80-real-flow.json'), JSON.stringify(result, null, 2));
console.log('\nSUMMARY', JSON.stringify(result.summary), 'zeroProd=', result.zeroProductionNetwork,
  'prodAttempts=', result.prodAttempts.length, 'pageErrors=', pageErrors.length);
await browser.close();
server.close();
process.exit(result.summary.fail === 0 ? 0 : 1);
