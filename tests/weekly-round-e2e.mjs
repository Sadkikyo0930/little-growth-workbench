/**
 * tests/weekly-round-e2e.mjs
 *
 * Issue #15 / Issue30 指令 7758291176 周测修复的真实 Chromium 验收
 * （本机隔离静态站，零生产请求、零云端写入）。
 *
 * 覆盖：
 *  E1–E3 已发布卷（11/22、11/29、12/06）：顶部真实日期 + 第 N 次正式周测、不得复活旧周次文案
 *  E4    未发布卷 12/13（卷周 12/06）：fail-closed + 旧卷试做
 *  E5    12/20 新卷（卷周 12/13，候选已发布）：正常开始、24 题全对判分、真实上传载荷
 *  E6    非周日入口不开
 *  E7    旧键未完成轮次换键后仍可继续、attempt_id 不变；完成复习卷零上传
 *  E8    相邻周碰撞：旧 12/13 已完成轮次与 12/20 新轮次共存、互不覆盖、新 attempt_id
 *  E9    家庭自动同步通道：未发布旧轮次零上传、已发布合法轮次按新身份上传
 *  E10   旧键 12/13 已完成轮次不进入最佳成绩、不参与 12/20 上传
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..', 'v6');
const SQL_PATH = path.join(here, '..', 'db', 'candidates', '20261216_r5_weekly_dec_paper_20261213.sql');
const SQL_TXT = fs.readFileSync(SQL_PATH, 'utf8');
const ALL_KEYS = JSON.parse(/SELECT '(.+?)'::jsonb;/.exec(SQL_TXT)[1]);
const DEC_KEY = ALL_KEYS['2026-12-13'];
const KEY_BY_Q = new Map();
for (const sub of ['cn', 'ma', 'en', 'sc']) {
  for (const q of DEC_KEY[sub]) KEY_BY_Q.set(q.question, q);
}

const require = createRequire('file:///E:/塔防/work/frag-20261213/');
const SUBJ = ['cn', 'ma', 'en', 'sc'];
function bankQ(bank) {
  return Array.from({ length: 24 }, (_, i) => ({ id: SUBJ[i % 4], idx: Math.floor(i / 4), bank: bank === 'base' ? '' : bank }));
}
function ansBySubject(correctCounts) {
  const out = {};
  for (let i = 0; i < 24; i++) {
    const sid = SUBJ[i % 4];
    const ordinal = Math.floor(i / 4);
    out[i] = { subject: sid, selected: 0, correct: ordinal < (correctCounts[sid] || 0), question: 'q' + i, chosen: 'x', answer: 'x', explanation: '' };
  }
  return out;
}
function histAttempt(id, week, examDate, questions, answers, finishedAt) {
  const a = { week, attemptId: id, createdAt: finishedAt, finishedAt, questions, answers: answers || {} };
  if (examDate !== undefined) a.examDate = examDate;
  return a;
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
  return { ctx, page, posts, errors, rdb };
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

async function answerAll(page, choose) {
  // choose(i, questionText) -> selected index (0..2)
  for (let i = 0; i < 24; i++) {
    const q = await txt(page, '#weeklyQuestion');
    const sel = choose(i, q);
    const ok = await page.evaluate(s => {
      const b = document.querySelector('.weekly-choice[data-choice="' + s + '"]');
      if (!b) return false;
      b.click();
      return true;
    }, sel);
    if (!ok) return { ok: false, at: i, q: q };
    await page.waitForTimeout(30);
    const last = i === 23;
    await page.evaluate(() => { const n = document.getElementById('weeklyNext'); if (n) n.click(); });
    await page.waitForTimeout(last ? 450 : 30);
  }
  return { ok: true };
}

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

/* ---------------- E4 未发布卷 12/13（卷周 12/06）：fail-closed + 旧卷试做 ---------------- */
{
  const day = '2026-12-13';
  const { ctx, page, errors } = await openDay(day);
  const onExam = await goExam(page);
  chk(day + ' 进入周测页', onExam === true, String(onExam));
  const intro = await txt(page, '#weeklyIntro');
  chk(day + ' 明确告知正式卷未发布', intro.includes('尚未发布') && intro.includes('第 4 次'), intro);
  chk(day + ' 不允许开始新正式测评', (await hidden(page, '#weeklyStart')) === true, 'hidden=' + await hidden(page, '#weeklyStart'));
  chk(day + ' 无新卷时不得出“第 1 / 24 题”', (await txt(page, '#weeklyProgress')).includes('/') === false, await txt(page, '#weeklyProgress'));
  await page.evaluate(() => document.getElementById('weeklyPreview').click());
  await page.waitForTimeout(300);
  const prog = await txt(page, '#weeklyProgress');
  chk(day + ' 旧卷试做标注家长试做', prog.includes('家长试做'), prog);
  chk(day + ' 旧卷试做不冒充正式周', !prog.includes('正式测评'), prog);
  chk(day + ' 无脚本错误', errors.length === 0, errors.join('|'));
  await ctx.close();
}

