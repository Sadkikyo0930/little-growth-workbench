/**
 * db/isolated/run-device-fragment-e2e.mjs
 *
 * 目的：验证「孩子设备（**没有家长会话**）走设备通道上传达标整轮 → 服务端派生完成态 →
 *       60% 掉落判定 → 余额/车库读回；重复提交不重复奖励；往日补传不发奖」。
 *
 * 为什么这样测（而不是只用单测 / 只读代码）：
 *   · 上一版候选把补派生放在家长会话里（family-auto-sync.js），孩子设备根本走不到，
 *     而且用的是插入**之前**的快照 —— 真实链路上 plan 恒为 0，单测仍然全绿。
 *   · 所以这里必须让**真实的 v6/r5-bridge.js** 在没有家长会话的条件下自己跑一遍。
 *
 * 隔离边界（可核验）：
 *   · 真实 Chromium（本机 chromium-1148），真实页面 + 真实 r5-bridge.js；
 *   · CloudBase SDK 的 CDN 一律 abort（模拟孩子设备打不开 SDK，因此没有家长会话）；
 *   · 网关域名被本进程接管，实现在本文件内，**不触网、不写生产库**；
 *   · 镜像规则逐条来自生产只读核对（写在本文件各处理函数的注释里 + README 对照表）。
 *
 * 用法（可移植，不依赖固定盘符/用户名）：
 *   node db/isolated/run-device-fragment-e2e.mjs [--json out.json]
 * 可选环境变量：
 *   PLAYWRIGHT_PATH=<playwright 模块目录>   未设置时依次尝试 require('playwright') / npx 缓存动态查找
 *   CHROMIUM_PATH=<chromium 可执行文件>     未设置时用 playwright 自带的 chromium
 *   V6_DIR=<另一份 v6 目录>                  A/B 对照基线用（默认本仓库 v6/）
 */

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

function loadPlaywright() {
  const tries = [];
  if (process.env.PLAYWRIGHT_PATH) tries.push(process.env.PLAYWRIGHT_PATH);
  tries.push('playwright', 'playwright-core');
  /* 动态查 npx 缓存（不写死用户名/盘符）：npm 缓存目录由环境/用户目录推导。 */
  try {
    const cache = process.env.npm_config_cache || (process.platform === 'win32'
      ? path.join(os.homedir(), 'AppData', 'Local', 'npm-cache')
      : path.join(os.homedir(), '.npm'));
    const npx = path.join(cache, '_npx');
    if (fs.existsSync(npx)) {
      for (const d of fs.readdirSync(npx)) tries.push(path.join(npx, d, 'node_modules', 'playwright'));
    }
  } catch { /* ignore */ }
  for (const p of tries) {
    try { return { mod: require(p), from: p }; } catch { /* try next */ }
  }
  return null;
}
const pwLoaded = loadPlaywright();
if (!pwLoaded) {
  console.log('PLAYWRIGHT_UNAVAILABLE: 请先安装 playwright 或设置 PLAYWRIGHT_PATH=<playwright 模块目录>');
  process.exit(2);
}
const playwright = pwLoaded.mod;

const HERE = path.dirname(fileURLToPath(import.meta.url));
/* V6_DIR：A/B 对照用 —— 让同一份用例分别跑「候选」与「基线」的 v6/ 目录（默认本仓库）。 */
const V6 = process.env.V6_DIR ? path.resolve(process.env.V6_DIR) : path.resolve(HERE, '../../v6');
const CHROMIUM = process.env.CHROMIUM_PATH || null;

const FAMILY = 'little-growth-family-001';
const DEVICE = 'r5dev_e2e_frag_0001';
const TODAY_LEARNING_DAY = 17;          // V6_SUBJECT_DAYS[16] = ['数学','英语']
const SUBJECTS = ['数学', '英语'];
/* 生产 r5_round_expected_total 的只读核对值（day 17：数学 15、英语 6） */
const EXPECTED = { '数学': 15, '英语': 6 };

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail === undefined ? null : detail });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
}

function shDate(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(d);
}

/* ------------------------------------------------------------------
 * 生产契约镜像（每一条规则都能对应到 pg_proc / gateway 的只读核对结果）
 * ------------------------------------------------------------------ */
function newWorld(opts = {}) {
  return {
    /* r5_reward_config('*')：status=active, eligible={course-complete}, drop_percent=60,
       daily_cap=2, pity_target=5, common=frag_common, rare=frag_scholar */
    cfg: { status: 'active', eligible: ['course-complete'], dropPercent: 60, dailyCap: 2, pityTarget: 5, common: 'frag_common' },
    seed: opts.seed == null ? 0 : opts.seed,   // 决定性随机：<60 掉落，>=60 不掉
    attempts: new Map(),     // attempt_id -> {subject,day,date,correct,total,device}
    records: new Map(),      // record_id -> {type,subject,day,completedAt,attemptId,device}
    drops: new Map(),        // record_id -> outcome
    fragments: { frag_common: 0 },
    owned: {},
    revision: 1,
    pity: 0,
    dropsTotal: 0,
    daily: { day: '', normal: 0, rare: 0 },
    calls: [],               // 网关被调用的精确路径序列（证据）
    clock: opts.clock || (() => new Date()),
    today: shDate(opts.clock ? opts.clock() : new Date()),
    preRecords: opts.preRecords || [],
  };
}

/* POST /v1/child/entry —— 镜像 r5_child_entry 的可用字段（today/allowed/modules…） */
function handleEntry(w, body) {
  return {
    allowed: true,
    study_day: TODAY_LEARNING_DAY,
    authoritative_day: TODAY_LEARNING_DAY,
    schedule_published: true,
    study_passed: false,
    remaining_seconds: 1800,
    modules: SUBJECTS.map(s => ({ subject: s })),
    devices: [DEVICE],
    family_id: body.family_id,
  };
}

/* POST /v1/child/round-upload —— 镜像 r5_child_upload_rounds_v2：
   逐题自洽 + 服务端算分 + 幂等冲突 + 写 attempt/answer；
   **按设计不写 course-complete**（函数注释：「V5 的完成态由核验通过的整轮直接派生」）。 */
function handleRoundUpload(w, body) {
  const rounds = Array.isArray(body.rounds) ? body.rounds : [];
  const out = [];
  const today = w.today;
  for (const r of rounds) {
    const aid = String(r.attempt_id || '');
    const subject = String(r.subject || '');
    const day = Number(r.day);
    const date = String(r.date || '');
    const answers = Array.isArray(r.answers) ? r.answers : [];
    const expected = EXPECTED[subject];
    if (!aid || !expected) throw { status: 400, code: 'R5_INVALID_SUBJECT' };
    if (day !== TODAY_LEARNING_DAY) throw { status: 400, code: 'R5_INVALID_DAY' };
    if (date !== today) throw { status: 400, code: 'R5_ATTEMPT_DATE_MISMATCH' };
    if (answers.length !== expected) throw { status: 400, code: 'R5_COURSE_TOTAL_MISMATCH' };
    let correct = 0;
    answers.forEach((a, i) => {
      if (Number(a.index) !== i) throw { status: 400, code: 'R5_ANSWER_INDEX_GAP' };
      if (a.correct === true) correct++;
    });
    const prev = w.attempts.get(aid);
    if (prev && (prev.correct !== correct || prev.total !== answers.length)) {
      throw { status: 409, code: 'R5_ATTEMPT_CONFLICT' };
    }
    if (!prev) {
      w.attempts.set(aid, { subject, day, date, correct, total: answers.length, device: String(r.device_id || '') });
    }
    /* attempt_date：生产 r5_child_upload_rounds_v2 的逐轮回显字段之一（客户端派生计划
       只认服务端回显，不拿本机时间顶替）。缺这一项时 planDerive 会整批跳过。 */
    out.push({ ok: true, attempt_id: aid, subject, day, correct, total: answers.length, attempt_date: date });
  }
  return { ok: true, api: 'r5_child_upload_rounds_v2', rounds: out, strict_round: true, channel: 'round-v2' };
}

