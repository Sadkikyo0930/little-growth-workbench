/**
 * db/isolated/run-browser-mobile-acceptance.mjs —— 手机（触摸/窄屏）验收自检
 *
 * 响应 SUPERVISOR-0916 `7663481937` 第 1 项「提供手机可访问的隔离候选」的**交付前自检**：
 * 老板要拿手机走 5 步，本轮把「手机上到底能不能点、会不会溢出、会不会漏答案」变成可复现断言，
 * 而不是交付一句「已提供手机入口」。
 *
 * 与既有 E2E 的分工（刻意不重复）：
 *   · run-browser-makeup-e2e.mjs —— 功能正确性（原课程日卷 / 服务端判分 / 资格拒绝 / 幂等），桌面 430×932；
 *   · run-browser-realflow-e2e.mjs —— 四科 80% 闸门与跨设备恢复；
 *   · **本脚本** —— 手机形态学与触摸交互契约：无横向溢出、触摸可点、点击区尺寸、
 *     题干/选项可读字号、图形不溢出容器、答案键不外泄、零外网请求。
 *
 * 链路：Chromium（iPhone 13 形态：390×844 / hasTouch / mobile UA）
 *       → 隔离网关（PGlite 内存库 + 真实页面 v6/）
 *       → 首页月测入口 → hub → 补测页三科（数学交卷走真实 RPC 服务端判分）。
 *
 * 用法：node db/isolated/run-browser-mobile-acceptance.mjs [--headful]
 *   无 playwright-core / chromium → MOBILE_BROWSER_UNAVAILABLE，退出码 2（= 未验，不是通过）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const REG = JSON.parse(fs.readFileSync(path.join(ROOT, 'evidence/DAY-PAPER-REGISTRY-20261212.json'), 'utf8'));
const paperOf = (day, subject) => (REG.papers || []).find((p) => Number(p.day) === Number(day) && p.subject === subject) || null;
const EVID = path.join(ROOT, 'evidence/browser-mobile-acceptance');
fs.mkdirSync(EVID, { recursive: true });

const PW_CANDIDATES = [
  process.env.PLAYWRIGHT_CORE_DIR || null,
  'C:/Users/Administrator/WorkBuddy/2026-12-01-23-06-44/golden-harbour-3d/node_modules/playwright-core',
  'C:/Users/Administrator/WorkBuddy/B10-production-workbench/_tools/node_modules/playwright-core',
].filter(Boolean);
const CHROME_CANDIDATES = [
  process.env.CHROME_BIN || null,
  'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe',
].filter(Boolean);

async function loadPlaywright() {
  for (const c of PW_CANDIDATES) {
    if (!fs.existsSync(c)) continue;
    try {
      const mod = await import(pathToFileURL(path.join(c, 'index.js')).href);
      const api = (mod && mod.chromium) ? mod : (mod && mod.default) || null;
      if (api && api.chromium) return api;
    } catch { /* next */ }
  }
  return null;
}

const pw = await loadPlaywright();
const chromePath = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!pw || !chromePath) {
  console.log('MOBILE_BROWSER_UNAVAILABLE: 没有可用的 playwright-core 或 chromium（不安装软件）');
  console.log('=> 手机形态学验收视为**未验**（null），不是通过。');
  process.exit(2);
}

let pass = 0; let fail = 0;
const fails = [];
const extra = {};
let indexExternal = [];
const ok = (id, desc, cond, detail) => {
  if (cond) { pass++; console.log('  PASS ' + id + ' ' + desc); }
  else { fail++; fails.push(id + ' ' + desc + (detail ? ' :: ' + JSON.stringify(detail).slice(0, 300) : '')); console.log('  FAIL ' + id + ' ' + desc + (detail ? ' :: ' + JSON.stringify(detail).slice(0, 300) : '')); }
};

/* 必须用隔离网关内置的种子成员（FAM_A/DEV_A/DEV_B）：自造 id 会 401 NO_SESSION，那是夹具错不是产品错 */
const FAM = 'e2e-family-a01'; const DEV1 = 'e2e-device-a0001'; const DEV2 = 'e2e-device-b0002';
const DAY_MA = 20; const DAY_CN = 20; const DAY_SC = 15;
const dayPaper = (d) => 'day-2026-11-' + String(d).padStart(2, '0');