/* ---------------- E5 12/20 新卷（卷周 12/13 候选已发布）：正常开始 + 全对判分 + 上传载荷 ---------------- */
{
  const day = '2026-12-20';
  const { ctx, page, posts, errors } = await openDay(day);
  const onExam = await goExam(page);
  chk(day + ' 进入周测页', onExam === true, String(onExam));
  const intro = await txt(page, '#weeklyIntro');
  chk(day + ' 入口文案含 12月20日与第 5 次', intro.includes('12月20日') && intro.includes('第 5 次'), intro);
  chk(day + ' 开始按钮可见且为新卷', (await hidden(page, '#weeklyStart')) === false && (await txt(page, '#weeklyStart')).includes('开始本周测评'), await txt(page, '#weeklyStart'));
  await page.evaluate(() => document.getElementById('weeklyStart').click());
  await page.waitForTimeout(300);
  const prog = await txt(page, '#weeklyProgress');
  chk(day + ' 顶部 = 12月20日 · 第 5 次正式周测', prog.startsWith('12月20日 · 第 5 次正式周测'), prog);
  chk(day + ' 标记为本周正式测评', prog.includes('本周正式测评'), prog);
  const ans = await answerAll(page, (i, q) => {
    const row = KEY_BY_Q.get(q);
    return row ? row.answer : 0;
  });
  chk(day + ' 24 题作答流程完成', ans.ok === true, JSON.stringify(ans));
  await page.waitForTimeout(500);
  const result = await txt(page, '#weeklyResult');
  chk(day + ' 结果页显示 24 / 24（100分）', result.includes('24 / 24') && result.includes('100分'), result.slice(0, 160));
  chk(day + ' 四科均为 6 / 6 · 100%', (result.match(/6 \/ 6 · 100%/g) || []).length === 4, result.slice(0, 400));
  const uploads = posts.filter(p => p.url.includes('/v1/child/weekly-assessment-upload'));
  chk(day + ' 仅 1 次正式上传', uploads.length === 1, JSON.stringify(posts.map(p => p.url)));
  if (uploads.length === 1) {
    const body = JSON.parse(uploads[0].body);
    chk(day + ' 上传 exam_date=2026-12-20', body.exam_date === '2026-12-20', body.exam_date);
    chk(day + ' 上传 paper_week=2026-12-13', body.paper_week === '2026-12-13', body.paper_week);
    chk(day + ' 上传 rounds=4科×6题', Array.isArray(body.rounds) && body.rounds.length === 4 && body.rounds.every(r => r.answers && r.answers.length === 6), JSON.stringify(body.rounds && body.rounds.map(r => r.answers && r.answers.length)));
    let allMatch = true;
    if (Array.isArray(body.rounds)) {
      for (const r of body.rounds) {
        for (let i = 0; i < (r.answers || []).length; i++) {
          const a = r.answers[i];
          const row = KEY_BY_Q.get(a.question);
          if (!row || a.index !== i || a.selected !== row.answer) allMatch = false;
        }
      }
    }
    chk(day + ' 上传每题题干/索引与可信答案一致', allMatch, '');
  }
  const meta = await page.evaluate(() => JSON.parse(localStorage.getItem('v6-weekly-upload-v1:2026-12-13@2026-12-20') || 'null'));
  chk(day + ' 同步元数据写入日期限定键', !!meta && meta.examDate === '2026-12-20' && meta.state === 'SYNCED', JSON.stringify(meta && { examDate: meta.examDate, state: meta.state, attemptId: meta.attemptId }));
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

/* ---------------- E7 旧键未完成轮次：换键后可继续、attempt_id 不变、完成复习卷零上传 ---------------- */
{
  const legacyAttempt = 'legacy-attempt-1213';
  const seed = {
    records: [], finished: {}, sessions: {}, started: null,
    weeklyExams: {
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
  const weeklyPosts = () => posts.filter(p => /weekly-assessment/.test(p.url));
  chk('E7 未发布卷不上传云端', weeklyPosts().length === 0, JSON.stringify(weeklyPosts()).slice(0, 200));
  const ans = await answerAll(page, () => 0);
  chk('E7 复习卷 24 题可完成', ans.ok === true, JSON.stringify(ans));
  await page.waitForTimeout(400);
  chk('E7 完成复习卷后仍零上传', weeklyPosts().length === 0, JSON.stringify(weeklyPosts().map(p => p.url)));
  const meta = await page.evaluate(() => ({
    meta: JSON.parse(localStorage.getItem('v6-weekly-upload-v1:2026-12-13@2026-12-13') || 'null'),
    legacyFinished: (JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}').weeklyExams || {})['2026-12-13'].finishedAt
  }));
  chk('E7 完成复习卷写 PAPER_NOT_PUBLISHED 且不改 attempt', !!meta.meta && meta.meta.state === 'PAPER_NOT_PUBLISHED' && meta.meta.attemptId === legacyAttempt, JSON.stringify(meta));
  chk('E7 无脚本错误', errors.length === 0, errors.join('|'));
  await ctx.close();
}

/* ---------------- E8 相邻周碰撞：旧 12/13 已完成 vs 新 12/20 ---------------- */
{
  const legacyAttempt = 'legacy-finished-1213';
  const legacyExam = {
    week: '2026-12-13', examDate: '2026-12-13', attemptId: legacyAttempt, createdAt: '2026-12-13T11:00:00.000Z',
    questions: Array.from({ length: 24 }, (_, i) => ({ id: ['cn', 'ma', 'en', 'sc'][i % 4], idx: 0, bank: '' })),
    answers: Object.fromEntries(Array.from({ length: 24 }, (_, i) => [i, { subject: ['cn', 'ma', 'en', 'sc'][i % 4], selected: 0, correct: true, question: 'legacy', chosen: 'x', answer: 'x', explanation: '' }])),
    finishedAt: '2026-12-13T11:30:00.000Z'
  };
  const seed = { records: [], finished: {}, sessions: {}, started: null, weeklyExams: { '2026-12-13': legacyExam } };
  const { ctx, page, posts, errors } = await openDay('2026-12-20', seed);
  await goExam(page);
  const intro = await txt(page, '#weeklyIntro');
  chk('E8 12/20 入口显示第 5 次', intro.includes('12月20日') && intro.includes('第 5 次'), intro);
  chk('E8 相邻旧轮次不阻止新卷开始', (await hidden(page, '#weeklyStart')) === false && (await txt(page, '#weeklyStart')).includes('开始本周测评'), await txt(page, '#weeklyStart'));
  await page.evaluate(() => document.getElementById('weeklyStart').click());
  await page.waitForTimeout(300);
  const prog = await txt(page, '#weeklyProgress');
  chk('E8 新轮次头部 = 12月20日 · 第 5 次', prog.startsWith('12月20日 · 第 5 次正式周测'), prog);
  const state = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}');
    const we = s.weeklyExams || {};
    return { keys: Object.keys(we), old: we['2026-12-13'], fresh: we['2026-12-13@2026-12-20'] };
  });
  chk('E8 旧键对象原样保留（attempt_id/finishedAt/认证答案不变）', !!state.old && state.old.attemptId === legacyAttempt && state.old.finishedAt === legacyExam.finishedAt && state.old.examDate === '2026-12-13' && Object.keys(state.old.answers || {}).length === 24, JSON.stringify({ old: state.old && { attemptId: state.old.attemptId, examDate: state.old.examDate, finishedAt: state.old.finishedAt } }));
  chk('E8 新轮次写入日期限定槽且 attempt_id 不同', !!state.fresh && state.fresh.attemptId !== legacyAttempt && state.fresh.week === '2026-12-13' && state.fresh.examDate === '2026-12-20', JSON.stringify(state.fresh && { attemptId: state.fresh.attemptId, week: state.fresh.week, examDate: state.fresh.examDate }));
  const ans = await answerAll(page, (i, q) => 0);
  chk('E8 新卷 24 题流程完成', ans.ok === true, JSON.stringify(ans));
  await page.waitForTimeout(500);
  const uploads = posts.filter(p => p.url.includes('/v1/child/weekly-assessment-upload'));
  chk('E8 仅上传新轮次 1 次', uploads.length === 1, JSON.stringify(uploads.map(u => u.body && JSON.parse(u.body).attempt_id)));
  if (uploads.length === 1) {
    const b = JSON.parse(uploads[0].body);
    chk('E8 上传 attempt_id 为新 attempt，不是旧 12/13', b.attempt_id === state.fresh.attemptId && b.attempt_id !== legacyAttempt && b.exam_date === '2026-12-20' && b.paper_week === '2026-12-13', JSON.stringify({ attempt_id: b.attempt_id, exam_date: b.exam_date, paper_week: b.paper_week }));
  }
  const after = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}');
    return { legacy: (s.weeklyExams || {})['2026-12-13'] };
  });
  chk('E8 上传后旧轮次仍原样保留', !!after.legacy && after.legacy.attemptId === legacyAttempt && after.legacy.finishedAt === legacyExam.finishedAt && Object.keys(after.legacy.answers || {}).length === 24, JSON.stringify(after.legacy && { attemptId: after.legacy.attemptId, finishedAt: after.legacy.finishedAt }));
  chk('E8 无脚本错误', errors.length === 0, errors.join('|'));
  await ctx.close();
}

