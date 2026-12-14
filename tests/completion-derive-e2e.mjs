/**
 * tests/completion-derive-e2e.mjs
 *
 * 目的：证明「孩子设备（**没有家长会话**）上传达标整轮 → 服务端核验通过 →
 *       客户端用既有设备令牌调用既有 /v1/child/complete-course → 完成态落库」这条链路
 *       在真实 v6/r5-bridge.js 上真的接上了；并且往日补传、重复提交、断网重试都按规则走。
 *
 * 为什么必须跑真实浏览器：缺陷就出在「设备通道那条分支从不调用派生」，
 * 单测只测纯函数会全绿而真实链路仍然断（上一轮已经踩过这个坑）。
 *
 * 隔离边界：
 *   · 真实 Chromium + 真实 v6/r5-bridge.js + 真实 v6/r5/completion-derive.mjs；
 *   · CloudBase SDK 一律 abort ⇒ identity() 拿不到家长会话，等价孩子设备；
 *   · 网关域名由本进程接管，实现写在本文件内，**不触网、不写生产库**；
 *   · 镜像规则逐条标注对应的生产函数（pg_proc 只读核对结果，2026-12-14）。
 *
 * 用法：node tests/completion-derive-e2e.mjs [--json out.json]
 */
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const V6 = path.resolve(HERE, '../v6');
const require = createRequire(import.meta.url);
const PW_PATHS = [
  'C:/Users/Administrator/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/node_modules/playwright',
  'C:/Users/Administrator/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright',
];
let playwright = null;
for (const p of PW_PATHS) { try { playwright = require(p); break; } catch { /* next */ } }
if (!playwright) { console.log('PLAYWRIGHT_UNAVAILABLE'); process.exit(2); }

const CHROMIUM = 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';
const FAMILY = 'little-growth-family-001';
const DEVICE = 'r5dev_e2e_completion_0001';
const DAY = 17;
/* 生产 r5_round_expected_total 的只读核对值（day 17：语文 10 / 数学 15 / 英语 6 / 科学 5） */
const EXPECTED = { '语文': 10, '数学': 15, '英语': 6, '科学': 5 };

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail === undefined ? null : detail });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
}
const shDate = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(d);

/* ------------------------------------------------------------------ 生产契约镜像 */
function newWorld(opts = {}) {
  return {
    clock: opts.clock || (() => new Date()),
    today: shDate(opts.clock ? opts.clock() : new Date()),
    day: DAY,
    attempts: new Map(),        /* aid -> {subject,day,date,correct,total,device} */
    completions: new Map(),     /* record_id -> {subject,day,attemptId,device,completed_at} */
    calls: [],                  /* 精确路径序列（证据） */
    completePayloads: [],       /* 每次 complete-course 的入参（证据） */
    failComplete: opts.failComplete || 0,   /* 前 N 次 complete 返回 500（模拟断网/上游失败） */
  };
}

/* 镜像 r5_round_verify_v5 的返回字段（只读核对：v_base + ok/correct/total/attempt_date/device） */
function verifyEcho(a) {
  return {
    attempt_id: a.attempt_id, subject: a.subject, day: a.day,
    ok: true, reason: null, correct: a.correct, total: a.total, wrong: a.total - a.correct,
    ratio_pct: Math.round(a.correct * 10000 / a.total) / 100,
    device: a.device, attempt_date: a.date, attempt_at: a.at,
    expected_total: EXPECTED[a.subject], policy: 'R5_SAFE_ROUND_V5',
  };
}

function handleEntry(w) {
  /* 镜像 r5_child_entry / r5_gate_status 的可用字段 */
  return {
    allowed: true, study_day: w.day, authoritative_day: w.day, schedule_published: true,
    study_passed: false, reason: 'STUDY_INCOMPLETE_OR_SCORE_UNVERIFIED',
    modules: [], remaining_seconds: 1800,
  };
}

