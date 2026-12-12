/**
 * db/isolated/run-browser-assessment-e2e.mjs —— 四科真实页面 → 隔离 RPC → 另一台设备恢复
 *
 * 响应 SUPERVISOR-1017 `7642193418` 第 1 点。之前的证据只到 Node 直连 PGlite，
 * 页面从没调用过 `r5_child_record_assessment`。本脚本把链路补齐并且**只跑隔离**：
 *
 *   Chromium(真实页面) → fetch → 127.0.0.1 上的
 *   `db/isolated/browser-rpc-gateway.mjs`（PGlite 内存库 + 两份候选 SQL + 生产同形
 *   `/v1/rdb/rest/rpc/<fn>`）→ 写 growth_learning_records → 另一台独立设备（独立
 *   browser context = 独立 storage）用 `r5_child_assessment_best` 读回。
 *
 * 设备语义：每次 `newDevice()` 都新建 context，localStorage / IndexedDB 完全独立，
 * 等价于「妈妈手机 / 外婆手机 / iPad」三台设备；测试里只用两台 + 一个别的家庭。
 *
 * 用法：node db/isolated/run-browser-assessment-e2e.mjs [--headful] [--keep]
 *   无浏览器或 chrome 不存在 → 打印 BROWSER_UNAVAILABLE 并以退出码 2 结束（= 未验，不是通过）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const EVID = path.join(ROOT, 'evidence/browser-assessment-rpc');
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
      // playwright-core 是 CJS，ESM 具名导出探测不到 chromium → 走 default
      const api = (mod && mod.chromium) ? mod : (mod && mod.default) || null;
      if (api && api.chromium) return api;
    } catch (e) { if (process.env.DEBUG_PW) console.log('pw load failed', c, String(e && e.message || e)); }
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

/* ---------------- 1. 起隔离网关 ---------------- */
const gw = spawn(process.execPath, [path.join(HERE, 'browser-rpc-gateway.mjs'), '--www', ROOT, '--port', '0'], {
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

const api = async (p) => {
  const r = await fetch(BASE + p);
  return { status: r.status, body: await r.json().catch(() => null) };
};

/* ---------------- 2. 页面夹具：让「课程全部完成 + 跨月补完」成立 ---------------- */
const schedCtx = { window: {} };
vm.createContext(schedCtx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'v6/november-subject-schedule.js'), 'utf8'), schedCtx);
const SCHEDULE = schedCtx.window.V6_NOV_SCHEDULE;
const STATE_KEY = 'growth-workbench-v6-adaptive-2';
const state = { v6Course: { subjects: {} } };
for (const d of SCHEDULE.days) {
  const iso = SCHEDULE.month + '-' + String(d.day).padStart(2, '0');
  const bySubject = {};
  for (const cn of d.subjects) bySubject[cn] = iso + 'T09:00:00+08:00';
  state.v6Course.subjects[iso] = bySubject;
}

const FAM_A = 'e2e-family-a01', DEV_A = 'e2e-device-a0001', DEV_B = 'e2e-device-b0002';
const FAM_B = 'e2e-family-b02', DEV_C = 'e2e-device-c0003';

const browser = await pw.chromium.launch({ executablePath: chromePath, headless: !process.argv.includes('--headful'), args: ['--no-sandbox', '--disable-dev-shm-usage'] });