/* ---------------- E9 家庭自动同步通道：未发布/旧键轮次零上传，合法已发布轮次正常上传 ---------------- */
{
  const legacyUnpub = {
    week: '2026-12-13', examDate: '2026-12-13', attemptId: 'legacy-unpub-1213', createdAt: '2026-12-13T11:00:00.000Z',
    questions: [], answers: { 0: { subject: 'cn', selected: 0, correct: true } }, finishedAt: '2026-12-13T11:30:00.000Z'
  };
  const validNew = {
    week: '2026-12-13', examDate: '2026-12-20', attemptId: 'valid-1220-aaaa', createdAt: '2026-12-20T03:00:00.000Z',
    questions: [], answers: { 0: { subject: 'cn', selected: 0, correct: true } }, finishedAt: '2026-12-20T04:00:00.000Z'
  };
  const wrongWeek = {
    week: '2026-12-06', examDate: '2026-12-20', attemptId: 'wrongweek-1220-bb', createdAt: '2026-12-20T03:00:00.000Z',
    questions: [], answers: {}, finishedAt: '2026-12-20T04:00:00.000Z'
  };
  const seed = {
    records: [], finished: {}, sessions: {}, started: null,
    weeklyExams: { '2026-12-13': legacyUnpub, '2026-12-13@2026-12-20': validNew, '2026-12-06@2026-12-20': wrongWeek }
  };
  const extraStorage = {
    'v6-family-auto-sync-enabled': 'yes',
    'v6-family-sync-baseline-20261105': JSON.stringify({ start: '2026-12-01T00:00:00.000Z', answerCount: 0 }),
    'v6-family-sync-device-id': 'abcdef0123456789'
  };
  const { ctx, page, rdb, errors } = await openDay('2026-12-20', seed, { cloudbaseStub: true, mockRdb: true, extraStorage });
  // wait for auto sync to insert
  for (let i = 0; i < 25 && !rdb.inserts.some(r => r.record_type === 'weekly-exam'); i++) await page.waitForTimeout(200);
  await page.waitForTimeout(600);
  const weeklyRows = rdb.inserts.filter(r => r.record_type === 'weekly-exam');
  chk('E9 自动同步通道写入了合法周测记录', weeklyRows.length >= 1, JSON.stringify(rdb.inserts.map(r => r.record_id)));
  chk('E9 同一合法轮次只写入一次（按 record_id 去重）', new Set(weeklyRows.map(r => r.record_id)).size === 1 && weeklyRows.length === 1, JSON.stringify(weeklyRows.map(r => r.record_id)));
  if (weeklyRows.length) {
    const r = weeklyRows[0];
    chk('E9 合法记录为 12/20 新卷身份', r.record_id === 'v6-abcdef0123456789-weekly-2026-12-13' && r.record_data.exam_date === '2026-12-20' && r.record_data.week === '2026-12-13' && r.record_data.attempt_id === 'valid-1220-aaaa', JSON.stringify({ id: r.record_id, d: { exam_date: r.record_data.exam_date, week: r.record_data.week, attempt_id: r.record_data.attempt_id } }));
  }
  chk('E9 未发布旧 12/13 轮次零上传', !rdb.inserts.some(r => r.record_type === 'weekly-exam' && (r.record_data.exam_date === '2026-12-13' || r.record_data.attempt_id === 'legacy-unpub-1213')), JSON.stringify(rdb.inserts.map(r => r.record_id)));
  chk('E9 卷周错配轮次零上传', !rdb.inserts.some(r => r.record_type === 'weekly-exam' && r.record_data.attempt_id === 'wrongweek-1220-bb'), JSON.stringify(rdb.inserts.map(r => r.record_id)));
  chk('E9 同步后本机旧轮次未被修改', await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}');
    const we = s.weeklyExams || {};
    return we['2026-12-13'] && we['2026-12-13'].attemptId === 'legacy-unpub-1213' && we['2026-12-13@2026-12-20'] && we['2026-12-13@2026-12-20'].attemptId === 'valid-1220-aaaa';
  }), '');
  chk('E9 无脚本错误', errors.filter(e => !/Failed to fetch|NetworkError/i.test(e)).length === 0, errors.join('|'));
  await ctx.close();
}