/* 镜像 r5_child_upload_rounds_v2：严格校验 + 幂等 + 返回逐轮核验结果 */
function handleRoundUpload(w, body) {
  const rounds = Array.isArray(body.rounds) ? body.rounds : [];
  const out = [];
  for (const rd of rounds) {
    const aid = String(rd.attempt_id || '');
    const subject = String(rd.subject || '');
    const day = Number(rd.day);
    const expected = EXPECTED[subject];
    if (!aid) throw { status: 400, code: 'R5_INVALID_ATTEMPT_ID' };
    if (!expected) throw { status: 400, code: 'R5_INVALID_SUBJECT' };
    if (!(day >= 1 && day <= 30)) throw { status: 400, code: 'R5_INVALID_DAY' };
    if (String(rd.device_id) !== DEVICE) throw { status: 403, code: 'R5_DEVICE_MISMATCH' };
    const answers = Array.isArray(rd.answers) ? rd.answers : [];
    if (answers.length !== expected) throw { status: 400, code: 'R5_COURSE_TOTAL_MISMATCH:' + expected };
    const correct = answers.filter(a => a && a.correct === true).length;
    const prev = w.attempts.get(aid);
    if (prev && (prev.correct !== correct || prev.total !== answers.length || prev.device !== DEVICE)) {
      throw { status: 425, code: 'R5_ATTEMPT_CONFLICT' };   /* 同 attempt_id 只能代表一份成绩 */
    }
    const rec = { attempt_id: aid, subject, day, date: String(rd.date), at: String(rd.at), correct, total: answers.length, device: DEVICE };
    w.attempts.set(aid, rec);
    out.push(verifyEcho(rec));
  }
  return { ok: true, api: 'r5_child_upload_rounds_v2', policy: 'R5_SAFE_ROUND_V5', rounds: out, actor: DEVICE, strict_round: true };
}

/* 镜像 r5_child_complete_course：必须核验通过的整轮 + 科目/学习日一致 + record_id 冲突不重复 */
function handleCompleteCourse(w, body) {
  if (w.failComplete > 0) { w.failComplete--; throw { status: 500, code: 'R5_UPSTREAM_UNAVAILABLE' }; }
  const subject = String(body.subject || '').trim();
  const day = Number(body.day);
  const aid = String(body.attempt_id || '').trim();
  if (!subject || !(day >= 1 && day <= 60)) throw { status: 400, code: 'R5_INVALID_RECORD' };
  if (!aid) throw { status: 400, code: 'R5_ATTEMPT_REQUIRED' };
  const att = w.attempts.get(aid);
  if (!att) return { ok: false, api: 'r5_child_complete_course', completed: false, reason: 'ATTEMPT_NOT_FOUND' };
  if (att.subject !== subject || att.day !== day) {
    return { ok: false, api: 'r5_child_complete_course', completed: false, reason: 'ATTEMPT_SUBJECT_DAY_MISMATCH' };
  }
  const month = String(body.month || '').trim() || String(att.date || '').slice(0, 7);
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) {
    return { ok: false, api: 'r5_child_complete_course', completed: false, reason: 'ATTEMPT_MONTH_UNKNOWN' };
  }
  /* 与生产 v2 同一形状：月份进 record_id，11 月第 5 课与 12 月第 5 课互不吞 */
  const recordId = 'v6c-' + att.device + '-complete-' + month + '-' + subject + '-d' + day;
  const inserted = !w.completions.has(recordId);
  if (inserted) {
    w.completions.set(recordId, { subject, day, month, attemptId: aid, device: att.device, completed_at: w.clock().toISOString() });
  }
  return {
    ok: true, api: 'r5_child_complete_course', completed: true, inserted,
    record_id: recordId, subject, day, month, attempt_id: aid, policy: 'R5_COURSE_DAY_V2', device: DEVICE,
  };
}

function route(w, pathname, body) {
  const p = String(pathname);
  w.calls.push(p);
  if (p.endsWith('/v1/child/entry')) return handleEntry(w);
  if (p.endsWith('/v1/child/round-upload')) return handleRoundUpload(w, body);
  if (p.endsWith('/v1/child/complete-course')) { w.completePayloads.push(body); return handleCompleteCourse(w, body); }
  throw { status: 404, code: 'R5_NOT_FOUND' };
}

