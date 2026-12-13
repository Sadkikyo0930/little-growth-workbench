/**
 * db/isolated/run-browser-makeup-e2e.mjs —— 补测页（原课程日卷）→ 隔离 RPC → 另一台设备恢复
 *
 * 响应 SUPERVISOR-1017 `7642193418` 第 2 点：
 *   「补测必须原课程日题目及自动资格，不用月测替代。」
 *
 * 本轮修的真缺陷（两条，都是「看起来有、其实没有」）：
 *   ① 服务端补测分支只认 `month-YYYY-MM` 月测卷 → 孩子补 11-05 的数学，判分用的是整月 20 题月测卷；
 *   ② 补测页确实用了原课程日题库，但提交走 `makeup-records-client` **直接写表**，分数由页面自己算，
 *      服务端没有任何答案键校验（客户端自报分即可入库）。
 * 现在：补测页在隔离 RPC 模式下提交 `day-YYYY-MM-DD` 原课程日卷，总分/答对数/分数全部由服务端
 * 按该日真实题库答案键算出；「那天没排这门课 / 那天其实上过课 / 未来日」由 r5_makeup_qualified 派生资格拒绝。
 *
 * 链路：Chromium(真实补测页) → POST 127.0.0.1/v1/rdb/rest/rpc/r5_child_record_assessment
 *       → PGlite 内存库（月测注册表 + 日卷注册表 + 成绩 RPC）→ 另一台独立 context 设备 RPC 回读。
 *
 * 用法：node db/isolated/run-browser-makeup-e2e.mjs [--headful]
 *   无浏览器/无 chromium → 打印 BROWSER_UNAVAILABLE 并以退出码 2 结束（= 未验，不是通过）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
/**
 * MA-SC-COURSEWARE（SUPERVISOR-2120 7652305281）：补测页题面现在来自**服务端注册表产物**
 * （r5_day_paper_public），不再是本地月测题库。所以本脚本的「正确答案」也必须取自
 * **注册表产物** evidence/DAY-PAPER-REGISTRY-20261212.json，而不是取题器或本地 core ——
 * 否则就是「用取题器验自己」。主管 7652305281 明确点过这个审计缺陷。
 */
const REG = JSON.parse(fs.readFileSync(path.join(ROOT, 'evidence/DAY-PAPER-REGISTRY-20261212.json'), 'utf8'));
const paperOf = (day, subject) => (REG.papers || []).find((p) => Number(p.day) === Number(day) && p.subject === subject) || null;
const keysOf = (day, subject) => {
  const p = paperOf(day, subject);
  return p ? p.answers.map((a) => ({ answer: Number(a.answer), n: Number(a.opt), q: a.q })) : [];
};
const EVID = path.join(ROOT, 'evidence/browser-makeup-rpc');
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

const FAM_A = 'e2e-family-a01', DEV_A = 'e2e-device-a0001', DEV_B = 'e2e-device-b0002';
const FAM_B = 'e2e-family-b02', DEV_C = 'e2e-device-c0003';
const DAY_OK = 20;        // 数学 11-20：网关种子里故意删掉这一天 → 真实缺课
const DAY_DONE = 19;      // 数学 11-19：种子保留 → 已上过课，必须拒
const dayPaper = (d) => 'day-2026-11-' + String(d).padStart(2, '0');