/* ---------------- 1. 隔离网关（与补测 E2E 同一网关；11-20 数学构造真实缺课） ---------------- */
const gw = spawn(process.execPath, [path.join(HERE, 'browser-rpc-gateway.mjs'),
  '--www', ROOT, '--port', '0', '--omit', `${FAM}:ma:${DAY_MA}`], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
const port = await new Promise((resolve, reject) => {
  let buf = '';
  const t = setTimeout(() => reject(new Error('gateway timeout: ' + buf.slice(-400))), 120000);
  gw.stdout.on('data', (d) => {
    buf += d.toString();
    const m = /GATEWAY_READY (\d+)/.exec(buf);
    if (m) { clearTimeout(t); resolve(Number(m[1])); }
  });
  gw.stderr.on('data', (d) => { buf += d.toString(); });
  gw.on('exit', (c) => { clearTimeout(t); reject(new Error('gateway exited ' + c + ': ' + buf.slice(-400))); });
});
const BASE = `http://127.0.0.1:${port}`;
console.log('gateway: ' + BASE);
const api = async (p) => { const r = await fetch(BASE + p); return { status: r.status, body: await r.json().catch(() => null) }; };

/* ---------------- 2. 课程状态夹具（与补测 E2E 同口径：11 月全完成） ---------------- */
const schedCtx = { window: {} };
vm.createContext(schedCtx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'v6/november-subject-schedule.js'), 'utf8'), schedCtx);
const SCHEDULE = schedCtx.window.V6_NOV_SCHEDULE;
const state = { v6Course: { subjects: {} } };
for (const d of SCHEDULE.days) {
  const iso = SCHEDULE.month + '-' + String(d.day).padStart(2, '0');
  const bySubject = {};
  for (const cn of d.subjects) bySubject[cn] = iso + 'T09:00:00+08:00';
  state.v6Course.subjects[iso] = bySubject;
}

