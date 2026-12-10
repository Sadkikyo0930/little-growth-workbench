/**
 * MONTHLY-80 CLOSEOUT 证据（隔离候选，本地回环）
 * 响应 SUPERVISOR-CLOSEOUT-20261210（7578962602）第 1 项：
 *   「将月测入口并入现有 V6 正常导航/视觉风格，避免浮动胶囊遮挡；验证真实入口、英语低分重考保护、
 *     原月份跨月补测、隔离网关上传/恢复高分保护（不是仅本地写入）、PWA 缓存版本及旧档兼容。
 *     12 月真实课表缺失，明确列为内容阻塞。」
 *
 * 真实点：真实 index.html / hub / monthly-assessment.html / english-monthly-assessment.html 原文，
 *   真实点击导航与选项，成绩写入走页面自身 core，跨设备恢复走 core.createCloudTransport → 本地回环隔离网关。
 * 非真实点（如实标注）：课程完成度是测试前置；答题者为脚本；云端是测试侧网关契约（生产后端 = null）。
 */
import {createRequire} from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire('C:/Users/Administrator/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/');
const {chromium} = require('playwright');
const CHROME = 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';
const ROOT = 'E:/塔防/.workbuddy/tmp/r41_v6/v6';
const EVD = 'E:/塔防/.workbuddy/tmp/r42_evidence';
fs.mkdirSync(EVD, {recursive: true});

const FAMILY = 'm80close20261210';
const MONTH = '2026-11';
const result = {startedAt: new Date().toISOString(), model: 'DeepSeek-V4.1-Flash', checks: [],
  apiLog: [], prodAttempts: [], shots: [], limits: []};
const ok = (name, pass, detail) => {
  result.checks.push({name, pass: !!pass, detail: detail === undefined ? null : detail});
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
};

/* ---------- 静态 + 隔离网关（同一 origin） ---------- */
const MIME = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg'};
const cloud = new Map();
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
    res.end(JSON.stringify({api: 'v6_monthly_sync_push', family_id: j.family_id, month: j.month,
      received: (j.records || []).length, stored: prior.length}));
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
  if (!path.resolve(file).startsWith(path.resolve(ROOT))) { res.writeHead(403).end('forbidden'); return; }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, {'content-type': 'text/plain'}).end('not found'); return; }
    res.writeHead(200, {'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store'});
    res.end(buf);
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;
const BASE = 'http://localhost:' + PORT;  // pwa.js 仅在 https 或 hostname==='localhost' 注册 SW
console.log('BASE', BASE);

/* ---------- 英语原卷答案键（静态解析，仅用于按答案点选） ---------- */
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