/* ---------------- E11 旧卷周桶历史合并（指令 7760575183）：按 examDate 归属、去重、缺 examDate/错题库仅可查 ---------------- */
{
  const day = '2026-11-29';
  const q2 = bankQ('week2');
  const q3 = bankQ('week3');
  const L1 = histAttempt('legacy-paperweek-L1', '2026-11-22', '2026-11-29', q2, ansBySubject({ cn: 6, ma: 5, en: 5, sc: 5 }), '2026-11-29T03:00:00.000Z');
  const N1 = histAttempt('date-bucket-N1', '2026-11-22', '2026-11-29', q2, ansBySubject({ cn: 2 }), '2026-11-29T04:00:00.000Z');
  const wrongBank = histAttempt('wrongbank-samedate', '2026-11-29', '2026-11-29', q3, allCorrectAns(24), '2026-11-29T05:00:00.000Z');
  const missing = histAttempt('missing-examdate', '2026-11-29', undefined, q2, allCorrectAns(24), '2026-11-29T06:00:00.000Z');
  const otherDate = histAttempt('other-date-1206', '2026-11-29', '2026-12-06', q3, allCorrectAns(24), '2026-12-06T03:00:00.000Z');
  const seed = {
    records: [], finished: {}, sessions: {}, started: null,
    weeklyAttempts: {
      '2026-11-29': [N1, wrongBank, missing, otherDate],
      '2026-11-22': [L1]
    }
  };
  const legacyMetaNoDate = JSON.stringify({ attemptId: 'ghost-meta', status: { state: 'PASSED', subjects: [{ subject: '语文', correct: 6 }, { subject: '数学', correct: 6 }, { subject: '英语', correct: 6 }, { subject: '科学', correct: 6 }], round_count: 9 } });
  const { ctx, page, posts, errors } = await openDay(day, seed, { extraStorage: { 'v6-weekly-upload-v1:2026-11-22': legacyMetaNoDate } });
  await goExam(page);
  chk('E11 11/29 可正常开始正式卷', (await txt(page, '#weeklyStart')).includes('开始本周测评'), await txt(page, '#weeklyStart'));
  await page.evaluate(() => document.getElementById('weeklyStart').click());
  await page.waitForTimeout(300);
  await answerAll(page, () => 0);
  await page.waitForTimeout(500);
  const result = await txt(page, '#weeklyResult');
  const bestLine = await txt(page, '#weeklyBestLine');
  chk('E11 合并旧卷周桶+新日期桶+本次共 3 次挑战', result.includes('第 3 次挑战') && result.includes('本周挑战记录（3 次）'), result.slice(0, 220));
  chk('E11 旧卷周桶 21/24 计入正式最佳（四科分别取最佳得 22/24：6/5/5/6）', !!bestLine && bestLine.includes('22 / 24') && /语文 6\/6/.test(bestLine) && /数学 5\/6/.test(bestLine) && /英语 5\/6/.test(bestLine) && /科学 6\/6/.test(bestLine), bestLine);
  chk('E11 缺 examDate 旧云端元数据不赋给本次考试（不出现云端历史）', !!bestLine && !bestLine.includes('含云端历史'), bestLine);
  const legacyNote = await txt(page, '#weeklyLegacyNote');
  chk('E11 缺 examDate / 同日期错题库旧记录保留可查（2 条）', legacyNote.includes('2 条') && legacyNote.includes('不计入本周最佳'), legacyNote);
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}').weeklyAttempts || {});
  chk('E11 旧桶记录原样保留、缺 examDate 不被补写', !!kept['2026-11-22'] && kept['2026-11-22'][0].attemptId === 'legacy-paperweek-L1' && kept['2026-11-29'].some(x => x.attemptId === 'missing-examdate' && !('examDate' in x)) && kept['2026-11-29'].some(x => x.attemptId === 'wrongbank-samedate' && x.week === '2026-11-29'), JSON.stringify({ old: kept['2026-11-22'] && kept['2026-11-22'].map(x => x.attemptId), dates: kept['2026-11-29'] && kept['2026-11-29'].map(x => x.attemptId) }));
  chk('E11 旧日期桶条目数不变（仅动态计入本次，不删旧记录）', (kept['2026-11-29'] || []).length === 4, (kept['2026-11-29'] || []).length);
  const ups = posts.filter(p => p.url.includes('/v1/child/weekly-assessment-upload'));
  chk('E11 本次正式上传 1 次且只带本次 attempt', ups.length === 1 && JSON.parse(ups[0].body).exam_date === '2026-11-29' && JSON.parse(ups[0].body).paper_week === '2026-11-22', ups.map(u => u.body && JSON.parse(u.body).attempt_id).join(','));
  chk('E11 无脚本错误', errors.length === 0, errors.join('|'));
  await ctx.close();
}

