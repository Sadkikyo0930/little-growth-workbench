/**
 * tests/weekly-dec20-e2e.mjs
 *
 * Issue30 指令 7775630179（OWNER-ICE-STOP-HANDOFF-20261216）：
 * 12/27 周测仅补「新日期(2026-12-27 / 卷周 2026-12-20 / 第 6 次)真实前端」与「同步闸门」测试。
 * 纯隔离：本机静态站 + Playwright/Chromium，零生产请求、零云端写入、零外网请求（全部拦截计数）。
 *
 * 覆盖：
 *  N1–N6 真实前端新日期：入口文案/第 6 次、24 题逐题题干=服务端可信答案 WEEK5、全对 100 分、
 *         四科各 6/6、真实上传载荷 exam_date=2026-12-27 / paper_week=2026-12-20、
 *         同步元数据日期限定键、旧 12/20 轮次原样保留、零外网/零页面错误
 *  G1–G4 同步闸门（自动同步通道）：12/27 合法卷写入 1 次；同日错题库/错卷周/非周日/不足24题/
 *         重复 idx/空题/未发布未来卷全部拦截；旧 12/20 合法轮次与新 12/27 轮次共存互不覆盖
 *  G5–G6 同步闸门（手动同步入口 family-sync.html）：新日期真实完整卷正例计入；新日期 4 类负例全部过滤
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..', 'v6');
const SQL_PATH = path.join(here, '..', 'db', 'candidates', '20261216_r5_weekly_dec20_paper_20261220.sql');
const SQL_TXT = fs.readFileSync(SQL_PATH, 'utf8');
const ALL_KEYS = JSON.parse(/SELECT '(.+?)'::jsonb;/.exec(SQL_TXT)[1]);
const KEY5 = ALL_KEYS['2026-12-20'];
if (!KEY5) { console.log('DEC20_E2E_FAIL no 2026-12-20 key in SQL'); process.exit(1); }
const KEY5_BY_Q = new Map();
for (const sub of ['cn', 'ma', 'en', 'sc']) {
  for (const q of KEY5[sub]) KEY5_BY_Q.set(q.question, q);
}

const require = createRequire('file:///E:/塔防/work/frag-20261213/');
const SUBJ = ['cn', 'ma', 'en', 'sc'];
function bankQ(bank) {
  return Array.from({ length: 24 }, (_, i) => ({ id: SUBJ[i % 4], idx: Math.floor(i / 4), bank: bank === 'base' ? '' : bank }));
}
function allCorrectAns(n) {
  const out = {};
  for (let i = 0; i < n; i++) out[i] = { subject: SUBJ[i % 4], selected: 0, correct: true, question: 'q' + i, chosen: 'x', answer: 'x', explanation: '' };
  return out;
}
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
const LOCAL_ORIGIN = 'http://127.0.0.1:' + server.address().port;

const browser = await playwright.chromium.launch({ executablePath: fs.existsSync(CHROMIUM) ? CHROMIUM : undefined, headless: true });
const results = [];
function chk(name, cond, detail) { results.push({ name, ok: !!cond, detail: detail === undefined ? '' : String(detail) }); }

async function openDay(today, seed, opts) {
  opts = opts || {};
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(({ today, seed, opts }) => {
    window.__V6_WEEKLY_TEST_TODAY__ = today;
    try { if (!localStorage.getItem('r5_device')) localStorage.setItem('r5_device', 'dev0123456789abcd'); } catch (e) {}
    if (seed) { try { localStorage.setItem('growth-workbench-v6-adaptive-2', JSON.stringify(seed)); } catch (e) {} }
    if (opts.extraStorage) { try { Object.keys(opts.extraStorage).forEach(k => localStorage.setItem(k, opts.extraStorage[k])); } catch (e) {} }
    if (opts.cloudbaseStub) {
      window.cloudbase = { init: function () { return { auth: {
        getSession: async function () { return { data: { session: { user: { id: 'user-1' }, access_token: 'test-token' } } }; },
        getAccessToken: async function () { return { accessToken: 'test-token' }; }
      } }; } };
    }
  }, { today, seed, opts });
  const page = await ctx.newPage();
  const posts = [];
  const rdb = { inserts: [], rows: [] };
  const external = [];
  // 先注册兜底拦截（后注册的专用路由优先命中）；external 记录所有被拦截/模拟的外部地址，绝不真实发出。
  await page.route('**/*', async route => {
    const u = route.request().url();
    if (u.startsWith(LOCAL_ORIGIN) || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
    external.push(u);
    return route.abort();
  });
  await page.route('**/v1/child/**', async route => {
    posts.push({ url: route.request().url(), body: route.request().postData() });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'NOT_STARTED' }) });
  });
  if (opts.mockRdb) {
    await page.route('**/v1/rdb/rest/**', async route => {
      const req = route.request();
      const u = new URL(req.url());
      const table = u.pathname.split('/').pop();
      if (table === 'growth_family_members') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ family_id: 'little-growth-family-001', user_id: 'user-1', member_role: 'owner' }]) });
        return;
      }
      if (table === 'growth_learning_records') {
        if (req.method() === 'POST') {
          let body = [];
          try { body = JSON.parse(req.postData() || '[]'); } catch (e) {}
          if (!Array.isArray(body)) body = [body];
          rdb.inserts.push(...body);
          rdb.rows.push(...body);
          await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(body) });
          return;
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rdb.rows) });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
    });
  }
  const errors = [];
  page.on('pageerror', e => errors.push(String(e && e.message || e)));
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForTimeout(600);
  return { ctx, page, posts, errors, rdb, external };
}
async function openManualSync(seed) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript(({ seed }) => {
    try {
      localStorage.setItem('growth-workbench-v6-adaptive-2', JSON.stringify(seed));
      localStorage.setItem('v6-family-sync-baseline-20261105', JSON.stringify({ start: '2026-11-25T00:00:00.000Z', answerCount: 0 }));
      localStorage.setItem('v6-family-sync-device-id', 'abcdef0123456789');
    } catch (e) {}
  }, { seed });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e && e.message || e)));
  await page.route('**/*', route => {
    const u = route.request().url();
    if (u.startsWith(LOCAL_ORIGIN) || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
    return route.abort();
  });
  await page.goto(BASE.replace('/index.html', '/family-sync.html'), { waitUntil: 'load' });
  await page.waitForTimeout(600);
  return { ctx, localText: await txt(page, '#local'), pendingText: (await txt(page, '#pending')).trim(), errors };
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

/* ================= N1–N6 真实前端：2026-12-27 第 6 次正式周测（卷周 2026-12-20 / week5） ================= */
{
  const day = '2026-12-27';
  const legacy1220 = {
    week: '2026-12-13', examDate: '2026-12-20', attemptId: 'legacy-1220-keep', createdAt: '2026-12-20T02:00:00.000Z',
    questions: bankQ('week4'), answers: allCorrectAns(24), finishedAt: '2026-12-20T03:00:00.000Z'
  };
  const seed = { records: [], finished: {}, sessions: {}, started: null, weeklyExams: { '2026-12-13@2026-12-20': legacy1220 } };
  const { ctx, page, posts, errors, external } = await openDay(day, seed);
  const onExam = await goExam(page);
  chk('N1 2026-12-27 进入周测页', onExam === true, String(onExam));
  const intro = await txt(page, '#weeklyIntro');
  chk('N1 入口文案含 12月27日 与 第 6 次', intro.includes('12月27日') && intro.includes('第 6 次'), intro);
  chk('N1 开始按钮可见且为「开始本周测评」', (await hidden(page, '#weeklyStart')) === false && (await txt(page, '#weeklyStart')).includes('开始本周测评'), await txt(page, '#weeklyStart'));
  await page.evaluate(() => document.getElementById('weeklyStart').click());
  await page.waitForTimeout(350);
  const prog0 = await txt(page, '#weeklyProgress');
  chk('N2 顶部 = 12月27日 · 第 6 次正式周测 · 本周正式测评 · 第 1 / 24 题', prog0.startsWith('12月27日 · 第 6 次正式周测') && prog0.includes('本周正式测评') && prog0.includes('第 1 / 24 题'), prog0);
  // 逐题真实点击作答：校验每道题干与服务端 2026-12-20 可信答案逐字一致
  let allMatch = true, firstQ = '', badQ = '', answered = 0;
  for (let i = 0; i < 24; i++) {
    const q = await txt(page, '#weeklyQuestion');
    if (i === 0) firstQ = q;
    const row = KEY5_BY_Q.get(q);
    const prog = await txt(page, '#weeklyProgress');
    if (!row || !prog.includes('第 ' + (i + 1) + ' / 24 题') || !prog.startsWith('12月27日 · 第 6 次正式周测')) { allMatch = false; badQ = JSON.stringify({ i, q, prog }); break; }
    const ok = await page.evaluate(s => {
      const b = document.querySelector('.weekly-choice[data-choice="' + s + '"]');
      if (!b) return false;
      b.click();
      return true;
    }, row.answer);
    if (!ok) { allMatch = false; badQ = 'no choice at ' + i; break; }
    await page.waitForTimeout(35);
    const last = i === 23;
    await page.evaluate(() => { const n = document.getElementById('weeklyNext'); if (n) n.click(); });
    await page.waitForTimeout(last ? 550 : 35);
    answered++;
  }
  chk('N3 真实前端 24 题逐题题干=服务端可信答案且全部可作答', allMatch && answered === 24, badQ + ' answered=' + answered + ' first=' + firstQ);
  const result = await txt(page, '#weeklyResult');
  chk('N3 结果页 24 / 24（100分）且四科均为 6 / 6 · 100%', result.includes('24 / 24') && result.includes('100分') && (result.match(/6 \/ 6 · 100%/g) || []).length === 4, result.slice(0, 220));

  const bank = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}');
    const we = s.weeklyExams || {};
    const key = Object.keys(we).find(k => we[k] && we[k].week === '2026-12-20' && we[k].examDate === '2026-12-27');
    const r = key ? we[key] : null;
    return r ? { key, questions: r.questions, examDate: r.examDate, week: r.week, attemptId: r.attemptId } : null;
  });
  chk('N2 新轮次落盘（普通槽 2026-12-20 或日期限定槽，week=2026-12-20 / examDate=2026-12-27 / attempt_id 非空）',
    !!bank && (bank.key === '2026-12-20' || bank.key === '2026-12-20@2026-12-27') && bank.week === '2026-12-20' && bank.examDate === '2026-12-27' && !!bank.attemptId, JSON.stringify(bank && { key: bank.key, week: bank.week, examDate: bank.examDate, id: bank.attemptId }));
  const qSeq = (bank && bank.questions || []).map(q => q.id + ':' + q.idx + ':' + q.bank).join(',');
  const expectSeq = Array.from({ length: 24 }, (_, i) => SUBJ[i % 4] + ':' + Math.floor(i / 4) + ':week5').join(',');
  chk('N2 24 题顺序/索引/题库 = week5（四科各 6 题）', qSeq === expectSeq, qSeq.slice(0, 160));

  const uploads = posts.filter(p => p.url.includes('/v1/child/weekly-assessment-upload'));
  chk('N4 仅 1 次正式上传', uploads.length === 1, JSON.stringify(posts.map(p => p.url)));
  if (uploads.length === 1) {
    const body = JSON.parse(uploads[0].body);
    chk('N4 上传 exam_date=2026-12-27 / paper_week=2026-12-20 / attempt_id 与本地一致',
      body.exam_date === '2026-12-27' && body.paper_week === '2026-12-20' && body.attempt_id === (bank && bank.attemptId), JSON.stringify({ d: body.exam_date, w: body.paper_week, id: body.attempt_id }));
    chk('N4 上传 rounds=四科×6题', Array.isArray(body.rounds) && body.rounds.length === 4 && body.rounds.every(r => Array.isArray(r.answers) && r.answers.length === 6), JSON.stringify((body.rounds || []).map(r => r.answers && r.answers.length)));
    let payloadOk = Array.isArray(body.rounds) && body.rounds.length === 4;
    if (payloadOk) {
      for (let s = 0; s < 4; s++) {
        const sid = SUBJ[s];
        for (let i = 0; i < 6; i++) {
          const a = body.rounds[s].answers[i];
          const k = KEY5[sid][i];
          if (!a || a.index !== i || a.question !== k.question || a.selected !== k.answer) payloadOk = false;
        }
      }
    }
    chk('N4 上传题干/索引/选项逐题与可信答案一致', payloadOk, '');
  }
  const meta = await page.evaluate(() => JSON.parse(localStorage.getItem('v6-weekly-upload-v1:2026-12-20@2026-12-27') || 'null'));
  chk('N5 同步元数据写入日期限定键 2026-12-20@2026-12-27（SYNCED / examDate=2026-12-27）',
    !!meta && meta.examDate === '2026-12-27' && meta.state === 'SYNCED' && meta.attemptId === (bank && bank.attemptId), JSON.stringify(meta && { examDate: meta.examDate, state: meta.state, attemptId: meta.attemptId }));
  const after = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}');
    const we = s.weeklyExams || {};
    const key = Object.keys(we).find(k => we[k] && we[k].week === '2026-12-20' && we[k].examDate === '2026-12-27');
    return { old: we['2026-12-13@2026-12-20'], fresh: key ? we[key] : null };
  });
  chk('N5 旧 12/20 已完成轮次原样保留（不被覆盖）',
    !!after.old && after.old.attemptId === 'legacy-1220-keep' && after.old.examDate === '2026-12-20' && after.old.finishedAt === legacy1220.finishedAt && Object.keys(after.old.answers || {}).length === 24,
    JSON.stringify(after.old && { id: after.old.attemptId, d: after.old.examDate, fin: after.old.finishedAt }));
  chk('N5 新 12/27 轮次完成持久化（24 题作答 + finishedAt + attempt_id 不同）',
    !!after.fresh && after.fresh.attemptId !== 'legacy-1220-keep' && Object.keys(after.fresh.answers || {}).length === 24 && !!after.fresh.finishedAt,
    JSON.stringify(after.fresh && { id: after.fresh.attemptId, n: Object.keys(after.fresh.answers || {}).length, fin: after.fresh.finishedAt }));
  chk('N6 无脚本错误（外部请求全部被本地拦截，未真实外发）', errors.length === 0, errors.join('|') + ' interceptedExternal=' + JSON.stringify(external.slice(0, 6)));
  await ctx.close();
}