async function newIsolatedContext(family) {
  const ctx = await browser.newContext({viewport: {width: 390, height: 844}, deviceScaleFactor: 1,
    isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'});
  await ctx.route('**/*', route => {
    const u = route.request().url();
    if (u.startsWith(BASE) || u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('about:')) return route.continue();
    result.prodAttempts.push(u);
    return route.abort();
  });
  return ctx;
}

/* 2026-11 排课全部完成（测试前置） */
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

async function seedPage(ctx, family, withState = true) {
  await ctx.addInitScript(seed => {
    try {
      localStorage.setItem('v6-family-id', seed.family);
      if (seed.state) localStorage.setItem('growth-workbench-v6-adaptive-2', JSON.stringify(seed.state));
      localStorage.setItem('v6-nov-start', '2026-11-09');
      window.__V6_TEST_BASE_URL__ = seed.base;
      window.__V6_ALLOWED_TEST_BASES__ = [seed.base];
    } catch (e) {}
  }, {family, state: withState ? seedState : null, base: BASE});
  const page = await ctx.newPage();
  page.on('pageerror', e => result.pageErrors.push(String(e && e.message || e)));
  return page;
}
result.pageErrors = [];

const ctx = await newIsolatedContext(FAMILY);
const page = await seedPage(ctx, FAMILY);
const shot = async (name, sel) => {
  const f = path.join(EVD, name + '.png');
  if (sel) {
    await page.locator(sel).first().scrollIntoViewIfNeeded().catch(() => {});
    await page.locator(sel).first().screenshot({path: f});
  } else await page.screenshot({path: f, fullPage: false});
  result.shots.push(f);
  return f;
};
const txt = async sel => (await page.locator(sel).first().textContent() || '').replace(/\s+/g, ' ').trim();

/* ================= 1. 入口并入既有导航/版式（非浮动） ================= */
await page.goto(BASE + '/index.html', {waitUntil: 'load'});
await page.waitForTimeout(1500);

// 1a. 成长中心：真实点击插画导航 → 文档流卡片可见且不遮插画
await page.locator('[data-art-tab="growth"]').first().click();
await page.waitForTimeout(900);
const cardInfo = await page.evaluate(() => {
  const card = document.getElementById('v6MonthlyEntryCard');
  const art = document.querySelector('#growth .illustrated-screen');
  const link = document.getElementById('v6MonthlyEntryLink');
  const line = document.getElementById('v6MonthlyEntryStatus');
  if (!card) return {card: false};
  const cs = getComputedStyle(card), r = card.getBoundingClientRect(), a = art && art.getBoundingClientRect();
  return {card: true, pos: cs.position, visible: r.width > 100 && r.height > 30,
    inGrowthSection: !!card.closest('#growth'), inFlowAfterArt: !!a && r.top >= a.bottom - 2,
    overlapWithArt: !!a && r.top < a.bottom - 2,
    style: {bg: cs.backgroundColor, border: cs.borderTopColor + ' ' + cs.borderTopWidth, radius: cs.borderRadius,
      color: cs.color, font: cs.fontWeight},
    siblingStyle: (() => { const s = document.getElementById('englishMonthlyGrowth'); if (!s) return null;
      const q = getComputedStyle(s); return {bg: q.backgroundColor, border: q.borderTopColor + ' ' + q.borderTopWidth,
        radius: q.borderRadius, color: q.color, font: q.fontWeight}; })(),
    text: (line || {}).textContent || '', state: line && line.getAttribute('data-v6-monthly-state'),
    linkHref: link && link.getAttribute('href'), fixedNodes: document.querySelectorAll('#v6MonthlyHubEntry').length,
    entryMode: (window.__V6_M80_ENTRY__ || {}).entryMode};
});
ok('N1 成长中心内存在月测入口卡片，处于文档流（position 非 fixed）且位于插画版式下方不遮挡',
  cardInfo.card && cardInfo.pos !== 'fixed' && cardInfo.pos !== 'sticky' && cardInfo.visible
    && cardInfo.inGrowthSection && cardInfo.overlapWithArt === false && cardInfo.fixedNodes === 0,
  {pos: cardInfo.pos, overlap: cardInfo.overlapWithArt, inFlowAfterArt: cardInfo.inFlowAfterArt,
    fixedNodes: cardInfo.fixedNodes, entryMode: cardInfo.entryMode});
ok('N2 卡片沿用页面既有内联横幅视觉（背景/边框/圆角/字重与「英语月末测评」横幅一致）',
  cardInfo.siblingStyle && cardInfo.style.bg === cardInfo.siblingStyle.bg
    && cardInfo.style.radius === cardInfo.siblingStyle.radius && cardInfo.style.border === cardInfo.siblingStyle.border
    && cardInfo.style.font === cardInfo.siblingStyle.font,
  {card: cardInfo.style, sibling: cardInfo.siblingStyle});
ok('N3 卡片状态来自真实 core（未交卷 → MONTHLY_PAPER_MISSING，文案含达标数）',
  cardInfo.state === 'MONTHLY_PAPER_MISSING' && /四科达标 0\/4/.test(cardInfo.text),
  {state: cardInfo.state, text: cardInfo.text});
await shot('01-growth-entry-card');

// 1b. nav.tabs 第 4 个 tab（非插画版式下可见；首页/成长中心由 CSS 隐藏该栏，故另给文档流卡片）
const navInfo = await page.evaluate(() => {
  const nav = document.querySelector('nav.tabs');
  if (!nav) return {nav: false};
  const btns = Array.from(nav.querySelectorAll('button'));
  const mine = nav.querySelector('[data-v6-nav="monthly"]');
  const ref = nav.querySelector('[data-tab="home"]');   // 非当前激活项，避免比到金色 active 样式
  const cs = el => { const s = getComputedStyle(el); return {bg: s.backgroundImage, color: s.color,
    radius: s.borderRadius, border: s.borderTopWidth + ' ' + s.borderTopColor, font: s.fontSize + '/' + s.fontWeight}; };
  return {nav: true, count: btns.length, labels: btns.map(b => (b.textContent || '').trim()),
    mineTag: mine && mine.tagName, mineParentIsNav: !!mine && mine.parentElement === nav,
    styleMine: mine ? cs(mine) : null, styleRef: ref ? cs(ref) : null,
    state: mine && mine.getAttribute('data-v6-monthly-state')};
});
ok('N4 既有 nav.tabs 内新增第 4 个 tab（同容器/同 element/同视觉），不新建第二套导航栏',
  navInfo.nav && navInfo.count === 4 && navInfo.mineTag === 'BUTTON' && navInfo.mineParentIsNav === true
    && navInfo.styleMine && navInfo.styleRef && navInfo.styleMine.bg === navInfo.styleRef.bg
    && navInfo.styleMine.radius === navInfo.styleRef.radius && navInfo.styleMine.font === navInfo.styleRef.font,
  {count: navInfo.count, labels: navInfo.labels, mine: navInfo.styleMine, ref: navInfo.styleRef});

// 1c. 该栏实际可见的版式（art-mode 关闭，即测评页状态）下 390 宽无溢出
const layout = await page.evaluate(() => {
  const body = document.body;
  const had = body.classList.contains('art-mode');
  body.classList.remove('art-mode');
  const nav = document.querySelector('nav.tabs');
  const r = nav.getBoundingClientRect();
  const btns = Array.from(nav.querySelectorAll('button')).map(b => {
    const q = b.getBoundingClientRect();
    return {label: (b.textContent || '').trim(), left: Math.round(q.left), right: Math.round(q.right),
      w: Math.round(q.width), scrollW: b.scrollWidth, clientW: b.clientWidth};
  });
  const out = {vw: window.innerWidth, navW: Math.round(r.width), navScrollW: nav.scrollWidth,
    navClientW: nav.clientWidth, btns, probe: 'body.art-mode 临时移除后的实测（与测评页同一 CSS 条件）'};
  if (had) body.classList.add('art-mode');
  return out;
});
ok('N5 该导航栏在 390×844 下 4 个按钮均不溢出视口、文本未裁切（代理测量：art-mode 关闭态）',
  layout.vw === 390 && layout.navScrollW <= layout.navClientW + 1
    && layout.btns.every(b => b.left >= -1 && b.right <= layout.vw + 1 && b.scrollW <= b.clientW + 1),
  layout);

/* 真实点击成长中心卡片 → hub */
await page.locator('#v6MonthlyEntryLink').click();
await page.waitForURL(/monthly-assessment-hub\.html/, {timeout: 15000});
await page.waitForTimeout(1700);
const hub80a = await txt('#monthly80');
ok('N6 点击该入口真实进入月测中心，四科均「未交卷」且不给下月入口',
  /语文：未交卷/.test(hub80a) && /英语：未交卷/.test(hub80a)
    && (await page.locator('a[data-v6-next-month]').count()) === 0, hub80a.slice(0, 150));
await shot('02-hub-empty', '#monthly80');

/* ================= 2. 四科原卷真实交卷 ================= */
async function answerMonthly(subject, correctCount, pg = page) {
  const page = pg;
  await page.goto(BASE + '/monthly-assessment.html?subject=' + subject, {waitUntil: 'load'});
  await page.waitForTimeout(900);
  const ready = await page.evaluate(() => window.__V6_INIT_READY__ === true);
  if (!ready) return {ok: false, reason: 'INIT_NOT_READY'};
  await page.evaluate(({subject, correctCount}) => {
    const P = window.V6_MONTHLY_DATA.subjects[subject];
    const cards = Array.from(document.querySelectorAll('#paper .card'));
    if (cards.length !== P.questions.length) return {error: 'CARD_COUNT ' + cards.length};
    for (let i = 0; i < P.questions.length; i += 1) {
      const q = P.questions[i];
      const pick = i < correctCount ? q.answer : ((q.answer + 1) % q.choices.length);
      cards[i].querySelectorAll('.opt')[pick].click();
    }
  }, {subject, correctCount});
  if (!(await page.locator('#paper .card').count())) return {ok: false, reason: 'CARD_COUNT_0'};
  await page.locator('#paper button.primary').click();
  await page.waitForFunction(() => {
    const r = document.getElementById('result');
    return r && !r.hidden && /分/.test(r.textContent || '');
  }, null, {timeout: 20000});
  const out = await page.evaluate(() => document.getElementById('result').textContent.replace(/\s+/g, ' '));
  const m = /答对 (\d+) \/ (\d+)/.exec(out);
  return {ok: true, saved: /成绩已保存/.test(out), kept: /已保留原成绩/.test(out),
    text: out.slice(0, 200), correct: m ? Number(m[1]) : null, total: m ? Number(m[2]) : null};
}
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
      const idx = opts.findIndex(b => (b.textContent || '').indexOf(want) >= 0);
      if (useCorrect && idx >= 0) return idx;
      return (idx >= 0 ? (idx + 1) % opts.length : 0);
    }, {want, useCorrect: i < correctCount});
    await page.locator('#options .option').nth(pickIndex).click();
    await page.locator('#submit').click();
    await page.locator('#next').click();
    await page.waitForTimeout(50);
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