/* ---------------- E12 缺 examDate 的未知身份旧槽受保护（指令 7760575183） ---------------- */
{
  const unknownLegacy = {
    week: '2026-12-13', attemptId: 'unknown-nodate-slot', createdAt: '2026-12-13T11:00:00.000Z',
    questions: bankQ('base'), answers: {}, finishedAt: null
  };
  const seed = { records: [], finished: {}, sessions: {}, started: null, weeklyExams: { '2026-12-13': unknownLegacy } };
  const { ctx, page, errors } = await openDay('2026-12-20', seed);
  await goExam(page);
  chk('E12 未知身份旧槽不阻塞 12/20 新卷开始', (await txt(page, '#weeklyStart')).includes('开始本周测评'), await txt(page, '#weeklyStart'));
  await page.evaluate(() => document.getElementById('weeklyStart').click());
  await page.waitForTimeout(300);
  const prog = await txt(page, '#weeklyProgress');
  chk('E12 新卷为 12月20日第 5 次正式周测', prog.startsWith('12月20日 · 第 5 次正式周测') && prog.includes('本周正式测评'), prog);
  const st = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}');
    const we = s.weeklyExams || {};
    return { old: we['2026-12-13'], fresh: we['2026-12-13@2026-12-20'] };
  });
  chk('E12 未知身份旧槽原样保留（未覆盖、未补写 examDate）', !!st.old && st.old.attemptId === 'unknown-nodate-slot' && !('examDate' in st.old) && Object.keys(st.old.answers || {}).length === 0, JSON.stringify(st.old && { attemptId: st.old.attemptId, hasDate: 'examDate' in st.old }));
  chk('E12 新轮次写入日期限定槽且为新卷题库/日期', !!st.fresh && st.fresh.examDate === '2026-12-20' && st.fresh.week === '2026-12-13' && st.fresh.attemptId !== 'unknown-nodate-slot' && Array.isArray(st.fresh.questions) && st.fresh.questions.length === 24 && st.fresh.questions.every(q => q.bank === 'week4'), JSON.stringify(st.fresh && { attemptId: st.fresh.attemptId, examDate: st.fresh.examDate, bank: st.fresh.questions && st.fresh.questions[0] && st.fresh.questions[0].bank }));
  chk('E12 无脚本错误', errors.length === 0, errors.join('|'));
  await ctx.close();
}

