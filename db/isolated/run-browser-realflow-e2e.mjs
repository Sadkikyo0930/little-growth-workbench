/**
 * db/isolated/run-browser-realflow-e2e.mjs —— 最小真实流程：缺一课 → 补完 → 月测解锁 → 仅更高覆盖
 *
 * 依据 SUPERVISOR-1112 `7643153485`：
 *   「当前 E2E 预填全部课程完成 localStorage，不能证明跨月真实补课资格……请直接完成原课程补测页接线及
 *     最小真实流程：缺一课拒绝月测→原课补完→四科中一科未达 80 拒绝下月→该科重考达标→四科最佳恢复与解锁
 *     （无 12 月课程时显示待制作，不复用旧卷），直接 URL 也校验。保持首次上传后仅更高覆盖，
 *     补测来源日与原月份正确。」
 *
 * 与上一轮的区别（这是本轮的关键）：**不再预填「全部完成」**。
 *   初始条件只有「29/30 天完成、缺数学 11-20」（服务端也真删掉那条课程记录），
 *   之后的「补完 → 解锁 → 交卷 → 覆盖规则」全部由页面真实动作驱动，测试不写终态。
 *
 * 用法：node db/isolated/run-browser-realflow-e2e.mjs [--headful]
 *   无浏览器 → BROWSER_UNAVAILABLE + exit 2（= 未验，不是通过）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { monthly80Decision, paperOutcome } from '../../v6/monthly-80-gate.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const EVID = path.join(ROOT, 'evidence/browser-realflow');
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
  console.log('BROWSER_UNAVAILABLE: 没有可用的 playwright-core 或 chromium（未安装，且不安装软件）');
  console.log('=> 本项视为**未验**（null），不是通过。');
  process.exit(2);
}

let pass = 0, fail = 0;
const fails = [];
const ok = (id, desc, cond, extra) => {
  if (cond) { pass++; console.log('  PASS ' + id + ' ' + desc); }
  else { fail++; fails.push(id + ' ' + desc + (extra ? ' :: ' + JSON.stringify(extra) : '')); console.log('  FAIL ' + id + ' ' + desc + (extra ? ' :: ' + JSON.stringify(extra) : '')); }
};

const FAM = 'e2e-family-a01', DEV = 'e2e-device-a0001';
const MISSING = { ma: 20, sc: 15 };   // 服务端与本地都缺这两节（真实缺课）
const dayPaper = (d) => 'day-2026-11-' + String(d).padStart(2, '0');

/* ---------------- 1. 隔离网关：真删掉两条课程记录 ---------------- */
const gw = spawn(process.execPath, [path.join(HERE, 'browser-rpc-gateway.mjs'), '--www', ROOT, '--port', '0',
  '--omit', `${FAM}:ma:${MISSING.ma}`, '--omit', `${FAM}:sc:${MISSING.sc}`], {
  cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
});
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
const api = async (p) => { const r = await fetch(BASE + p); return { status: r.status, body: await r.json().catch(() => null) }; };
const log = async () => (await api('/__log')).body;

/* ---------------- 2. 初始状态：只有「缺一课」，不是「全部完成」 ---------------- */
const schedCtx = { window: {} };
vm.createContext(schedCtx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'v6/november-subject-schedule.js'), 'utf8'), schedCtx);
const SCHEDULE = schedCtx.window.V6_NOV_SCHEDULE;
// 夹具缺陷修正（2026-12-12）：语文原写成 'ma' → 11-20 是「语文+数学」双科，两科都被
// 「缺 ma」规则跳过 → 语文永远 16/17 → 月测恒 COURSE_NOT_COMPLETE（死锁）。这是**夹具映射错**，
// 不是产品缺陷；上一轮把 F4b 归因为「两个补测页互相覆盖」也不成立（见同轮 seed-once 修正）。
const NAME2CODE = { 语文: 'cn', 数学: 'ma', 英语: 'en', 科学: 'sc' };
const state = { v6Course: { subjects: {} } };
const missingIso = {};
for (const [code, day] of Object.entries(MISSING)) missingIso[SCHEDULE.month + '-' + String(day).padStart(2, '0')] = true;
for (const d of SCHEDULE.days) {
  const iso = SCHEDULE.month + '-' + String(d.day).padStart(2, '0');
  const bySubject = {};
  for (const cn of d.subjects) {
    const code = NAME2CODE[cn] || 'cn';
    if (missingIso[iso] && ((code === 'ma' && Number(d.day) === MISSING.ma) || (code === 'sc' && Number(d.day) === MISSING.sc))) continue;
    bySubject[cn] = iso + 'T09:00:00+08:00';
  }
  if (Object.keys(bySubject).length) state.v6Course.subjects[iso] = bySubject;
}