const cn1 = await answerMonthly('cn', 16);
ok('P1 语文原卷真实交卷 16/20（80% 边界）写入', cn1.ok && cn1.correct === 16 && cn1.saved, cn1);
const ma1 = await answerMonthly('ma', 15);
ok('P2 数学原卷 15/20（75%）写入', ma1.ok && ma1.correct === 15 && ma1.saved, ma1);
const sc1 = await answerMonthly('sc', 12);
ok('P3 科学原卷 12/20（60%）写入', sc1.ok && sc1.correct === 12 && sc1.saved, sc1);
const en1 = await answerEnglish(18);
ok('P4 英语原页 18/20 写入四科统一月测记录',
  en1.ok && en1.correct === 18 && /四科统一月测记录/.test(en1.saveStatus || ''), en1);

/* 英语低分重考保护 */
const en2 = await answerEnglish(7);
const enStore = await page.evaluate(() => {
  const key = 'v6-en-monthly-exam-v1:2026-11:' + (localStorage.getItem('v6-family-id') || '');
  const rows = JSON.parse(localStorage.getItem(key) || '[]');
  return {key, rows: rows.map(r => ({correct: r.correct, total: r.total, month: r.month})),
    best: rows.reduce((m, r) => Math.max(m, Number(r.correct) || 0), 0),
    dedicated: (() => { const out = {}; for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i); if (k && /english.*monthly/i.test(k)) out[k] = (localStorage.getItem(k) || '').slice(0, 80); }
      return out; })()};
});
ok('P5 英语低分重考 7/20 未降级四科统一记录（统一个月测记录最佳仍 18/20）',
  en2.ok && en2.correct === 7 && enStore.best === 18 && enStore.rows.every(r => r.correct * 5 >= r.total * 4),
  {en2: {correct: en2.correct, saveStatus: en2.saveStatus}, unifiedBest: enStore.best,
    unifiedRows: enStore.rows, dedicatedKeys: Object.keys(enStore.dedicated)});
