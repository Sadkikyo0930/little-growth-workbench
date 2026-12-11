#!/usr/bin/env node
/**
 * M80-OWNER-AUDIO 朗读验收（仓库内自足运行）
 * 用法：PW_CORE=<playwright-core 路径> CHROME_PATH=<chrome.exe> node tools/m80-audio-probe.cjs <baseUrl> <outDir>
 *   PRIME_SHARE=<sharecode> 时先访问入口页取预览 cookie（公网预览站必需）
 *（真实 Chromium 390×844 / iPhone UA）
 *
 * 说明（如实标注）：浏览器内的语音引擎用**受控桩**（记录 utterance 文本/lang/rate，模拟 start/end/cancel），
 * 因为无头 Chromium 没有可用中文语音。本脚本验证的是「接的是哪段文本、语言、语速、播放/停止/不重叠、
 * 点喇叭不选答案不交卷、交卷即停」这些可判定的行为；**真实声学效果 ≠ 已验证（真机=null）**。
 */
const path = require('path');
const fs = require('fs');
const PW = process.env.PW_CORE || 'playwright-core';
const {chromium} = require(PW);

const BASE = process.argv[2] || 'http://127.0.0.1:8101';
const OUT = process.argv[3] || 'E:/塔防/.workbuddy/tmp/r55_audio/evidence';
fs.mkdirSync(OUT, {recursive: true});

const checks = [];
const add = (name, ok, detail) => {
  checks.push({name, ok: !!ok, detail: detail === undefined ? null : detail});
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined && detail !== null ? ' | ' + String(detail).slice(0, 220) : ''));
};