/* ---------------- E13 同日期错题库复习卷不冒充正式卷（指令 7760575183） ---------------- */
{
  const wrongRound = {
    week: '2026-12-13', examDate: '2026-12-20', attemptId: 'wrongbank-round-samedate', createdAt: '2026-12-20T01:00:00.000Z',
    questions: bankQ('week3'), answers: { 0: { subject: 'cn', selected: 0, correct: true } }, finishedAt: null
  };
  const wrongHist = histAttempt('wrongbank-hist-samedate', '2026-12-13', '2026-12-20', bankQ('week3'), allCorrectAns(24), '2026-12-20T02:00:00.000Z');
  const seed = {
    records: [], finished: {}, sessions: {}, started: null,
    weeklyExams: { '2026-12-13@2026-12-20': wrongRound },
    weeklyAttempts: { '2026-12-20': [wrongHist] }
  };
  const { ctx, page, posts, errors } = await openDay('2026-12-20', seed);
  await goExam(page);
  chk('E13 同日期错题库轮次不被当作可继续正式卷', (await txt(page, '#weeklyStart')).includes('开始本周测评'), await txt(page, '#weeklyStart'));
  await page.evaluate(() => document.getElementById('weeklyStart').click());
  await page.waitForTimeout(300);
  const prog = await txt(page, '#weeklyProgress');
  chk('E13 新开轮次使用 12/20 正式题库', prog.includes('本周正式测评') && prog.startsWith('12月20日'), prog);
  // 全部选错：若错题库历史被计入，最佳会显示 24/24；正确行为应排除它并显示 0/24。
  const ans = await answerAll(page, (i, q) => {
    const row = KEY_BY_Q.get(q);
    return row ? ((row.answer + 1) % 3) : 0;
  });
  chk('E13 24 题流程完成', ans.ok === true, JSON.stringify(ans));
  await page.waitForTimeout(500);
  const result = await txt(page, '#weeklyResult');
  const bestLine = await txt(page, '#weeklyBestLine');
  const legacyNote = await txt(page, '#weeklyLegacyNote');
  chk('E13 错题库历史 24 题不计入正式最佳（最佳 0/24）', !!bestLine && bestLine.includes('0 / 24') && !bestLine.includes('24 / 24'), bestLine);
  chk('E13 错题库历史仅在旧记录区保留可查（1 条）', legacyNote.includes('1 条'), legacyNote);
  const st = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}');
    const we = s.weeklyExams || {};
    return { old: we['2026-12-13@2026-12-20'], fresh: we['2026-12-13'], hist: (s.weeklyAttempts || {})['2026-12-20'] };
  });
  chk('E13 错题库旧槽原样保留', !!st.old && st.old.attemptId === 'wrongbank-round-samedate' && st.old.finishedAt === null && st.old.questions.every(q => q.bank === 'week3'), JSON.stringify(st.old && { id: st.old.attemptId, fin: st.old.finishedAt }));
  chk('E13 新正式轮次使用 week4 题库', !!st.fresh && st.fresh.attemptId !== 'wrongbank-round-samedate' && st.fresh.examDate === '2026-12-20' && st.fresh.questions.every(q => q.bank === 'week4'), JSON.stringify(st.fresh && { id: st.fresh.attemptId, d: st.fresh.examDate }));
  chk('E13 错题库历史条目未被删除/改写', !!st.hist && st.hist.some(x => x.attemptId === 'wrongbank-hist-samedate' && x.week === '2026-12-13'), JSON.stringify(st.hist && st.hist.map(x => x.attemptId)));
  const ups = posts.filter(p => p.url.includes('/v1/child/weekly-assessment-upload'));
  chk('E13 上传仅来自新正式轮次', ups.length === 1 && JSON.parse(ups[0].body).attempt_id === st.fresh.attemptId && JSON.parse(ups[0].body).exam_date === '2026-12-20' && JSON.parse(ups[0].body).paper_week === '2026-12-13', ups.map(u => u.body && JSON.parse(u.body).attempt_id).join(','));
  chk('E13 无脚本错误', errors.length === 0, errors.join('|'));
  await ctx.close();
}

await browser.close();
server.close();
const bad = results.filter(r => !r.ok);
for (const r of results) console.log((r.ok ? 'ok  ' : 'FAIL') + ' ' + r.name + (r.ok ? '' : '  << ' + r.detail));
console.log('\nRESULT ' + (results.length - bad.length) + '/' + results.length + (bad.length ? ' FAILED' : ' ALL_OK'));
process.exit(bad.length ? 1 : 0);