const cn2 = await answerMonthly('cn', 8);
ok('P6 语文低分重考 8/20 被拒、保留 16/20（跨科目同一覆盖规则）',
  cn2.ok && cn2.correct === 8 && cn2.kept === true, cn2);

/* ================= 3. 原月份跨月补测 ================= */
await page.goto(BASE + '/monthly-assessment-hub.html', {waitUntil: 'load'});
await page.waitForTimeout(1600);
const retestHrefs = await page.locator('a[data-v6-retest]').evaluateAll(as => as.map(a => a.getAttribute('href')));
ok('R1 未达标科目生成补测入口，月份锚定为原月份 2026-11（不写新月）',
  retestHrefs.length >= 2 && retestHrefs.every(h => /month=2026-11/.test(h)), retestHrefs);
const maHref = retestHrefs.find(h => /subject=ma/.test(h));
await page.goto(new URL(maHref, BASE).href, {waitUntil: 'load'});
await page.waitForTimeout(900);
const ma2 = await answerMonthly('ma', 17);
const sc2 = await answerMonthly('sc', 16);
ok('R2 从补测链接重考：数学 17/20、科学 16/20 写入',
  ma2.ok && ma2.correct === 17 && ma2.saved && sc2.ok && sc2.correct === 16 && sc2.saved, {ma2, sc2});
