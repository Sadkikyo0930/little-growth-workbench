/**
 * db/isolated/run-browser-entry-restore-e2e.mjs
 * AGO-WB-REAL-002 / SUPERVISOR-1620 `7648108167` 第 2 点（月测发布关键路径）
 *
 * 主管原话：
 *   「F7 真实测试仍需区分 hub 与 V6 index 实际入口，设备 B 预填课程状态不能证明课程跨设备恢复；
 *     只补这条发布关键路径及生产触发器 / r5_assert_member 只读兼容性，给明确发布阻塞。」
 *
 * 本脚本要回答的三个问题（每个都必须**真跑**出来，不靠静态推断）：
 *   Q1 真实 V6 首页（index.html）的月测闸门能不能拿到家庭身份？——上一版 index.html **不加载**
 *      v6-family-boot.js，而闸门只认 localStorage 的 v6-family-id：没打开过月测页的设备，
 *      首页恒为「未识别家庭身份」。本轮已修（加载同一身份入口 + 等解析完成），此处做 A/B 证据。
 *   Q2 设备 B 的课程完成状态能不能**从服务端**恢复？—— 本次**不**把设备 A 的 localStorage 塞给 B，
 *     只给 B 家庭身份 + 设备号；B 自己从隔离网关 `GET .../growth_learning_records` 读
 *     服务端 course-complete 行，再走**真实产品模块** family-progress-merge 的
 *      `planMerge/applyMerge` 落盘。恢复前后各判一次闸门。
 *   Q3 两个真实入口（index.html 与 monthly-assessment-hub.html）是否同一份判定？——分别断言
 *     reason / allowed / 下月链接，且 `index.html?nextMonth=2026-12` 直接 URL 也走同一闸门。
 *
 * 边界：只连 127.0.0.1 隔离网关（PGlite 内存库），不连生产、不写生产、不装软件。
 * 用法：node db/isolated/run-browser-entry-restore-e2e.mjs [--headful]
 *   无浏览器 → BROWSER_UNAVAILABLE + exit 2（= 未验，不是通过）。
 */
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const EVID = path.join(ROOT, 'evidence/browser-entry-restore');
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

const FAM = 'e2e-family-a01';
const FAM_OTHER = 'e2e-family-b02';
const DEV_A = 'e2e-device-a0001';
const DEV_B = 'e2e-device-b0002';