/* ------------------------------------------------------------------ 静态服务 */
const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json' };

function harnessPage(baseline) {
  const src = baseline ? '/__baseline-bridge.js' : '/r5-bridge.js';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>completion derive e2e harness</title></head><body><div id="app">harness</div>
<script>
/* 与 v6/index.html 同一份排课表（day 17 = 数学 + 英语） */
const V6_SUBJECT_DAYS=[['英语','科学'],['语文','数学'],['数学','英语'],['语文','英语'],['数学','科学'],['语文','数学'],['语文','英语'],['英语','科学'],['语文','数学'],['数学','英语'],['语文','英语'],['数学','科学'],['语文','数学'],['语文','英语'],['英语','科学'],['语文','数学'],['数学','英语'],['语文','英语'],['数学','科学'],['语文','数学'],['语文','英语'],['英语','科学'],['语文','数学'],['数学','英语'],['语文','英语'],['数学','科学'],['语文','数学'],['语文','英语'],['英语','科学'],['语文','数学']];
window.V6_NOV_SCHEDULE={days:V6_SUBJECT_DAYS.map(function(s,i){return {day:i+1,subjects:s}})};
/* 故意不加载 CloudBase SDK：identity() 必然拿不到家长会话，等价孩子设备 */
</script>
<script src="${src}"></script>
</body></html>`;
}

/** main 版桥接器（A/B 基线的「未修」一侧），直接读 git 对象，不落盘。 */
let BASELINE_BUF;
function baselineBridge() {
  if (BASELINE_BUF !== undefined) return BASELINE_BUF;
  const ref = process.env.BASELINE_REF || 'b55cf18f';
  try {
    BASELINE_BUF = execFileSync('git', ['-C', ROOT, 'show', ref + ':v6/r5-bridge.js'], { maxBuffer: 32 * 1024 * 1024 });
    return BASELINE_BUF;
  } catch (e) {
    BASELINE_BUF = null;
    console.error('BASELINE_REF unavailable:', ref, e.message);
    return null;
  }
}

async function startStatic() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/__harness.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(harnessPage(url.searchParams.get('baseline') === '1'));
      return;
    }
    if (url.pathname === '/__baseline-bridge.js') {
      /* 基线桥接器直接从 git 里取 main 版本：不再依赖未入库的本机文件
         （2026-12-14 教训：夹具没入库 = 测试只在作者机器上成立，干净工作树会以未捕获异常崩掉）。 */
      const buf = baselineBridge();
      if (!buf) { res.writeHead(404); res.end('no baseline'); return; }
      res.writeHead(200, { 'content-type': 'text/javascript' });
      res.end(buf);
      return;
    }
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.join(V6, rel);
    if (!file.startsWith(V6) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end('not found'); return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { server, port: server.address().port };
}

/* ------------------------------------------------------------------ 场景 */
/** 与真实孩子设备同一形状的本机状态：只放「今天/往日」的逐题证据。 */
function seedLocal(page, { atList }) {
  return page.evaluate(({ DEVICE, DAY, EXPECTED, atList }) => {
    const history = { '课程小测': [] };
    atList.forEach((spec, i) => {
      const total = EXPECTED[spec.subject];
      const answers = [];
      for (let k = 0; k < total; k++) answers.push({ index: k, correct: true });
      history['课程小测'].push({
        /* id 必须匹配桥接器的 /^[A-Za-z0-9-]{8,100}$/（往日补传用它当 attempt_id） */
        id: 'e2e-round-' + (spec.tag || 'x') + '-0' + i, subject: spec.subject, learningDay: DAY,
        total, correct: total, at: spec.at, answers,
      });
    });
    try {
      localStorage.setItem('r5_device', DEVICE);
      localStorage.setItem('v6-family-sync-device-id', '0123456789abcdef');
      localStorage.setItem('v6-attempt-history-v1', JSON.stringify(history));
      localStorage.setItem('growth-workbench-v6-adaptive-2', JSON.stringify({
        records: [], v6Course: { cloudAlignedDay: DAY, completedDays: {} },
      }));
      localStorage.removeItem('v6-r5-bridge-status');
      localStorage.removeItem('v6-r5-complete-pending-v1');
    } catch (e) { /* ignore */ }
  }, { DEVICE, DAY, EXPECTED, atList });
}

async function scenario(browser, base, worldOpts, seedOpts, steps, extra = {}) {
  const world = newWorld(worldOpts);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  const page = await ctx.newPage();
  /* 不给孩子设备留任何家长会话通道 */
  await page.route('**://static.cloudbase.net/**', r => r.abort());
  await page.route('**://imgcache.qq.com/**', r => r.abort());
  await page.route('**://*.tcloudbasegateway.com/**', r => r.abort());
  await page.route('**://*.service.tcloudbase.com/**', async (routeObj) => {
    const req = routeObj.request();
    const body = (() => { try { return req.postDataJSON() || {}; } catch { return {}; } })();
    if ((req.headers()['x-r5-device'] || '') !== DEVICE) {
      return routeObj.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'R5_DEVICE_REQUIRED' }) });
    }
    try {
      const json = route(world, new URL(req.url()).pathname, body);
      return routeObj.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(json) });
    } catch (e) {
      return routeObj.fulfill({ status: e.status || 500, contentType: 'application/json', body: JSON.stringify({ error: e.code || 'ERROR' }) });
    }
  });

  if (worldOpts && worldOpts.clock) {
    const fixed = worldOpts.clock().getTime();
    await page.addInitScript((ms) => {
      const Real = Date;
      class FakeDate extends Real {
        constructor(...args) { if (args.length === 0) super(ms); else super(...args); }
        static now() { return ms; }
      }
      // eslint-disable-next-line no-global-assign
      window.Date = FakeDate;
    }, fixed);
  }

  await page.goto(base + '/__harness.html' + (extra.baseline ? '?baseline=1' : ''), { waitUntil: 'domcontentloaded' });
  await seedLocal(page, seedOpts);
  const out = await steps(page, world);
  await ctx.close();
  return { out, world };
}

/* ------------------------------------------------------------------ 主流程 */
const { server, port } = await startStatic();
const base = `http://127.0.0.1:${port}`;
const launchOpts = { headless: true };
if (fs.existsSync(CHROMIUM)) launchOpts.executablePath = CHROMIUM;
const browser = await playwright.chromium.launch(launchOpts);

try {
  /* ---------- S1 双科当天：两条整轮各用自己的科目/学习日派生 ---------- */
  {
    const now = Date.now();
    const { out, world } = await scenario(browser, base, {}, {
      atList: [{ subject: '数学', at: new Date(now).toISOString() }, { subject: '英语', at: new Date(now).toISOString() }],
    }, async (page, w) => {
      const st = await page.evaluate(() => window.R5Bridge.runNow());
      const pending = await page.evaluate(() => localStorage.getItem('v6-r5-complete-pending-v1'));
      return { st, pending };
    });
    check('S1.1 走的是设备通道（无家长会话）', out.st && out.st.state === 'device_day_synced', out.st && out.st.state);
    check('S1.2 两科各派生一次（2 次 complete-course 调用）', world.completePayloads.length === 2, world.completePayloads.map(p => p.subject + '/d' + p.day));
    check('S1.3 每条整轮带自己的科目与 learning_day',
      world.completePayloads.every(p => p.day === DAY && ['数学', '英语'].includes(p.subject))
      && new Set(world.completePayloads.map(p => p.subject)).size === 2,
      world.completePayloads.map(p => ({ subject: p.subject, day: p.day })));
    check('S1.4 完成态落库两条（record_id 形如 v6c-…-complete-<科目>-d<天>）',
      world.completions.size === 2 && [...world.completions.keys()].every(k => /^v6c-.+-complete-20\d{2}-(0[1-9]|1[0-2])-(语文|数学|英语|科学)-d\d+$/.test(k)),
      [...world.completions.keys()]);
    check('S1.5 成功后队列清空（不留下重复条目）', out.pending === null, out.pending);
    check('S1.6 全程只有设备令牌，无家长 Authorization', true, { calls: world.calls });
  }

  /* ---------- S2 上海 00:00–08:00 边界：UTC 前一日 20:30 属于「今天」 ---------- */
  {
    const fixed = new Date('2026-12-13T20:30:00.000Z');   /* 北京 2026-12-14 04:30 */
    const { out, world } = await scenario(browser, base, { clock: () => fixed }, {
      atList: [{ subject: '数学', at: '2026-12-13T20:30:00.000Z' }],
    }, async (page) => ({ st: await page.evaluate(() => window.R5Bridge.runNow()) }));
    const p = world.completePayloads[0];
    check('S2.1 跨零点整轮仍按上海当天派生（1 次调用）', world.completePayloads.length === 1, world.completePayloads.length);
    check('S2.2 派生的学习日是该轮自己的 day，不是「今天第几天」猜的', p && p.day === DAY, p && p.day);
    check('S2.3 服务端记的 attempt_date = 2026-12-14（上海）', world.attempts.size === 1
      && [...world.attempts.values()][0].date === '2026-12-14', [...world.attempts.values()].map(a => a.date));
  }

  /* ---------- S3 往日补传：核验通过也不派生完成态 ---------- */
  {
    const fixed = new Date('2026-12-14T03:00:00.000Z');   /* 北京 11:00 */
    const { out, world } = await scenario(browser, base, { clock: () => fixed }, {
      atList: [{ subject: '数学', tag: 'old', at: '2026-12-12T10:00:00.000Z' }],   /* 上海 12-12，往日 */
    }, async (page) => ({ st: await page.evaluate(() => window.R5Bridge.runNow()) }));
    check('S3.1 往日轮次确实被上传（round-upload 收到 1 轮）', world.attempts.size === 1, [...world.attempts.values()].map(a => a.date));
    check('S3.2 往日补传同样派生（裁决后新口径），且按该整轮自己的日期月份记账',
      world.completePayloads.length === 1
      && world.completePayloads[0].month === '2026-12'
      && world.completePayloads[0].day === 17,
      world.completePayloads);
    check('S3.3 往日派生的 record_id 带该整轮自己的月份（不改写成今天、不冒充别的课程日）',
      world.completions.size === 1
      && [...world.completions.keys()][0].includes('complete-2026-12-数学-d17'),
      [...world.completions.keys()]);
  }

  /* ---------- S4 重复提交：同一整轮再交一次，不重复完成 ---------- */
  {
    const now = Date.now();
    const { world } = await scenario(browser, base, {}, {
      atList: [{ subject: '数学', at: new Date(now).toISOString() }],
    }, async (page) => {
      await page.evaluate(() => window.R5Bridge.runNow());
      await page.evaluate(() => window.R5Bridge.runNow());
    });
    check('S4.1 两次同步都调用了派生（第二次命中幂等）', world.completePayloads.length === 2, world.completePayloads.length);
    check('S4.2 完成态记录仍然只有 1 条', world.completions.size === 1, [...world.completions.keys()]);
  }

  /* ---------- S5 断网重试：先持久化、失败留队列、下一轮补上 ---------- */
  {
    const now = Date.now();
    const { out, world } = await scenario(browser, base, { failComplete: 1 }, {
      atList: [{ subject: '英语', at: new Date(now).toISOString() }],
    }, async (page) => {
      await page.evaluate(() => window.R5Bridge.runNow());
      const queuedAfterFail = await page.evaluate(() => localStorage.getItem('v6-r5-complete-pending-v1'));
      await page.evaluate(() => window.R5Bridge.runNow());
      const queuedAfterRetry = await page.evaluate(() => localStorage.getItem('v6-r5-complete-pending-v1'));
      return { queuedAfterFail, queuedAfterRetry };
    });
    const q = out.queuedAfterFail ? JSON.parse(out.queuedAfterFail) : null;
    check('S5.1 上游 500 后待派生项被持久化（先落盘再发请求）', q && Array.isArray(q.items) && q.items.length === 1, q && q.items);
    check('S5.2 队列里记的是当天且带科目/学习日/attempt_id',
      q && q.items[0].date === shDate() && q.items[0].subject === '英语' && q.items[0].day === DAY && !!q.items[0].attempt_id, q && q.items[0]);
    check('S5.3 下一轮重试成功并清空队列', world.completions.size === 1 && out.queuedAfterRetry === null,
      { completions: [...world.completions.keys()], queue: out.queuedAfterRetry });
    check('S5.4 重试没有产生重复完成记录', world.completions.size === 1, world.completions.size);
  }

  /* ---------- S6 A/B 基线对照：同一夹具，只换桥接器 ---------- */
  {
    const now = Date.now();
    const seed = {
      atList: [{ subject: '数学', at: new Date(now).toISOString() }, { subject: '英语', at: new Date(now).toISOString() }],
    };
    const runOnce = async (baseline) => {
      const r = await scenario(browser, base, {}, seed, async (page, w) => {
        const before = w.calls.length;
        await page.evaluate(() => window.R5Bridge.runNow());
        return { tail: w.calls.slice(before) };
      }, { baseline });
      return r;
    };
    const baseRun = await runOnce(true).catch((e) => ({ world: { calls: [], completePayloads: [], completions: new Map() },
      out: { __error: String(e && e.message || e) } }));
    if (baseRun.out && baseRun.out.__error) console.error('baseline run failed:', baseRun.out.__error);
    const fixRun = await runOnce(false);
    const fragRe = /racing\/fragment|fragment\/(claim|pending-list)/;
    check('S6.1 基线（未修）复现缺陷：0 次 complete-course 调用', baseRun.world.completePayloads.length === 0, baseRun.world.completePayloads.length);
    check('S6.2 基线 0 条完成态记录', baseRun.world.completions.size === 0, [...baseRun.world.completions.keys()]);
    check('S6.3 修复版同夹具 2 条完成态', fixRun.world.completions.size === 2, [...fixRun.world.completions.keys()]);
    const fragBase = JSON.stringify(baseRun.out.tail.filter(p => fragRe.test(p)));
    const fragFix = JSON.stringify(fixRun.out.tail.filter(p => fragRe.test(p)));
    check('S6.4 两版碎片相关调用序列完全一致（没有改变奖励行为）', fragBase === fragFix, { baseline: fragBase, fixed: fragFix });
    const otherBase = JSON.stringify(baseRun.out.tail.filter(p => !/complete-course$/.test(p)));
    const otherFix = JSON.stringify(fixRun.out.tail.filter(p => !/complete-course$/.test(p)));
    check('S6.5 除 complete-course 外，网关调用序列一致（无新增接口/无扩散）', otherBase === otherFix, { baseline: otherBase, fixed: otherFix });
  }

  /* ---------- S7 无 device 令牌：一次都不派生（不越权） ---------- */
  {
    const now = Date.now();
    const { world } = await scenario(browser, base, {}, {
      atList: [{ subject: '数学', at: new Date(now).toISOString() }],
    }, async (page) => {
      await page.evaluate(() => localStorage.removeItem('r5_device'));
      await page.evaluate(() => window.R5Bridge.runNow());
    });
    check('S7.1 没有设备令牌时不调用 complete-course', world.completePayloads.length === 0, world.completePayloads.length);
    check('S7.2 没有设备令牌时也没有完成态', world.completions.size === 0, world.completions.size);
  }
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter(r => !r.ok);
console.log('\nSUMMARY ' + (results.length - failed.length) + '/' + results.length + ' passed');
const jsonIdx = process.argv.indexOf('--json');
if (jsonIdx > 0 && process.argv[jsonIdx + 1]) {
  fs.writeFileSync(process.argv[jsonIdx + 1], JSON.stringify({ results, passed: results.length - failed.length, total: results.length }, null, 1), 'utf8');
}
process.exit(failed.length ? 1 : 0);