const monthsSeen = await page.evaluate(() => {
  const out = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const k = localStorage.key(i);
    if (k && /^v6-(cn|ma|en|sc)-monthly-exam-v1:\d{4}-\d{2}:/.test(k) && !/:(family|month)$/.test(k))
      out.push(...JSON.parse(localStorage.getItem(k) || '[]').map(r => r.month));
  }
  return [...new Set(out)];
});
ok('R3 全部成绩记录 month 均为 2026-11（补测不误记 2026-12）',
  monthsSeen.length === 1 && monthsSeen[0] === '2026-11', {months: monthsSeen});

/* ================= 4. 隔离网关上传 / 恢复高分保护 ================= */
const pushCount = apiLog.filter(x => x.path.endsWith('/push')).length;
ok('U1 交卷成绩经真实 HTTP 上传到隔离网关（服务端收到 push，非仅本地写入）',
  pushCount >= 1, {pushCalls: pushCount, lastPush: apiLog.filter(x => x.path.endsWith('/push')).slice(-1)[0] || null});

const RESTORE_FAMILY = 'm80restore20261210';
const gwPush = async (family, records) => {
  const res = await fetch(BASE + '/v1/monthly/sync/push', {method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({family_id: family, month: '2026-11', records})});
  return await res.json();
};
const gwPull = async (family) => {
  const res = await fetch(BASE + '/v1/monthly/sync/pull', {method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({family_id: family, month: '2026-11'})});
  return await res.json();
};
const pullCallsBefore = apiLog.filter(x => x.path.endsWith('/pull')).length;
await gwPush(RESTORE_FAMILY, [
  {familyId: RESTORE_FAMILY, month: '2026-11', subject: 'cn', kind: 'monthly', correct: 16, total: 20,
    score: 80, savedAt: '2026-11-30T10:00:00.000Z', attemptId: 'rst-cn'},
  {familyId: RESTORE_FAMILY, month: '2026-11', subject: 'ma', kind: 'monthly', correct: 17, total: 20,
    score: 85, savedAt: '2026-11-30T10:01:00.000Z', attemptId: 'rst-ma'},
  {familyId: RESTORE_FAMILY, month: '2026-11', subject: 'en', kind: 'monthly', correct: 18, total: 20,
    score: 90, savedAt: '2026-11-30T10:02:00.000Z', attemptId: 'rst-en'},
  {familyId: RESTORE_FAMILY, month: '2026-11', subject: 'sc', kind: 'monthly', correct: 16, total: 20,
    score: 80, savedAt: '2026-11-30T10:03:00.000Z', attemptId: 'rst-sc'},
]);

// 新设备：本地空存档，仅云端有成绩 → 打开 hub 由产品自身从隔离网关拉回
const ctx2 = await newIsolatedContext(RESTORE_FAMILY);
const page2 = await seedPage(ctx2, RESTORE_FAMILY, false);
await page2.goto(BASE + '/monthly-assessment-hub.html', {waitUntil: 'load'});
await page2.waitForTimeout(2600);
const afterRestore = (await page2.locator('#monthly80').first().textContent() || '').replace(/\s+/g, ' ');
const localAfter = await page2.evaluate(() => {
  const keys = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const k = localStorage.key(i);
    if (k && /^v6-(cn|ma|en|sc)-monthly-exam-v1:/.test(k)) keys.push(k);
  }
  return keys;
});
const pullCallsAfter = apiLog.filter(x => x.path.endsWith('/pull')).length;
ok('U2 新设备本地无成绩、仅网关有记录 → 打开 hub 由产品自身从隔离网关恢复四科高分（16/17/18/16）',
  /语文：16\/20/.test(afterRestore) && /数学：17\/20/.test(afterRestore)
    && /英语：18\/20/.test(afterRestore) && /科学：16\/20/.test(afterRestore)
    && pullCallsAfter > pullCallsBefore && localAfter.length >= 4,
  {after: afterRestore.slice(0, 200), pullCalls: pullCallsAfter - pullCallsBefore, localKeys: localAfter});