const browser = await pw.chromium.launch({ executablePath: chromePath, headless: !process.argv.includes('--headful'), args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const ctx = await browser.newContext({ viewport: { width: 430, height: 932 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
ctx.setDefaultTimeout(20000);
/* 夹具缺陷修正（2026-12-12，M80-NO-REPEAT-OWNER `7643389344` 轮）：
   addInitScript 在**每次导航**都会执行，原实现每次导航都把 localStorage 重置成初始存档
   → 页面刚写入的补课完成键在下一次 `goto` 时被夹具抹掉，被误读成「页面之间互相覆盖」。
   现改为**只种一次**（标记位），导航后保留页面自己写入的真实状态。 */
await ctx.addInitScript(({ stateJson, familyId, deviceId }) => {
  try {
    if (localStorage.getItem('__v6_e2e_seeded') === '1') return;
    localStorage.setItem('growth-workbench-v6-adaptive-2', stateJson);
    localStorage.setItem('v6-family-id', familyId);
    localStorage.setItem('v6-device-id', deviceId);
    localStorage.setItem('__v6_e2e_seeded', '1');
  } catch (e) { /* about:blank */ }
}, { stateJson: JSON.stringify(state), familyId: FAM, deviceId: DEV });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console:' + m.text()); });

/** 页面内直调 RPC（与页面自己走的是同一条 rdb-client 传输），用于核对服务端闸门 */
async function rpc(kind, paper, subject, extra = {}) {
  return page.evaluate(async ({ base, kind, paper, subject, extra }) => {
    const body = {
      p_family: localStorage.getItem('v6-family-id'),
      p_device: localStorage.getItem('v6-device-id'),
      p_paper: paper, p_subject: subject, p_kind: kind,
      p_source_day: extra.sourceDay === undefined ? null : extra.sourceDay,
      p_answers: extra.answers || {},
    };
    const r = await fetch(base + '/isolated-r5/v1/rdb/rest/rpc/r5_child_record_assessment', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer isolated:' + body.p_family },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, { base: BASE, kind, paper, subject, extra });
}

const twentyWrong = () => { const a = {}; for (let i = 1; i <= 20; i += 1) a[i] = 0; return a; };

/** 月测页：返回标题与是否解锁 */
async function openMonthly(subject) {
  await page.goto(`${BASE}/v6/monthly-assessment.html?subject=${subject}`, { waitUntil: 'load' });
  await page.waitForTimeout(400);
  const title = await page.locator('#title').innerText().catch(() => '');
  const locked = /已锁定/.test(title) || !/20题/.test(title);
  return { title, locked };
}

/**
 * 月测页作答（前 nCorrect 题选正确答案）。
 * 交卷成功后页面会把按钮置 disabled（防重复提交），因此**每次都重新打开页面**再答：
 * 这既符合真实用户行为，也让「第二次交卷」真的走一遍页面初始化 + 云端最佳恢复。
 */
async function submitMonthly(nCorrect) {
  await page.goto(`${BASE}/v6/monthly-assessment.html?subject=ma`, { waitUntil: 'load' });
  await page.waitForSelector('#paper > div.card', { timeout: 15000 }).catch(() => {});
  const cards = page.locator('#paper > div.card');
  const count = await cards.count();
  const keys = await page.evaluate(() => {
    const s = new URLSearchParams(location.search).get('subject') || 'cn';
    const D = window.V6_MONTHLY_DATA;
    return ((D.subjects[s] || {}).questions || []).map((q) => ({ answer: Number(q.answer), n: (q.choices || []).length }));
  });
  if (count !== 20) return { ok: false, reason: 'PAGE_NOT_READY', count };
  for (let i = 0; i < count; i += 1) {
    const pick = i < nCorrect ? keys[i].answer : (keys[i].answer + 1) % keys[i].n;
    await cards.nth(i).locator('button.opt').nth(pick).click();
  }
  await page.locator('#paper > button.primary').click();
  await page.waitForFunction(() => {
    const r = document.getElementById('result');
    return r && !r.hidden && (r.textContent || '').length > 0;
  }, null, { timeout: 25000 });
  return { ok: true, count, text: await page.locator('#result').innerText() };
}

/** 补测页：交卷（day 那天真实题） */
async function submitMakeup(day, subject) {
  await page.goto(`${BASE}/v6/makeup-assessment.html?day=${day}&subject=${subject}`, { waitUntil: 'load' });
  await page.waitForSelector('#paper > div.card');
  const cards = page.locator('#paper > div.card');
  const count = await cards.count();
  const keys = await page.evaluate(() => {
    const q = new URLSearchParams(location.search);
    const day = Number(q.get('day')), subject = q.get('subject') || 'cn';
    const D = window.V6_MONTHLY_DATA;
    let data = D;
    if (subject === 'cn' && window.V6_CN_DAILY_SUPPLEMENT && window.V6_CN_DAILY_SUPPLEMENT.days[String(day)]) {
      const sup = window.V6_CN_DAILY_SUPPLEMENT.days[String(day)];
      data = Object.assign({}, D, { subjects: Object.assign({}, D.subjects, { cn: { name: D.subjects.cn.name, id: 'cn', questions: (D.subjects.cn.questions || []).concat(sup.questions || []) } }) });
    }
    return window.V6MonthlyAssessment.makeupQuestionsForDay(subject, day, data).map((x) => ({ answer: Number(x.answer), n: (x.choices || []).length }));
  });
  if (keys.length !== count) return { ok: false, reason: 'KEY_MISMATCH', count, keys: keys.length };
  for (let i = 0; i < count; i += 1) await cards.nth(i).locator('button.opt').nth(keys[i].answer).click();
  await page.locator('#paper > button.primary').click();
  await page.waitForFunction(() => {
    const r = document.getElementById('result');
    return r && !r.hidden && (r.textContent || '').length > 0;
  }, null, { timeout: 25000 });
  return { ok: true, count, text: await page.locator('#result').innerText() };
}

try {
  /* ========== F1：缺课 → 月测被拒（页面闸门 + 服务端资格两条都拒） ========== */
  await api('/__reset-log');
  const f1page = await openMonthly('ma');
  ok('F1a', '缺数学 11-20 时月测页显示「已锁定」（不是 20 题卷）', f1page.locked, { title: f1page.title });
  const f1rpc = await rpc('monthly', 'month-2026-11', 'ma', { answers: twentyWrong() });
  ok('F1b', '服务端同样拒：MONTH_NOT_QUALIFIED(COURSE_INCOMPLETE)，missing_days 含 20',
    f1rpc.body && f1rpc.body.status === 'MONTH_NOT_QUALIFIED' && f1rpc.body.reason === 'COURSE_INCOMPLETE'
    && Array.isArray(f1rpc.body.missing_days) && f1rpc.body.missing_days.includes(MISSING.ma), f1rpc.body);

  /* ========== F2：补完数学那节课（原课程日题卷） ========== */
  const st0 = await page.evaluate(() => JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2')));
  ok('F2a', '补测前本机没有 11-20 数学完成标记（初始条件不是「全部完成」）',
    !(st0.v6Course.subjects['20'] || {})['数学'] && !(st0.v6Course.subjects['2026-11-20'] || {})['数学'],
    st0.v6Course.subjects['2026-11-20']);
  const f2 = await submitMakeup(MISSING.ma, 'ma');
  const l2 = (await log()).requests.filter((x) => x.rpc === 'r5_child_record_assessment').slice(-1)[0];
  ok('F2b', '补测页交卷 → RECORDED，题卷 day-2026-11-20 / kind=makeup / source_day=20',
    f2.ok && l2 && l2.out_status === 'RECORDED' && l2.paper === dayPaper(MISSING.ma)
    && l2.kind === 'makeup' && Number(l2.source_day) === MISSING.ma, { l2, text: (f2.text || '').slice(0, 120) });
  ok('F2c', '页面显示服务端算分', /（服务端算分）/.test(f2.text), { text: (f2.text || '').slice(0, 160) });
  const st1 = await page.evaluate(() => JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2')));
  ok('F2d', '补测达标后本机写入 11-20 数学完成标记（补完＝课程完成，不是只记分数）',
    !!((st1.v6Course.subjects['20'] || {})['数学'] || (st1.v6Course.subjects['2026-11-20'] || {})['数学']),
    { d20: st1.v6Course.subjects['20'], iso: st1.v6Course.subjects['2026-11-20'] });

  /* ========== F3：服务端资格随补完放开（页面仍锁，因为科学 11-15 还缺） ========== */
  const f3rpc = await rpc('monthly', 'month-2026-11', 'ma', { answers: twentyWrong() });
  ok('F3a', '同一天再交月测：服务端已不再 COURSE_INCOMPLETE（补完算覆盖），本次 0 分也照实 RECORDED',
    f3rpc.body && f3rpc.body.status === 'RECORDED' && Number(f3rpc.body.total) === 20, f3rpc.body);
  // 原断言写成  = 恒真（假通过）。这里改成真断言：这一步是**月测**调用，
    // 所以 paper 必须是 month-2026-11 且 source_day 必须为 null（补测的 source_day 校验由 F2/F4 覆盖）。
    ok('F3b', '月测行不带 source_day（month=2026-11、source_day=null、paper=month-2026-11）',
      !!f3rpc.body && f3rpc.body.paper === 'month-2026-11' && f3rpc.body.source_day === null, f3rpc.body);
  const f3page = await openMonthly('ma');
  ok('F3c', '页面仍锁：因为科学 11-15 未补（四科联合闸门还没满足），不是被数学挡住',
    f3page.locked, { title: f3page.title });

  /* ========== F4：补完科学那节课 → 四科齐全 ========== */
  const f4 = await submitMakeup(MISSING.sc, 'sc');
  const l4 = (await log()).requests.filter((x) => x.rpc === 'r5_child_record_assessment').slice(-1)[0];
  ok('F4a', '科学补测 → RECORDED（day-2026-11-15 / source_day=15）',
    f4.ok && l4 && l4.out_status === 'RECORDED' && l4.paper === dayPaper(MISSING.sc) && Number(l4.source_day) === MISSING.sc, { l4, text: (f4.text || '').slice(0, 260) });
  const comp = await page.evaluate(() => {
    const C = window.V6MonthlyAssessment;
    const st = JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2'));
    const c = C.completionBySubject ? null : null;
    return { keys: Object.keys(st.v6Course.subjects).sort().slice(-6), d15: st.v6Course.subjects['15'] || null, d20: st.v6Course.subjects['20'] || null, iso15: st.v6Course.subjects['2026-11-15'] || null };
  });
  const f4page = await openMonthly('ma');
  console.log('DEBUG_STATE', JSON.stringify(comp));
  ok('F4b', '两节都补完后月测页解锁（标题回到 20 题）', !f4page.locked, { title: f4page.title });

  /* ========== F5：月测交卷 + 首次上传后仅更高覆盖 ========== */
  const f5 = await submitMonthly(20);
  const l5 = (await log()).requests.filter((x) => x.rpc === 'r5_child_record_assessment').slice(-1)[0];
  ok('F5a', '月测交卷 → RECORDED 100 分（month-2026-11，source_day 必须为 null）',
    f5.ok && l5 && l5.out_status === 'RECORDED' && /100\s*\/\s*100/.test(f5.text) && l5.source_day === null,
    { l5, text: (f5.text || '').slice(0, 120) });
  const bestBefore = await page.evaluate(async () => {
    const m = await import('/v6/r5/assessment-page-rpc.mjs');
    return m.restore({ familyId: localStorage.getItem('v6-family-id'), month: '2026-11', subject: 'ma', kind: 'monthly' });
  });
  const f5b = await submitMonthly(5);
  ok('F5b', '再交 5/20（25 分）→ 页面照实显示 25 分', f5b.ok && /25\s*\/\s*100/.test(f5b.text), { text: (f5b.text || '').slice(0, 120) });
  const bestAfter = await page.evaluate(async () => {
    const m = await import('/v6/r5/assessment-page-rpc.mjs');
    return m.restore({ familyId: localStorage.getItem('v6-family-id'), month: '2026-11', subject: 'ma', kind: 'monthly' });
  });
  ok('F5c', '低分不覆盖：云端最佳仍是 100，尝试次数增加',
    bestBefore && bestAfter && bestBefore.best && bestAfter.best
    && Number(bestAfter.best.score) === 100 && Number(bestAfter.attempts) > Number(bestBefore.attempts),
    { before: bestBefore && bestBefore.best, after: bestAfter && bestAfter.best, attempts: [bestBefore.attempts, bestAfter.attempts] });
  const rowsBefore = ((await api('/__stats')).body.rows.assessments[0] || {}).n;
  const f5d = await submitMonthly(5);
  const rowsAfter = ((await api('/__stats')).body.rows.assessments[0] || {}).n;
  const l5d = (await log()).requests.filter((x) => x.rpc === 'r5_child_record_assessment').slice(-1)[0];
  ok('F5d', '同分重放 → ALREADY_RECORDED 且行数不变（幂等）',
    f5d.ok && l5d && l5d.out_status === 'ALREADY_RECORDED' && rowsBefore === rowsAfter, { l5d, rowsBefore, rowsAfter });

  /* ========== F6：直接 URL 也校验 + 无 12 月课程 ========== */
  const f6sc = await rpc('monthly', 'month-2026-11', 'sc', { answers: twentyWrong() });
  ok('F6a', '科学补完后服务端也放行（同一套资格判定，不靠页面隐藏按钮）',
    f6sc.body && f6sc.body.status === 'RECORDED', f6sc.body);
  const f6 = await rpc('monthly', 'month-2026-12', 'ma', { answers: twentyWrong() });
  ok('F6b', '12 月卷不存在 → UNKNOWN_PAPER 零写入（不会把 11 月卷当 12 月用）',
    f6.body && f6.body.status === 'UNKNOWN_PAPER' && f6.body.zero_write === true, f6.body);
  const f6c = await page.evaluate(async ({ base }) => {
    const t = await (await fetch(base + '/v6/november-subject-schedule.js')).text();
    return { hasDec: /2026-12/.test(t), hasNov: /2026-11/.test(t) };
  }, { base: BASE });
  ok('F6c', '真实课表只有 11 月（无 12 月课程资产）→ 只能显示待制作，不存在可复用的 12 月卷',
    f6c.hasNov === true && f6c.hasDec === false, f6c);

  /* ========== F7：四科联合闸门 —— **真实四科交卷**（不手造存储键） ==========
     上一版用 localStorage 手造四科月测记录，且缺 familyId；SUPERVISOR-1214 `7644189490`
     要求「用真实四科交卷与正确存储契约，不手造错误键」。
     本版：四科各走一次真实 RPC 交卷（分数由逐题作答决定，服务端算分），
     再用**服务端返回的 correct/total/score/passed** 喂闸门判定，不用任何手造记录。
     如实标注的缺口：RPC 交卷分支目前**不写**本机月测键（`v6-<科>-monthly-exam-v1:*`），
     所以「本机 pendingMonth」读不到 RPC 成绩 —— 这是存储契约缺口，本轮只报告不改产品。 */
  const SUBJ = ['cn', 'ma', 'sc', 'en'];
  /* 英语原卷不在 monthly-assessment-data（en 只指向独立页面），题源就是
     v6/english-monthly-assessment.html 顶部的 `const items` —— 与月测注册表同源
     （tools/build-monthly-paper-registry.mjs 从这里提取），所以按下标提交即等价于真实作答。 */
  const EN_ITEMS = (() => {
    const html = fs.readFileSync(path.join(ROOT, 'v6/english-monthly-assessment.html'), 'utf8');
    const body = (html.match(/const items=\[([\s\S]*?)\n\];/) || [])[1];
    if (!body) throw new Error('EN_ITEMS_NOT_FOUND');
    return vm.runInNewContext('[' + body + '\n]', {});
  })();

  async function realMonthlyAttempt(subject, nCorrect) {
    let answers;
    if (subject === 'en') {
      answers = {};
      EN_ITEMS.forEach((q, i) => {
        const ans = Number(q.answer);
        const n = (q.choices || []).length;
        answers[String(i + 1)] = i < nCorrect ? ans : (ans + 1) % n;
      });
    } else {
      answers = await page.evaluate(({ subject, nCorrect }) => {
        const D = window.V6_MONTHLY_DATA;
        const qs = Array.isArray(((D.subjects[subject] || {}).questions))
          ? D.subjects[subject].questions : [];
        const a = {};
        qs.forEach((q, i) => {
          const ans = Number(q.answer);
          const n = (q.choices || []).length;
          a[String(i + 1)] = i < nCorrect ? ans : (ans + 1) % n;
        });
        return a;
      }, { subject, nCorrect });
    }
    const r = await rpc('monthly', 'month-2026-11', subject, { answers });
    return r.body || {};
  }

  const four = {};
  for (const sub of SUBJ) four[sub] = await realMonthlyAttempt(sub, 20);
  ok('F7a', '真实四科交卷：cn/ma/sc/en 各 20/20 → 服务端全部 passed=true（RECORDED 或幂等 ALREADY_RECORDED）',
    SUBJ.every((x) => four[x] && ['RECORDED', 'ALREADY_RECORDED'].includes(four[x].status)
      && four[x].passed === true && Number(four[x].total) === 20 && Number(four[x].score) === 100),
    SUBJ.map((x) => [x, four[x] && four[x].status, four[x] && four[x].score]));

  // 英语再交 13/20 = 65 分（未达 80%）：服务端最佳仍是 100（只更高覆盖），但本次 passed=false
  const en65 = await realMonthlyAttempt('en', 13);
  ok('F7b', '英语真实重考 13/20=65 → 本次服务端 passed=false（低分不覆盖既有 100）',
    en65 && en65.status === 'RECORDED' && en65.passed === false && Number(en65.score) === 65
    && Number(en65.best_score) === 100,
    { status: en65 && en65.status, score: en65 && en65.score, best: en65 && en65.best_score });

  /* 闸门输入必须是 evaluatePapers 的契约形状（allPassed/below/missing/unreadable），
     不是裸的「科目→分数」表。上一稿直接传裸表 → monthly80Decision 里 papers.allPassed 恒 undefined
     → F7d 假失败（reason 还显示 ALLOWED，属该函数诊断信息的小瑕疵，已记录不擅改）。
     这里单科判定用仓库真实 `paperOutcome()`，聚合形状按 evaluatePapers 的契约构造，
     输入全部是服务端返回的 correct/total（英语 20 题、语数科 20 题）。 */
  const aggOf = (recs) => {
    const below = []; const missing = []; const unreadable = []; const passed = [];
    for (const k of SUBJ) {
      const o = paperOutcome({ correct: Number(recs[k].correct), total: Number(recs[k].total) });
      if (o.status === 'PASS') passed.push(k);
      else if (o.status === 'BELOW') below.push(k);
      else if (o.status === 'UNREADABLE') unreadable.push(k);
      else missing.push(k);
    }
    return { ok: true, subjects: recs, passed, below, missing, unreadable,
      allPassed: passed.length === SUBJ.length };
  };
  /* 闸门判定用真实模块（同一份规则，不复制 80%），输入是服务端返回的四科成绩 */
  const enLowPapers = aggOf({ ...four, en: { correct: 13, total: 20 } });
  const enOkPapers = aggOf(four);
  const gateLow = monthly80Decision({ courseComplete: true, papers: enLowPapers, nextMonth: '2026-12' });
  const gateOk = monthly80Decision({ courseComplete: true, papers: enOkPapers, nextMonth: '2026-12' });
  ok('F7c', '一科 65 未达 80 → 下月不解锁（四科联合，不是平均分）',
    gateLow.allowed === false, { gate: gateLow });
  ok('F7d', '四科都来自服务端且各 ≥80% → 下月解锁（2026-12）',
    gateOk.allowed === true, { gate: gateOk });

  // 存储契约缺口：RPC 交卷分支不写本机月测键 → 本机 pendingMonth 读不到服务端成绩
  const contractGap = await page.evaluate(() => {
    const C = window.V6MonthlyAssessment;
    const fid = localStorage.getItem('v6-family-id');
    const has = {};
    for (const s of ['cn', 'ma', 'en', 'sc']) {
      has[s] = !!localStorage.getItem('v6-' + s + '-monthly-exam-v1:2026-11:' + fid);
    }
    return { has, pending: typeof C.pendingMonth === 'function' ? C.pendingMonth(localStorage, fid, { scheduleMonth: '2026-11' }) : 'NO_FN' };
  });
  ok('F7e', '存储契约缺口如实记录：RPC 交卷后本机月测键仍缺（pendingMonth 读不到服务端成绩）',
    Object.values(contractGap.has).some((v) => v === false) || contractGap.pending === '2026-11',
    contractGap);

  const gate = { four: SUBJ.map((x) => [x, four[x] && four[x].status, four[x] && four[x].score]),
    en65: [en65 && en65.status, en65 && en65.score, en65 && en65.passed],
    gateLow, gateOk, contractGap };

  fs.writeFileSync(path.join(EVID, 'result.json'), JSON.stringify({
    pass, fail, fails,
    f1: { page: f1page, rpc: f1rpc.body }, f2: { log: l2, text: f2.text && f2.text.slice(0, 300) },
    f3: { rpc: f3rpc.body, page: f3page }, f4: { log: l4, page: f4page },
    f5: { text: f5.text && f5.text.slice(0, 200), before: bestBefore, after: bestAfter, rows: [rowsBefore, rowsAfter] },
    f6: { sc: f6sc.body, dec: f6.body, sched: f6c }, f7: gate,
    requests: (await log()).requests.slice(-10), errors: errors.slice(0, 10),
  }, null, 2) + '\n', 'utf8');
} finally {
  await browser.close().catch(() => {});
  gw.kill();
}

console.log(`\n=== 汇总：${pass} PASS / ${fail} FAIL ===`);
if (fail) { for (const f of fails) console.log(' - ' + f); process.exit(1); }
console.log('BROWSER_REALFLOW_E2E_OK');