/* POST /v1/child/complete-course —— 镜像 r5_child_complete_course：
   必须带 attempt_id；按 r5_round_verify_v5 核验；科目/学习日必须与那次轮次一致；
   record_id = v6c-<device>-complete-<subject>-d<day>；ON CONFLICT DO NOTHING（幂等）。 */
function handleCompleteCourse(w, body) {
  const subject = String(body.subject || '');
  const day = Number(body.day);
  const aid = String(body.attempt_id || '');
  if (!aid) throw { status: 400, code: 'R5_ATTEMPT_REQUIRED' };
  const att = w.attempts.get(aid);
  if (!att) return { ok: false, completed: false, reason: 'ATTEMPT_NOT_VERIFIED' };
  if (att.subject !== subject || att.day !== day) {
    return { ok: false, completed: false, reason: 'ATTEMPT_SUBJECT_DAY_MISMATCH' };
  }
  const recordId = `v6c-${att.device}-complete-${subject}-d${day}`;
  const existed = w.records.has(recordId);
  if (!existed) {
    w.records.set(recordId, {
      type: 'course-complete', subject, day, attemptId: aid, device: att.device,
      completedAt: shDate(w.clock()) + 'T' + w.clock().toISOString().slice(11, 23),
    });
  }
  return { ok: true, completed: true, inserted: !existed, record_id: recordId, subject, day, attempt_id: aid };
}

/* POST /v1/racing/fragment/pending-list —— 只读：今天的 course-complete + 是否已领取 */
function handlePendingList(w) {
  const today = w.today;
  const records = [];
  for (const [id, r] of w.records) {
    if (r.type !== 'course-complete') continue;
    const dayOk = (r.completedAt || '').slice(0, 10) === today;
    if (!dayOk) continue;
    records.push({ record_id: id, subject: r.subject, learning_day: r.day, claimed: w.drops.has(id) });
  }
  return { status: 'OK', day: today, records, weekly: { eligible: false }, fragment: snapshotOf(w) };
}

function snapshotOf(w) {
  return {
    fragments: { ...w.fragments },
    owned: { ...w.owned },
    revision: w.revision,
    pity_points: w.pity,
    pity_total: 0,
    drops_total: w.dropsTotal,
    daily: { day: w.daily.day, normal: w.daily.normal, rare: w.daily.rare, cap: w.cfg.dailyCap, remaining: Math.max(0, w.cfg.dailyCap - w.daily.normal) },
  };
}

/* POST /v1/racing/fragment/claim —— 镜像 r5_fragment_claim 的判定顺序与分支 */
function handleClaim(w, body) {
  const recordId = String(body.learning_record_id || '');
  const rec = w.records.get(recordId);
  const today = w.today;
  if (w.drops.has(recordId)) {
    const prev = w.drops.get(recordId);
    return { status: 'ALREADY_CLAIMED', outcome: prev.outcome, granted_normal: prev.normal, granted_rare: prev.rare, fragment: snapshotOf(w) };
  }
  if (!rec) return { status: 'RECORD_NOT_FOUND', fragment: snapshotOf(w) };
  if ((rec.completedAt || '').slice(0, 10) !== today) return { status: 'NOT_TODAY', record_day: (rec.completedAt || '').slice(0, 10), fragment: snapshotOf(w) };
  if (w.cfg.status !== 'active') return { status: 'REWARD_NOT_ACTIVE', fragment: snapshotOf(w) };
  /* 同一学习日同一科的完成态只能结算一次 */
  for (const [id, d] of w.drops) {
    const r = w.records.get(id);
    if (r && r.type === 'course-complete' && r.subject === rec.subject && r.day === rec.day) {
      return { status: 'ALREADY_CLAIMED', duplicate_course: true, granted_normal: d.normal, granted_rare: d.rare, fragment: snapshotOf(w) };
    }
  }
  if (w.daily.day !== today) { w.daily = { day: today, normal: 0, rare: 0 }; }
  let outcome = 'none';
  let normal = 0;
  if (!w.cfg.eligible.includes(rec.type)) outcome = 'none';
  else if (w.daily.normal >= w.cfg.dailyCap) outcome = 'capped';
  else if (w.seed < w.cfg.dropPercent) { outcome = 'drop'; normal = 1; }
  else {
    w.pity += 1;
    if (w.pity >= w.cfg.pityTarget) { outcome = 'pity'; normal = 1; w.pity = 0; }
  }
  if (normal) {
    w.fragments[w.cfg.common] = (w.fragments[w.cfg.common] || 0) + normal;
    w.daily.normal += normal;
    w.dropsTotal += 1;
    w.revision += 1;
  }
  w.drops.set(recordId, { outcome, normal, rare: 0 });
  return {
    status: 'CLAIMED', outcome, granted_normal: normal, granted_rare: 0,
    pity_points: w.pity, daily_normal_count: w.daily.normal, fragment: snapshotOf(w),
  };
}

function handleSaveGet(w) {
  return { status: 'OK', fragment: snapshotOf(w), save: { owned: { ...w.owned }, revision: w.revision }, fragment_program: { vehicles: [] } };
}

function route(w, p, body) {
  w.calls.push(p);
  const today = shDate(w.clock());
  w.today = today;
  if (p.endsWith('/v1/child/entry')) return handleEntry(w, body);
  if (p.endsWith('/v1/child/round-upload')) return handleRoundUpload(w, body);
  if (p.endsWith('/v1/child/complete-course')) return handleCompleteCourse(w, body);
  if (p.endsWith('/v1/racing/fragment/pending-list')) return handlePendingList(w);
  if (p.endsWith('/v1/racing/fragment/claim')) return handleClaim(w, body);
  if (p.endsWith('/v1/racing/save/get')) return handleSaveGet(w);
  throw { status: 404, code: 'R5_NOT_FOUND' };
}

/* ------------------------------------------------------------------ 静态服务 */
const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json' };