/* ================= G1–G4 自动同步通道闸门（新日期） ================= */
{
  const old1220 = {
    week: '2026-12-13', examDate: '2026-12-20', attemptId: 'old-1220-valid', createdAt: '2026-12-20T03:00:00.000Z',
    questions: bankQ('week4'), answers: allCorrectAns(24), finishedAt: '2026-12-20T04:00:00.000Z'
  };
  const validNew = {
    week: '2026-12-20', examDate: '2026-12-27', attemptId: 'valid-1227-aaa', createdAt: '2026-12-27T03:00:00.000Z',
    questions: bankQ('week5'), answers: allCorrectAns(24), finishedAt: '2026-12-27T04:00:00.000Z'
  };
  const wrongBankNew = {
    week: '2026-12-20', examDate: '2026-12-27', attemptId: 'wrongbank-1227-bbb', createdAt: '2026-12-27T03:00:00.000Z',
    questions: bankQ('week4'), answers: allCorrectAns(24), finishedAt: '2026-12-27T04:00:00.000Z'
  };
  const wrongWeekNew = {
    week: '2026-12-13', examDate: '2026-12-27', attemptId: 'wrongweek-1227-ccc', createdAt: '2026-12-27T03:00:00.000Z',
    questions: bankQ('week4'), answers: allCorrectAns(24), finishedAt: '2026-12-27T04:00:00.000Z'
  };
  const nonSunday = {
    week: '2026-12-20', examDate: '2026-12-26', attemptId: 'nonsunday-1226-ddd', createdAt: '2026-12-26T03:00:00.000Z',
    questions: bankQ('week5'), answers: allCorrectAns(24), finishedAt: '2026-12-26T04:00:00.000Z'
  };
  const incompleteAns = {
    week: '2026-12-20', examDate: '2026-12-27', attemptId: 'incomplete-1227-eee', createdAt: '2026-12-27T03:00:00.000Z',
    questions: bankQ('week5'), answers: { 0: { subject: 'cn', selected: 0, correct: true } }, finishedAt: '2026-12-27T04:00:00.000Z'
  };
  const dupQs = bankQ('week5'); dupQs[23] = { id: 'sc', idx: 0, bank: 'week5' };
  const dupIdx = {
    week: '2026-12-20', examDate: '2026-12-27', attemptId: 'dup-1227-fff', createdAt: '2026-12-27T03:00:00.000Z',
    questions: dupQs, answers: allCorrectAns(24), finishedAt: '2026-12-27T04:00:00.000Z'
  };
  const emptyQs = {
    week: '2026-12-20', examDate: '2026-12-27', attemptId: 'empty-1227-ggg', createdAt: '2026-12-27T03:00:00.000Z',
    questions: [], answers: allCorrectAns(24), finishedAt: '2026-12-27T04:00:00.000Z'
  };
  const futurePaper = {
    week: '2026-12-27', examDate: '2027-01-03', attemptId: 'future-0103-hhh', createdAt: '2027-01-03T03:00:00.000Z',
    questions: bankQ('week5'), answers: allCorrectAns(24), finishedAt: '2027-01-03T04:00:00.000Z'
  };
  const seed = {
    records: [], finished: {}, sessions: {}, started: null,
    weeklyExams: {
      'old@1220': old1220, 'new@1227': validNew,
      'neg@wrongbank': wrongBankNew, 'neg@wrongweek': wrongWeekNew, 'neg@nonsunday': nonSunday,
      'neg@incomplete': incompleteAns, 'neg@dup': dupIdx, 'neg@empty': emptyQs, 'neg@future': futurePaper
    }
  };
  const extraStorage = {
    'v6-family-auto-sync-enabled': 'yes',
    'v6-family-sync-baseline-20261105': JSON.stringify({ start: '2026-12-01T00:00:00.000Z', answerCount: 0 }),
    'v6-family-sync-device-id': 'abcdef0123456789'
  };
  const { ctx, page, rdb, errors, external } = await openDay('2026-12-27', seed, { cloudbaseStub: true, mockRdb: true, extraStorage });
  for (let i = 0; i < 30 && rdb.inserts.filter(r => r.record_type === 'weekly-exam').length < 2; i++) await page.waitForTimeout(200);
  await page.waitForTimeout(700);
  const weeklyRows = rdb.inserts.filter(r => r.record_type === 'weekly-exam');
  const newRows = weeklyRows.filter(r => r.record_data && r.record_data.exam_date === '2026-12-27');
  chk('G1 自动同步写入 12/27 合法记录 1 次（record_id=…-weekly-2026-12-20）',
    newRows.length === 1 && newRows[0].record_id === 'v6-abcdef0123456789-weekly-2026-12-20' && newRows[0].record_data.week === '2026-12-20' && newRows[0].record_data.attempt_id === 'valid-1227-aaa',
    JSON.stringify(weeklyRows.map(r => ({ id: r.record_id, d: r.record_data && r.record_data.exam_date, a: r.record_data && r.record_data.attempt_id }))));
  chk('G1 合法记录携带完整 24 题作答', newRows.length === 1 && Object.keys(newRows[0].record_data.answers || {}).length === 24, newRows[0] && Object.keys(newRows[0].record_data.answers || {}).length);
  const badIds = ['wrongbank-1227-bbb', 'wrongweek-1227-ccc', 'nonsunday-1226-ddd', 'incomplete-1227-eee', 'dup-1227-fff', 'empty-1227-ggg', 'future-0103-hhh'];
  chk('G2 新日期全部负例零上传（错题库/错卷周/非周日/不足24题/重复idx/空题/未发布未来卷）',
    !weeklyRows.some(r => badIds.includes(r.record_data && r.record_data.attempt_id)), JSON.stringify(weeklyRows.map(r => r.record_data && r.record_data.attempt_id)));
  const oldRows = weeklyRows.filter(r => r.record_data && r.record_data.exam_date === '2026-12-20');
  chk('G3 旧 12/20 合法轮次仍上传且与新 12/27 轮次共存（不同 record_id）',
    oldRows.length === 1 && oldRows[0].record_id === 'v6-abcdef0123456789-weekly-2026-12-13' && oldRows[0].record_data.attempt_id === 'old-1220-valid' && weeklyRows.length === 2,
    JSON.stringify(weeklyRows.map(r => ({ id: r.record_id, a: r.record_data && r.record_data.attempt_id }))));
  chk('G3 自动同步后本机新/旧轮次原样保留',
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}');
      const we = s.weeklyExams || {};
      return we['new@1227'] && we['new@1227'].attemptId === 'valid-1227-aaa' && we['old@1220'] && we['old@1220'].attemptId === 'old-1220-valid';
    }), '');
  chk('G4 无脚本错误（外部请求全部被本地模拟/拦截，未真实外发）', errors.filter(e => !/Failed to fetch|NetworkError/i.test(e)).length === 0, errors.join('|') + ' interceptedExternal=' + JSON.stringify(external.slice(0, 6)));
  await ctx.close();
}

