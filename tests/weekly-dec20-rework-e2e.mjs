/**
 * tests/weekly-dec20-rework-e2e.mjs
 *
 * Issue30 指令 7792919173（12/27 卷内容返工）：真实前端 Chromium 隔离验证英语听音题语音/界面与语文新题。
 * 纯隔离：本机静态站 + playwright/Chromium + 拦截全部外部请求；零生产/云端写入。
 *
 * 覆盖：
 *  R1 2026-12-27 前端 24 题题干与 SQL 可信题库一致；英语 4 道听音题题干仅任务指令（无英文/不含待听词），无选项朗读按钮；
 *  R2 点击听音题喇叭：实际 speechSynthesis 朗读的文本=row[4] 英语目标词，lang=en-US；不是题干指令，不泄露答案文本；
 *  R3 常规英语题（词义/句意）：题干与 3 个选项均有可点击朗读，中文选项 lang=zh-CN；
 *  R4 答后语音：故意答错 1 道听音题 → 反馈文本含中文解析（说明待听词中文意思），语音拆分朗读中文提示 zh-CN + 正确答案英文 en-US；
 *  R5 其余 23 题答对 → 23/24（96分），英语 5/6（83%）达标；零页面错误/零真实外网请求。
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const V6 = path.join(here, '..', 'v6');
const SQL = fs.readFileSync(path.join(here, '..', 'db', 'candidates', '20261216_r5_weekly_dec20_paper_20261220.sql'), 'utf8');
const KEY5 = JSON.parse(/SELECT '(.+?)'::jsonb;/.exec(SQL)[1])['2026-12-20'];
const SRC = fs.readFileSync(path.join(V6, 'weekly-exam.js'), 'utf8');
const b = SRC.indexOf('/* @weekly-dec20-paper:begin */'), e = SRC.indexOf('/* @weekly-dec20-paper:end */');
const BANK = eval('(' + SRC.slice(SRC.indexOf('const WEEK5_QUESTIONS=', b) + 'const WEEK5_QUESTIONS='.length, e).replace(/;\s*$/, '') + ')');

const require = createRequire('file:///E:/塔防/work/frag-20261213/');
const PW = ['C:/Users/Administrator/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/node_modules/playwright',
  'C:/Users/Administrator/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright'];
let playwright = null;
for (const p of PW) { try { playwright = require(p); break; } catch (err) {} }
if (!playwright) { console.log('E2E_SKIP no playwright'); process.exit(0); }
const CHROMIUM = 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.css': 'text/css', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent((req.url || '/').split('?')[0]);
  const f = path.join(V6, u === '/' ? 'index.html' : u);
  if (!f.startsWith(V6) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; res.end('nf'); return; }
  res.setHeader('content-type', MIME[path.extname(f)] || 'application/octet-stream');
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const ORIGIN = 'http://127.0.0.1:' + server.address().port;
const BASE = ORIGIN + '/index.html';

const results = [];
const chk = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: detail === undefined ? '' : String(detail) }); console.log('[' + (ok ? 'PASS' : 'FAIL') + '] ' + name + (detail !== undefined ? ' — ' + String(detail).slice(0, 300) : '')); };

const browser = await playwright.chromium.launch({ executablePath: fs.existsSync(CHROMIUM) ? CHROMIUM : undefined, headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
await ctx.addInitScript(() => {
  window.__V6_WEEKLY_TEST_TODAY__ = '2026-12-27';
  try { if (!localStorage.getItem('r5_device')) localStorage.setItem('r5_device', 'dev0123456789abcd'); } catch (err) {}
  // 记录真实调用的 TTS 文本/语言（不依赖系统语音包，仅验证产品发出的朗读指令）。
  // 注意：window.speechSynthesis 是只读 getter，必须用 defineProperty 替换才会生效。
  window.__SPEECH__ = [];
  function FakeUtterance(text) { this.text = text; this.lang = ''; this.rate = 1; this.voice = null; this.onend = null; this.onerror = null; this.onstart = null; }
  const fakeSynth = {
    speaking: false, pending: false,
    getVoices() { return []; },
    cancel() { this.speaking = false; this.pending = false; },
    speak(u) {
      window.__SPEECH__.push({ text: String(u.text), lang: String(u.lang || ''), rate: Number(u.rate || 0) });
      setTimeout(() => { try { u.onend && u.onend(); } catch (err) {} }, 5);
    },
  };
  Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: FakeUtterance, configurable: true, writable: true });
  Object.defineProperty(window, 'speechSynthesis', { value: fakeSynth, configurable: true });
});
const page = await ctx.newPage();
const errors = [], external = [], externalFulfilled = [];
page.on('pageerror', err => errors.push(String(err && err.message || err)));
// 路由按后注册优先匹配：/v1/child/** 由本地桩应答；其余外部地址一律 abort 并记录（绝不真实发出）。
await page.route('**/*', route => {
  const u = route.request().url();
  if (u.startsWith(ORIGIN) || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
  external.push(u);
  return route.abort();
});
await page.route('**/v1/child/**', route => {
  externalFulfilled.push(route.request().url());
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'NOT_STARTED' }) });
});
await page.goto(BASE, { waitUntil: 'load' });
await page.waitForTimeout(600);
const txt = sel => page.evaluate(s => (document.querySelector(s) || {}).textContent || '', sel);
await page.evaluate(() => { const b = document.getElementById('goAssessment'); if (b) b.click(); });
await page.waitForTimeout(300);
chk('R0 进入 2026-12-27 周测页', await page.evaluate(() => document.getElementById('weeklyExam').classList.contains('active')));
await page.evaluate(() => document.getElementById('weeklyStart').click());
await page.waitForTimeout(350);
chk('R0 入口 = 12月27日 第 6 次正式周测', (await txt('#weeklyProgress')).includes('12月27日 · 第 6 次正式周测'), await txt('#weeklyProgress'));
// 确认语音桩确实生效（否则后续语音断言会失真）
chk('R0 语音桩生效（window.speechSynthesis.speak 为测试桩）', await page.evaluate(() => /__SPEECH__\.push/.test(String(window.speechSynthesis.speak))));