/* ---------------- 0. 静态 A/B：首页到底有没有加载身份入口 ---------------- */
const indexNew = fs.readFileSync(path.join(ROOT, 'v6/index.html'), 'utf8');
let indexHead = '';
try { indexHead = execFileSync('git', ['show', 'HEAD:v6/index.html'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); } catch { indexHead = ''; }
ok('E0a', 'A/B 前提：HEAD（上一版）的 v6/index.html **不含** v6-family-boot.js',
  indexHead.length > 0 && !indexHead.includes('v6-family-boot.js'), { headLen: indexHead.length });
ok('E0b', '本候选 v6/index.html 已加载同一身份入口 v6-family-boot.js（script 标签计 1 次）',
  (indexNew.match(/<script[^>]+src="\.\/v6-family-boot\.js[^"]*"/g) || []).length === 1,
  { tags: (indexNew.match(/<script[^>]+src="\.\/v6-family-boot\.js[^"]*"/g) || []).length });

/* ---------------- 1. 隔离网关：种服务端 course-complete 行 ---------------- */
const gw = spawn(process.execPath, [path.join(HERE, 'browser-rpc-gateway.mjs'), '--www', ROOT, '--port', '0',
  '--course-complete', FAM], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
const port = await new Promise((resolve, reject) => {
  let buf = '';
  const t = setTimeout(() => reject(new Error('gateway timeout: ' + buf.slice(-600))), 120000);
  gw.stdout.on('data', (d) => {
    buf += d.toString();
    const m = /GATEWAY_READY (\d+)/.exec(buf);
    if (m) { clearTimeout(t); resolve(Number(m[1])); }
  });
  gw.stderr.on('data', (d) => { buf += d.toString(); });
  gw.on('exit', (c) => { clearTimeout(t); reject(new Error('gateway exited ' + c + ': ' + buf.slice(-600))); });
});
const BASE = `http://127.0.0.1:${port}`;
console.log('gateway: ' + BASE);
const api = async (p) => { const r = await fetch(BASE + p); return { status: r.status, body: await r.json().catch(() => null) }; };
const log = async () => (await api('/__log')).body;

/* 服务端 course-complete 行的真实数量（判断 B 恢复的起点是否真的来自服务端） */
const selPath = '/isolated-r5/v1/rdb/rest/growth_learning_records?family_id=eq.' + FAM;
const rowsResp = await (async () => {
  const r = await fetch(BASE + selPath + '&record_type=eq.course-complete',
    { headers: { authorization: 'Bearer isolated:' + FAM } });
  return { status: r.status, body: await r.json().catch(() => null) };
})();
const rowsNoTok = await (async () => {
  const r = await fetch(BASE + selPath + '&record_type=eq.course-complete');
  return { status: r.status, body: await r.json().catch(() => null) };
})();
ok('E1b', '无令牌读取被拒（401，不是返回空数组冒充成功）',
  rowsNoTok.status === 401 && rowsNoTok.body && rowsNoTok.body.code === 'NO_SESSION', rowsNoTok);
ok('E1', '隔离网关的服务端确有 course-complete 行（不是空库假通过）',
  rowsResp.status === 200 && Array.isArray(rowsResp.body) && rowsResp.body.length > 0,
  { status: rowsResp.status, rows: Array.isArray(rowsResp.body) ? rowsResp.body.length : rowsResp.body });

const browser = await pw.chromium.launch({ executablePath: chromePath, headless: !process.argv.includes('--headful'),
  args: ['--no-sandbox', '--disable-dev-shm-usage'] });

/** 新设备：只给身份（模拟家长已登录），**不**给任何学习状态。 */
async function newDevice(deviceId, { withIdentity = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 430, height: 932 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
  ctx.setDefaultTimeout(25000);
  await ctx.addInitScript(({ familyId, deviceId, base, withIdentity }) => {
    try {
      globalThis.__V6_TEST_BASE_URL__ = base;
      globalThis.__V6_IDENTITY_RESOLVER__ = async () => (familyId
        ? { ok: true, familyId, role: 'parent' } : { ok: false, code: 'NO_SESSION' });
      if (localStorage.getItem('__e2e_device_seeded') === '1') return;
      if (withIdentity) localStorage.setItem('v6-device-id', deviceId);
      localStorage.setItem('__e2e_device_seeded', '1');
    } catch (e) { /* about:blank */ }
  }, { familyId: withIdentity ? FAM : null, deviceId, base: BASE, withIdentity });
  return ctx;
}

/** 打开真实首页并读闸门；等身份解析结束（模块已 await boot） */
async function openIndex(ctx, query = '') {
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String((e && e.message) || e)));
  await p.goto(`${BASE}/v6/index.html${query}`, { waitUntil: 'load' });
  await p.waitForFunction(() => !!window.__V6_M80_ENTRY__, null, { timeout: 30000 }).catch(() => {});
  await p.waitForTimeout(600);
  const snap = await p.evaluate(() => {
    const e = window.__V6_M80_ENTRY__ || null;
    return {
      entry: e ? { api: e.api, identity: e.identity || null, mounted: !!e.mounted, cardMounted: !!e.cardMounted,
        bestRestore: e.bestRestore || null, blocked: e.blocked === undefined ? null : e.blocked } : null,
      status: e && e.status ? { ok: e.status.ok, reason: e.status.reason, family: e.status.family,
        courseComplete: e.status.courseComplete,
        allowed: e.status.decision ? e.status.decision.allowed : null,
        decisionReason: e.status.decision ? e.status.decision.reason : null,
        below: e.status.decision ? e.status.decision.belowSubjects : null,
        missing: e.status.decision ? e.status.decision.missingSubjects : null,
        nextMonth: e.status.decision ? e.status.decision.nextMonth : null } : null,
      familyIdKey: localStorage.getItem('v6-family-id'),
      courseDays: (() => { try { const s = JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}');
        return Object.keys((s.v6Course && s.v6Course.subjects) || {}).length; } catch (e) { return -1; } })(),
      remoteRestored: (() => { try { const s = JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}');
        const r = (s.v6Course && s.v6Course.remoteRestored) || {}; return Object.keys(r).length; } catch (e) { return -1; } })(),
      landing: (() => { const b = document.getElementById('v6NextMonthLanding'); return b ? b.innerText.slice(0, 240) : null; })(),
    };
  });
  await p.close().catch(() => {});
  return { ...snap, errs };
}

/** 打开真实月测中心 hub */
async function openHub(ctx) {
  const p = await ctx.newPage();
  await p.goto(`${BASE}/v6/monthly-assessment-hub.html`, { waitUntil: 'load' });
  await p.waitForFunction(() => {
    const b = document.getElementById('monthly80');
    return b && (b.textContent || '').length > 40;
  }, null, { timeout: 45000 }).catch(() => {});
  const dom = await p.locator('#monthly80').innerText().catch(() => '');
  const linkCount = await p.locator('[data-v6-nav="next-month"]').count().catch(() => 0);
  await p.close().catch(() => {});
  return { dom, linkCount };
}

/** 真实产品模块：从服务端行恢复课程完成状态（不预填） */
async function restoreFromServer(ctx, { rowsPath, familyId = FAM, onlyType = null } = {}) {
  const p = await ctx.newPage();
  await p.goto(`${BASE}/v6/index.html`, { waitUntil: 'load' });   // 只为拿到同源页面
  const out = await p.evaluate(async ({ rowsPath, familyId, base, onlyType }) => {
    const tok = 'isolated:' + familyId;
    const url = base + rowsPath + (onlyType ? '&record_type=eq.' + onlyType : '');
    const r = await fetch(url, { headers: { authorization: 'Bearer ' + tok } });
    const rows = await r.json().catch(() => null);
    const m = await import('/v6/family-progress-merge.mjs');
    const KEY = m.STATE_KEY || 'growth-workbench-v6-adaptive-2';
    const raw = localStorage.getItem(KEY);
    const local = raw ? JSON.parse(raw) : { records: [], v6Course: { subjects: {} } };
    if (!Array.isArray(local.records)) local.records = [];
    let plan = null, error = null, applied = null;
    try {
      plan = m.planMerge(local, rows, familyId);
      applied = m.applyMerge(local, plan);
      localStorage.setItem(KEY, JSON.stringify(applied.state));
    } catch (e) { error = String((e && e.message) || e); }
    return { httpStatus: r.status, rows: Array.isArray(rows) ? rows.length : null,
      rowsSample: Array.isArray(rows) ? rows.slice(0, 2) : rows,
      additions: plan ? plan.additions.length : null, skipped: plan ? plan.skipped.length : null,
      added: applied ? applied.added : null, error };
  }, { rowsPath, familyId, base: BASE, onlyType });
  await p.close().catch(() => {});
  return out;
}

const SUBJ = ['cn', 'ma', 'en', 'sc'];
async function rpc(p, kind, paper, subject, answers) {
  return p.evaluate(async ({ base, kind, paper, subject, answers }) => {
    const r = await fetch(base + '/isolated-r5/v1/rdb/rest/rpc/r5_child_record_assessment', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer isolated:' + localStorage.getItem('v6-family-id') },
      body: JSON.stringify({ p_family: localStorage.getItem('v6-family-id'),
        p_device: localStorage.getItem('v6-device-id'), p_paper: paper, p_subject: subject,
        p_kind: kind, p_source_day: null, p_answers: answers }),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, { base: BASE, kind, paper, subject, answers });
}

/* ---------------- 2. 设备 A：真实首页 ---------------- */
const ctxA = await newDevice(DEV_A);
const a0 = await openIndex(ctxA);
ok('E2a', '设备 A 首页真实入口：身份由首页自身解析（boot 已加载，不再依赖「先打开月测页」）',
  a0.entry && a0.entry.identity && a0.entry.identity.bootPresent === true
  && a0.entry.identity.resolved === true && a0.familyIdKey === FAM,
  a0.entry && a0.entry.identity);
ok('E2b', '设备 A 首页入口 UI 真实挂载（底部 tab + 成长中心卡片各 1）',
  a0.entry && a0.entry.mounted === true && a0.entry.cardMounted === true, a0.entry);
ok('E2c', '设备 A 尚无课程完成状态 → 首页闸门 PREV_MONTH_COURSE_REMAINING（fail-closed，不放行）',
  a0.status && a0.status.ok === true && a0.status.decisionReason === 'PREV_MONTH_COURSE_REMAINING'
  && a0.status.allowed === false, a0.status);

/* 设备 A 从服务端恢复（同一份真实模块；证明 A 侧也是服务端权威而不是预填） */
const ra = await restoreFromServer(ctxA, { rowsPath: selPath, onlyType: 'course-complete' });
ok('E3', '设备 A 用真实模块从服务端行恢复课程完成（additions > 0，未读任何本地预填）',
  ra.error === null && ra.httpStatus === 200 && ra.additions > 0 && ra.added > 0, ra);

const a1 = await openIndex(ctxA);
ok('E4', '恢复后首页闸门进入下一档：课程已完成但四科未交卷 → MONTHLY_PAPER_MISSING',
  a1.status && a1.status.courseComplete === true && a1.status.decisionReason === 'MONTHLY_PAPER_MISSING',
  a1.status);

/* ---------------- 3. 设备 A 真实交卷（服务端算分） ---------------- */
const pageA = await ctxA.newPage();
await pageA.goto(`${BASE}/v6/index.html`, { waitUntil: 'load' });
const answersOf = async (subject, correctN) => pageA.evaluate(({ subject, correctN }) => {
  const D = window.V6_MONTHLY_DATA;
  const qs = Array.isArray((D.subjects[subject] || {}).questions) ? D.subjects[subject].questions : [];
  const a = {};
  qs.forEach((q, i) => {
    const ans = Number(q.answer); const n = (q.choices || []).length;
    a[String(i + 1)] = i < correctN ? ans : (ans + 1) % n;
  });
  return a;
}, { subject, correctN });

const four = {};
for (const s of ['cn', 'ma', 'sc']) four[s] = await rpc(pageA, 'monthly', 'month-2026-11', s, await answersOf(s, 20));
/* 英语原卷在独立页面 `const items` 里，按下标构造「13 对」 */
const EN_ITEMS = await pageA.evaluate(async () => {
  const html = await (await fetch('./english-monthly-assessment.html')).text();
  const body = (html.match(/const items=\[([\s\S]*?)\n\];/) || [])[1];
  const fn = new Function('return [' + body + '\n];');
  return fn().map((q) => ({ answer: Number(q.answer), n: (q.choices || []).length }));
});
const mkEn = (n) => { const a = {}; EN_ITEMS.forEach((q, i) => { a[String(i + 1)] = i < n ? q.answer : (q.answer + 1) % q.n; }); return a; };
four.en = await rpc(pageA, 'monthly', 'month-2026-11', 'en', mkEn(13));
ok('E5', '真实交卷（服务端算分）：语/数/科 20/20 达标；英语 13/20=65 未达标',
  ['cn', 'ma', 'sc'].every((s) => four[s] && four[s].body && four[s].body.passed === true && Number(four[s].body.score) === 100)
  && four.en && four.en.body && four.en.body.passed === false && Number(four.en.body.score) === 65,
  SUBJ.map((s) => [s, four[s] && four[s].body && four[s].body.status, four[s] && four[s].body && four[s].body.score]));

/* ---------------- 4. 设备 B：零学习状态，先从服务端恢复 ---------------- */
const ctxB = await newDevice(DEV_B);
const b0 = await openIndex(ctxB);
ok('E6a', '设备 B 初始：没有任何课程状态（courseDays=0）→ 首页闸门拒绝 PREV_MONTH_COURSE_REMAINING',
  b0.status && b0.status.decisionReason === 'PREV_MONTH_COURSE_REMAINING' && b0.courseDays === 0, b0.status);
const h0 = await openHub(ctxB);
ok('E6b', '设备 B 初始：月测中心 hub 同样拒绝（两入口同一份判定，非 hub 才拦）',
  /暂不可进入下月/.test(h0.dom) && /课程/.test(h0.dom) && h0.linkCount === 0, { dom: h0.dom.slice(0, 160) });

const rb = await restoreFromServer(ctxB, { rowsPath: selPath, onlyType: 'course-complete' });
ok('E7', '设备 B 从服务端行恢复：planMerge 命中服务端记录并落 remoteRestored（不是预填）',
  rb.error === null && rb.httpStatus === 200 && rb.rows > 0 && rb.added > 0, rb);

const b1 = await openIndex(ctxB);
ok('E8', '设备 B 恢复后首页：课程完成但英语 65 → MONTHLY_SUBJECT_BELOW_80（跨设备课程恢复成立）',
  b1.status && b1.status.courseComplete === true && b1.status.decisionReason === 'MONTHLY_SUBJECT_BELOW_80'
  && Array.isArray(b1.status.below) && b1.status.below.includes('en') && b1.remoteRestored > 0, b1.status);
const h1 = await openHub(ctxB);
ok('E9', '设备 B 恢复后 hub：同样 MONTHLY_SUBJECT_BELOW_80 文案，无下月链接（两入口一致）',
  /暂不可进入下月/.test(h1.dom) && /未达 80%/.test(h1.dom) && h1.linkCount === 0, { dom: h1.dom.slice(0, 200) });

/* ---------------- 5. 英语达标 → 两入口齐放行 + 直接 URL ---------------- */
four.en2 = await rpc(pageA, 'monthly', 'month-2026-11', 'en', mkEn(20));
ok('E10', '英语重考 20/20 → RECORDED，服务端 best=100（仅更高覆盖）',
  four.en2.body && four.en2.body.passed === true && Number(four.en2.body.best_score) === 100, four.en2.body);

const b2 = await openIndex(ctxB);
ok('E11a', '设备 B 首页判定前**确实读过云端 best**（bestRestore.attempted=true 且 ok）',
  b2.entry && b2.entry.bestRestore && b2.entry.bestRestore.attempted === true
  && b2.entry.bestRestore.ok === true, b2.entry && b2.entry.bestRestore);
ok('E11', '设备 B 首页：四科 ≥80% 且课程完成 → ALLOWED / 2026-12（首页自己读云端，不靠先进 hub）',
  b2.status && b2.status.allowed === true && b2.status.nextMonth === '2026-12', b2.status);
const h2 = await openHub(ctxB);
ok('E12', '设备 B hub：放行并生成下月入口链接（两入口一致）',
  /可以进入下月/.test(h2.dom) && h2.linkCount === 1, { dom: h2.dom.slice(0, 160), linkCount: h2.linkCount });
const b2url = await openIndex(ctxB, '?nextMonth=2026-12');
ok('E13', '设备 B 直接 URL index.html?nextMonth=2026-12：同一闸门放行（不绕过、也不额外加锁）',
  b2url.entry && b2url.entry.blocked === false && /已通过四科 80% 闸门/.test(String(b2url.landing || '')), b2url.landing);

four.en3 = await rpc(pageA, 'monthly', 'month-2026-11', 'en', mkEn(13));
const b3 = await openIndex(ctxB);
ok('E14', '再交低分后设备 B 首页仍 ALLOWED（最佳成绩保留，不被低分打回）',
  four.en3.body && four.en3.body.passed === false && b3.status && b3.status.allowed === true,
  { rpc: four.en3.body, status: b3.status });

/* ---------------- 6. 负对照：不能让别的来源冒充课程完成 ---------------- */
const rCross = await restoreFromServer(ctxB, { rowsPath: selPath, onlyType: 'course-complete', familyId: FAM_OTHER });
ok('E15', '跨家庭读取被网关拒绝（RLS 语义，403，不返回空数组冒充成功）',
  rCross.httpStatus === 403 && /RLS_DENIED|token family mismatch/.test(String(rCross.rowsSample && rCross.rowsSample.message || '')), rCross);

const rAttempt = await restoreFromServer(ctxB, {
  rowsPath: '/isolated-r5/v1/rdb/rest/growth_learning_records?family_id=eq.' + FAM, onlyType: 'course-attempt' });
ok('E16', '只有 course-attempt / answer 行时**不能**恢复成课程完成（additions=0，防伪造完成）',
  rAttempt.error === null && rAttempt.rows > 0 && rAttempt.additions === 0, rAttempt);

const b4 = await openIndex(ctxB);
ok('E17', '负对照后设备 B 判定未被污染（仍 ALLOWED，仅来自已确认的服务端 course-complete）',
  b4.status && b4.status.allowed === true && b4.remoteRestored > 0, b4.status);

/* ---------------- 7. 80% 整数边界（5/6=83.33% 不是 80%） ---------------- */
const boundary = await pageA.evaluate(async () => {
  const g = await import('/v6/monthly-80-gate.mjs');
  return {
    p16: g.paperOutcome({ correct: 16, total: 20 }).passed,
    p15: g.paperOutcome({ correct: 15, total: 20 }).passed,
    p56: g.percentText(5, 6),
    p45: g.paperOutcome({ correct: 4, total: 5 }).passed,
  };
});
ok('E18', '阈值仅在 80% 整数比较：16/20 过、15/20 不过、5/6 显示 83.33%（不是 80%）',
  boundary.p16 === true && boundary.p15 === false && boundary.p56 === '83.33%' && boundary.p45 === true, boundary);

/* ---------------- 8. 与生产守卫/触发器的只读兼容性（静态 + 隔离库实跑） ---------------- */
const sql = fs.readFileSync(path.join(ROOT, 'db/candidates/20261211_r5_assessment_rpc.sql'), 'utf8');
const calls = [...sql.matchAll(/public\.r5_assert_member\s*\(([^)]*)\)/g)].map((m) => m[1].trim());
ok('E19', '候选 RPC 对 r5_assert_member 的调用与生产签名 (text, boolean) 一致（2 参，第二参 bool）',
  calls.length > 0 && calls.every((c) => {
    const parts = c.split(',').map((x) => x.trim());
    return parts.length === 2 && /^(true|false)$/i.test(parts[1]);
  }), calls);
ok('E20', '候选 SQL 不在 growth_learning_records 上新建/替换触发器（生产既有重复触发器不被覆盖）',
  !/CREATE\s+(OR\s+REPLACE\s+)?TRIGGER[\s\S]{0,200}?ON\s+public\.growth_learning_records/i.test(sql), { len: sql.length });

const lg = await log();
const gwSrc = fs.readFileSync(path.join(HERE, 'browser-rpc-gateway.mjs'), 'utf8');
const loopbackGuard = /LOOPBACK_ONLY/.test(gwSrc) && /server\.listen\(PORT, '127\.0\.0\.1'/.test(gwSrc);
ok('E21', '全部交互经隔离网关（网关只监听 127.0.0.1 且拒绝非回环 Host；请求日志非空）',
  loopbackGuard && (lg.requests || []).length > 0,
  { requests: (lg.requests || []).length, loopbackGuard });

fs.writeFileSync(path.join(EVID, 'result.json'), JSON.stringify({
  pass, fail, fails,
  staticCheck: { headHasBoot: indexHead.includes('v6-family-boot.js'), newHasBoot: indexNew.includes('v6-family-boot.js') },
  serverRows: Array.isArray(rowsResp.body) ? rowsResp.body.length : rowsResp.body,
  deviceA: { initial: a0, afterRestore: a1, restore: ra, four: SUBJ.map((s) => [s, four[s] && four[s].body]) },
  deviceB: { initial: b0, afterRestore: b1, allowed: b2, afterLow: b3, afterNegative: b4,
    hubInitial: h0, hubRestored: h1, hubAllowed: h2, directUrl: b2url.landing,
    restore: rb, crossFamily: rCross, attemptOnly: rAttempt },
  boundary, assertMemberCalls: calls,
  requests: (lg.requests || []).slice(-14),
}, null, 2) + '\n', 'utf8');

await browser.close().catch(() => {});
gw.kill();

console.log(`\n=== 汇总：${pass} PASS / ${fail} FAIL ===`);
if (fail) { for (const f of fails) console.log(' - ' + f); process.exit(1); }
console.log('BROWSER_ENTRY_RESTORE_E2E_OK');