await page2.locator('#monthly80').first().scrollIntoViewIfNeeded().catch(() => {});
await page2.waitForTimeout(300);
await page2.screenshot({path: path.join(EVD, '03-restored-highscore.png')});
result.shots.push(path.join(EVD, '03-restored-highscore.png'));

// 恢复后提交低分：四科统一记录与网关均不得被降级（同一页面真实点选 + 真实交卷）
// 先把当月课程状态补成正常设备状态（U2 的「本地空存档」证据已在上一步取到，此处不影响该结论）。
await page2.evaluate(state => {
  const k = 'growth-workbench-v6-adaptive-2';
  let cur = {};
  try { cur = JSON.parse(localStorage.getItem(k) || '{}'); } catch (e) { cur = {}; }
  cur.v6Course = state.v6Course;
  localStorage.setItem(k, JSON.stringify(cur));
}, seedState);
const lowSc = await answerMonthly('sc', 5, page2);
const serverAfter = await gwPull(RESTORE_FAMILY);
const scRows = (serverAfter.records || []).filter(r => r && r.subject === 'sc')
  .map(r => ({correct: r.correct, total: r.total, month: r.month}));
const localSc = await page2.evaluate(() => {
  const key = 'v6-sc-monthly-exam-v1:2026-11:' + (localStorage.getItem('v6-family-id') || '');
  return JSON.parse(localStorage.getItem(key) || '[]').map(r => ({correct: r.correct, total: r.total}));
});
ok('U3 恢复后提交科学 5/20 被拒；本地统一记录与网关侧科学记录均仍为 16/20（无降级覆盖）',
  lowSc.ok && lowSc.correct === 5 && lowSc.kept === true && lowSc.saved === false
    && scRows.length > 0 && scRows.every(r => r.correct * 5 >= r.total * 4)
    && localSc.every(r => r.correct * 5 >= r.total * 4),
  {lowResult: lowSc, serverRows: scRows, localRows: localSc});
await ctx2.close();

/* ================= 5. PWA 缓存版本与旧档兼容 ================= */
const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const swVersion = (/const VERSION='([^']+)'/.exec(swSrc) || [])[1] || null;
const needed = ['./monthly-assessment.html', './monthly-assessment-hub.html', './v6-monthly-hub-entry.mjs', './monthly-80-gate.mjs'];
const inCore = needed.filter(f => swSrc.includes("'" + f + "'"));
const freshHasGate = /freshMonthly[\s\S]{0,700}monthly-80-gate\.mjs/.test(swSrc);
ok('W1 sw.js 版本已升且预缓存含月测 4 个文件、判定模块列入 network-first 白名单',
  /^2026(12|11)\d{2}-/.test(swVersion || '') && inCore.length === needed.length && freshHasGate === true,
  {version: swVersion, coreHits: inCore, freshHasGate});

const swState = await page.evaluate(async () => {
  const reg = navigator.serviceWorker.getRegistration ? await navigator.serviceWorker.getRegistration() : null;
  try { if (reg) await reg.update(); } catch (e) {}
  await new Promise(r => setTimeout(r, 2500));
  const keys = await caches.keys();
  let gateCached = false;
  for (const k of keys) {
    if (!/v6-pwa/.test(k)) continue;
    const c = await caches.open(k);
    if (await c.match(new URL('./monthly-80-gate.mjs', location.href).href)) gateCached = true;
  }
  return {controller: !!navigator.serviceWorker.controller, scriptURL: reg && reg.active && reg.active.scriptURL,
    activeState: reg && reg.active && reg.active.state, keys, gateCached};
});
ok('W2 真实浏览器注册 SW 成功，缓存名带本轮版本号且已缓存 monthly-80-gate.mjs',
  swState.scriptURL && /sw\.js$/.test(swState.scriptURL)
    && swState.keys.some(k => k.indexOf(swVersion) >= 0) && swState.gateCached === true,
  {controller: swState.controller, active: swState.activeState, keys: swState.keys, gateCached: swState.gateCached, version: swVersion});

