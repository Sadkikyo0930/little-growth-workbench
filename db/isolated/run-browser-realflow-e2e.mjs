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

  /* ========== F7：四科联合闸门 —— **真实四科交卷 + 真实首页解锁**（不手造聚合） ==========
     SUPERVISOR-1419 `7646214181` 裁定：
       「批准服务端确认后按既有 family/month/subject 最高分镜像契约写入并在首页恢复时读云端 best，
         失败不伪成功；F7e 当前把缺陷存在当 PASS，必须改为实际首页解锁断言，
         先低分后达标、再低分仍解锁，不用手造聚合替代。」
     因此本版**删除**原先 `aggOf()` 手工拼的聚合：判定输入改为真实首页
     `v6/monthly-assessment-hub.html` 自己的 `evaluatePapers(C,{storage:localStorage,…})` +
     `monthly80Decision`；分数来自「RPC 交卷 → 按最高分镜像进本机月测键」，并由
     **第二台独立设备**（全新 context、零本机成绩）打开首页时从云端 best 恢复。
     顺序按主管要求：先低分（英语 13/20）→ 看首页不放行 → 达标（20/20）→ 放行 → 再低分 → 仍放行。 */
  const SUBJ = ['cn', 'ma', 'en', 'sc'];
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

  /* 先低分：语/数/科 20/20 达标，英语 13/20=65 未达标 */
  const four = {};
  for (const sub of ['cn', 'ma', 'sc']) four[sub] = await realMonthlyAttempt(sub, 20);
  four.en = await realMonthlyAttempt('en', 13);
  ok('F7a', '先低分：语文/数学/科学 20/20 达标；英语 13/20=65 服务端 passed=false',
    ['cn', 'ma', 'sc'].every((x) => four[x] && ['RECORDED', 'ALREADY_RECORDED'].includes(four[x].status)
      && four[x].passed === true && Number(four[x].score) === 100)
    && four.en && four.en.status === 'RECORDED' && four.en.passed === false && Number(four.en.score) === 65,
    SUBJ.map((x) => [x, four[x] && four[x].status, four[x] && four[x].score, four[x] && four[x].passed]));

  /* 设备 B：**第二台独立设备**。只带家庭身份与设备 A 真实的课程完成状态，零本机月测成绩。
     首页（monthly-assessment-hub.html）加载时先读云端 best 再镜像，随后用同一份真实规则判 80%。 */
  const stateA = await page.evaluate(() => localStorage.getItem('growth-workbench-v6-adaptive-2'));
  const DEV_B = 'e2e-device-b0002';
  const ctxB = await browser.newContext({ viewport: { width: 430, height: 932 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
  ctxB.setDefaultTimeout(20000);
  await ctxB.addInitScript(({ stateJson, familyId, deviceId, base }) => {
    try {
      /* 隔离宿主契约（与 db/isolated 网关同一套夹具）：
         hub 页用 ensureFamilyIdForPage()，它在隔离宿主内只采信 __V6_IDENTITY_RESOLVER__，
         身份一律从本机已注入的家庭 id 解析（等价契约，不是「测试替它决定放行」）。 */
      globalThis.__V6_TEST_BASE_URL__ = base;
      globalThis.__V6_IDENTITY_RESOLVER__ = async () => {
        const fid = localStorage.getItem('v6-family-id');
        return fid ? { ok: true, familyId: fid, role: 'parent' } : { ok: false, code: 'NO_SESSION' };
      };
      if (localStorage.getItem('__v6_e2e_seeded') === '1') return;
      localStorage.setItem('growth-workbench-v6-adaptive-2', stateJson);
      localStorage.setItem('v6-family-id', familyId);
      localStorage.setItem('v6-device-id', deviceId);
      localStorage.setItem('__v6_e2e_seeded', '1');
    } catch (e) { /* about:blank */ }
  }, { stateJson: stateA, familyId: FAM, deviceId: DEV_B, base: BASE });

  async function openHubB() {
    const pb = await ctxB.newPage();
    const errs = [];
    pb.on('pageerror', (e) => errs.push(String((e && e.message) || e)));
    await pb.goto(`${BASE}/v6/monthly-assessment-hub.html`, { waitUntil: 'load' });
    await pb.waitForFunction(() => {
      const b = document.getElementById('monthly80');
      return b && (b.textContent || '').length > 40;
    }, null, { timeout: 45000 }).catch(() => {});
    const dom = await pb.locator('#monthly80').innerText().catch(() => '');
    const restore = await pb.evaluate(() => window.__V6_MONTHLY_BEST_RESTORE__ || null);
    const linkCount = await pb.locator('[data-v6-nav="next-month"]').count().catch(() => 0);
    /* 首页**自己**再算一次（同一份 evaluatePapers/monthly80Decision + 同一份 localStorage），
       返回真实判定，不用测试侧拼聚合。 */
    const snap = await pb.evaluate(() => {
      const r = window.__V6_RENDER_MONTHLY80__ ? window.__V6_RENDER_MONTHLY80__({ locked: false }) : null;
      const fid = localStorage.getItem('v6-family-id');
      const has = {};
      for (const s of ['cn', 'ma', 'en', 'sc']) has[s] = !!localStorage.getItem('v6-' + s + '-monthly-exam-v1:2026-11:' + fid);
      const rowsOf = (s) => {
        try { return JSON.parse(localStorage.getItem('v6-' + s + '-monthly-exam-v1:2026-11:' + fid) || '[]').length; }
        catch (e) { return -1; }
      };
      return {
        has, rowsEn: rowsOf('en'),
        decision: r && r.decision ? { allowed: r.decision.allowed, reason: r.decision.reason,
          below: r.decision.belowSubjects, missing: r.decision.missingSubjects, nextMonth: r.decision.nextMonth } : null,
        papers: r && r.papers ? { allPassed: r.papers.allPassed, en: r.papers.subjects.en
          ? r.papers.subjects.en.correct + '/' + r.papers.subjects.en.total : null } : null,
      };
    });
    await pb.close().catch(() => {});
    return { dom, restore, linkCount, snap, errs };
  }

  const b1 = await openHubB();
  ok('F7e1', '设备 B 首页恢复后四科月测键齐全（旧 F7e 记录的缺口：RPC 交卷后本机读不到成绩）',
    b1.snap.has.cn && b1.snap.has.ma && b1.snap.has.en && b1.snap.has.sc,
    { has: b1.snap.has, restore: b1.restore && { ok: b1.restore.ok, restored: b1.restore.restored, status: b1.restore.status } });
  ok('F7e2', '设备 B 首页按真实云端 best 判定：英语未达 80% → 不放行下月（先低分）',
    b1.snap.decision && b1.snap.decision.allowed === false && b1.snap.decision.reason === 'MONTHLY_SUBJECT_BELOW_80'
    && Array.isArray(b1.snap.decision.below) && b1.snap.decision.below.includes('en'),
    b1.snap.decision);
  ok('F7e3', '设备 B 首页文案「暂不可进入下月…未达 80%」，且不生成下月入口链接',
    /暂不可进入下月/.test(b1.dom) && /未达 80%/.test(b1.dom) && b1.linkCount === 0,
    { text: b1.dom.slice(0, 260), linkCount: b1.linkCount });

  /* 设备 A 重考达标 */
  const enHigh = await realMonthlyAttempt('en', 20);
  ok('F7b', '英语重考 20/20 → RECORDED，服务端 best=100（首次上传后仅更高覆盖）',
    enHigh && ['RECORDED', 'ALREADY_RECORDED'].includes(enHigh.status) && enHigh.passed === true
    && Number(enHigh.score) === 100 && Number(enHigh.best_score) === 100,
    { status: enHigh && enHigh.status, score: enHigh && enHigh.score, best: enHigh && enHigh.best_score });

  const b2 = await openHubB();
  ok('F7f1', '设备 B 再进首页：四科全部 ≥80% → 放行 2026-12（真实首页判定，非手造聚合）',
    b2.snap.decision && b2.snap.decision.allowed === true && b2.snap.decision.nextMonth === '2026-12'
    && b2.snap.papers && b2.snap.papers.allPassed === true,
    { decision: b2.snap.decision, papers: b2.snap.papers });
  ok('F7f2', '设备 B 首页生成下月入口链接（data-v6-nav="next-month"），英语显示 20/20',
    b2.linkCount === 1 && /可以进入下月/.test(b2.dom) && b2.snap.papers && b2.snap.papers.en === '20/20',
    { linkCount: b2.linkCount, en: b2.snap.papers && b2.snap.papers.en, text: b2.dom.slice(0, 200) });

  /* 再低分：成绩与解锁都不回退 */
  const enLow2 = await realMonthlyAttempt('en', 13);
  ok('F7g0', '英语再考 13/20 → 本次 passed=false，但服务端 best 仍 100（低分不覆盖；同分重放幂等 = ALREADY_RECORDED）',
    enLow2 && ['RECORDED', 'ALREADY_RECORDED'].includes(enLow2.status)
    && enLow2.passed === false && Number(enLow2.best_score) === 100,
    { status: enLow2 && enLow2.status, score: enLow2 && enLow2.score, best: enLow2 && enLow2.best_score });
  const b3 = await openHubB();
  ok('F7g1', '再低分后设备 B 首页仍解锁（最佳成绩保留，不被低分打回）',
    b3.snap.decision && b3.snap.decision.allowed === true && b3.snap.papers && b3.snap.papers.en === '20/20',
    { decision: b3.snap.decision, en: b3.snap.papers && b3.snap.papers.en });
  ok('F7g2', '再次进入首页不新增本机行：英语仍是 2 条（65、100），只更高覆盖',
    b3.snap.rowsEn === 2, { rowsEn: b3.snap.rowsEn });
  await ctxB.close().catch(() => {});

  const gate = { four: SUBJ.map((x) => [x, four[x] && four[x].status, four[x] && four[x].score]),
    enHigh: [enHigh && enHigh.status, enHigh && enHigh.score, enHigh && enHigh.best_score],
    deviceB: { low: b1.snap.decision, pass: b2.snap.decision, afterLow: b3.snap.decision,
      rowsEn: b3.snap.rowsEn, restore: b1.restore && { ok: b1.restore.ok, restored: b1.restore.restored } } };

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