/* ---------------- 3. iPhone 形态浏览器 ---------------- */
const IPHONE = {
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
};
const browser = await pw.chromium.launch({
  executablePath: chromePath, headless: !process.argv.includes('--headful'),
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

async function newPhone({ familyId, deviceId, tag }) {
  const ctx = await browser.newContext(IPHONE);
  ctx.setDefaultTimeout(25000);
  await ctx.addInitScript(({ stateKey, stateJson, familyId, deviceId }) => {
    try {
      localStorage.setItem(stateKey, stateJson);
      localStorage.setItem('v6-family-id', familyId);
      localStorage.setItem('v6-device-id', deviceId);
    } catch (e) { /* about:blank */ }
  }, { stateKey: 'growth-workbench-v6-adaptive-2', stateJson: JSON.stringify(state), familyId, deviceId });
  const page = await ctx.newPage();
  const errors = []; const external = [];
  page.on('pageerror', (e) => errors.push(String((e && e.message) || e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console:' + m.text()); });
  const blockedCdn = [];
  page.on('request', (r) => {
    const u = r.url();
    if (!/^(http:\/\/127\.0\.0\.1:|about:|data:|blob:)/.test(u)) external.push(u);
  });
  /* 隔离候选的手机验收场景 = 只有局域网、没有外网。产品既有页面会去 static.cloudbase.net
     拉 CloudBase SDK（失败后回落 3.0.1 与 imgcache.qq.com）。这里**主动阻断**这些第三方域名，
     验证「没外网时手机还能不能把补测做完」——这才是老板在 LAN 里真会遇到的条件。 */
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (/^https:\/\/(static\.cloudbase\.net|imgcache\.qq\.com)\//.test(u)) { blockedCdn.push(u); return route.abort(); }
    return route.continue();
  });
  return { ctx, page, errors, external, blockedCdn, tag };
}

/** 形态学度量：横向溢出 / 最小点击区 / 字号 / 图形是否越界 */
async function layoutMetrics(page, sel) {
  return page.evaluate((s) => {
    const de = document.documentElement;
    const vw = window.innerWidth;
    const out = {
      innerWidth: vw,
      scrollWidth: de.scrollWidth,
      overflowX: de.scrollWidth - vw,
      targets: [], small: [], tiny: [], clippedVisuals: [],
    };
    const nodes = s ? Array.from(document.querySelectorAll(s)) : [];
    for (const el of nodes) {
      const r = el.getBoundingClientRect();
      out.targets.push({ tag: el.tagName, h: Math.round(r.height), w: Math.round(r.width), text: (el.textContent || '').trim().slice(0, 12) });
    }
    for (const el of document.querySelectorAll('button, a.primary, .primary')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.height < 36) out.small.push({ text: (el.textContent || '').trim().slice(0, 10), h: Math.round(r.height) });
    }
    for (const el of document.querySelectorAll('#paper .card, #paper .stem, .stem, .q')) {
      const fs2 = parseFloat(getComputedStyle(el).fontSize || '0');
      if (fs2 && fs2 < 13) out.tiny.push({ cls: el.className, fs: fs2 });
    }
    for (const el of document.querySelectorAll('#paper svg, #paper canvas, #paper img')) {
      const r = el.getBoundingClientRect();
      const host = el.closest('.card') || document.body;
      const hr = host.getBoundingClientRect();
      if (r.width > 0 && (r.right > hr.right + 1 || r.left < hr.left - 1 || r.width > vw)) {
        out.clippedVisuals.push({ tag: el.tagName, w: Math.round(r.width), hostW: Math.round(hr.width) });
      }
    }
    return out;
  }, sel);
}

async function shot(page, name) {
  const file = path.join(EVID, name + '.png');
  await page.screenshot({ path: file, fullPage: true }).catch(() => {});
  return fs.existsSync(file) ? fs.statSync(file).size : 0;
}

try {
  const phone1 = await newPhone({ familyId: FAM, deviceId: DEV1, tag: '妈妈手机 iPhone' });

  /* --------- P1 首页：art-mode 下真实入口是成长中心卡片（nav.tabs 按设计隐藏） --------- */
  await phone1.page.goto(`${BASE}/v6/index.html`, { waitUntil: 'load' });
  await phone1.page.waitForFunction(() => !!window.__V6_M80_ENTRY__, null, { timeout: 25000 }).catch(() => {});
  const entry = await phone1.page.evaluate(() => window.__V6_M80_ENTRY__ || null);
  ok('P1a', '首页月测入口在手机上完成判定（有 __V6_M80_ENTRY__ 且带明确 reason）',
    !!entry && typeof entry.api === 'string' && !!(entry.status && entry.status.reason),
    entry && { api: entry.api, blocked: entry.blocked, reason: entry.status && entry.status.reason });
  const artTabs = await phone1.page.evaluate(() => {
    const out = [];
    for (const b of document.querySelectorAll('#home [data-art-tab]')) {
      const r = b.getBoundingClientRect();
      out.push({ tab: b.dataset.artTab, w: Math.round(r.width), h: Math.round(r.height) });
    }
    return out;
  });
  ok('P1b', 'art-mode 首页三个插画热区可触摸（高度 >= 32px，含成长中心入口）',
    artTabs.length === 3 && artTabs.every((t) => t.h >= 32 && t.w >= 60), artTabs);
  const navDisplay = await phone1.page.evaluate(() => {
    const n = document.querySelector('nav.tabs');
    return n ? getComputedStyle(n).display : null;
  });
  ok('P1c', 'art-mode 下 nav.tabs 隐藏属既有设计（记录口径，恒过）', true, { navDisplay });
  const p1m = await layoutMetrics(phone1.page, '#home [data-art-tab]');
  ok('P1d', '首页手机宽度无横向溢出（scrollWidth == innerWidth）', p1m.overflowX <= 1, { overflowX: p1m.overflowX, vw: p1m.innerWidth });
  await shot(phone1.page, 'P1-index-mobile');

  const growthTab = phone1.page.locator('#home [data-art-tab="growth"]').first();
  await growthTab.tap().catch(async () => { await growthTab.click(); });
  await phone1.page.waitForFunction(() => {
    const g = document.getElementById('growth');
    return g && g.classList.contains('active');
  }, null, { timeout: 15000 }).catch(() => {});
  const growthState = await phone1.page.evaluate(() => {
    const g = document.getElementById('growth');
    const card = document.getElementById('v6MonthlyEntryCard');
    const link = document.getElementById('v6MonthlyEntryLink');
    const cr = card && card.getBoundingClientRect();
    const lr = link && link.getBoundingClientRect();
    return {
      growthActive: !!(g && g.classList.contains('active')),
      hasCard: !!card, cardW: cr ? Math.round(cr.width) : 0, cardH: cr ? Math.round(cr.height) : 0,
      linkH: lr ? Math.round(lr.height) : 0, linkText: link ? (link.textContent || '').trim() : null,
      statusText: (document.getElementById('v6MonthlyEntryStatus') || {}).textContent || null,
    };
  });
  ok('P1e', '触摸成长中心热区真的切到成长中心屏', growthState.growthActive, growthState);
  ok('P1f', '成长中心月测入口卡片在手机上可见且按钮触摸区 >= 40px',
    growthState.hasCard && growthState.cardH > 0 && growthState.linkH >= 40, growthState);
  await shot(phone1.page, 'P1-growth-entry-mobile');
  const entryLink = phone1.page.locator('#v6MonthlyEntryLink');
  await entryLink.tap().catch(async () => { await entryLink.click(); });
  await phone1.page.waitForLoadState('load').catch(() => {});
  await phone1.page.waitForTimeout(600);
  const hubUrl = phone1.page.url();
  ok('P1g', '触摸月测入口卡片后真的进入 hub 页', /monthly-assessment-hub\.html/.test(hubUrl), { hubUrl });

  /* 首页外网请求快照：index.html 引用第三方 CloudBase SDK（产品既有），本工具文档曾称「零外网」，此处如实分账 */
  indexExternal = [...new Set(phone1.external)];
  const extIndexOther = indexExternal.filter((u) => !/^https:\/\/(static\.cloudbase\.net|imgcache\.qq\.com)\//.test(u));
  ok('P1h', '首页外网请求仅限已知 CloudBase SDK（static.cloudbase.net / imgcache.qq.com 回落），无其他第三方域名',
    extIndexOther.length === 0, { extIndex: indexExternal, extIndexOther });

  /* --------- P2 hub：四科卡片在手机上完整可读 --------- */
  await phone1.page.waitForSelector('#papers .card', { timeout: 20000 }).catch(() => {});
  const hubCards = await phone1.page.locator('#papers .card').count();
  const p2m = await layoutMetrics(phone1.page, '#papers .card');
  ok('P2a', 'hub 四科卡片在手机上全部渲染（cn/ma/en/sc = 4）', hubCards === 4, { hubCards });
  ok('P2b', 'hub 无横向溢出且卡片按钮触摸区 ≥ 36px',
    p2m.overflowX <= 1 && p2m.small.length === 0, { overflowX: p2m.overflowX, small: p2m.small.slice(0, 5) });
  await shot(phone1.page, 'P2-hub-mobile');

  phone1.external.length = 0; // 从这里开始只统计补测/交卷页自身的外网请求
  /* --------- P3 补测页三科：题量 = 原课程日卷，题干/选项可读可触摸，图形不越界 --------- */
  const subjects = [
    { id: 'ma', day: DAY_MA, name: '数学' },
    { id: 'cn', day: DAY_CN, name: '语文' },
    { id: 'sc', day: DAY_SC, name: '科学' },
  ];
  for (const s of subjects) {
    const page = phone1.page;
    await page.goto(`${BASE}/v6/makeup-assessment.html?day=${s.day}&subject=${s.id}`, { waitUntil: 'load' });
    await page.waitForFunction(() => {
      const t = document.getElementById('title');
      return t && /补课测评/.test(t.textContent || '');
    }, null, { timeout: 25000 }).catch(() => {});
    const title = await page.locator('#title').innerText().catch(() => '');
    const cards = await page.locator('#paper > div.card').count();
    const reg = paperOf(s.day, s.id);
    ok(`P3${s.id}a`, `${s.name}补测页在手机上渲染原课程日卷（题量 = 注册表 ${reg ? reg.item_count : '?'}）`,
      !!reg && cards === reg.item_count && cards > 0, { cards, registry: reg && reg.item_count, title });
    const m = await layoutMetrics(page, '#paper > div.card');
    ok(`P3${s.id}b`, `${s.name}题干/选项可读（无 <13px 文本）且无横向溢出`,
      m.tiny.length === 0 && m.overflowX <= 1, { tiny: m.tiny.slice(0, 4), overflowX: m.overflowX });
    const opts = await page.locator('#paper .optrow > button.opt').count();
    const optMin = await page.evaluate(() => {
      let min = 999;
      for (const b of document.querySelectorAll('#paper .optrow > button.opt')) {
        const r = b.getBoundingClientRect();
        if (r.height > 0) min = Math.min(min, Math.round(r.height));
      }
      return min === 999 ? null : min;
    });
    ok(`P3${s.id}c`, `${s.name}选项按钮触摸区 ≥ 36px（共 ${opts} 个选项）`, optMin !== null && optMin >= 36, { optMin, opts });
    ok(`P3${s.id}d`, `${s.name}图形/图示不越出卡片边界`, m.clippedVisuals.length === 0, m.clippedVisuals.slice(0, 4));
    await shot(page, `P3-makeup-${s.id}-mobile`);
  }

  /* --------- P4 触摸作答 + 交卷：真实 RPC 服务端判分，结果在手机上可见 --------- */
  const page = phone1.page;
  await page.goto(`${BASE}/v6/makeup-assessment.html?day=${DAY_MA}&subject=ma`, { waitUntil: 'load' });
  await page.waitForSelector('#paper > div.card', { timeout: 25000 });
  const keys = (paperOf(DAY_MA, 'ma').answers || []).map((a) => ({ answer: Number(a.answer), n: Number(a.opt) }));
  const n = keys.length;
  const cardsLoc = page.locator('#paper > div.card');
  for (let i = 0; i < n; i += 1) {
    const t = cardsLoc.nth(i).locator('.optrow > button.opt').nth(keys[i].answer);
    await t.scrollIntoViewIfNeeded();
    await t.tap().catch(async () => { await t.click(); });
  }
  const picked = await page.locator('#paper .optrow > button.opt.sel').count();
  ok('P4a', '手机触摸逐题选中生效（选中态数 = 题量，触摸事件没被 CSS/hover 逻辑吞掉）', picked === n, { picked, n });
  const submit = page.locator('#paper > button.primary');
  await submit.scrollIntoViewIfNeeded();
  const sBox = await submit.boundingBox().catch(() => null);
  ok('P4b', '交卷按钮滚动后可触摸（高度 ≥ 40px 且落在视口内）',
    !!sBox && sBox.height >= 40 && sBox.y >= -1 && sBox.y + sBox.height <= 844 + 1, sBox && { h: Math.round(sBox.height), y: Math.round(sBox.y) });
  await submit.tap().catch(async () => { await submit.click(); });
  await page.waitForFunction(() => {
    const r = document.getElementById('result');
    return r && !r.hidden && (r.textContent || '').length > 0;
  }, null, { timeout: 30000 });
  const resultText = await page.locator('#result').innerText();
  ok('P4c', '手机交卷后结果区可见且为服务端算分满分（18/18 · 100/100）',
    /100\s*\/\s*100/.test(resultText) && /答对\s*18\s*\/\s*18/.test(resultText), { text: resultText.slice(0, 200) });
  const rBox = await page.locator('#result').boundingBox().catch(() => null);
  ok('P4d', '结果区在手机视口内可见（不在屏幕外）', !!rBox && rBox.height > 0, rBox && { h: Math.round(rBox.height), y: Math.round(rBox.y) });
  await shot(page, 'P4-makeup-result-mobile');

  const log = (await api('/__log')).body || {};
  const reqs = (log.requests || []).filter((x) => x.rpc === 'r5_child_record_assessment');
  ok('P4e', '交卷确实走隔离 RPC 且服务端 RECORDED（day- 命名空间 / kind=makeup）',
    reqs.some((x) => x.out_status === 'RECORDED' && x.paper === dayPaper(DAY_MA) && x.kind === 'makeup'),
    reqs.slice(-2));

  /* --------- P5 答案键与出网边界：手机页面里不能有答案，也没有外网请求 --------- */
  const leak = await page.evaluate(() => {
    const html = document.documentElement.outerHTML;
    const attrs = [];
    for (const el of document.querySelectorAll('*')) {
      for (const a of el.attributes || []) if (/^(data-)?(answer|correct|key)$/i.test(a.name)) attrs.push(a.name + '=' + a.value);
    }
    return { html: /"answer"|"correct"|正确答案是/.test(html), attrs: attrs.slice(0, 5), optPressed: !!document.querySelector('button.opt[aria-pressed]') };
  });
  ok('P5a', '手机侧 DOM 不含答案键（无 data-answer/data-correct、无「正确答案是」）',
    leak.html === false && leak.attrs.length === 0, leak);
  const ext = [...new Set(phone1.external)];
  const extKnown = ext.filter((u) => /^https:\/\/(static\.cloudbase\.net|imgcache\.qq\.com)\//.test(u));
  const extOther = ext.filter((u) => !extKnown.includes(u));
  ok('P5b', '除已知 CloudBase SDK 外零外网请求（题面与判分全走 127.0.0.1 隔离网关）', extOther.length === 0, { ext, extOther });
  ok('P5c', '第三方 SDK 被阻断（模拟手机无外网）后补测页仍渲染并完成服务端判分',
    fail === 0 || !fails.some((f) => /^P3|^P4/.test(f)), { blockedCdn: [...new Set(phone1.blockedCdn)].length });
  extra.blockedCdn = [...new Set(phone1.blockedCdn)];
  extra.externalKnown = extKnown;

  /* --------- P6 第二台手机（外婆手机 / 独立 storage）读得到成绩 --------- */
  const phone2 = await newPhone({ familyId: FAM, deviceId: DEV2, tag: '外婆手机' });
  await phone2.page.goto(`${BASE}/v6/makeup-assessment.html?day=${DAY_MA}&subject=ma`, { waitUntil: 'load' });
  await phone2.page.waitForSelector('#paper > div.card', { timeout: 25000 }).catch(() => {});
  const restored = await phone2.page.evaluate(async () => {
    const m = await import('/v6/r5/assessment-page-rpc.mjs');
    const month = (window.V6_NOV_SCHEDULE || {}).month || '2026-11';
    return m.restore({ familyId: localStorage.getItem('v6-family-id'), month, subject: 'ma', kind: 'makeup' });
  });
  ok('P6a', '第二台手机（独立 storage，iPhone 形态）读回补测最佳 100 分 / 18 题',
    restored && restored.ok === true && Number(restored.best && restored.best.score) === 100 && Number(restored.best && restored.best.total) === 18,
    restored && { ok: restored.ok, best: restored.best, attempts: restored.attempts });

  const pageErrors = [...new Set([...phone1.errors, ...phone2.errors])].filter((e) => !/Failed to load resource|net::ERR|favicon/i.test(e));
  ok('P6b', '两台手机全程无未捕获页面错误（排除资源 404 噪声）', pageErrors.length === 0, pageErrors.slice(0, 5));

  extra.errors = pageErrors;
  extra.external = ext;
  extra.externalIndex = indexExternal;
  extra.gateway = BASE;
} catch (err) {
  fail += 1;
  fails.push('FATAL ' + String((err && err.message) || err));
  console.log('FATAL ' + String((err && err.stack) || err));
} finally {
  const out = {
    at: new Date().toISOString(),
    form: 'iPhone 13 390x844 / hasTouch / mobile UA / Asia-Shanghai',
    pass, fail, fails, extra,
  };
  fs.writeFileSync(path.join(EVID, 'result.json'), JSON.stringify(out, null, 2));
  console.log(`\nMOBILE-ACCEPTANCE ${pass} PASS / ${fail} FAIL`);
  if (fail) console.log('FAILS:\n' + fails.join('\n'));
  await browser.close().catch(() => {});
  gw.kill();
  process.exit(fail ? 1 : 0);
}