async function newDevice({ familyId, deviceId, tag }) {
  const ctx = await browser.newContext({ viewport: { width: 430, height: 932 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
  ctx.setDefaultTimeout(20000);
  await ctx.addInitScript(({ stateKey, stateJson, familyId, deviceId }) => {
    try {
      localStorage.setItem(stateKey, stateJson);
      localStorage.setItem('v6-family-id', familyId);
      localStorage.setItem('v6-device-id', deviceId);
    } catch (e) { /* before navigation on about:blank */ }
  }, { stateKey: STATE_KEY, stateJson: JSON.stringify(state), familyId, deviceId });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console:' + m.text()); });
  return { ctx, page, errors, tag };
}

/** 在语/数/科页面上作答：前 n 题选正确项，其余选一个错误项 */
async function submitPaper(page, subject, nCorrect) {
  await page.goto(`${BASE}/v6/monthly-assessment.html?subject=${subject}`, { waitUntil: 'load' });
  await page.waitForFunction(() => {
    const t = document.getElementById('title');
    return t && /20题/.test(t.textContent || '');
  }, null, { timeout: 20000 }).catch(() => {});
  const title = await page.locator('#title').innerText().catch(() => '');
  const answers = await page.evaluate((s) => {
    const D = window.V6_MONTHLY_DATA;
    return (D && D.subjects[s] && D.subjects[s].questions || []).map((q) => ({ answer: q.answer, n: (q.choices || []).length }));
  }, subject);
  const cards = page.locator('#paper > div.card');
  const count = await cards.count();
  if (count !== answers.length || answers.length !== 20) return { ok: false, reason: 'PAGE_NOT_READY', title, count, expected: answers.length };
  for (let i = 0; i < answers.length; i += 1) {
    const pick = i < nCorrect ? answers[i].answer : (answers[i].answer + 1) % answers[i].n;
    await cards.nth(i).locator('button.opt').nth(pick).click();
  }
  await page.locator('#paper > button.primary').click();
  await page.waitForFunction(() => {
    const r = document.getElementById('result');
    return r && !r.hidden && (r.textContent || '').length > 0;
  }, null, { timeout: 20000 });
  const text = await page.locator('#result').innerText();
  return { ok: true, title, text, count };
}

async function submitEnglish(page, pickPattern) {
  // 关键设计：**不复制** freshQuestions() 的洗牌算法（上一轮的教训：测试自写算法会掩盖缺陷）。
  // 这里固定点选第 (i % 4) 个选项，然后拿「页面自己算的本地分数」与「服务端记录的分数」对比：
  // 两者相等 ⇔ 页面提交的是**载荷**；若提交的是显示下标，洗牌后必然不等（A/B 关键）。
  await page.goto(BASE + '/v6/english-monthly-assessment.html', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__V6_EN_ENTRY_STATE__ === 'ALLOWED', null, { timeout: 20000 }).catch(() => {});
  const entry = await page.evaluate(() => window.__V6_EN_ENTRY_STATE__);
  await page.locator('#start').click();
  const rounds = [];
  for (let i = 0; i < 20; i += 1) {
    await page.waitForSelector('#options .option');
    const optCount = await page.locator('#options .option').count();
    const pick = typeof pickPattern === 'function' ? pickPattern(i, optCount) : (i % 4);
    rounds.push({ i, optCount, pick });
    await page.locator('#options .option').nth(pick).click();
    await page.locator('#submit').click();
    await page.locator('#next').click();
  }
  await page.waitForSelector('#results:not(.hidden)', { timeout: 20000 }).catch(() => {});
  await page.waitForFunction(() => {
    const s2 = document.getElementById('saveStatus');
    return s2 && /云端/.test(s2.textContent || '');
  }, null, { timeout: 20000 }).catch(() => {});
  const scoreText = await page.locator('#score').innerText().catch(() => '');
  const save = await page.locator('#saveStatus').innerText().catch(() => '');
  const m = /(\d+)\s*\/\s*100/.exec(scoreText);
  return { ok: true, entry, scoreText, localScore: m ? Number(m[1]) : null, save, rounds };
}

const stats = async () => (await api('/__stats')).body;

try {
  /* --------- 阶段 0：页面真的调到了隔离 RPC --------- */
  await api('/__reset-log');
  const devA = await newDevice({ familyId: FAM_A, deviceId: DEV_A, tag: '妈妈手机' });
  const r0 = await submitPaper(devA.page, 'cn', 12);
  ok('B0a', '语文真实页面渲染 20 题并成功交卷', r0.ok && r0.count === 20, { r0: r0.reason });
  ok('B0b', '页面显示服务端算分（60 分 / 答对 12）', /60\s*\/\s*100/.test(r0.text) && /12/.test(r0.text), { text: (r0.text || '').slice(0, 160) });
  const log1 = (await api('/__log')).body;
  ok('B0c', '网关日志里确有 r5_child_record_assessment 调用（不是本地假成功）',
    log1.requests.some((x) => x.rpc === 'r5_child_record_assessment' && x.status === 200 && x.out_status === 'RECORDED'), log1.requests.slice(-3));

  /* --------- 阶段 1：另一台独立设备恢复 --------- */
  const st1 = await stats();
  const devB = await newDevice({ familyId: FAM_A, deviceId: DEV_B, tag: '外婆手机' });
  await devB.page.goto(`${BASE}/v6/monthly-assessment.html?subject=cn`, { waitUntil: 'load' });
  await devB.page.waitForFunction(() => /已从隔离云端恢复/.test(document.getElementById('mode').textContent || ''), null, { timeout: 20000 }).catch(() => {});
  const modeB = await devB.page.locator('#mode').innerText().catch(() => '');
  ok('B1a', '外婆手机（独立 context/独立 storage）打开同页 → 恢复行显示最佳 60 分、尝试 1 次',
    /最佳 60 分/.test(modeB) && /尝试 1 次/.test(modeB), { modeB });
  ok('B1b', '另一台设备没有本机成绩也拿到云端成绩（恢复来自 RPC 而非 localStorage）',
    !(await devB.page.evaluate(() => localStorage.getItem('v6-cn-monthly-exam-v1:2026-11:e2e-family-a01'))), {});

  /* --------- 阶段 2：更高分覆盖 --------- */
  const r2 = await submitPaper(devA.page, 'cn', 20);
  const st2 = await stats();
  ok('B2a', '同一设备再交 20/20 → 页面显示 100 分', /100\s*\/\s*100/.test(r2.text), { text: (r2.text || '').slice(0, 120) });
  ok('B2b', '云端同科最佳变为 100（max 读取，不原地 UPDATE）',
    (st2.rows.best || []).some((b) => b.family_id === FAM_A && b.subject === 'cn' && Number(b.m) === 100), st2.rows.best);
  const nRows = (x) => { const r = (x.rows.assessments || [])[0]; return r && Number.isFinite(Number(r.n)) ? Number(r.n) : 0; };
  ok('B2c', '低分那一行仍保留（历史明细不丢，不是覆盖写）：行数 = 2',
    nRows(st2) === 2, st2.rows.byType);

  /* --------- 阶段 3：低分不覆盖最佳 + 幂等重放 --------- */
  const r3 = await submitPaper(devA.page, 'cn', 12);
  const st3 = await stats();
  ok('B3a', '再交一次 12/20 → 最佳仍是 100（低分不覆盖）',
    (st3.rows.best || []).some((b) => b.family_id === FAM_A && b.subject === 'cn' && Number(b.m) === 100), st3.rows.best);
  ok('B3b', '同分重放幂等：12of20 行数不增加（ON CONFLICT 命中）',
    nRows(st3) === nRows(st2), { before: nRows(st2), after: nRows(st3) });
  const again = await submitPaper(devA.page, 'cn', 12);
  ok('B3c', '重放时页面明确显示「之前已经交过了/没有重复记录」',
    /已经交过|没有重复记录|未超过/.test(again.text), { text: (again.text || '').slice(0, 160) });

  /* --------- 阶段 4：家庭隔离 --------- */
  const devC = await newDevice({ familyId: FAM_B, deviceId: DEV_C, tag: 'iPad(另一家)' });
  await devC.page.goto(`${BASE}/v6/monthly-assessment.html?subject=cn`, { waitUntil: 'load' });
  await devC.page.waitForTimeout(2500);
  const modeC = await devC.page.locator('#mode').innerText().catch(() => '');
  ok('B4a', '另一家庭设备看不到 A 家成绩（恢复行不出现最佳分数）', !/最佳 \d/.test(modeC), { modeC });
  const rb = await submitPaper(devC.page, 'cn', 8);
  const st4 = await stats();
  ok('B4b', '另一家庭交卷只写自己家（B 家最佳 40，A 家仍 100）',
    (st4.rows.best || []).some((b) => b.family_id === FAM_B && Number(b.m) === 40)
    && (st4.rows.best || []).some((b) => b.family_id === FAM_A && b.subject === 'cn' && Number(b.m) === 100), st4.rows.best);

  /* --------- 阶段 5：数学 / 科学 各 20 题 --------- */
  const rma = await submitPaper(devA.page, 'ma', 20);
  const rsc = await submitPaper(devA.page, 'sc', 20);
  ok('B5a', '数学真实页面 20 题交卷 → 100 分（服务端）', /100\s*\/\s*100/.test(rma.text), { text: (rma.text || '').slice(0, 100) });
  ok('B5b', '科学真实页面 20 题交卷 → 100 分（服务端）', /100\s*\/\s*100/.test(rsc.text), { text: (rsc.text || '').slice(0, 100) });

  /* --------- 阶段 6：英语（洗牌 + 载荷）---------- */
  const ren = await submitEnglish(devA.page, null);
  const st6 = await stats();
  const enBest = (st6.rows.best || []).find((b) => b.family_id === FAM_A && b.subject === 'en');
  ok('B6a', '英语页在隔离 RPC 模式下解锁并完成 20 题（进行到结果页）',
    ren.ok && ren.rounds.length === 20 && ren.entry === 'ALLOWED', { entry: ren.entry, scoreText: ren.scoreText });
  ok('B6b', '英语每题 4 个选项（旧实现写死 3 会让第 4 项永远交不上）',
    ren.rounds.every((x) => x.optCount === 4), ren.rounds.slice(0, 3));
  ok('B6c', '页面本地分数 == 云端记录分数（⇔ 提交的是**载荷**，不是洗牌后的显示下标）',
    ren.localScore !== null && enBest && Number(enBest.m) === ren.localScore,
    { localScore: ren.localScore, serverBest: enBest ? enBest.m : null, save: ren.save });
  ok('B6d', '英语成绩由云端保存（页面显示「云端已保存」，不是本机假成功）', /云端已保存/.test(ren.save), { save: ren.save });

  /* --------- 阶段 7：朗读保留（不需要云端）---------- */
  const devA2 = await newDevice({ familyId: FAM_A, deviceId: DEV_A, tag: '妈妈手机(朗读检查)' });
  await devA2.page.goto(`${BASE}/v6/monthly-assessment.html?subject=cn`, { waitUntil: 'load' });
  await devA2.page.waitForFunction(() => {
    const t = document.getElementById('title');
    return t && /20题/.test(t.textContent || '');
  }, null, { timeout: 20000 }).catch(() => {});
  // 每题一个「朗读题干」按钮（.qrow 里），每个选项也有一个朗读按钮 —— 只断言题干按钮数=20，
  // 不把按钮总数写成实现细节（本轮实测总数为 20 题干 + 60 选项 = 80）。
  const spkStem = await devA2.page.locator('.qrow .spk').count();
  const spkAll = await devA2.page.locator('.spk').count();
  const audioMod = await devA2.page.evaluate(() => !!(window.V6MonthlyAudio && typeof window.V6MonthlyAudio.stemButton === 'function'));
  ok('B7a', '语文页每题都有朗读按钮（20 个题干按钮 + 选项按钮；V6MonthlyAudio 已挂载）',
    spkStem === 20 && spkAll > 20 && audioMod, { spkStem, spkAll, audioMod });
  await devA2.page.screenshot({ path: path.join(EVID, 'cn-page-deviceA.png'), fullPage: false }).catch(() => {});

  /* --------- 阶段 8：失败不假成功（页面已就绪后断网关再交卷）---------- */
  const maPage = devA.page;
  await maPage.goto(`${BASE}/v6/monthly-assessment.html?subject=ma`, { waitUntil: 'load' });
  await maPage.waitForFunction(() => {
    const t = document.getElementById('title');
    return t && /20题/.test(t.textContent || '');
  }, null, { timeout: 20000 }).catch(() => {});
  const maCards = maPage.locator('#paper > div.card');
  const maCount = await maCards.count();
  const maAnswers = await maPage.evaluate(() => (window.V6_MONTHLY_DATA.subjects.ma.questions || []).map((q) => q.answer));
  for (let i = 0; i < maCount; i += 1) {
    await maCards.nth(i).locator('button.opt').nth(maAnswers[i] === undefined ? 0 : maAnswers[i]).click();
  }
  // 可恢复故障注入（SUPERVISOR-1112 7643153485 第 3 点）：不再 kill 网关（杀掉后内存库消失，
  // 只能断言 before>0，等于没验「零新增」）。这里让**下一次 RPC** 返回 500，库与其它端点照常，
  // 于是失败前后都能真实读库比较。
  const beforeFail = (await api('/__stats')).body.rows.assessments[0].n;
  await api('/__fail?count=1');
  await maPage.locator('#paper > button.primary').click();
  await maPage.waitForFunction(() => {
    const r = document.getElementById('result');
    return r && !r.hidden && (r.textContent || '').length > 0;
  }, null, { timeout: 25000 }).catch(() => {});
  const failText = await maPage.locator('#result').innerText().catch(() => '');
  ok('B8a', '网关不可用时交卷 → 页面显示未保存/失败，且不出现任何分数',
    /未保存|失败/.test(failText) && !/\d+\s*\/\s*100\s*分/.test(failText), { failText: failText.slice(0, 200) });
  const afterFail = (await api('/__stats')).body.rows.assessments[0].n;
  ok('B8b', '失败时云端确实没有新增行（故障注入后真实读库 before/after 相同）',
    Number(beforeFail) > 0 && Number(afterFail) === Number(beforeFail), { beforeFail, afterFail });

  await maPage.screenshot({ path: path.join(EVID, 'ma-fail-nofake.png'), fullPage: false }).catch(() => {});
  await devA.page.screenshot({ path: path.join(EVID, 'cn-result-deviceA.png'), fullPage: true }).catch(() => {});
} catch (e) {
  fail += 1;
  fails.push('RUNNER_EXCEPTION ' + String(e && e.message || e));
  console.log('  FAIL RUNNER_EXCEPTION ' + String(e && e.stack || e));
} finally {
  try { await browser.close(); } catch { /* ignore */ }
  try { gw.kill('SIGKILL'); } catch { /* ignore */ }
}

const summary = { pass, fail, fails };
fs.writeFileSync(path.join(EVID, 'result.json'), JSON.stringify(summary, null, 2));
console.log('\nBROWSER-E2E ' + pass + '/' + (pass + fail) + ' passed, ' + fail + ' failed');
if (fail) console.log('FAILS:\n' + fails.join('\n'));
process.exit(fail ? 1 : 0);