/* ================= G5–G6 手动同步入口闸门（新日期） ================= */
{
  const validNew = {
    week: '2026-12-20', examDate: '2026-12-27', attemptId: 'manual-valid-1227', createdAt: '2026-12-27T03:00:00.000Z',
    questions: bankQ('week5'), answers: allCorrectAns(24), finishedAt: '2026-12-27T04:00:00.000Z'
  };
  const seed = { records: [], finished: {}, sessions: {}, started: null, weeklyExams: { m1: validNew } };
  const { ctx, localText, pendingText, errors } = await openManualSync(seed);
  chk('G5 手动同步入口计入 12/27 新日期真实完整卷（待同步 1 条）', pendingText === '1' && localText.includes('可同步记录：1 条'), JSON.stringify({ pendingText, localText: localText.slice(0, 120) }));
  chk('G5 无页面脚本错误', errors.length === 0, errors.join('|'));
  await ctx.close();
}
{
  const validNew = {
    week: '2026-12-20', examDate: '2026-12-27', attemptId: 'manual-valid-1227b', createdAt: '2026-12-27T03:00:00.000Z',
    questions: bankQ('week5'), answers: allCorrectAns(24), finishedAt: '2026-12-27T04:00:00.000Z'
  };
  const wrongBank = {
    week: '2026-12-20', examDate: '2026-12-27', attemptId: 'manual-wrongbank-1227', createdAt: '2026-12-27T03:00:00.000Z',
    questions: bankQ('week4'), answers: allCorrectAns(24), finishedAt: '2026-12-27T04:00:00.000Z'
  };
  const wrongWeek = {
    week: '2026-12-13', examDate: '2026-12-27', attemptId: 'manual-wrongweek-1227', createdAt: '2026-12-27T03:00:00.000Z',
    questions: bankQ('week4'), answers: allCorrectAns(24), finishedAt: '2026-12-27T04:00:00.000Z'
  };
  const nonSunday = {
    week: '2026-12-20', examDate: '2026-12-26', attemptId: 'manual-nonsunday-1226', createdAt: '2026-12-26T03:00:00.000Z',
    questions: bankQ('week5'), answers: allCorrectAns(24), finishedAt: '2026-12-26T04:00:00.000Z'
  };
  const incomplete = {
    week: '2026-12-20', examDate: '2026-12-27', attemptId: 'manual-incomplete-1227', createdAt: '2026-12-27T03:00:00.000Z',
    questions: bankQ('week5'), answers: { 0: { subject: 'cn', selected: 0, correct: true } }, finishedAt: '2026-12-27T04:00:00.000Z'
  };
  const seed = {
    records: [], finished: {}, sessions: {}, started: null,
    weeklyExams: { m1: validNew, n1: wrongBank, n2: wrongWeek, n3: nonSunday, n4: incomplete }
  };
  const { ctx, localText, pendingText, errors } = await openManualSync(seed);
  chk('G6 手动同步仅 1 条新日期合法卷可同步（4 类新日期负例全部过滤）', pendingText === '1' && localText.includes('可同步记录：1 条') && localText.includes('5 份已完成周测'), JSON.stringify({ pendingText, localText: localText.slice(0, 160) }));
  chk('G6 无页面脚本错误', errors.length === 0, errors.join('|'));
  await ctx.close();
}

await browser.close();
server.close();
const bad = results.filter(r => !r.ok);
for (const r of results) console.log((r.ok ? 'ok  ' : 'FAIL') + ' ' + r.name + (r.ok ? '' : '  << ' + r.detail));
console.log('\nRESULT ' + (results.length - bad.length) + '/' + results.length + (bad.length ? ' FAILED' : ' ALL_OK'));
process.exit(bad.length ? 1 : 0);