/* ---------------- 1. 起隔离网关（--omit 掉 11-20 数学，构造真实缺课） ---------------- */
const gw = spawn(process.execPath, [path.join(HERE, 'browser-rpc-gateway.mjs'),
  '--www', ROOT, '--port', '0', '--omit', `${FAM_A}:ma:20`, '--omit', `${FAM_B}:ma:20`], {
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
const stats = async () => (await api('/__stats')).body;
const log = async () => (await api('/__log')).body;

/* ---------------- 2. 页面夹具：课程状态全完成（补测页只关心身份 + 指定日题） ---------------- */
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

async function newDevice({ familyId, deviceId, tag }) {
  const ctx = await browser.newContext({ viewport: { width: 430, height: 932 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
  ctx.setDefaultTimeout(20000);
  await ctx.addInitScript(({ stateKey, stateJson, familyId, deviceId }) => {
    try {
      localStorage.setItem(stateKey, stateJson);
      localStorage.setItem('v6-family-id', familyId);
      localStorage.setItem('v6-device-id', deviceId);
    } catch (e) { /* about:blank */ }
  }, { stateKey: 'growth-workbench-v6-adaptive-2', stateJson: JSON.stringify(state), familyId, deviceId });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console:' + m.text()); });
  return { ctx, page, errors, tag };
}

/** 打开补测页并确认渲染出来的是**原课程日**题（题量 = 该日真实题量，不是 20） */
async function openMakeup(page, day, subject = 'ma') {
  await page.goto(`${BASE}/v6/makeup-assessment.html?day=${day}&subject=${subject}`, { waitUntil: 'load' });
  await page.waitForFunction(() => {
    const t = document.getElementById('title');
    return t && /补课测评/.test(t.textContent || '');
  }, null, { timeout: 20000 }).catch(() => {});
  const title = await page.locator('#title').innerText().catch(() => '');
  const count = await page.locator('#paper > div.card').count();
  const meta = await page.locator('#mode').innerText().catch(() => '');
  return { title, count, meta };
}

/** 逐题作答：前 nCorrect 题选正确答案，其余选一个错误项 */
async function submitMakeup(page, nCorrect, dayArg, subjectArg = 'ma') {
  await page.waitForSelector('#paper > div.card');
  const cards = page.locator('#paper > div.card');
  const count = await cards.count();
  const answers = await page.evaluate((c) => {
    const q = [];
    const D = window.V6_MONTHLY_DATA;
    void D;
    const boxes = document.querySelectorAll('#paper > div.card');
    for (let i = 0; i < boxes.length; i += 1) q.push(i);
    return q;
  }, count);
  // 正确答案来自**注册表产物**（服务端判分用的同一份数据），不是本地题库、也不是取题器
  const keys = keysOf(dayArg, subjectArg);
  if (keys.length !== count) return { ok: false, reason: 'PAGE_KEY_MISMATCH', count, expected: keys.length };
  for (let i = 0; i < count; i += 1) {
    const pick = i < nCorrect ? keys[i].answer : (keys[i].answer + 1) % keys[i].n;
    await cards.nth(i).locator('button.opt').nth(pick).click();
  }
  await page.locator('#paper > button.primary').click();
  await page.waitForFunction(() => {
    const r = document.getElementById('result');
    return r && !r.hidden && (r.textContent || '').length > 0;
  }, null, { timeout: 25000 });
  const out = await page.locator('#result').innerText();
  return { ok: true, text: out, count };
}

try {
  /* --------- M0：补测页用的是原课程日题，不是月测 20 题 --------- */
  await api('/__reset-log');
  const devA = await newDevice({ familyId: FAM_A, deviceId: DEV_A, tag: '妈妈手机' });
  const m0 = await openMakeup(devA.page, DAY_OK, 'ma');
  ok('M0a', '补测页渲染 11-20 数学补课测评（真实页面，不是月测页）', /11月20日/.test(m0.title) && /数学/.test(m0.title), { title: m0.title });
  // SUPERVISOR-2120：数学日卷 = 当天原课全部 18 题（旧实现只有 1 题且与课件不同源）。
  // 断言随真实题量更新，规则未动（80% → 15/18 达标）。
  const PAPER20 = paperOf(DAY_OK, 'ma');
  ok('M0b', '题量 = 注册表该日真实课程题量（数学 18 题），不是月测 20 题',
    !!PAPER20 && m0.count === PAPER20.item_count && PAPER20.item_count === 18 && !/20题/.test(m0.title),
    { count: m0.count, registry: PAPER20 && PAPER20.item_count, title: m0.title });
  ok('M0c', '题面来自云端原课程日卷：页面标注卷版本（不含答案键）',
    /卷版本/.test(m0.meta) && /原课程日/.test(m0.meta), { meta: m0.meta.slice(0, 200) });

  /* --------- M1：交卷真的走隔离 RPC，且题卷是 day- 命名空间 --------- */
  const r1 = await submitMakeup(devA.page, 18, DAY_OK, 'ma');
  ok('M1a', '补测页交卷成功并显示结果区', r1.ok, { r1: r1.reason });
  const l1 = await log();
  const resp = (l1.requests || []).filter((x) => x.rpc === 'r5_child_record_assessment');
  ok('M1b', '网关日志确有 r5_child_record_assessment 调用且服务端 RECORDED',
    resp.some((x) => x.out_status === 'RECORDED'), resp.slice(-3));
  ok('M1c', '提交的题卷是原课程日卷 day-2026-11-20，kind=makeup，source_day=20（不是 month- 卷）',
    resp.some((x) => x.paper === dayPaper(DAY_OK) && x.kind === 'makeup' && Number(x.source_day) === DAY_OK), resp.slice(-3));

  /* --------- M2：分数由服务端算，且总分 = 原日题量 --------- */
  ok('M2a', '页面显示服务端算分（100 / 100 分 · 答对 18 / 18（服务端算分））',
    /100\s*\/\s*100/.test(r1.text) && /答对\s*18\s*\/\s*18/.test(r1.text) && /服务端算分/.test(r1.text), { text: r1.text.slice(0, 220) });

  /* --------- M3：另一台独立设备恢复 --------- */
  const devB = await newDevice({ familyId: FAM_A, deviceId: DEV_B, tag: '外婆手机' });
  await openMakeup(devB.page, DAY_OK, 'ma');
  const restored = await devB.page.evaluate(async () => {
    // 设备 B 只打开页面、不交卷：模块默认没被 import，这里显式加载页面自己的 RPC 模块
    // （与 A 交卷时 import 的是同一份文件，不是测试另写的读法）。
    const m = await import('/v6/r5/assessment-page-rpc.mjs');
    const month = (window.V6_NOV_SCHEDULE || {}).month || '2026-11';
    return m.restore({ familyId: localStorage.getItem('v6-family-id'), month, subject: 'ma', kind: 'makeup' });
  });
  ok('M3a', '另一台设备（独立 context/独立 storage）用 RPC 读到补测最佳 100 分、尝试 ≥1 次',
    restored && restored.ok === true && Number(restored.best && restored.best.score) === 100 && Number(restored.attempts) >= 1,
    restored);
  ok('M3b', '读回的总题量是该日真实题量 18（不是月测 20）',
    restored && restored.best && Number(restored.best.total) === 18, restored && restored.best);

  /* --------- M4：自动资格拒绝（那天其实上过课）+ 失败不假成功 --------- */
  const before = (((await stats()).rows || {}).assessments || [{}])[0].n || 0;
  const devC = await newDevice({ familyId: FAM_B, deviceId: DEV_C, tag: 'iPad / 另一家庭' });
  await openMakeup(devC.page, DAY_DONE, 'ma');
  const r4 = await submitMakeup(devC.page, 1, DAY_DONE, 'ma');
  const l4 = await log();
  const rej = (l4.requests || []).filter((x) => x.rpc === 'r5_child_record_assessment').slice(-1)[0];
  ok('M4a', '11-19 数学已有课程记录 → 服务端 MAKEUP_NOT_QUALIFIED(COURSE_NOT_MISSED)',
    rej && rej.out_status === 'MAKEUP_NOT_QUALIFIED', rej);
  ok('M4b', '页面显示「未保存」，不显示任何分数（失败不假成功）',
    /未保存/.test(r4.text) && !/\d+\s*\/\s*100/.test(r4.text), { text: r4.text.slice(0, 160) });
  const after = (((await stats()).rows || {}).assessments || [{}])[0].n || 0;
  ok('M4c', '被拒的这次没有新增任何行（零写入）', Number(after) === Number(before), { before, after });

  /* --------- M5：「不用月测替代」在浏览器里也拒 --------- */
  const m5 = await devA.page.evaluate(async ({ base }) => {
    const r = await fetch(base + '/isolated-r5/v1/rdb/rest/rpc/r5_child_record_assessment', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer isolated:' + localStorage.getItem('v6-family-id') },
      body: JSON.stringify({
        p_family: localStorage.getItem('v6-family-id'),
        p_device: localStorage.getItem('v6-device-id'),
        p_paper: 'month-2026-11', p_subject: 'ma', p_kind: 'makeup', p_source_day: 20,
        p_answers: { 1: 0 },
      }),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, { base: BASE });
  ok('M5', '浏览器内直接拿月测卷当补测交 → BAD_PAPER(monthly_paper_cannot_substitute_makeup)，零写入',
    m5.body && m5.body.status === 'BAD_PAPER' && m5.body.reason === 'monthly_paper_cannot_substitute_makeup'
    && m5.body.zero_write === true, m5.body);

  /* --------- M6：同日同分重放幂等 --------- */
  const before2 = (((await stats()).rows || {}).assessments || [{}])[0].n || 0;
  await openMakeup(devA.page, DAY_OK, 'ma');
  await submitMakeup(devA.page, 18, DAY_OK, 'ma');
  const l6 = await log();
  const replay = (l6.requests || []).filter((x) => x.rpc === 'r5_child_record_assessment').slice(-1)[0];
  const after2 = (((await stats()).rows || {}).assessments || [{}])[0].n || 0;
  ok('M6a', '同一天同分重放 → ALREADY_RECORDED（幂等，不新增行）',
    replay && replay.out_status === 'ALREADY_RECORDED' && Number(after2) === Number(before2), { replay, before2, after2 });

  fs.writeFileSync(path.join(EVID, 'result.json'), JSON.stringify({
    pass, fail, fails,
    m0, r1: { count: r1.count, text: r1.text.slice(0, 400) },
    requests: (await log()).requests.slice(-12),
    restored,
  }, null, 2) + '\n', 'utf8');
} finally {
  await browser.close().catch(() => {});
  gw.kill();
}

console.log(`\n=== 汇总：${pass} PASS / ${fail} FAIL ===`);
if (fail) { for (const f of fails) console.log(' - ' + f); process.exit(1); }
console.log('BROWSER_MAKEUP_E2E_OK');