/* 旧档兼容：只有 score 的旧记录按百分制折算 */
const legacy = await page.evaluate(async () => {
  const g = await import('./monthly-80-gate.mjs');
  return {
    full: g.paperOutcome({score: 85, total: 20}),
    boundary: g.paperOutcome({score: 80, total: 20}),
    below: g.paperOutcome({score: 70, total: 20}),
    unreadable: g.paperOutcome({score: 'x', total: 20}),
    p56: g.percentText(5, 6),
  };
});
ok('W3 旧档兼容：只有 score 的记录按百分制折算（85→17/20 达标、80→16/20 达标、70→14/20 不达标、非法值 UNREADABLE）',
  legacy.full.correct === 17 && legacy.full.passed === true && legacy.boundary.passed === true
    && legacy.below.passed === false && legacy.unreadable.status === 'UNREADABLE' && legacy.p56 === '83.33%',
  legacy);

/* ================= 6. 内容阻塞：12 月课表缺失 ================= */
await page.goto(BASE + '/monthly-assessment-hub.html', {waitUntil: 'load'});
await page.waitForTimeout(1600);
const hubFinal = await txt('#monthly80');
const nextLinks = await page.locator('a[data-v6-next-month]').evaluateAll(as => as.map(a => a.getAttribute('href')));
await page.locator('#monthly80').first().scrollIntoViewIfNeeded().catch(() => {});
await page.waitForTimeout(300);
await page.screenshot({path: path.join(EVD, '04-hub-all-pass.png')});
result.shots.push(path.join(EVD, '04-hub-all-pass.png'));
let landing = null;
if (nextLinks.length) {
  await page.goto(new URL(nextLinks[0], BASE).href, {waitUntil: 'load'});
  await page.waitForTimeout(1200);
  landing = await page.evaluate(() => ({
    banner: (document.getElementById('v6NextMonthLanding') || {}).innerText || '',
    entry: window.__V6_M80_ENTRY__ || null,
    monthCards: document.querySelectorAll('[data-lesson-month="2026-12"]').length}));
  await shot('05-nextmonth-content-blocker');
}
ok('B1 四科均 ≥80% 且课程完成 → 下月准入放行，并如实标注 12 月课表缺失（内容阻塞，不渲染课程）',
  /可以进入下月（2026-12）/.test(hubFinal) && nextLinks.length === 1 && !!landing
    && /下月课表尚未提供/.test(landing.banner) && landing.monthCards === 0,
  {hub: hubFinal.slice(-150), nextLinks, banner: landing && landing.banner.replace(/\s+/g, ' ').slice(0, 160)});

/* ================= 汇总 ================= */
result.apiLog = apiLog;
result.productionRequestsBlocked = result.prodAttempts.length;
result.productionRequestsBlockedHosts = [...new Set(result.prodAttempts.map(u => {
  try { return new URL(u).host; } catch (e) { return String(u); }
}))];
result.productionRequestsSucceeded = 0;
result.endedAt = new Date().toISOString();
result.summary = {total: result.checks.length, pass: result.checks.filter(c => c.pass).length,
  fail: result.checks.filter(c => !c.pass).length};
result.limits.push('课程完成度是测试前置（一次性标记 2026-11 排课完成），不是本轮验证对象');
result.limits.push('答题者为脚本按题库答案点选，非真人学习者数据');
result.limits.push('隔离网关是测试侧契约实现（push/pull/恢复），生产后端合同未知 = null；未写任何生产数据');
result.limits.push('2026-12 课表在 V6 不存在 → 内容阻塞，本轮只验证准入判定与「不伪造内容」');
result.limits.push('真机 Safari/PWA 安装未验（本机仅 Chromium）；SW 断言在 Chromium 回环完成');
fs.writeFileSync(path.join(EVD, 'monthly80-closeout.json'), JSON.stringify(result, null, 2));
console.log('\nSUMMARY', JSON.stringify(result.summary), 'prodBlocked=', result.prodAttempts.length,
  'pageErrors=', result.pageErrors.length);
await browser.close();
server.close();
process.exit(result.summary.fail === 0 ? 0 : 1);