function harnessPage() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>device fragment e2e harness</title></head><body>
<div id="app">harness</div>
<script>
/* 与 v6/index.html 第 428 行同一份排课表（只读引用，不改内容） */
const V6_SUBJECT_DAYS=[['英语','科学'],['语文','数学'],['数学','英语'],['语文','英语'],['数学','科学'],['语文','数学'],['语文','英语'],['英语','科学'],['语文','数学'],['数学','英语'],['语文','英语'],['数学','科学'],['语文','数学'],['语文','英语'],['英语','科学'],['语文','数学'],['数学','英语'],['语文','英语'],['数学','科学'],['语文','数学'],['语文','英语'],['英语','科学'],['语文','数学'],['数学','英语'],['语文','英语'],['数学','科学'],['语文','数学'],['语文','英语'],['英语','科学'],['语文','数学']];
window.V6_NOV_SCHEDULE={days:V6_SUBJECT_DAYS.map(function(s,i){return {day:i+1,subjects:s}})};
/* 没有家长会话：identity() 需要 CloudBase SDK，本页面故意不加载（CDN 也被拦）。 */
</script>
<script src="/r5-bridge.js"></script>
</body></html>`;
}

async function startStatic() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/__harness.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(harnessPage());
      return;
    }
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.resolve(V6, rel);
    if ((file !== V6 && !file.startsWith(V6 + path.sep)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end('not found'); return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { server, port: server.address().port };
}

/* ------------------------------------------------------------------ 浏览器场景 */
/* 与真实孩子设备同一形状的本机状态：仅「今天第 17 天」的数学/英语逐题证据。
   用 addInitScript 在页面脚本执行前写入，避免「模块先加载、seed 后写入」的时序竞态。
   noHistory=true 时只放设备令牌、不写课程历史（用于只验证定时/恢复路径、不触发上传）。 */
function seedFn({ DEVICE, FAMILY, TODAY_LEARNING_DAY, EXPECTED, daysAgo, noHistory, holdOff }) {
  const now = new Date();
  const at = new Date(now.getTime() - daysAgo * 86400000).toISOString();
  const marks = { '数学': 15, '英语': 6 };
  const history = { '课程小测': [] };
  if (!noHistory) {
    Object.keys(marks).forEach((subj) => {
      const total = EXPECTED[subj];
      const answers = [];
      for (let i = 0; i < total; i++) answers.push({ index: i, correct: true });   // 全部答对=达标
      history['课程小测'].push({
        id: 'e2e-' + (subj === '数学' ? 'ma' : 'en') + '-' + TODAY_LEARNING_DAY + (daysAgo ? '-old' : ''),
        subject: subj, learningDay: TODAY_LEARNING_DAY,
        total, correct: total, at, answers,
      });
    });
  }
  try {
    localStorage.setItem('r5_device', DEVICE);
    localStorage.setItem('v6-family-sync-device-id', '0123456789abcdef');
    localStorage.setItem('v6-attempt-history-v1', JSON.stringify(history));
    localStorage.setItem('growth-workbench-v6-adaptive-2', JSON.stringify({
      records: [], v6Course: { cloudAlignedDay: TODAY_LEARNING_DAY, completedDays: {} },
    }));
    localStorage.removeItem('v6-r5-bridge-status');
    if (holdOff) localStorage.setItem('v6-r5-bridge-off', 'yes');
    else localStorage.removeItem('v6-r5-bridge-off');
  } catch (e) { /* ignore */ }
}
function seedArgs(seedOpts = {}) {
  return { DEVICE, FAMILY, TODAY_LEARNING_DAY, EXPECTED, daysAgo: seedOpts.daysAgo || 0, noHistory: !!seedOpts.noHistory, holdOff: !!seedOpts.holdOff };
}
function waitFor(cond, timeoutMs = 5000, stepMs = 40) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        if (await cond()) return resolve(true);
      } catch { /* retry */ }
      if (Date.now() - start > timeoutMs) return reject(new Error('waitFor timeout after ' + timeoutMs + 'ms'));
      setTimeout(tick, stepMs);
    };
    tick();
  });
}

/* A/B 对照：基线（7b507ca）没有 whenSettled —— 用 guard 取，避免把「没有这个句柄」
   误报成用例崩溃；基线侧本该在 N1 门控处超时，这才是要证明的差异。 */
function awaitSettled(page) {
  return page.evaluate(() => (window.R5Bridge.whenSettled ? window.R5Bridge.whenSettled() : null));
}

async function runScenario(browser, base, worldOpts, seedOpts, steps) {
  const world = newWorld(worldOpts);
  /* 预置「今天已落库、尚未领取」的完成态：模拟上一轮派生成功但领取失败的遗留。
     这些行只存在于服务端，本机队列里没有，所以只有 pending-list 能找到它们。 */
  (worldOpts.preRecords || []).forEach(function (subj) {
    const day = TODAY_LEARNING_DAY;
    const id = 'v6c-' + DEVICE + '-complete-' + subj + '-d' + day;
    world.records.set(id, {
      type: 'course-complete', subject: subj, day: day, attemptId: 'pre-' + subj,
      device: DEVICE, completedAt: shDate(world.clock()) + 'T09:00:00.000',
    });
  });
  (worldOpts.extraRecords || []).forEach(function (r) {
    world.records.set(r.id, {
      type: 'course-complete', subject: r.subject, day: r.day, attemptId: 'pre-' + r.day,
      device: DEVICE, completedAt: shDate(world.clock()) + 'T09:00:00.000',
    });
  });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  const page = await ctx.newPage();
  if (worldOpts.installClock) await page.clock.install();
  /* 混合缓存场景：模拟缓存里仍是旧版 reward-hook.mjs（有 reconcileToday/resumeRewardQueue，
     没有 settlePending），验证 bridge 的兼容 fallback 绝不误报 OK。 */
  if (worldOpts.legacyRewardHook) {
    await page.route('**/r5/reward-hook.mjs*', r => r.fulfill({ status: 200, contentType: 'text/javascript', body: worldOpts.legacyRewardHook }));
  }
  /* 不留任何外网通道：CloudBase SDK 与其它 CDN 全部 abort（真实孩子设备可能就没有） */
  await page.route('**://static.cloudbase.net/**', r => r.abort());
  await page.route('**://imgcache.qq.com/**', r => r.abort());
  await page.route('**://*.tcloudbasegateway.com/**', r => r.abort());
  await page.route('**://*.service.tcloudbase.com/**', async (route) => {
    const req = route.request();
    const url = req.url();
    const body = req.postDataJSON ? (() => { try { return req.postDataJSON() || {}; } catch { return {}; } })() : {};
    if ((req.headers()['x-r5-device'] || '') !== DEVICE) {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'R5_DEVICE_REQUIRED' }) });
    }
    try {
      const json = await route_handle(url, body);
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(json) });
    } catch (e) {
      return route.fulfill({ status: e.status || 500, contentType: 'application/json', body: JSON.stringify({ error: e.code || 'ERROR' }) });
    }
  });
  /* hook(path, world)：场景注入点（门控延迟 / 一次性失败 / 并发计数），不改镜像规则。 */
  async function route_handle(url, body) {
    const p = new URL(url).pathname;
    if (worldOpts.hook) await worldOpts.hook(p, world);
    return route(world, p, body);
  }

  await page.goto(base + '/__harness.html', { waitUntil: 'domcontentloaded' });
  await page.evaluate(seedFn, seedArgs(seedOpts || {}));
  const out = await steps(page, world);
  await ctx.close();
  return { out, world };
}

/* 双页面/多标签场景：同一浏览器上下文共享 localStorage，两个页面各有独立 JS 上下文
   （单页 Promise 链互不相通，正好用来验证跨页 Web Locks 与服务端幂等兜底）。 */
async function runDualPage(browser, base, worldOpts, seedOpts, steps) {
  const world = newWorld(worldOpts);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  if (worldOpts.disableLocks) {
    await ctx.addInitScript(() => {
      try { Object.defineProperty(Navigator.prototype, 'locks', { get() { return undefined; }, configurable: true }); } catch { /* ignore */ }
    });
  }
  async function wire(page) {
    await page.route('**://static.cloudbase.net/**', r => r.abort());
    await page.route('**://imgcache.qq.com/**', r => r.abort());
    await page.route('**://*.tcloudbasegateway.com/**', r => r.abort());
    await page.route('**://*.service.tcloudbase.com/**', async (pwRoute) => {
      const req = pwRoute.request();
      const url = req.url();
      const body = req.postDataJSON ? (() => { try { return req.postDataJSON() || {}; } catch { return {}; } })() : {};
      if ((req.headers()['x-r5-device'] || '') !== DEVICE) {
        return pwRoute.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'R5_DEVICE_REQUIRED' }) });
      }
      try {
        const p = new URL(url).pathname;
        if (worldOpts.hook) await worldOpts.hook(p, world);
        const json = route(world, p, body);
        return pwRoute.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(json) });
      } catch (e) {
        return pwRoute.fulfill({ status: e.status || 500, contentType: 'application/json', body: JSON.stringify({ error: e.code || 'ERROR' }) });
      }
    });
  }
  const page1 = await ctx.newPage();
  await wire(page1);
  await page1.goto(base + '/__harness.html', { waitUntil: 'domcontentloaded' });
  await page1.evaluate(seedFn, seedArgs(Object.assign({ noHistory: true }, seedOpts || {})));
  const page2 = await ctx.newPage();
  await wire(page2);
  await page2.goto(base + '/__harness.html', { waitUntil: 'domcontentloaded' });
  await page2.evaluate(seedFn, seedArgs(Object.assign({ noHistory: true }, seedOpts || {})));
  /* 等两个页面首次启动对账各自落定，再进入场景，避免启动对账与场景触发混在一起 */
  await awaitSettled(page1);
  await awaitSettled(page2);
  await new Promise(r => setTimeout(r, 250));
  const out = await steps(page1, page2, world);
  await ctx.close();
  return { out, world };
}

/* ------------------------------------------------------------------ 主流程 */
const { server, port } = await startStatic();
const base = `http://127.0.0.1:${port}`;
function findChromium() {
  if (CHROMIUM && fs.existsSync(CHROMIUM)) return CHROMIUM;
  const roots = [];
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) roots.push(process.env.PLAYWRIGHT_BROWSERS_PATH);
  if (process.platform === 'win32') roots.push(path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright'));
  else if (process.platform === 'darwin') roots.push(path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright'));
  else roots.push(path.join(os.homedir(), '.cache', 'ms-playwright'));
  const rels = process.platform === 'win32'
    ? [path.join('chrome-win', 'chrome.exe'), path.join('chrome-win64', 'chrome.exe')]
    : process.platform === 'darwin'
      ? [path.join('chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium')]
      : [path.join('chrome-linux', 'chrome'), path.join('chrome-linux64', 'chrome')];
  for (const root of roots) {
    try {
      for (const d of fs.readdirSync(root)) {
        if (!d.startsWith('chromium-')) continue;
        for (const rel of rels) {
          const p = path.join(root, d, rel);
          if (fs.existsSync(p)) return p;
        }
      }
    } catch { /* ignore */ }
  }
  return null;
}

let browser;
try {
  const launchOpts = { headless: true };
  const exe = findChromium();
  if (exe) launchOpts.executablePath = exe;
  browser = await playwright.chromium.launch(launchOpts);
} catch (e) {
  console.log('CHROMIUM_LAUNCH_FAILED: ' + String(e && e.message || e).slice(0, 300));
  console.log('可设置 PLAYWRIGHT_BROWSERS_PATH 或 CHROMIUM_PATH=<chromium 可执行文件> 后重试');
  server.close();
  process.exit(2);
}

try {
  /* ---------- S1 达标整轮 → 完成态 → 60% 判定 → 余额/车库读回 ---------- */
  {
    const { out, world } = await runScenario(browser, base, { seed: 12 }, {}, async (page, world) => {
      const status = await page.evaluate(() => window.R5Bridge.runNow());
      /* 交卷返回后结算在后台推进（R1）；等它推完再排空队列，否则两次领取会交错，
         失败时无法区分「产品缺陷」还是「用例自己制造的并发」。 */
      await awaitSettled(page);
      /* 领取队列按设计一次只领一条（一次只弹一个奖励），真实设备靠后续 60 秒 /
         重开页面继续领。这里显式把队列排空，模拟孩子继续使用设备的后续几轮。 */
      const snap = await page.evaluate(async () => {
        const rh = await import('/r5/reward-hook.mjs');
        const rounds = [];
        for (let i = 0; i < 4; i++) {
          const r = await rh.resumeRewardQueue();
          rounds.push(r && r.status);
          if (!r || r.status === 'EMPTY') break;
        }
        const m = await import('/r5/fragment-client.mjs');
        const st = await m.loadState();
        return { fragments: st.fragments, revision: st.revision, pity: st.pity_points, daily: st.daily, owned: st.owned, rounds };
      });
      return { status, snap };
    });
    const completes = world.calls.filter(c => c.endsWith('/complete-course')).length;
    const compRecords = [...world.records.values()].filter(r => r.type === 'course-complete');
    check('E1 设备通道已调用 /complete-course（每科一次，共 2 科）', completes === 2, { calls: completes });
    check('E2 完成态按服务端格式落库（v6c-<device>-complete-<subject>-d17）',
      compRecords.length === 2 && compRecords.every(r => r.device === DEVICE && r.day === 17),
      compRecords.map(r => r.subject + '/d' + r.day));
    check('E3 60% 判定成立并发放（seed=12 < 60 → drop；两科两片，每日上限 2）',
      (world.fragments.frag_common || 0) === 2 && world.dropsTotal === 2,
      { fragments: world.fragments, dropsTotal: world.dropsTotal, outcomes: [...world.drops.values()], rounds: out.snap.rounds });
    check('E4 余额/车库读回真实一致（客户端读到的是服务端余额，不是本地副本）',
      out.snap.fragments.frag_common === 2 && out.snap.owned && out.snap.revision >= 2,
      { client: out.snap.fragments, revision: out.snap.revision });
    check('E5 领取全程只走设备令牌（没有任何家长会话调用）',
      world.calls.every(c => !/parent/i.test(c)), world.calls);
  }

  /* ---------- S2 重复提交：同一 attempt 再跑一次 → 不重复奖励 ---------- */
  {
    const { out, world } = await runScenario(browser, base, { seed: 12 }, {}, async (page, world) => {
      await page.evaluate(() => window.R5Bridge.runNow());
      /* 先让后台结算推完再排空队列：否则 resumeRewardQueue 撞上 busy 直接返回
         OFFLINE_OR_BUSY，用例会误判成「只发了 1 片」。 */
      await awaitSettled(page);
      const drain = async () => page.evaluate(async () => {
        const rh = await import('/r5/reward-hook.mjs');
        for (let i = 0; i < 4; i++) { const r = await rh.resumeRewardQueue(); if (!r || r.status === 'EMPTY') break; }
      });
      await drain();
      const first = { frag: world.fragments.frag_common, drops: world.dropsTotal };
      await page.evaluate(() => window.R5Bridge.runNow());   // 同一 attempt_id 再交一次
      await awaitSettled(page);
      await drain();
      const second = { frag: world.fragments.frag_common, drops: world.dropsTotal };
      return { first, second, status: await page.evaluate(() => window.R5Bridge.status()) };
    });
    check('E6 重复提交不重复奖励（余额与掉落条数都不变）',
      out.first.frag === out.second.frag && out.first.drops === out.second.drops && out.second.frag === 2,
      out);
  }

  /* ---------- S3 往日补传：不派生完成态、不发奖 ---------- */
  {
    const { out, world } = await runScenario(browser, base, { seed: 12 }, { daysAgo: 1 }, async (page) => {
      const status = await page.evaluate(() => window.R5Bridge.runNow());
      return { status };
    });
    const comps = [...world.records.values()].filter(r => r.type === 'course-complete');
    check('E7 往日整轮可以补传成绩，但不派生完成态、不发碎片',
      (world.fragments.frag_common || 0) === 0 && comps.length === 0,
      { fragments: world.fragments, completes: comps.length, calls: world.calls });
  }

  /* ---------- S4 60% 未中 + 保底：seed=95 连续 5 次 → 第 5 次 pity ---------- */
  {
    const world = newWorld({ seed: 95 });
    const outcomes = [];
    for (let i = 0; i < 5; i++) {
      const recId = `v6c-${DEVICE}-complete-${i % 2 ? '英语' : '数学'}-d${17 + i}`;
      world.records.set(recId, { type: 'course-complete', subject: i % 2 ? '英语' : '数学', day: 17 + i, device: DEVICE, completedAt: shDate() + 'T10:00:0' + i + '.000' });
      world.daily = { day: shDate(), normal: 0, rare: 0 };     // 每日上限只挡同日，这里每天一条
      const r = handleClaim(world, { learning_record_id: recId });
      outcomes.push({ outcome: r.outcome, granted: r.granted_normal });
    }
    check('E8 未命中不发放、第 5 次触发保底（服务端口径，客户端不参与）',
      outcomes.slice(0, 4).every(o => o.outcome === 'none') && outcomes[4].outcome === 'pity' && outcomes[4].granted === 1,
      outcomes);
  }

  /* ---------- S5 逐日上限：同一天第 3 条 → capped ---------- */
  {
    const world = newWorld({ seed: 12 });
    const got = [];
    for (let i = 0; i < 3; i++) {
      const recId = `v6c-${DEVICE}-complete-${['数学', '英语', '语文'][i]}-d17`;
      world.records.set(recId, { type: 'course-complete', subject: ['数学', '英语', '语文'][i], day: 17, device: DEVICE, completedAt: shDate() + 'T11:00:0' + i + '.000' });
      const r = handleClaim(world, { learning_record_id: recId });
      got.push(r.outcome);
    }
    check('E9 每日上限 2 片：同一天第 3 条为 capped 且不发', got[2] === 'capped' && world.fragments.frag_common === 2, got);
  }
  /* ---------- S6 页面加载对账：上一轮派生成功但没领到（队列为空）→ 打开页面自己补领 ---------- */
  {
    const { out, world } = await runScenario(browser, base, { seed: 12, preRecords: ['数学', '英语'] }, {}, async (page, world) => {
      /* 故意**不**调用 runNow：本场景只验证「打开页面就会对账」，这正是孩子设备的真实动作。 */
      await page.waitForTimeout(2500);
      await awaitSettled(page);
      /* 队列每次只结算一条（一次只弹一个奖励），真实设备靠 60 秒轮询继续；
         这里显式排空，模拟孩子继续用设备。 */
      await page.evaluate(async () => {
        const rh = await import('/r5/reward-hook.mjs');
        for (let i = 0; i < 4; i++) { const r = await rh.resumeRewardQueue(); if (!r || r.status === 'EMPTY') break; }
      });
      const first = {
        frag: (await page.evaluate(async () => {
          const m = await import('/r5/fragment-client.mjs');
          const st = await m.loadState();
          return st.fragments;
        })).frag_common,
        lists: world.calls.filter(c => c.endsWith('/pending-list')).length,
        claims: world.calls.filter(c => c.endsWith('/fragment/claim')).length,
      };
      const keyAfterFirst = await page.evaluate(() => localStorage.getItem('v6-fragment-reconcile-at'));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1500);
      const second = {
        frag: (await page.evaluate(async () => {
          const m = await import('/r5/fragment-client.mjs');
          const st = await m.loadState();
          return st.fragments;
        })).frag_common,
        lists: world.calls.filter(c => c.endsWith('/pending-list')).length,
        claims: world.calls.filter(c => c.endsWith('/fragment/claim')).length,
        drops: world.dropsTotal,
        calls: world.calls.slice(),
      };
      const keyAfterReload = await page.evaluate(() => localStorage.getItem('v6-fragment-reconcile-at'));
      return { first, second, keyAfterFirst, keyAfterReload };
    });
    check('E10 打开页面即对账并补领（未调用 runNow，余额 0 → 2）',
      out.first.frag === 2 && out.first.claims === 2 && out.first.lists >= 1, out.first);
    /* 重开页面会重跑一次设备上传（真实设备也是 3 秒后跑一次），
       完成态派生部分会再读一次只读 pending-list；关键是**不重复发奖**。 */
    check('E11 重开页面不重复发奖（余额 2 / 掉落 2 / claim 次数不增，只多一次只读对账）',
      out.second.frag === 2 && out.second.drops === 2 &&
      out.second.claims === out.first.claims && out.second.lists <= out.first.lists + 1,
      out.second);
  }

  /* ==================================================================
   * N 组：R1「结算不阻塞交卷」（2026-12-14 补丁）
   *
   * 上一版 deriveCompletions 里 await 结算：交卷成功后还要串行等
   * pending-list + claim 两次往返（各 15s 上限）。这里用**门控**证明它已不在交卷路径上：
   * pending-list 不放行时，runNow() 必须照样返回（旧代码会一直挂着）。
   * ================================================================== */

  /* ---------- N1 门控：pending-list 不放行，交卷仍返回；放行后结算照常完成 ---------- */
  {
    let release = null;
    const gate = new Promise((r) => { release = r; });
    let gated = 0;
    const { out, world } = await runScenario(browser, base, {
      seed: 12,
      hook: async (p) => {
        if (p.endsWith('/fragment/pending-list')) { gated++; await gate; }
      },
    }, {}, async (page, world) => {
      const r = await page.evaluate(() => {
        const t0 = Date.now();
        return Promise.race([
          window.R5Bridge.runNow().then(() => ({ done: true, ms: Date.now() - t0 })),
          new Promise((res) => setTimeout(() => res({ done: false, ms: Date.now() - t0 }), 6000)),
        ]);
      });
      const before = { drops: world.dropsTotal, gated, calls: world.calls.slice() };
      release();
      await awaitSettled(page);
      const after = {
        drops: world.dropsTotal,
        frag: world.fragments.frag_common,
        claims: world.calls.filter(c => c.endsWith('/fragment/claim')).length,
        last: await page.evaluate(() => (window.R5Bridge.lastSettlement ? window.R5Bridge.lastSettlement() : null)),
        runs: await page.evaluate(() => (window.R5Bridge.settlementRuns ? window.R5Bridge.settlementRuns() : null)),
      };
      return { r, before, after };
    });
    check('N1 结算被门控住时，交卷 runNow() 依然返回（结算不在交卷路径上）',
      out.r.done === true && out.r.ms < 6000,
      { done: out.r.done, ms: out.r.ms, gated: out.before.gated, dropsWhileGated: out.before.drops });
    check('N2 门控期间确实还没结算（0 片），放行后服务端照常发放 2 片',
      out.before.drops === 0 && out.after.drops === 2 && out.after.frag === 2,
      out.after);
    check('N3 放行后结算真实完成且只走设备令牌（lastSettlement 有结果、claim 恰好 2 次）',
      out.after.last && out.after.last.status === 'OK' &&
      out.after.claims === 2 && world.calls.every(c => !/parent/i.test(c)),
      { last: out.after.last, claims: out.after.claims, runs: out.after.runs });
  }

  /* ---------- N4 串行：两个真实结算触发并发（联网恢复 + 交卷派生），
       断言确有两次触发（settlementRuns +2 / pending-list +2），且串行、不重复发奖 ---------- */
  {
    let inFlight = 0;
    let maxInFlight = 0;
    let lists = 0;
    const { out, world } = await runScenario(browser, base, {
      seed: 12,
      hook: async (p) => {
        if (p.endsWith('/fragment/pending-list')) {
          lists++;
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((r) => setTimeout(r, 180));
          inFlight--;
        }
      },
    }, { holdOff: true }, async (page, world) => {
      /* 等启动自动对账落定（此时自动 run 被 holdOff 挡住，避免 pageshow 自动上传与用例抢跑） */
      await waitFor(() => world.calls.filter(c => c.endsWith('/fragment/pending-list')).length >= 1, 4000);
      await awaitSettled(page);
      await page.evaluate(() => {
        localStorage.removeItem('v6-r5-bridge-off');
        localStorage.removeItem('v6-fragment-reconcile-at');
      });
      const runsBefore = await page.evaluate(() => window.R5Bridge.settlementRuns());
      const listsBefore = lists;
      /* 触发 1：联网恢复自动对账；触发 2：交卷完成态派生后结算（runNow 内 upload→derive→kick） */
      await page.evaluate(() => {
        window.dispatchEvent(new Event('online'));
        return window.R5Bridge.runNow();
      });
      await awaitSettled(page);
      const runsAfter = await page.evaluate(() => window.R5Bridge.settlementRuns());
      return { runsDelta: runsAfter - runsBefore, listsDelta: lists - listsBefore };
    });
    check('N4 两个并发结算触发均被计数（settlementRuns +2、pending-list +2），串行执行（最大并发=1）、不重复发奖',
      out.runsDelta === 2 && out.listsDelta === 2 && maxInFlight === 1 &&
      world.dropsTotal === 2 && world.fragments.frag_common === 2,
      { runsDelta: out.runsDelta, listsDelta: out.listsDelta, maxInFlight, lists, drops: world.dropsTotal, frag: world.fragments.frag_common });
  }

  /* ---------- N5 失败一次：交卷不抛错、队列保留；下一轮能补领（不重复发奖） ---------- */
  {
    let failOnce = true;
    const { out, world } = await runScenario(browser, base, {
      seed: 12,
      hook: async (p) => {
        if (p.endsWith('/fragment/claim') && failOnce) {
          failOnce = false;
          throw { status: 500, code: 'R5_CLAIM_UPSTREAM' };
        }
      },
    }, {}, async (page, world) => {
      const r = await page.evaluate(() => {
        const t0 = Date.now();
        return window.R5Bridge.runNow().then(() => ({ done: true, ms: Date.now() - t0 }));
      });
      await awaitSettled(page);
      const failed = {
        drops: world.dropsTotal,
        last: await page.evaluate(() => (window.R5Bridge.lastSettlement ? window.R5Bridge.lastSettlement() : null)),
        queued: await page.evaluate(() => JSON.parse(localStorage.getItem('v6-fragment-pending-v2') || '[]').length),
      };
      /* 下一轮（模拟 60 秒轮询/重开页面）应能把刚才失败的那条补领回来 */
      const retry = await page.evaluate(async () => {
        const rh = await import('/r5/reward-hook.mjs');
        for (let i = 0; i < 4; i++) { const x = await rh.resumeRewardQueue(); if (!x || x.status === 'EMPTY') break; }
        return true;
      });
      const after = {
        drops: world.dropsTotal,
        frag: world.fragments.frag_common,
        claims: world.calls.filter(c => c.endsWith('/fragment/claim')).length,
      };
      return { r, failed, retry, after };
    });
    check('N5 领取 500 时交卷仍成功返回（不抛错、不阻塞），失败被记进 lastSettlement',
      out.r.done === true && out.failed.drops === 0 &&
      /* resumeRewardQueue 自己 catch 掉网络错 → 返回 RETRY_LATER，不会把异常冒到交卷路径；
         所以这里判「子步骤失败」而不是整体 FAILED（整体 FAILED 只在模块层抛错时出现）。 */
      out.failed.last && out.failed.last.resume &&
      out.failed.last.resume.status === 'RETRY_LATER' && out.failed.queued >= 1,
      { done: out.r.done, ms: out.r.ms, failed: out.failed });
    check('N6 失败记录留在队列里，下一轮补领成功且不重复发奖（余额 2 / 掉落 2）',
      out.after.drops === 2 && out.after.frag === 2,
      out.after);
  }
  /* ==================================================================
   * R 组：2026-12-16 SUPERVISOR-SHARDS-REVIEW 返工用例
   *   N7 启动失败不写节流 → 重开页面自动恢复
   *   N8 启动失败 → 联网(online)事件自动恢复
   *   N9 启动失败 → 回到前台(visibilitychange)自动恢复
   *   N10 启动失败 → 真实 60 秒定时器自动恢复（page.clock 推进，不手动调任何函数）
   *   N11 双页面并发（Web Locks）：跨标签页串行，两个页面都触发、不重复发奖
   *   N12 双页面并发（无 Web Locks 回退）：显式依赖服务端幂等，不重复发奖
   * ================================================================== */

  /* ---------- N7 启动对账失败不写节流时间；重开页面自动恢复 ---------- */
  {
    let failFirst = true;
    let pendingAttempts = 0;
    const { out, world } = await runScenario(browser, base, {
      seed: 12,
      preRecords: ['数学', '英语'],
      hook: async (p) => {
        if (p.endsWith('/fragment/pending-list')) {
          pendingAttempts++;
          if (failFirst) {
            failFirst = false;
            throw { status: 500, code: 'R5_PENDING_UPSTREAM' };
          }
        }
      },
    }, { noHistory: true }, async (page, world) => {
      await waitFor(() => pendingAttempts >= 1, 4000);
      await awaitSettled(page);
      const first = {
        drops: world.dropsTotal,
        frag: world.fragments.frag_common || 0,
        key: await page.evaluate(() => localStorage.getItem('v6-fragment-reconcile-at')),
        lists: world.calls.filter(c => c.endsWith('/fragment/pending-list')).length,
      };
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitFor(() => world.dropsTotal === 2, 6000);
      await awaitSettled(page);
      const second = {
        drops: world.dropsTotal,
        frag: world.fragments.frag_common || 0,
        key: await page.evaluate(() => localStorage.getItem('v6-fragment-reconcile-at')),
        lists: world.calls.filter(c => c.endsWith('/fragment/pending-list')).length,
        claims: world.calls.filter(c => c.endsWith('/fragment/claim')).length,
      };
      return { first, second };
    });
    check('N7 启动对账失败不写节流时间（key=null、0 片）；重开页面自动恢复补领 2 片（未手动调用结算函数）',
      out.first.drops === 0 && out.first.frag === 0 && out.first.key === null &&
      out.second.drops === 2 && out.second.frag === 2 && out.second.key !== null &&
      out.second.claims === 2,
      out);
  }

  /* ---------- N8 启动失败 → online 事件自动恢复 ---------- */
  {
    let failFirst = true;
    let pendingAttempts = 0;
    const { out, world } = await runScenario(browser, base, {
      seed: 12,
      preRecords: ['数学', '英语'],
      hook: async (p) => {
        if (p.endsWith('/fragment/pending-list')) {
          pendingAttempts++;
          if (failFirst) {
            failFirst = false;
            throw { status: 500, code: 'R5_PENDING_UPSTREAM' };
          }
        }
      },
    }, { noHistory: true }, async (page, world) => {
      await waitFor(() => pendingAttempts >= 1, 4000);
      await awaitSettled(page);
      const before = { drops: world.dropsTotal, key: await page.evaluate(() => localStorage.getItem('v6-fragment-reconcile-at')) };
      /* 真实监听器路径：bridge window online → r5AutoRecover → 统一结算入口 */
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await waitFor(() => world.dropsTotal === 2, 6000);
      await awaitSettled(page);
      const after = {
        drops: world.dropsTotal,
        frag: world.fragments.frag_common || 0,
        key: await page.evaluate(() => localStorage.getItem('v6-fragment-reconcile-at')),
        claims: world.calls.filter(c => c.endsWith('/fragment/claim')).length,
      };
      return { before, after };
    });
    check('N8 启动失败后联网事件（online）自动恢复补领 2 片，成功后写入节流时间',
      out.before.drops === 0 && out.before.key === null && out.after.drops === 2 && out.after.frag === 2 && out.after.key !== null && out.after.claims === 2,
      out);
  }

  /* ---------- N9 启动失败 → 回到前台（visibilitychange）自动恢复 ---------- */
  {
    let failFirst = true;
    let pendingAttempts = 0;
    const { out, world } = await runScenario(browser, base, {
      seed: 12,
      preRecords: ['数学', '英语'],
      hook: async (p) => {
        if (p.endsWith('/fragment/pending-list')) {
          pendingAttempts++;
          if (failFirst) {
            failFirst = false;
            throw { status: 500, code: 'R5_PENDING_UPSTREAM' };
          }
        }
      },
    }, { noHistory: true }, async (page, world) => {
      await waitFor(() => pendingAttempts >= 1, 4000);
      await awaitSettled(page);
      const before = { drops: world.dropsTotal, key: await page.evaluate(() => localStorage.getItem('v6-fragment-reconcile-at')) };
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await waitFor(() => world.dropsTotal === 2, 6000);
      await awaitSettled(page);
      const after = {
        drops: world.dropsTotal,
        frag: world.fragments.frag_common || 0,
        key: await page.evaluate(() => localStorage.getItem('v6-fragment-reconcile-at')),
        claims: world.calls.filter(c => c.endsWith('/fragment/claim')).length,
      };
      return { before, after };
    });
    check('N9 启动失败后回到前台（visibilitychange）自动恢复补领 2 片，成功后写入节流时间',
      out.before.drops === 0 && out.before.key === null && out.after.drops === 2 && out.after.frag === 2 && out.after.key !== null && out.after.claims === 2,
      out);
  }

  /* ---------- N10 启动失败 → 真实 60 秒定时器自动恢复（假时钟推进，不手动调函数） ---------- */
  {
    let failFirst = true;
    let pendingAttempts = 0;
    const { out, world } = await runScenario(browser, base, {
      seed: 12,
      preRecords: ['数学', '英语'],
      installClock: true,
      hook: async (p) => {
        if (p.endsWith('/fragment/pending-list')) {
          pendingAttempts++;
          if (failFirst) {
            failFirst = false;
            throw { status: 500, code: 'R5_PENDING_UPSTREAM' };
          }
        }
      },
    }, { noHistory: true }, async (page, world) => {
      await waitFor(() => pendingAttempts >= 1, 4000);
      await awaitSettled(page);
      const before = {
        drops: world.dropsTotal,
        key: await page.evaluate(() => localStorage.getItem('v6-fragment-reconcile-at')),
        lists: world.calls.filter(c => c.endsWith('/fragment/pending-list')).length,
      };
      /* 推进真实 setInterval(60000)：bridge 定时器回调 run(false) + r5AutoRecover('timer') */
      await page.clock.fastForward(60000);
      await waitFor(() => world.dropsTotal === 2, 6000);
      await awaitSettled(page);
      const after = {
        drops: world.dropsTotal,
        frag: world.fragments.frag_common || 0,
        key: await page.evaluate(() => localStorage.getItem('v6-fragment-reconcile-at')),
        lists: world.calls.filter(c => c.endsWith('/fragment/pending-list')).length,
        claims: world.calls.filter(c => c.endsWith('/fragment/claim')).length,
      };
      return { before, after, pendingAttempts };
    });
    check('N10 启动失败后真实 60 秒定时器自动恢复补领 2 片（未手动调用任何结算函数）',
      out.before.drops === 0 && out.before.key === null &&
      out.after.drops === 2 && out.after.frag === 2 && out.after.key !== null &&
      out.after.lists >= 1 && out.pendingAttempts >= 2 && out.after.claims === 2,
      out);
  }

  /* ---------- N11 双页面并发（Web Locks）：跨标签页串行，两个页面都触发、不重复发奖 ---------- */
  {
    let armed = false;
    let counting = false;
    let release = null;
    const gate = new Promise((r) => { release = r; });
    let inFlight = 0;
    let maxInFlight = 0;
    let lists = 0;
    const { out, world } = await runDualPage(browser, base, {
      seed: 12,
      hook: async (p) => {
        if (p.endsWith('/fragment/pending-list') && counting) {
          lists++;
          if (armed) {
            inFlight++;
            maxInFlight = Math.max(maxInFlight, inFlight);
            await gate;
            inFlight--;
          }
        }
      },
    }, {}, async (page1, page2, world) => {
      const runsBefore = {
        p1: await page1.evaluate(() => window.R5Bridge.settlementRuns()),
        p2: await page2.evaluate(() => window.R5Bridge.settlementRuns()),
      };
      ['数学', '英语'].forEach((subj) => {
        const id = 'v6c-' + DEVICE + '-complete-' + subj + '-d' + TODAY_LEARNING_DAY;
        world.records.set(id, {
          type: 'course-complete', subject: subj, day: TODAY_LEARNING_DAY, attemptId: 'pre-' + subj,
          device: DEVICE, completedAt: shDate(world.clock()) + 'T09:00:00.000',
        });
      });
      await Promise.all([
        page1.evaluate(() => localStorage.removeItem('v6-fragment-reconcile-at')),
        page2.evaluate(() => localStorage.removeItem('v6-fragment-reconcile-at')),
      ]);
      counting = true;
      armed = true;
      /* 两个页面同时触发联网恢复（各自独立 JS 上下文，单页 Promise 链互不相通） */
      await Promise.all([
        page1.evaluate(() => window.dispatchEvent(new Event('online'))),
        page2.evaluate(() => window.dispatchEvent(new Event('online'))),
      ]);
      await waitFor(() => lists >= 1, 3000);
      await new Promise((r) => setTimeout(r, 250));
      armed = false;
      release();
      await waitFor(() => world.dropsTotal === 2, 8000);
      await awaitSettled(page1);
      await awaitSettled(page2);
      await new Promise((r) => setTimeout(r, 200));
      const runsAfter = {
        p1: await page1.evaluate(() => window.R5Bridge.settlementRuns()),
        p2: await page2.evaluate(() => window.R5Bridge.settlementRuns()),
      };
      return {
        runsDelta1: runsAfter.p1 - runsBefore.p1,
        runsDelta2: runsAfter.p2 - runsBefore.p2,
        lists, maxInFlight,
        drops: world.dropsTotal,
        frag: world.fragments.frag_common || 0,
        claims: world.calls.filter(c => c.endsWith('/fragment/claim')).length,
        locksAvailable: await page1.evaluate(() => !!(navigator.locks && navigator.locks.request)),
      };
    });
    check('N11 双页面并发（Web Locks）：两页各触发一次结算、pending-list 跨页最大并发=1、不重复发奖',
      out.runsDelta1 === 1 && out.runsDelta2 === 1 && out.maxInFlight === 1 && out.lists === 2 &&
      out.drops === 2 && out.frag === 2 && out.claims === 2 && out.locksAvailable === true,
      out);
  }

  /* ---------- N12 双页面并发（无 Web Locks 回退）：显式依赖服务端幂等，不重复发奖 ---------- */
  {
    let armed = false;
    let release = null;
    const gate = new Promise((r) => { release = r; });
    let inFlight = 0;
    let maxInFlight = 0;
    let lists = 0;
    const { out, world } = await runDualPage(browser, base, {
      seed: 12,
      disableLocks: true,
      hook: async (p) => {
        if (p.endsWith('/fragment/pending-list') && armed) {
          lists++;
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await gate;
          inFlight--;
        }
      },
    }, {}, async (page1, page2, world) => {
      ['数学', '英语'].forEach((subj) => {
        const id = 'v6c-' + DEVICE + '-complete-' + subj + '-d' + TODAY_LEARNING_DAY;
        world.records.set(id, {
          type: 'course-complete', subject: subj, day: TODAY_LEARNING_DAY, attemptId: 'pre-' + subj,
          device: DEVICE, completedAt: shDate(world.clock()) + 'T09:00:00.000',
        });
      });
      await Promise.all([
        page1.evaluate(() => localStorage.removeItem('v6-fragment-reconcile-at')),
        page2.evaluate(() => localStorage.removeItem('v6-fragment-reconcile-at')),
      ]);
      armed = true;
      await Promise.all([
        page1.evaluate(() => window.dispatchEvent(new Event('online'))),
        page2.evaluate(() => window.dispatchEvent(new Event('online'))),
      ]);
      await waitFor(() => lists >= 2, 3000);
      await new Promise((r) => setTimeout(r, 150));
      armed = false;
      release();
      await waitFor(() => world.dropsTotal === 2, 8000);
      await awaitSettled(page1);
      await awaitSettled(page2);
      await new Promise((r) => setTimeout(r, 300));
      return {
        lists, maxInFlight,
        drops: world.dropsTotal,
        frag: world.fragments.frag_common || 0,
        claims: world.calls.filter(c => c.endsWith('/fragment/claim')).length,
        locksAvailable: await page1.evaluate(() => !!(navigator.locks && navigator.locks.request)),
      };
    });
    check('N12 双页面并发（无 Web Locks）：两页确实并发（pending-list 并发>=2），服务端幂等兜底不重复发奖（2 片/2 掉落）',
      out.locksAvailable === false && out.lists === 2 && out.maxInFlight >= 2 &&
      out.drops === 2 && out.frag === 2 && out.claims >= 2,
      out);
  }
  /* ==================================================================
   * P 组：2026-12-16 SUPERVISOR-SHARDS-C2-REVIEW 发布前最小核验（指令 7757043562）
   *   N13 旧成功节流时间戳不得阻挡新领取失败重试（失败清节流 → online 立即补领）
   *   N14 12 次循环上限不得误报 OK（13 条待领 → CAPPED_PENDING；重开页面后第 2 轮排空）
   *   N15 混合缓存旧模块 fallback 不得误报 OK（旧模块缺 settlePending → LEGACY_MODULE_FALLBACK，不写节流）
   * ================================================================== */

  /* ---------- N13 旧成功节流时间戳 + 新领取失败 → 清节流，online 立即重试 ---------- */
  {
    let failNextClaim = false;
    let claimAttempts = 0;   /* 含失败请求（hook 抛错时 route() 不记录 calls） */
    const { out, world } = await runScenario(browser, base, {
      seed: 12,
      preRecords: ['数学'],
      installClock: true,
      hook: async (p) => {
        if (p.endsWith('/fragment/claim')) {
          claimAttempts++;
          if (failNextClaim) {
            failNextClaim = false;
            throw { status: 500, code: 'R5_CLAIM_UPSTREAM' };
          }
        }
      },
    }, {}, async (page, world) => {
      /* 启动结算成功：数学领取 1 片并写入「成功节流时间戳」 */
      await waitFor(async () => world.dropsTotal === 1 &&
        (await page.evaluate(() => localStorage.getItem('v6-fragment-reconcile-at'))) !== null, 5000);
      await awaitSettled(page);
      const first = {
        drops: world.dropsTotal,
        key: await page.evaluate(() => localStorage.getItem('v6-fragment-reconcile-at')),
        claims: claimAttempts,
      };
      /* 新的完成态（英语）由交卷派生路径直连结算（不受节流检查），但领取失败 */
      failNextClaim = true;
      await page.evaluate(() => window.R5Bridge.runNow());
      await awaitSettled(page);
      await new Promise(r => setTimeout(r, 200));
      const failedState = {
        drops: world.dropsTotal,
        key: await page.evaluate(() => localStorage.getItem('v6-fragment-reconcile-at')),
        last: await page.evaluate(() => (window.R5Bridge.lastSettlement ? window.R5Bridge.lastSettlement() : null)),
        claims: claimAttempts,
        queued: await page.evaluate(() => JSON.parse(localStorage.getItem('v6-fragment-pending-v2') || '[]').length),
      };
      /* 失败后用真实 60 秒定时器触发自动恢复（timer 不走 reward-hook bootstrap 的
         online/visibility 旁路，只走 r5AutoRecover）：旧成功时间戳不得挡住重试。
         把自动上传置 off，避免 timer 的 run(false) 再派生一次绕过节流（隔离被测入口）。 */
      await page.evaluate(() => localStorage.setItem('v6-r5-bridge-off', 'yes'));
      await page.clock.fastForward(60000);
      let recoveredTimeout = false;
      try { await waitFor(() => world.dropsTotal === 2, 2500); } catch { recoveredTimeout = true; }
      await awaitSettled(page);
      await new Promise(r => setTimeout(r, 150));
      const recovered = {
        drops: world.dropsTotal,
        frag: world.fragments.frag_common || 0,
        key: await page.evaluate(() => localStorage.getItem('v6-fragment-reconcile-at')),
        last: await page.evaluate(() => (window.R5Bridge.lastSettlement ? window.R5Bridge.lastSettlement() : null)),
        claims: claimAttempts,
        timeout: recoveredTimeout,
      };
      return { first, failedState, recovered };
    });
    check('N13 旧成功节流时间戳不阻挡新领取失败重试（失败清除节流 → 60s 定时器自动重试补领，总计 2 片/3 次 claim）',
      out.first.drops === 1 && out.first.key !== null && out.first.claims === 1 &&
      out.failedState.drops === 1 && out.failedState.key === null &&
      out.failedState.last && out.failedState.last.status !== 'OK' &&
      out.failedState.queued === 1 && out.failedState.claims === 2 &&
      out.recovered.drops === 2 && out.recovered.frag === 2 && out.recovered.claims === 3 &&
      out.recovered.last && out.recovered.last.status === 'OK' && out.recovered.last.reason === 'timer' &&
      out.recovered.key !== null && out.recovered.timeout === false,
      out);
  }

  /* ---------- N14 12 次循环上限：13 条待领不误报 OK，重开页面第 2 轮排空 ---------- */
  {
    const extraRecords = [];
    for (let d = 17; d <= 29; d++) extraRecords.push({ id: `v6c-${DEVICE}-complete-数学-d${d}`, subject: '数学', day: d });
    const { out, world } = await runScenario(browser, base, { seed: 12, extraRecords }, { noHistory: true }, async (page, world) => {
      await waitFor(() => world.calls.filter(c => c.endsWith('/fragment/claim')).length >= 12, 6000);
      await awaitSettled(page);
      await new Promise(r => setTimeout(r, 150));
      const first = {
        claims: world.calls.filter(c => c.endsWith('/fragment/claim')).length,
        settled: world.drops.size,
        key: await page.evaluate(() => localStorage.getItem('v6-fragment-reconcile-at')),
        last: await page.evaluate(() => (window.R5Bridge.lastSettlement ? window.R5Bridge.lastSettlement() : null)),
        queued: await page.evaluate(() => JSON.parse(localStorage.getItem('v6-fragment-pending-v2') || '[]').length),
      };
      /* 非 OK 不写节流：重开页面（key 为空）自动继续处理剩下的第 13 条 */
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitFor(async () => world.drops.size === 13 &&
        (await page.evaluate(() => localStorage.getItem('v6-fragment-reconcile-at'))) !== null, 6000);
      await awaitSettled(page);
      await new Promise(r => setTimeout(r, 150));
      const second = {
        claims: world.calls.filter(c => c.endsWith('/fragment/claim')).length,
        settled: world.drops.size,
        dropsTotal: world.dropsTotal,
        frag: world.fragments.frag_common || 0,
        key: await page.evaluate(() => localStorage.getItem('v6-fragment-reconcile-at')),
        last: await page.evaluate(() => (window.R5Bridge.lastSettlement ? window.R5Bridge.lastSettlement() : null)),
        queued: await page.evaluate(() => JSON.parse(localStorage.getItem('v6-fragment-pending-v2') || '[]').length),
      };
      return { first, second };
    });
    check('N14 12 次循环上限不误报 OK：13 条待领首轮仅领 12 且 status=CAPPED_PENDING、不写节流；重开页面第 2 轮领完第 13 条才 OK',
      out.first.claims === 12 && out.first.settled === 12 && out.first.queued === 1 &&
      out.first.key === null && out.first.last &&
      out.first.last.status === 'CAPPED_PENDING' && out.first.last.status !== 'OK' &&
      Array.isArray(out.first.last.steps) && out.first.last.steps.length === 12 &&
      out.second.claims === 13 && out.second.settled === 13 && out.second.queued === 0 &&
      out.second.dropsTotal === 2 && out.second.frag === 2 &&
      out.second.key !== null && out.second.last && out.second.last.status === 'OK',
      out);
  }

  /* ---------- N15 混合缓存旧模块 fallback：不得误报 OK ---------- */
  {
    const LEGACY_REWARD_HOOK = `
export const QUEUE_KEY = 'v6-fragment-pending-v2';
export const SEEN_KEY = 'v6-fragment-claim-seen-v2';
export function enqueuePending() { return false; }
export function resumeRewardQueue() { return Promise.resolve({ status: 'EMPTY', legacy: true }); }
export function reconcileToday() { return Promise.resolve({ status: 'LIST_FAILED', legacy: true }); }
export function bootstrap() {}
`;
    const { out, world } = await runScenario(browser, base, {
      seed: 12,
      preRecords: ['数学', '英语'],
      legacyRewardHook: LEGACY_REWARD_HOOK,
    }, { noHistory: true }, async (page) => {
      await waitFor(async () => {
        const last = await page.evaluate(() => (window.R5Bridge.lastSettlement ? window.R5Bridge.lastSettlement() : null));
        return !!(last && last.status);
      }, 5000);
      await awaitSettled(page);
      return {
        last: await page.evaluate(() => (window.R5Bridge.lastSettlement ? window.R5Bridge.lastSettlement() : null)),
        key: await page.evaluate(() => localStorage.getItem('v6-fragment-reconcile-at')),
      };
    });
    check('N15 混合缓存旧模块（无 settlePending）fallback 不误报 OK：status=LEGACY_MODULE_FALLBACK、不写节流、0 掉落',
      out.last && out.last.status === 'LEGACY_MODULE_FALLBACK' && out.last.status !== 'OK' &&
      out.key === null && world.dropsTotal === 0 &&
      world.calls.filter(c => /pending-list|fragment\/claim/.test(c)).length === 0,
      { out, dropsTotal: world.dropsTotal });
  }
} finally {
  await browser.close();
  server.close();
}

const pass = results.filter(r => r.ok).length;
console.log(`\n==== DEVICE-FRAGMENT-E2E ${pass}/${results.length} ====`);
const outPath = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
if (outPath) {
  let pwVersion = null;
  try {
    const pkg = pwLoaded.from.startsWith('playwright')
      ? require(pwLoaded.from + '/package.json')
      : JSON.parse(fs.readFileSync(path.join(pwLoaded.from, 'package.json'), 'utf8'));
    pwVersion = pkg.version || null;
  } catch { /* ignore */ }
  fs.writeFileSync(outPath, JSON.stringify({
    generated_at: new Date().toISOString(),
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    playwright: pwVersion,
    v6_dir_default: !process.env.V6_DIR,
    tested_commit: process.env.TESTED_COMMIT || null,
    total: results.length,
    pass,
    results,
  }, null, 1), 'utf8');
}
process.exit(pass === results.length ? 0 : 1);