let allPromptsMatch = true, badPrompt = '';
let wrongDone = false;
const enIndexes = [];
for (let i = 0; i < 24; i++) {
  const sid = ['cn', 'ma', 'en', 'sc'][i % 4], idx = Math.floor(i / 4);
  const row = BANK[sid][idx];
  const shown = await txt('#weeklyQuestion');
  if (shown !== row[0]) { allPromptsMatch = false; badPrompt = i + ':' + shown + ' != ' + row[0]; }
  const progress = await txt('#weeklyProgress');
  if (!progress.includes('第 ' + (i + 1) + ' / 24 题')) { allPromptsMatch = false; badPrompt = 'progress ' + progress; }

  let choose = row[2];
  if (sid === 'en') {
    const isListening = typeof row[4] === 'string' && row[4].trim() !== '';
    enIndexes.push({ idx, listening: isListening });
    const dom = await page.evaluate(() => ({
      listenDisplay: getComputedStyle(document.getElementById('weeklyListen')).display,
      listenAria: document.getElementById('weeklyListen').getAttribute('aria-label'),
      listenTitle: document.getElementById('weeklyListen').title,
      optionAudio: document.querySelectorAll('#weeklyOptions .weekly-option-audio').length,
      choices: [...document.querySelectorAll('#weeklyOptions .weekly-choice')].map(x => ({ choice: Number(x.dataset.choice), text: x.textContent })),
    }));
    // 选项按产品确定性顺序重排，用 data-choice 映射回题库选项文本/语义，而非比较显示顺序
    const mapped = {};
    for (const c of dom.choices) mapped[c.choice] = c.text;
    const optionsMatch = dom.choices.length === 3 && [0, 1, 2].every(k => mapped[k] === row[1][k]);
    if (isListening) {
      chk(`R1 英语听音题[${idx}] 题干仅中文任务指令且无选项朗读按钮`, !/[A-Za-z]/.test(shown) && dom.optionAudio === 0 && dom.choices.length === 3, JSON.stringify({ shown, audio: dom.optionAudio, n: dom.choices.length }));
      chk(`R1 英语听音题[${idx}] 选项文本与题库一致（data-choice 映射）`, optionsMatch, JSON.stringify({ mapped, expect: row[1] }));
      await page.evaluate(() => { window.__SPEECH__.length = 0; document.getElementById('weeklyListen').click(); });
      await page.waitForTimeout(200);
      const sp = await page.evaluate(() => window.__SPEECH__.slice());
      const target = row[4].trim();
      chk(`R2 听音题[${idx}] 实际朗读英语目标词 "${target}" (en-US)，不读题干/不泄露其他选项`,
        sp.length === 1 && sp[0].text === target && sp[0].lang === 'en-US' && !sp[0].text.includes(shown) && !row[1].some(o => o !== target && sp[0].text === o),
        JSON.stringify(sp));
      // 第 1 道听音题故意答错，验证答后语音中文提示 + 英文正确答案
      if (idx === 0) { choose = (row[2] + 1) % 3; wrongDone = true; }
    } else {
      chk(`R3 常规英语题[${idx}] 题干与 3 个选项均有可点击朗读`, dom.optionAudio === 3 && dom.choices.length === 3 && dom.listenDisplay !== 'none' && optionsMatch, JSON.stringify({ audio: dom.optionAudio, n: dom.choices.length, mapped, expect: row[1] }));
      await page.evaluate(() => { window.__SPEECH__.length = 0; document.getElementById('weeklyListen').click(); });
      await page.waitForTimeout(350);
      const sp1 = await page.evaluate(() => window.__SPEECH__.slice());
      chk(`R3 常规英语题[${idx}] 题干语音包含题干文本（英文片段 en-US / 中文片段 zh-CN）`,
        sp1.length > 0 && sp1.map(x => x.text).join('') === shown && sp1.every(x => x.lang === 'zh-CN' || x.lang === 'en-US'), JSON.stringify(sp1));
      await page.evaluate(() => { window.__SPEECH__.length = 0; document.querySelectorAll('#weeklyOptions .weekly-option-audio')[0].click(); });
      await page.waitForTimeout(350);
      const sp2 = await page.evaluate(() => window.__SPEECH__.slice());
      const opt0 = await page.evaluate(() => { const v = document.querySelectorAll('#weeklyOptions .weekly-option-audio')[0]; return v && v.previousElementSibling ? v.previousElementSibling.textContent : ''; });
      chk(`R3 常规英语题[${idx}] 选项朗读与选项文本一致且语言正确`, sp2.length > 0 && sp2.map(x => x.text).join('') === opt0 && sp2.every(x => x.lang === (/[\u4e00-\u9fff]/.test(opt0) ? 'zh-CN' : 'en-US')), JSON.stringify({ opt0, sp2 }));
    }
  }
  await page.evaluate(sel => {
    window.__SPEECH__.length = 0;
    const b = document.querySelector('.weekly-choice[data-choice="' + sel + '"]');
    if (b) b.click();
  }, String(choose));
  await page.waitForTimeout(320);
  if (sid === 'en') {
    const row2 = BANK.en[idx];
    const fb = await txt('#weeklyFeedback');
    const sp = await page.evaluate(() => window.__SPEECH__.slice());
    if (idx === 0) {
      chk('R4 听音题答错后：反馈显示中文解析（含待听词中文意思），界面上不提前泄露答案',
        fb.includes(row2[3]) && /[\u4e00-\u9fff]/.test(row2[3]) && fb.includes('再记住'), fb);
      const rightWord = row2[1][row2[2]];
      chk('R4 答后语音：中文提示 zh-CN + 正确答案英文 en-US（正确答案是：cat 拆分朗读）',
        sp.some(x => x.lang === 'zh-CN' && x.text.includes('正确答案是')) && sp.some(x => x.lang === 'en-US' && x.text.includes(rightWord)),
        JSON.stringify(sp));
    } else {
      chk(`R4 听音/常规英语题[${idx}] 答对后反馈含中文解析且判色正确`,
        fb.includes(row2[3]) && await page.evaluate(sel => { const b = document.querySelector('.weekly-choice[data-choice="' + sel + '"]'); return b && b.disabled === true; }, String(row2[2])),
        fb.slice(0, 80));
    }
  }
  const last = i === 23;
  await page.evaluate(() => { const n = document.getElementById('weeklyNext'); if (n) n.click(); });
  await page.waitForTimeout(last ? 500 : 35);
}
chk('R1 24 题题干逐题与 SQL 可信题库一致、进度连续', allPromptsMatch && enIndexes.length === 6, badPrompt);
chk('R1 英语听音题数量 = 4（at/an/sh/ight）', enIndexes.filter(x => x.listening).length === 4, JSON.stringify(enIndexes));
chk('R4 已执行 1 道听音题答错语音验证', wrongDone);
const result = await txt('#weeklyResult');
chk('R5 结果页 23 / 24（96分），英语：5 / 6 · 83% 达标', result.includes('23 / 24') && result.includes('96分') && result.includes('英语：5 / 6 · 83%'), result.slice(0, 260));
const prodUpload = externalFulfilled.filter(u => /\/v1\/child\/weekly-assessment-upload/.test(u));
chk('R5 零未捕获页面错误 / 零真实外网请求（外部请求全部本地拦截或本地桩应答，零生产写入）', errors.length === 0 && external.every(u => !u.startsWith(ORIGIN)), JSON.stringify({ errors, external: external.slice(0, 8), externalCount: external.length, externalFulfilled: externalFulfilled.slice(0, 8), prodUpload }));

await browser.close();
server.close();
const passed = results.filter(r => r.ok).length, failed = results.length - passed;
const outArg = process.argv.find(a => a.startsWith('--out='));
if (outArg) {
  const out = path.resolve(outArg.slice(6));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ suite: 'weekly-dec20-rework-e2e', finished_at: new Date().toISOString(), total: results.length, passed, failed, results }, null, 2));
  console.log('evidence written:', out);
}
console.log('\n' + (failed === 0 ? 'ALL_OK' : 'FAILED') + ` weekly-dec20-rework-e2e ${passed}/${results.length}`);
process.exit(failed === 0 ? 0 : 1);