const TTS_STUB = `
(() => {
  const log = window.__TTS__ = {spoken: [], cancels: 0, concurrent: 0, maxConcurrent: 0};
  let current = null, timer = null;
  function Utterance(text){ this.text = String(text); this.lang = ''; this.rate = 1; this.pitch = 1; this.volume = 1;
    this.voice = null; this.onstart = null; this.onend = null; this.onerror = null; }
  window.SpeechSynthesisUtterance = Utterance;
  const synth = {
    speaking: false, pending: false, paused: false,
    getVoices(){ return [{name:'FakeCN', lang:'zh-CN', default:true}, {name:'FakeEN', lang:'en-US'}]; },
    cancel(){
      log.cancels++;
      if (timer) { clearTimeout(timer); timer = null; log.concurrent = Math.max(0, log.concurrent - 1); }
      const u = current; current = null; synth.speaking = false; synth.pending = false;
      if (u && typeof u.onerror === 'function') { try { u.onerror({error: 'canceled'}); } catch (e) {} }
    },
    speak(u){
      log.spoken.push({text: u.text, lang: u.lang, rate: u.rate, at: Date.now()});
      log.concurrent = log.concurrent + 1;
      log.maxConcurrent = Math.max(log.maxConcurrent, log.concurrent);
      current = u; synth.speaking = true; synth.pending = false;
      if (typeof u.onstart === 'function') { try { u.onstart({}); } catch (e) {} }
      timer = setTimeout(() => {
        timer = null; log.concurrent = Math.max(0, log.concurrent - 1);
        synth.speaking = false; if (current === u) current = null;
        if (typeof u.onend === 'function') { try { u.onend({}); } catch (e) {} }
      }, 160);
    },
    pause(){}, resume(){}
  };
  try { Object.defineProperty(window, 'speechSynthesis', {get(){ return synth; }, configurable: true}); }
  catch (e) { window.speechSynthesis = synth; }
})();
`;

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || undefined,
  });
  const ctx = await browser.newContext({
    viewport: {width: 390, height: 844}, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  });
  await ctx.addInitScript(TTS_STUB);
  const page = await ctx.newPage();
  const HOST = new URL(BASE).host;
  const external = [], bad = [], consoleErrors = [], pageErrors = [];
  const externalDone = [];
  page.on('request', r => { const u = r.url(); if (!/^https?:/.test(u)) return; try { if (new URL(u).host !== HOST) external.push(u); } catch (e) {} });
  page.on('response', r => { try { if (new URL(r.url()).host !== HOST) externalDone.push(r.status() + ' ' + r.url()); } catch (e) {} });
  page.on('requestfinished', r => { try { if (new URL(r.url()).host !== HOST) externalDone.push('FINISHED ' + r.url()); } catch (e) {} });
  page.on('response', r => { try { if (new URL(r.url()).host === HOST && r.status() >= 400) bad.push(r.status() + ' ' + r.url()); } catch (e) {} });
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
  page.on('pageerror', e => pageErrors.push(String((e && e.message) || e).slice(0, 200)));

  // ---------- 公网预览站前置：先带 sharecode 进入口，拿到访问 cookie（否则子页 403「链接不完整」）----------
  const SHARE = process.env.PRIME_SHARE || '';
  if (SHARE) {
    const r0 = await page.goto(BASE + '/?sharecode=' + SHARE, {waitUntil: 'domcontentloaded', timeout: 60000});
    add('P0 在线入口可达（取访问 cookie）', r0 && r0.status() === 200, r0 && r0.status());
    await page.waitForTimeout(1500);
    add('P1 试玩提示条存在', await page.locator('#m80OnlineBar').count() > 0, null);
    const seed = await page.evaluate(() => window.__M80_ONLINE_SEED__ || null);
    const coverage = await page.evaluate(() => {
      const KEY = 'growth-workbench-v6-adaptive-2';
      let st = null; try { st = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) {}
      let done = 0, total = 0;
      const subs = (st && st.v6Course && st.v6Course.subjects) || {};
      for (const iso of Object.keys(subs)) { const d = subs[iso] || {}; for (const k of Object.keys(d)) { total++;
        const r = d[k]; if (r === true || (r && (r.passed === true || r.completedAt || (Number(r.total) > 0 && Number(r.score) / Number(r.total) >= 0.8)))) done++; } }
      return {done, total};
    });
    add('P2 隔离家庭正确 + 11 月 60 课次全部预置完成', seed && seed.family === 'm80iso20261210' && coverage.done === 60 && coverage.total === 60,
      (seed && seed.family) + ' seeded=' + (seed && seed.seededLessons) + ' coverage=' + coverage.done + '/' + coverage.total);
    add('P3 传输层关闭（不依赖本地网关）', seed && seed.transport === 'disabled-local-storage-only', seed && seed.transport);
    await page.screenshot({path: path.join(OUT, '00-online-entry-390x844.png')});
  }

  // ---------- 语文 ----------
  await page.goto(BASE + '/monthly-assessment.html?subject=cn', {waitUntil: 'domcontentloaded'});
  await page.waitForSelector('#paper .card', {timeout: 20000});
  const cards = await page.locator('#paper .card').count();
  const stems = await page.locator('[data-v6-audio="stem"]').count();
  const opts = await page.locator('[data-v6-audio="option"]').count();
  const optsPerCard = await page.evaluate(() => Array.from(document.querySelectorAll('#paper .card')).map(c => c.querySelectorAll('[data-v6-audio="option"]').length));
  add('A1 语文 20 题渲染', cards === 20, cards);
  add('A2 题干朗读按钮 20 个', stems === 20, stems);
  add('A3 选项朗读按钮 60 个', opts === 60, opts);
  add('A4 每题恰好 3 个选项按钮', optsPerCard.length === 20 && optsPerCard.every(n => n === 3), JSON.stringify(optsPerCard.slice(0, 5)));
  add('A5 朗读模块已挂载', await page.evaluate(() => !!(window.V6MonthlyAudio && window.V6MonthlyAudio.version)), await page.evaluate(() => window.V6MonthlyAudio && window.V6MonthlyAudio.version));
  add('A6 语音桥已挂载（复用 V6Voice）', await page.evaluate(() => !!(window.V6Voice && typeof window.V6Voice.tts === 'function')), null);

  // A7 点题干喇叭 → 读的就是题干
  await page.locator('[data-v6-audio="stem"]').first().click();
  await page.waitForTimeout(260);
  const s1 = await page.evaluate(() => (window.__TTS__.spoken || []).slice(-1)[0] || null);
  const expectStem = await page.evaluate(() => window.V6MonthlyAudio.normalize(window.V6_MONTHLY_DATA.subjects.cn.questions[0].q).text);
  add('A7 点题干喇叭朗读题干文本', s1 && s1.text === expectStem, s1 && s1.text);
  add('A8 语言=zh-CN / 语速 0.8', s1 && s1.lang === 'zh-CN' && s1.rate === 0.8, s1 && (s1.lang + '/' + s1.rate));

  // A9 点选项喇叭 → 读选项，但不选答案、不交卷
  const before = await page.evaluate(() => ({sel: document.querySelectorAll('#paper .opt.sel').length, resultHidden: document.getElementById('result').hidden, submitDisabled: document.querySelector('button.primary').disabled}));
  await page.locator('[data-v6-audio="option"]').first().click();
  await page.waitForTimeout(260);
  const s2 = await page.evaluate(() => (window.__TTS__.spoken || []).slice(-1)[0] || null);
  const after = await page.evaluate(() => ({sel: document.querySelectorAll('#paper .opt.sel').length, resultHidden: document.getElementById('result').hidden, submitDisabled: document.querySelector('button.primary').disabled}));
  const expectOpt = await page.evaluate(() => window.V6MonthlyAudio.normalize(window.V6_MONTHLY_DATA.subjects.cn.questions[0].choices[0]).text);
  add('A9 点选项喇叭朗读该选项', s2 && s2.text === expectOpt, s2 && s2.text);
  add('A10 点喇叭不产生选择（.sel 仍为 0）', after.sel === 0 && before.sel === 0, 'before=' + before.sel + ' after=' + after.sel);
  add('A11 点喇叭不触发交卷（结果区仍隐藏、按钮可用）', after.resultHidden === true && after.submitDisabled === false, JSON.stringify(after));

  // A12/A13 播放中立即改点另一项 → 上一项先 cancel，全程不重叠
  const c0 = await page.evaluate(() => window.__TTS__.cancels);
  await page.locator('[data-v6-audio="stem"]').nth(1).click();
  await page.waitForTimeout(45);
  await page.locator('[data-v6-audio="stem"]').nth(2).click();
  await page.waitForTimeout(100);
  const overlap = await page.evaluate(() => ({max: window.__TTS__.maxConcurrent, cancels: window.__TTS__.cancels, active: document.querySelectorAll('[data-v6-audio][data-speaking="1"]').length}));
  add('A12 同时只播一条（无重叠）', overlap.max === 1, 'maxConcurrent=' + overlap.max);
  add('A13 播放中切另一项 → 先 cancel 且只有一个按钮处于播放态', overlap.cancels > c0 && overlap.active === 1, 'cancels ' + c0 + '->' + overlap.cancels + ' active=' + overlap.active);

  // A14 播放中再点同一按钮 = 停止（重播语义：停止后可再点播放）
  await page.locator('[data-v6-audio="stem"]').nth(3).click();
  await page.waitForTimeout(40);
  const playing = await page.evaluate(() => ({active: document.querySelectorAll('[data-v6-audio][data-speaking="1"]').length, speaking: window.speechSynthesis.speaking}));
  await page.locator('[data-v6-audio="stem"]').nth(3).click();
  await page.waitForTimeout(80);
  const stopped = await page.evaluate(() => ({active: document.querySelectorAll('[data-v6-audio][data-speaking="1"]').length, speaking: window.speechSynthesis.speaking}));
  add('A14 播放中再点同一按钮即停止（可重播）', playing.active === 1 && playing.speaking === true && stopped.active === 0 && stopped.speaking === false, JSON.stringify({playing, stopped}));

  // A15 朗读文本不含答案/HTML/标记
  const allTexts = await page.evaluate(() => {
    const out = [];
    document.querySelectorAll('#paper .q').forEach(p => out.push(window.V6MonthlyAudio.normalize(p.textContent.replace(/^\d+\.\s*/, '')).text));
    document.querySelectorAll('#paper .opt').forEach(b => out.push(window.V6MonthlyAudio.normalize(b.textContent.replace(/^[A-D]．/, '')).text));
    return out;
  });
  const dirty = allTexts.filter(t => /[<>]|正确答案|答案[:：]|解析[:：]/.test(t) || /[0-9]/.test(t));
  add('A15 80 段朗读文本无 HTML/答案标记/阿拉伯数字', dirty.length === 0, dirty.slice(0, 2).join(' | '));

  // A16 正常选择仍可用（喇叭不挡住选项）
  await page.locator('#paper .card').first().locator('button.opt').nth(1).click();
  const selAfter = await page.evaluate(() => document.querySelectorAll('#paper .card')[0].querySelectorAll('.opt.sel').length);
  add('A16 点选项本身仍能正常选中', selAfter === 1, selAfter);

  await page.screenshot({path: path.join(OUT, '01-cn-audio-buttons-390x844.png'), fullPage: false});

  // A17 交卷后停止朗读
  const answers = await page.evaluate(() => window.V6_MONTHLY_DATA.subjects.cn.questions.map(q => q.answer));
  for (let i = 0; i < cards; i++) {
    await page.locator('#paper .card').nth(i).locator('button.opt').nth(Number.isFinite(answers[i]) ? answers[i] : 0).click();
  }
  await page.locator('[data-v6-audio="stem"]').nth(2).click();   // 交卷前先让它念着
  await page.waitForTimeout(60);
  const speakingBeforeSubmit = await page.evaluate(() => document.querySelectorAll('[data-v6-audio][data-speaking="1"]').length);
  await page.waitForTimeout(200);
  await page.locator('button.primary', {hasText: '交卷'}).first().click();
  await page.waitForTimeout(1600);
  const afterSubmit = await page.evaluate(() => ({active: document.querySelectorAll('[data-v6-audio][data-speaking="1"]').length, speaking: window.speechSynthesis.speaking, text: document.body.innerText}));
  add('A17 交卷前确实在播放（对照组）', speakingBeforeSubmit === 1, speakingBeforeSubmit);
  add('A18 交卷后朗读停止', afterSubmit.active === 0 && afterSubmit.speaking === false, JSON.stringify({active: afterSubmit.active, speaking: afterSubmit.speaking}));
  add('A19 交卷成绩仍为 100/100（评分未被改动）', /100\s*\/\s*100|100 分/.test(afterSubmit.text), (afterSubmit.text.match(/\d+\s*\/\s*100/) || [''])[0]);
  await page.screenshot({path: path.join(OUT, '02-cn-submitted-with-audio-390x844.png'), fullPage: true});

  // ---------- 数学 ----------
  await page.goto(BASE + '/monthly-assessment.html?subject=ma', {waitUntil: 'domcontentloaded'});
  await page.waitForSelector('#paper .card', {timeout: 20000});
  add('B1 数学 20 题 + 80 个朗读按钮', (await page.locator('[data-v6-audio]').count()) === 80, await page.locator('[data-v6-audio]').count());
  await page.locator('[data-v6-audio="stem"]').first().click();
  await page.waitForTimeout(260);
  const m1 = await page.evaluate(() => (window.__TTS__.spoken || []).slice(-1)[0] || null);
  add('B2 算式语义朗读「八加七等于多少」', m1 && m1.text === '八加七等于多少', m1 && m1.text);
  await page.locator('[data-v6-audio="stem"]').nth(3).click();
  await page.waitForTimeout(260);
  const m2 = await page.evaluate(() => (window.__TTS__.spoken || []).slice(-1)[0] || null);
  add('B3 减法语义朗读「七加五等于多少」', m2 && m2.text === '七加五等于多少', m2 && m2.text);
  await page.locator('[data-v6-audio="stem"]').nth(4).click();
  await page.waitForTimeout(260);
  const m3 = await page.evaluate(() => (window.__TTS__.spoken || []).slice(-1)[0] || null);
  add('B4 减法读「十四减六等于多少」', m3 && m3.text === '十四减六等于多少', m3 && m3.text);
  await page.locator('[data-v6-audio="stem"]').nth(14).click();
  await page.waitForTimeout(260);
  const m4 = await page.evaluate(() => (window.__TTS__.spoken || []).slice(-1)[0] || null);
  add('B5 乘法读「二乘三表示下面哪个算式」', m4 && /二乘三/.test(m4.text), m4 && m4.text);
  await page.locator('[data-v6-audio="stem"]').nth(17).click();
  await page.waitForTimeout(260);
  const m5 = await page.evaluate(() => (window.__TTS__.spoken || []).slice(-1)[0] || null);
  add('B6 图形符号读「圆形三角形正方形」', m5 && /圆形三角形正方形/.test(m5.text) && !/[○△□]/.test(m5.text), m5 && m5.text);
  await page.screenshot({path: path.join(OUT, '03-math-audio-390x844.png'), fullPage: false});

  // ---------- 科学 ----------
  await page.goto(BASE + '/monthly-assessment.html?subject=sc', {waitUntil: 'domcontentloaded'});
  await page.waitForSelector('#paper .card', {timeout: 20000});
  add('C1 科学 20 题 + 80 个朗读按钮', (await page.locator('[data-v6-audio]').count()) === 80, await page.locator('[data-v6-audio]').count());
  await page.locator('[data-v6-audio="stem"]').nth(7).click();
  await page.waitForTimeout(260);
  const c1 = await page.evaluate(() => (window.__TTS__.spoken || []).slice(-1)[0] || null);
  add('C2 科学题干可朗读', c1 && c1.text.length > 6 && c1.lang === 'zh-CN', c1 && c1.text);
  await page.locator('[data-v6-audio="option"]').nth(0).click();
  await page.waitForTimeout(260);
  add('C3 科学选项可单独朗读', await page.evaluate(() => { const s = (window.__TTS__.spoken || []).slice(-1)[0]; return !!(s && s.text); }), await page.evaluate(() => (window.__TTS__.spoken || []).slice(-1)[0].text));
  await page.screenshot({path: path.join(OUT, '04-science-audio-390x844.png'), fullPage: false});

  // ---------- 补测页（语文指定日真实课程题）----------
  const dayInfo = await page.evaluate(() => {
    const S = window.V6_NOV_SCHEDULE;
    for (const d of (S.days || [])) { if ((d.subjects || []).indexOf('语文') >= 0 || (d.subjects || []).indexOf('语文') >= 0) return d.day; }
    return null;
  }).catch(() => null);
  const makeupDay = dayInfo || 1;
  await page.goto(BASE + '/makeup-assessment.html?subject=cn&day=' + makeupDay, {waitUntil: 'domcontentloaded'});
  await page.waitForTimeout(2200);
  const mkCards = await page.locator('#paper .card').count();
  const mkStems = await page.locator('[data-v6-audio="stem"]').count();
  const mkOpts = await page.locator('[data-v6-audio="option"]').count();
  const mkText = await page.evaluate(() => document.getElementById('title').textContent || '');
  add('D1 补测页可达（语文指定日）', /补课测评/.test(mkText), mkText.slice(0, 60));
  add('D2 补测题也有题干朗读按钮', mkCards > 0 && mkStems === mkCards, 'cards=' + mkCards + ' stems=' + mkStems);
  add('D3 补测选项朗读按钮 = 3×题数', mkOpts === mkCards * 3, 'opts=' + mkOpts + ' expect=' + (mkCards * 3));
  if (mkStems > 0) {
    await page.locator('[data-v6-audio="stem"]').first().click();
    await page.waitForTimeout(260);
    add('D4 补测题干可朗读', await page.evaluate(() => { const s = (window.__TTS__.spoken || []).slice(-1)[0]; return !!(s && s.lang === 'zh-CN' && s.text); }), await page.evaluate(() => (window.__TTS__.spoken || []).slice(-1)[0].text));
  } else add('D4 补测题干可朗读', false, 'no stems');
  await page.screenshot({path: path.join(OUT, '05-makeup-audio-390x844.png'), fullPage: true});

  // ---------- 英语页不改动 ----------
  await page.goto(BASE + '/english-monthly-assessment.html', {waitUntil: 'domcontentloaded'});
  await page.waitForTimeout(2000);
  const enAudio = await page.locator('[data-v6-audio]').count();
  const enText = await page.evaluate(() => document.body.innerText);
  add('E1 英语页未被注入朗读按钮（保持原样）', enAudio === 0, enAudio);
  add('E2 英语原卷仍是 20 题', /英语/.test(enText) && /20/.test(enText), (enText.split('\n')[0] || '').slice(0, 60));

  // ---------- 网络与错误 ----------
  const extCompleted = externalDone.filter(x => x.startsWith('FINISHED') || /^\d/.test(x)).length;
  add('F1 外部 CDN 请求实际完成=0（全部被 CSP 拦下）', extCompleted === 0, 'attempts=' + external.length + ' completed=' + extCompleted + ' ' + (external[0] || ''));
  add('F1b 未命中生产 CloudBase 域名', !external.concat(externalDone).some(u => /normal-goose|tcloudbase/.test(u)), null);
  // V6-MAKEUP-404-1（历史遗留，非本轮引入）：补测页引用的 cn-daily-supplement.js / english-day-bank.js
  // 在 V6 main f6981b0f 中并不存在（contents API 404），这两条 404 在任何环境都会出现。
  const KNOWN_404 = ['/cn-daily-supplement.js', '/english-day-bank.js'];
  const unexpected = bad.filter(x => !KNOWN_404.some(k => x.indexOf(k) >= 0));
  add('F2 同源 4xx/5xx 无新增（排除历史缺失脚本）', unexpected.length === 0, 'bad=' + bad.length + ' unexpected=' + unexpected.slice(0, 3).join(' | '));
  add('F2b 两条 404 已核为 V6 main 亦缺失的历史文件', bad.length === 2 && KNOWN_404.every(k => bad.some(x => x.indexOf(k) >= 0)), bad.join(' | '));
  add('F3 页面脚本错误=0', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  const realErrors = consoleErrors.filter(t => !/favicon|Content Security Policy|status of 404/.test(t));
  add('F4 控制台真实错误=0（已剔除历史 404 资源报错）', realErrors.length === 0, realErrors.slice(0, 3).join(' | '));

  const report = {
    base: BASE, ranAt: new Date().toISOString(),
    ttsEngine: 'controlled-stub (headless Chromium 无中文语音；真机声学=null)',
    checks, pass: checks.filter(c => c.ok).length, total: checks.length,
    spokenNote: '逐条朗读文本已记录在各 check 的 detail 字段（最终页为英语页，__TTS__ 已重建，故不再汇总）',
    external, externalDone, sameOriginBad: bad, consoleErrors: consoleErrors.slice(0, 10), pageErrors,
  };
  fs.writeFileSync(path.join(OUT, 'audio-probe.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log('\nRESULT ' + report.pass + '/' + report.total);
  await browser.close();
  process.exit(report.pass === report.total ? 0 : 1);
})().catch(e => { console.error('FATAL', e && (e.stack || e.message)); process.exit(2); });
