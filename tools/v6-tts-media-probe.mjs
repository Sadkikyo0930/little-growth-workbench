/**
 * tools/v6-tts-media-probe.mjs —— 真实 Chromium 核对「题目与选项逐项朗读」+「数学媒体/科学图示实际渲染」
 *
 * 响应 SUPERVISOR-0916 `7663481937` 第 2、3 项：
 *   「核实三科题目及选项逐项朗读、数学媒体与科学图示实际渲染」
 *
 * 口径（避免「模块在就算通过」的假绿）：
 *   1. 朗读：把 `window.V6Voice.tts` 换成**记录桩**（这是朗读模块真正调用的接缝），
 *      逐个点真实按钮，断言「每题恰好 1 个题干按钮、每选项恰好 1 个选项按钮」，
 *      且每次点击真的产生 1 次 tts 调用、文本非空、同题内/整卷内文本两两不同
 *      （两两不同才排除「所有按钮念同一句占位话」）；同时断言按钮没有被标成
 *      `data-voice-unavailable`（那不是「验过」，是失败态）。
 *   2. 媒体：按 kind 各挑一个真实排课日，断言该类图形真的画出来（.vis 内非空），
 *      calc→十格 / cube→叠块柱 / cube3d→立体 SVG / group→分组 / sudoku→4×4 盘面(缺格 ?)；
 *      没有 visual 的题（pattern/story/shape/money/clock/logic）不得凭空出现图形占位。
 *   3. 科学：注册表 sc 全为 visual=null，**如实断言 0 个图形节点**，不假装有图。
 *
 * 已知限制（不隐瞒）：headless 无法证明「扬声器真的响了」，本探针证明的是
 * 「按钮 → 文本归一化 → tts 调用」这一段；出声需老板真机/真扬声器验收。
 *
 * 用法：node tools/v6-tts-media-probe.mjs [--headful]
 *   无浏览器 → 打印 BROWSER_UNAVAILABLE 退出码 2（= 未验，不是通过）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const EVID = path.join(ROOT, 'evidence/tts-media');
fs.mkdirSync(EVID, { recursive: true });

const REG = JSON.parse(fs.readFileSync(path.join(ROOT, 'evidence/DAY-PAPER-REGISTRY-20261212.json'), 'utf8'));
const paperOf = (day, subject) => (REG.papers || []).find((p) => Number(p.day) === Number(day) && p.subject === subject) || null;
const kindDay = (subject, kind, allowedDays) => {
  const p = (REG.papers || []).find((x) => x.subject === subject
    && (!allowedDays || allowedDays.includes(Number(x.day)))
    && Number((x.kind_histogram || {})[kind] || 0) > 0);
  return p ? { day: Number(p.day), n: Number(p.kind_histogram[kind]) } : null;
};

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
  console.log('BROWSER_UNAVAILABLE: 没有可用的 playwright-core 或 chromium（未安装，且不安装软件）');
  console.log('=> 本项视为**未验**（null），不是通过。');
  process.exit(2);
}

let pass = 0, fail = 0;
const fails = [];
const rows = [];
const ok = (id, desc, cond, extra) => {
  if (cond) { pass++; console.log('  PASS ' + id + ' ' + desc); }
  else { fail++; fails.push(id + ' ' + desc + (extra ? ' :: ' + JSON.stringify(extra) : '')); console.log('  FAIL ' + id + ' ' + desc + (extra ? ' :: ' + JSON.stringify(extra) : '')); }
  rows.push({ id, desc, ok: !!cond, extra: extra === undefined ? null : extra });
};

const FAM = 'e2e-family-a01', DEV = 'e2e-device-a0001';

/* 1. 隔离网关（补测页在 __V6_ASSESSMENT_RPC__ 下从服务端取原课程日卷） */
const gw = spawn(process.execPath, [path.join(ROOT, 'db/isolated/browser-rpc-gateway.mjs'),
  '--www', ROOT, '--port', '0'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
const port = await new Promise((resolve, reject) => {
  let buf = '';
  const t = setTimeout(() => reject(new Error('gateway timeout: ' + buf.slice(-400))), 90000);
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

/* 2. 页面夹具：身份 + 课程状态 */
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

const browser = await pw.chromium.launch({ executablePath: chromePath, headless: !process.argv.includes('--headful'), args: ['--no-sandbox', '--disable-dev-shm-usage'] });

async function newDevice() {
  const ctx = await browser.newContext({ viewport: { width: 430, height: 932 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
  ctx.setDefaultTimeout(25000);
  await ctx.addInitScript(({ stateKey, stateJson, familyId, deviceId }) => {
    try {
      localStorage.setItem(stateKey, stateJson);
      localStorage.setItem('v6-family-id', familyId);
      localStorage.setItem('v6-device-id', deviceId);
    } catch (e) { /* about:blank */ }
  }, { stateKey: 'growth-workbench-v6-adaptive-2', stateJson: JSON.stringify(state), familyId: FAM, deviceId: DEV });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
  return { ctx, page, errors };
}

/**
 * 装朗读记录桩：替换 window.V6Voice.tts（朗读模块唯一出口）。
 * 页面每次跳转都会重置 window，所以每次 openMakeup 之后都要重装。
 */
async function installTtsRecorder(page) {
  return page.evaluate(() => {
    window.__SPOKEN__ = [];
    const V = window.V6Voice;
    if (!V || typeof V.tts !== 'function') return { ok: false, reason: 'NO_V6VOICE_TTS' };
    V.tts = function (text, lang, opts) {
      window.__SPOKEN__.push({ text: String(text == null ? '' : text), lang: lang || null, rate: (opts && opts.rate) || null });
      return Promise.resolve(true);
    };
    return { ok: true, audio: !!window.V6MonthlyAudio };
  });
}

async function openMakeup(page, day, subject) {
  await page.goto(`${BASE}/v6/makeup-assessment.html?day=${day}&subject=${subject}`, { waitUntil: 'load' });
  await page.waitForSelector('#paper > div.card', { timeout: 25000 });
  const title = await page.locator('#title').innerText().catch(() => '');
  const cards = await page.locator('#paper > div.card').count();
  const rec = await installTtsRecorder(page);
  return { title, cards, rec };
}

/** 点第 i 个按钮，返回它这次产生的 tts 文本数组（应为 1 条） */
async function clickOne(page, selector, i) {
  const before = await page.evaluate(() => window.__SPOKEN__.length);
  await page.locator(selector).nth(i).click();
  await page.waitForFunction((b) => window.__SPOKEN__.length > b, before, { timeout: 5000 }).catch(() => {});
  return page.evaluate((b) => window.__SPOKEN__.slice(b).map((x) => x.text), before);
}

async function clickAll(page, selector) {
  const n = await page.locator(selector).count();
  const texts = [];
  for (let i = 0; i < n; i += 1) texts.push(await clickOne(page, selector, i));
  return { n, texts };
}

const summary = {};
const errs = [];

try {
  const dev = await newDevice();
  const page = dev.page;

  /* ================= A. 数学 11-20：题干 + 选项逐项朗读 ================= */
  const ma = await openMakeup(page, 20, 'ma');
  const maReg = paperOf(20, 'ma');
  errs.push(...dev.errors);
  ok('T1a', '数学补测页 18 题（与注册表该日题量一致）', ma.cards === 18 && maReg.item_count === 18, { cards: ma.cards, reg: maReg && maReg.item_count });
  ok('T1a2', '朗读模块可用（V6Voice.tts 存在，页面未降级为无声）', ma.rec.ok === true, ma.rec);

  const stem = await clickAll(page, '#paper .spk-stem');
  ok('T1b', '数学：每题恰好 1 个题干朗读按钮', stem.n === ma.cards, { buttons: stem.n, cards: ma.cards });
  ok('T1c', '数学：每个题干按钮点一次就产生 1 次朗读调用、文本非空',
    stem.texts.every((t) => t.length === 1 && String(t[0] || '').trim().length > 2),
    { bad: stem.texts.filter((t) => t.length !== 1 || !String(t[0] || '').trim()).length });
  // 同卷确有 stem 完全相同的题（数学建库属性：cube3d/story 会复用题干），
  // 所以按「不同题干的个数」比较：朗读文本的不同数必须等于题干的不同数，才是逐题朗读。
  // 页面题干前面带序号（"1. xxx"），序号会让「同题不同位」看起来不同，先剥掉序号再比。
  const pageStems = await page.evaluate(() => [...document.querySelectorAll('#paper > div.card .q')]
    .map((n) => n.textContent.trim().replace(/^\d+[.、]\s*/, '')));
  const stemUniq = new Set(stem.texts.map((t) => t[0])).size;
  const distinctStems = new Set(pageStems).size;
  ok('T1d', '数学：朗读文本的不同数 = 题干的不同数（逐题朗读，不是同一句占位）',
    stemUniq === distinctStems && distinctStems > 1, { spokenUniq: stemUniq, distinctStems, cards: ma.cards });
  const stemNoVoice = await page.evaluate(() => document.querySelectorAll('#paper .spk[data-voice-unavailable="1"]').length);
  ok('T1e', '数学：没有按钮被标成「本机无语音」（没有静默失败）', stemNoVoice === 0, { unavailable: stemNoVoice });

  const opt = await clickAll(page, '#paper .spk-option');
  const choicesTotal = await page.evaluate(() => [...document.querySelectorAll('#paper > div.card')]
    .reduce((n, c) => n + c.querySelectorAll('.optrow').length, 0));
  ok('T2a', '数学：每个选项恰好 1 个朗读按钮', opt.n === choicesTotal, { buttons: opt.n, options: choicesTotal });
  ok('T2b', '数学：每个选项按钮点一次就产生 1 次朗读调用、文本非空',
    opt.texts.every((t) => t.length === 1 && String(t[0] || '').trim().length > 0),
    { bad: opt.texts.filter((t) => t.length !== 1 || !String(t[0] || '').trim()).length });
  const perQ = await page.evaluate(() => [...document.querySelectorAll('#paper > div.card')].map((c) => c.querySelectorAll('.optrow').length));
  let optDup = 0, cursor = 0;
  for (const cnt of perQ) {
    const g = opt.texts.slice(cursor, cursor + cnt).map((t) => t[0]);
    if (new Set(g).size !== g.length) optDup += 1;
    cursor += cnt;
  }
  ok('T2c', '数学：同一题内各选项朗读文本两两不同（选项没被合并成一句）', optDup === 0, { dupQuestions: optDup });

  /* --------- 媒体渲染：按 kind 各挑一个真实排课日 --------- */
  const visCount = () => page.evaluate(() => {
    const boxes = [...document.querySelectorAll('#paper > div.card')];
    return {
      cards: boxes.length,
      withVisual: boxes.filter((b) => b.querySelector('.vis')).length,
      emptyVisual: boxes.filter((b) => { const v = b.querySelector('.vis'); return v && v.children.length === 0; }).length,
      ten: boxes.filter((b) => b.querySelector('.ten i')).length,
      cube: boxes.filter((b) => b.querySelector('.cubeWrap .unitCube')).length,
      cube3d: boxes.filter((b) => b.querySelector('svg polygon')).length,
      group: boxes.filter((b) => b.querySelector('.groups .group')).length,
      sudoku: boxes.filter((b) => b.querySelector('.sudoku > div')).length,
      missing: boxes.filter((b) => b.querySelector('.sudoku > div.missing')).length,
    };
  });

  const v20 = await visCount();
  const h20 = maReg.kind_histogram || {};
  const textOnly20 = ['pattern', 'story', 'shape', 'money', 'clock', 'logic'].reduce((n, k) => n + Number(h20[k] || 0), 0);
  ok('T3a', '数学 11-20：有 visual 的题全部画出图形、无空占位，纯文字题不凭空造图',
    v20.withVisual === 18 - textOnly20 && v20.emptyVisual === 0, { vis: v20, textOnly: textOnly20, hist: h20 });
  ok('T3b', '数学 calc 题渲染十格观察盘', v20.ten === Number(h20.calc || 0), { rendered: v20.ten, expect: Number(h20.calc || 0) });
  ok('T3c', '数学 cube3d 题渲染立体方块 SVG（不是纯文字）', v20.cube3d === Number(h20.cube3d || 0), { rendered: v20.cube3d, expect: Number(h20.cube3d || 0) });

  const maSchedDays = SCHEDULE.days.filter((d) => d.subjects.includes('数学')).map((d) => d.day);
  const cubeDay = kindDay('ma', 'cube', maSchedDays);
  let vCube = null;
  if (cubeDay) { await openMakeup(page, cubeDay.day, 'ma'); vCube = await visCount(); }
  ok('T3d', '数学 cube 题渲染叠块柱（真实排课日 ' + (cubeDay && cubeDay.day) + '）',
    !!vCube && vCube.cube === cubeDay.n, { rendered: vCube && vCube.cube, expect: cubeDay && cubeDay.n });

  const groupDay = kindDay('ma', 'group', maSchedDays);
  let vGroup = null;
  if (groupDay) { await openMakeup(page, groupDay.day, 'ma'); vGroup = await visCount(); }
  ok('T3e', '数学 group 题渲染分组示意（真实排课日 ' + (groupDay && groupDay.day) + '）',
    !!vGroup && vGroup.group === groupDay.n, { rendered: vGroup && vGroup.group, expect: groupDay && groupDay.n });

  const sudokuDay = kindDay('ma', 'sudoku', maSchedDays);
  let vSudoku = null;
  if (sudokuDay) { await openMakeup(page, sudokuDay.day, 'ma'); vSudoku = await visCount(); }
  ok('T3f', '数学 sudoku 题渲染 4×4 盘面 + 缺格（真实排课日 ' + (sudokuDay && sudokuDay.day) + '）',
    !!vSudoku && vSudoku.sudoku === sudokuDay.n && vSudoku.missing === sudokuDay.n,
    { rendered: vSudoku && vSudoku.sudoku, missing: vSudoku && vSudoku.missing, expect: sudokuDay && sudokuDay.n });
  ok('T3g', '数独盘面缺格显示 ?，不直接给答案', await page.evaluate(() => {
    const m = document.querySelector('.sudoku > div.missing');
    return !!m && m.textContent.trim() === '?';
  }));

  /* ================= B. 语文 11-20（10 题，无 visual） ================= */
  const cn = await openMakeup(page, 20, 'cn');
  const cnReg = paperOf(20, 'cn');
  ok('T4a', '语文补测页 10 题（注册表该日题量）', cn.cards === 10 && cnReg.item_count === 10, { cards: cn.cards, reg: cnReg && cnReg.item_count });
  const cnStem = await clickAll(page, '#paper .spk-stem');
  const cnOpt = await clickAll(page, '#paper .spk-option');
  const cnChoices = await page.evaluate(() => [...document.querySelectorAll('#paper > div.card')]
    .reduce((n, c) => n + c.querySelectorAll('.optrow').length, 0));
  ok('T4b', '语文：题干朗读按钮数 = 题数，且逐题产生朗读调用',
    cnStem.n === cn.cards && cnStem.texts.every((t) => t.length === 1 && String(t[0] || '').trim()), { stem: cnStem.n, cards: cn.cards });
  ok('T4c', '语文：选项朗读按钮数 = 页面选项数，且逐项产生朗读调用',
    cnOpt.n === cnChoices && cnOpt.texts.every((t) => t.length === 1), { opt: cnOpt.n, choices: cnChoices });
  ok('T4d', '语文：无 visual → 不出现任何图形占位（不凭空造图）', (await page.locator('#paper .vis').count()) === 0);

  /* ================= C. 科学 11-15（5 题） ================= */
  const scDay = 15;
  const sc = await openMakeup(page, scDay, 'sc');
  const scReg = paperOf(scDay, 'sc');
  ok('T5a', '科学补测页 5 题（注册表该日题量）', sc.cards === 5 && scReg.item_count === 5, { cards: sc.cards, reg: scReg && scReg.item_count });
  const scStem = await clickAll(page, '#paper .spk-stem');
  const scOpt = await clickAll(page, '#paper .spk-option');
  const scChoices = await page.evaluate(() => [...document.querySelectorAll('#paper > div.card')]
    .reduce((n, c) => n + c.querySelectorAll('.optrow').length, 0));
  ok('T5b', '科学：题干朗读按钮数 = 题数，且逐题产生朗读调用',
    scStem.n === sc.cards && scStem.texts.every((t) => t.length === 1 && String(t[0] || '').trim()), { stem: scStem.n, cards: sc.cards });
  ok('T5c', '科学：选项朗读按钮数 = 页面选项数，且逐项产生朗读调用',
    scOpt.n === scChoices && scOpt.texts.every((t) => t.length === 1), { opt: scOpt.n, choices: scChoices });
  const scVis = await page.locator('#paper .vis').count();
  ok('T5d', '科学：注册表 sc 全 visual=null → 页面 0 个图形节点（如实记「无逐题图示」，不假装有图）', scVis === 0, { visNodes: scVis });

  ok('T6', '三科页面均无 JS 运行时错误', errs.length === 0, errs.slice(0, 5));

  summary.ma = { day: 20, cards: ma.cards, stemButtons: stem.n, optionButtons: opt.n, hist: h20, vis: v20,
    sampleStem: stem.texts.slice(0, 3).map((t) => t[0]), sampleOption: opt.texts.slice(0, 3).map((t) => t[0]) };
  summary.maExtraDays = { cube: cubeDay && { day: cubeDay.day, vis: vCube }, group: groupDay && { day: groupDay.day, vis: vGroup }, sudoku: sudokuDay && { day: sudokuDay.day, vis: vSudoku } };
  summary.cn = { cards: cn.cards, stemButtons: cnStem.n, optionButtons: cnOpt.n };
  summary.sc = { day: scDay, cards: sc.cards, stemButtons: scStem.n, optionButtons: scOpt.n, visNodes: scVis };
} finally {
  await browser.close().catch(() => {});
  gw.kill();
}

const result = {
  generated_by: 'tools/v6-tts-media-probe.mjs',
  at: new Date().toISOString(),
  hint: '朗读证明的是「按钮 → 文本归一化 → V6Voice.tts 调用」这一段；是否真的出声需真机/真扬声器验收（headless 不能证明）',
  pass, fail, fails, rows, summary,
};
fs.writeFileSync(path.join(EVID, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log('\n=== 汇总：' + pass + ' PASS / ' + fail + ' FAIL ===');
if (fail) { console.log('FAILS:\n' + fails.join('\n')); process.exit(1); }
console.log('TTS_MEDIA_PROBE_OK');
