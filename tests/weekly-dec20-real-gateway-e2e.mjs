#!/usr/bin/env node
/**
 * tests/weekly-dec20-real-gateway-e2e.mjs
 *
 * Issue30 指令 7790977464（主管复核 7790977464：12/27 周测仅补缺口）
 *   在隔离环境用新卷（2026-12-27 / 卷周 2026-12-20 / 第 6 次）「真实前端请求」
 *   接「真实网关路由 + 真实判分与存储逻辑」，核对：
 *     A. 成绩读回（DB 记录 / 网关状态接口 / 前端结果页与刷新后读回）
 *     B. 重复提交保护（前端重新同步按钮 + 同 attempt_id 重放幂等 + 同 attempt_id 篡改冲突）
 *     C. 达标与未达标对应的赛车入口状态（网关 /v1/child/entry → r5_weekly_gate_status）
 *     D. 8/6=80% 规则不变（4/6=66.7% 不通过，5/6=83.3% 通过；四科分别取最佳）
 *
 * 隔离链路（零生产连接、零生产写入、零外网）：
 *   Chromium 390x844（Playwright 1148）
 *     → 本地静态站（候选工作树 v6/）
 *     → 本机 HTTP 桥 → 真实生产网关 1.9.3-weekly-tzfix-prod 基线源码（未改一字；
 *        SHA-256 2e758967bdbe2b478e756c6130c26e4c79de84affb618616c3d67805fd7c6398）
 *        exports.main（真实路由/参数/响应，仅用 __internals.setSqlDriver 换传输层）
 *     → PGlite 隔离 PostgreSQL：真实生产函数定义（db/isolated/weekly_fixtures/）
 *        + 候选 SQL（db/candidates/20261216_r5_weekly_dec20_paper_20261220.sql，5 卷）
 *        + 回滚 SQL（当前生产 4 卷基线）
 *
 * 隔离声明：
 *   1) pg_catalog.clock_timestamp() 仅隔离库内覆盖为可控时钟（2026-12-27 上海时间）；
 *      网关进程内 Date.now 仅在 /v1/child/entry 路由调用期间临时指向 2026-12-27，
 *      使周日分支与候选考试日一致；网关源码本体不改写。
 *   2) r5_gate_status_core 为最小桩（非周测逻辑，返回 remaining_seconds/parent_override）；
 *      被测周测函数均为生产定义快照；r5_parent_settings 为最小表结构。
 *   3) 网关夹具文件仅用于本隔离测试，不是部署产物；未合并、未部署、未写生产。
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');
const V6ROOT = path.join(REPO, 'v6');
const read = rel => fs.readFileSync(path.join(REPO, rel), 'utf8');
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
const PG_DIST = process.env.PGLITE_DIST || 'E:/塔防/work/v6-verify-0916/node_modules/@electric-sql/pglite/dist/index.js';
const GW_FIXTURE = 'db/isolated/weekly_fixtures/r5-gateway-1.9.3-weekly-tzfix-prod.index.cjs';
const CANDIDATE = 'db/candidates/20261216_r5_weekly_dec20_paper_20261220.sql';
const ROLLBACK = 'db/candidates/20261216_r5_weekly_dec20_paper_20261220_rollback.sql';
const OUT = path.join(REPO, process.env.DEC20_GW_EVIDENCE || 'evidence/WEEKLY-DEC20-REAL-GATEWAY-20261217.json');
const EXAM_DATE = '2026-12-27';
const PAPER_WEEK = '2026-12-20';
const META_KEY = 'v6-weekly-upload-v1:' + PAPER_WEEK + '@' + EXAM_DATE;
const CLOCK_ISO = '2026-12-27T02:00:00.000Z'; // 上海 2026-12-27 10:00（周日）
const GATEWAY_NOW = Date.parse(CLOCK_ISO);

const CHECKS = [];
function chk(label, pass, detail) {
  const ok = pass === true;
  CHECKS.push({ label, pass: ok, detail: detail === undefined ? null : detail });
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 420)));
  return ok;
}

/* ---------- 读取被测 SQL 与客户端题库 ---------- */
const CAND_TXT = read(CANDIDATE), RB_TXT = read(ROLLBACK);
const ALL5 = JSON.parse(/SELECT '(.+?)'::jsonb;/.exec(CAND_TXT)[1]);
const KEY5 = ALL5[PAPER_WEEK];
if (!KEY5) { console.log('DEC20_GW_FAIL no 2026-12-20 key in candidate SQL'); process.exit(1); }
const KEY5_BY_Q = new Map();
for (const sub of ['cn', 'ma', 'en', 'sc']) {
  for (let i = 0; i < KEY5[sub].length; i++) KEY5_BY_Q.set(KEY5[sub][i].question, { sub, idx: i, ...KEY5[sub][i] });
}
function loadClientWeek5() {
  const src = read('v6/weekly-exam.js');
  const a = src.indexOf('/* @weekly-dec20-paper:begin */'), b = src.indexOf('/* @weekly-dec20-paper:end */');
  const block = src.slice(a, b);
  const obj = vm.runInNewContext(block.replace('/* @weekly-dec20-paper:begin */', '') + ';WEEK5_QUESTIONS', {});
  return JSON.parse(JSON.stringify(obj));
}
const CLIENT5 = loadClientWeek5();

/* ---------- PGlite 隔离数据库 ---------- */
const FIX = 'db/isolated/weekly_fixtures/';
const FIXTURES = [
  'r5_safe_int.sql', 'r5_safe_ts.sql', 'r5_assert_member.sql',
  'r5_weekly_paper_for_exam.sql', 'r5_weekly_answer_key_all.sql', 'r5_weekly_answer_key.sql',
  'r5_weekly_assessment_upload.sql', 'r5_weekly_assessment_status.sql', 'r5_weekly_gate_status.sql'
];
const SCHEMA = `
CREATE TABLE public.growth_families (family_id text PRIMARY KEY, created_at timestamptz DEFAULT now());
CREATE TABLE public.growth_family_members (
  family_id text NOT NULL REFERENCES public.growth_families(family_id),
  user_id text NOT NULL, member_role text NOT NULL, joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (family_id, user_id),
  CHECK (member_role = ANY (ARRAY['owner','parent','grandparent'])));
CREATE TABLE public.growth_learning_records (
  record_id text PRIMARY KEY, family_id text NOT NULL REFERENCES public.growth_families(family_id),
  record_type text NOT NULL, subject text, learning_day integer, record_data jsonb NOT NULL,
  created_by text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.r5_device (
  device_uid text PRIMARY KEY, family_id text NOT NULL, label text, bound_by text,
  bound_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz, last_seen timestamptz);
CREATE TABLE public.r5_parent_settings (
  family_id text PRIMARY KEY, enabled boolean DEFAULT true, daily_seconds integer DEFAULT 1200,
  bonus_seconds integer DEFAULT 0, updated_at timestamptz, updated_by text);
CREATE OR REPLACE FUNCTION public.r5_gate_status_core(p_family_id text, p_entry boolean, p_ignore_override boolean)
RETURNS jsonb LANGUAGE sql STABLE AS $fn$
  SELECT jsonb_build_object('remaining_seconds', 600, 'parent_override', false,
    'reason', 'STUB_WEEKLY_GATE_FIXTURE', 'allowed', false, 'modules', '[]'::jsonb, 'all_pass', false)
$fn$;
`;
const { PGlite } = await import(pathToFileURL(PG_DIST).href);
const db = new PGlite();
await db.exec(`CREATE OR REPLACE FUNCTION pg_catalog.clock_timestamp() RETURNS timestamptz LANGUAGE sql VOLATILE
  AS $$ SELECT current_setting('test.clock_ts')::timestamptz $$;`);
await db.exec(SCHEMA);
for (const f of FIXTURES) await db.exec(read(FIX + f));
// 当前生产基线 = 4 卷（回滚文件声明与生产 r5_weekly_answer_key_all() 一致），无 2026-12-20 键
await db.exec(RB_TXT);
async function setClock(iso) { await db.query("SELECT set_config('test.clock_ts', $1, false)", [iso]); }
async function setClaims(dbInstance, sub) { await dbInstance.query("SELECT set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub, role: 'authenticated' })]); }
async function q(sql, params) { const r = await db.query(sql, params || []); return r.rows; }
async function one(sql, params) { const r = await q(sql, params); return r[0] || null; }
async function errOf(fn) { try { const r = await fn(); return { err: null, val: r }; } catch (e) { return { err: String(e && e.message || e), val: null }; } }

await setClock(CLOCK_ISO);
const keysBase = (await q(`SELECT jsonb_object_keys(public.r5_weekly_answer_key_all()) AS k ORDER BY 1`)).map(r => r.k);
const defBefore = (await one(`SELECT pg_get_functiondef('public.r5_weekly_answer_key_all()'::regprocedure) AS def`)).def;
chk('P1 隔离库基线=当前生产 4 卷（无 2026-12-20 键），函数定义快照可读',
  JSON.stringify(keysBase) === JSON.stringify(['2026-11-15', '2026-11-22', '2026-11-29', '2026-12-13']) &&
  (await one(`SELECT public.r5_weekly_answer_key('2026-12-20') IS NULL AS nul`)).nul === true && !!defBefore,
  { keysBase });

/* 家庭与设备（隔离家庭，生产从未出现） */
await db.exec(`
INSERT INTO public.growth_families(family_id) VALUES ('fam-wk-iso-A'),('fam-wk-iso-B'),('fam-wk-iso-C');
INSERT INTO public.growth_family_members(family_id,user_id,member_role) VALUES
  ('fam-wk-iso-A','parent-wk-iso-A','owner'),('fam-wk-iso-B','parent-wk-iso-B','owner'),('fam-wk-iso-C','parent-wk-iso-C','owner');
INSERT INTO public.r5_device(device_uid,family_id,bound_by) VALUES
  ('wk-iso-dev-A-0001','fam-wk-iso-A','parent-wk-iso-A'),
  ('wk-iso-dev-B-0001','fam-wk-iso-B','parent-wk-iso-B'),
  ('wk-iso-dev-C-0001','fam-wk-iso-C','parent-wk-iso-C');
INSERT INTO public.r5_parent_settings(family_id,enabled,daily_seconds,bonus_seconds) VALUES
  ('fam-wk-iso-A',true,1200,0),('fam-wk-iso-B',true,1200,0),('fam-wk-iso-C',true,1200,0);
`);
const FAM_A = 'fam-wk-iso-A', DEV_A = 'wk-iso-dev-A-0001';
const FAM_B = 'fam-wk-iso-B', DEV_B = 'wk-iso-dev-B-0001';
const FAM_C = 'fam-wk-iso-C', DEV_C = 'wk-iso-dev-C-0001';

/* ---------- 真实生产网关 1.9.3 基线（未改一字） ---------- */
const gwBytes = fs.readFileSync(path.join(REPO, GW_FIXTURE));
const gwSha = sha256(gwBytes);
chk('G0 网关夹具 = 生产 1.9.3-weekly-tzfix-prod 基线（SHA-256 2e758967…）',
  gwSha === '2e758967bdbe2b478e756c6130c26e4c79de84affb618616c3d67805fd7c6398', gwSha);
const requireCjs = createRequire(import.meta.url);
process.env.R5_ALLOWED_FAMILIES = [FAM_A, FAM_B, FAM_C].join(',');
process.env.R5_WEEKLY_ASSESSMENT_FAMILIES = [FAM_A, FAM_B, FAM_C].join(',');
process.env.R5_ENV_ID = 'isolated-test-env';
process.env.R5_DB_SCHEMA = 'public';
const gateway = requireCjs(path.join(REPO, GW_FIXTURE));
gateway.__internals.setSqlDriver(async function (sql) {
  const res = await db.query(sql);
  const row = res.rows && res.rows[0] ? res.rows[0] : null;
  let cell = row ? (row.r !== undefined ? row.r : row[Object.keys(row)[0]]) : null;
  if (typeof cell === 'string') { try { return JSON.parse(cell); } catch { return cell; } }
  if (cell === undefined) cell = null;
  if (cell == null) throw new Error('R5_EMPTY_RESULT');
  return cell;
});

/* 网关 HTTP 桥（本机 127.0.0.1；真实浏览器 fetch 的目标） */
let gwChain = Promise.resolve();
const gwLog = [];
function handleGateway(event) {
  const p = gwChain.then(async () => {
    const origNow = Date.now;
    Date.now = () => GATEWAY_NOW; // 仅使网关周日分支与候选考试日一致
    try { return await gateway.main(event, {}); }
    finally { Date.now = origNow; }
  });
  gwChain = p.catch(() => {});
  return p;
}
const gwServer = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', async () => {
    const raw = Buffer.concat(chunks).toString('utf8');
    const event = { httpMethod: req.method, rawPath: (req.url || '/').split('?')[0], headers: req.headers, body: raw };
    let out;
    try { out = await handleGateway(event); }
    catch (e) { out = { statusCode: 500, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ error: String(e && e.message || e) }) }; }
    gwLog.push({ method: event.httpMethod, path: event.rawPath, status: out.statusCode,
      reqBody: (() => { try { const j = JSON.parse(raw); return j.rounds ? { family_id: j.family_id, exam_date: j.exam_date, paper_week: j.paper_week, attempt_id: j.attempt_id, rounds: j.rounds.length } : j; } catch (e) { return raw.slice(0, 120); } })(),
      resp: (() => { try { return JSON.parse(out.body || '{}'); } catch (e) { return null; } })() });
    res.writeHead(out.statusCode || 200, out.headers || { 'content-type': 'application/json' });
    res.end(out.body || '');
  });
});
await new Promise(r => gwServer.listen(0, '127.0.0.1', r));
const GW_ORIGIN = 'http://127.0.0.1:' + gwServer.address().port;

async function gwFetch(pathname, method, headers, bodyObj) {
  const init = { method: method || 'POST', headers: Object.assign({ 'content-type': 'application/json' }, headers || {}) };
  if (bodyObj !== undefined) init.body = JSON.stringify(bodyObj);
  const r = await fetch(GW_ORIGIN + pathname, init);
  let j = null; try { j = await r.json(); } catch (e) {}
  return { status: r.status, body: j || {} };
}
const directUpload = (fam, dev, attemptId, wrongMap) => gwFetch('/v1/child/weekly-assessment-upload', 'POST', { 'x-r5-device': dev }, uploadBody(fam, dev, attemptId, wrongMap));
const directStatus = (fam, dev, examDate) => gwFetch('/v1/child/weekly-assessment', 'POST', { 'x-r5-device': dev }, { family_id: fam, exam_date: examDate || EXAM_DATE });
const directEntry = (fam, dev) => gwFetch('/v1/child/entry', 'POST', { 'x-r5-device': dev }, { family_id: fam });
const SUBJ_CN = { cn: '语文', ma: '数学', en: '英语', sc: '科学' };
function uploadBody(fam, dev, attemptId, wrongMap) {
  const rounds = ['cn', 'ma', 'en', 'sc'].map(code => ({
    subject: SUBJ_CN[code],
    answers: KEY5[code].map((row, i) => {
      let sel = row.answer;
      if (wrongMap && wrongMap[code] && wrongMap[code].includes(i)) sel = (sel + 1) % 3;
      return { index: i, selected: sel, correct: true, chosen: row.options[sel], answer: row.options[row.answer], question: row.question };
    })
  }));
  return { family_id: fam, attempt_id: attemptId, exam_date: EXAM_DATE, paper_week: PAPER_WEEK,
    at: '2026-12-27T02:10:00.000Z', device_id: dev, rounds };
}
async function famRows(fam) {
  return {
    total: (await one(`SELECT count(*)::int AS n FROM public.growth_learning_records WHERE family_id=$1`, [fam])).n,
    weekly: (await one(`SELECT count(*)::int AS n FROM public.growth_learning_records WHERE family_id=$1 AND record_type='weekly-assessment'`, [fam])).n,
    answers: (await one(`SELECT count(*)::int AS n FROM public.growth_learning_records WHERE family_id=$1 AND record_type='weekly-assessment-answer'`, [fam])).n,
  };
}

/* ---------- 静态站 + Chromium ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.css': 'text/css', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2' };
const staticServer = http.createServer((req, res) => {
  const u = decodeURIComponent((req.url || '/').split('?')[0]);
  const f = path.join(V6ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(V6ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; res.end('nf'); return; }
  res.setHeader('content-type', MIME[path.extname(f)] || 'application/octet-stream');
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => staticServer.listen(0, '127.0.0.1', r));
const STATIC_ORIGIN = 'http://127.0.0.1:' + staticServer.address().port;

const PW = ['C:/Users/Administrator/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/node_modules/playwright',
  'C:/Users/Administrator/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright'];
let playwright = null;
for (const p of PW) { try { playwright = requireCjs(p); break; } catch (e) {} }
if (!playwright) { console.log('E2E_SKIP no playwright'); process.exit(0); }
const CHROMIUM = 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';
const browser = await playwright.chromium.launch({ executablePath: fs.existsSync(CHROMIUM) ? CHROMIUM : undefined, headless: true });
const txt = (page, sel) => page.evaluate(s => (document.querySelector(s) || {}).textContent || '', sel);
async function goExam(page) {
  const box = await page.$('#goAssessment');
  if (!box) return false;
  await page.evaluate(() => { const b = document.getElementById('goAssessment'); if (b) b.click(); });
  await page.waitForTimeout(350);
  return page.evaluate(() => document.getElementById('weeklyExam').classList.contains('active'));
}
async function openDay(fam, dev, seedState) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(({ fam, dev, seedState }) => {
    window.__V6_WEEKLY_TEST_TODAY__ = '2026-12-27';
    window.__R5_WEEKLY_ISOLATION__ = true;
    try {
      localStorage.setItem('r5_device', dev);
      if (!localStorage.getItem('growth-workbench-v6-adaptive-2')) {
        localStorage.setItem('growth-workbench-v6-adaptive-2', JSON.stringify(seedState || { records: [], finished: {}, sessions: {}, started: null }));
      }
    } catch (e) {}
  }, { fam, dev, seedState });
  const page = await ctx.newPage();
  const errors = [], external = [];
  const consoleErr = [];
  page.on('pageerror', e => errors.push(String(e && e.message || e)));
  page.on('console', m => { if (m.type() === 'error') consoleErr.push(m.text()); });
  await page.route('**/*', route => {
    const u = route.request().url();
    if (u.startsWith(STATIC_ORIGIN) || u.startsWith(GW_ORIGIN) || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
    external.push(u);
    return route.abort();
  });
  await page.goto(STATIC_ORIGIN + '/index.html?r5base=' + encodeURIComponent(GW_ORIGIN) + '&r5family=' + encodeURIComponent(fam), { waitUntil: 'load' });
  await page.waitForTimeout(650);
  return { ctx, page, errors, external, consoleErr };
}
async function answerAll(page, wrongMap) {
  let answered = 0;
  for (let i = 0; i < 24; i++) {
    const qText = await txt(page, '#weeklyQuestion');
    const info = KEY5_BY_Q.get(qText);
    if (!info) return { ok: false, fail: 'question ' + i + ' not in KEY5: ' + qText.slice(0, 80), answered };
    let sel = info.answer;
    if (wrongMap && wrongMap[info.sub] && wrongMap[info.sub].includes(info.idx)) sel = (sel + 1) % 3;
    const clicked = await page.evaluate(s => { const b = document.querySelector('.weekly-choice[data-choice="' + s + '"]'); if (!b) return false; b.click(); return true; }, sel);
    if (!clicked) return { ok: false, fail: 'no choice button at ' + i, answered };
    await page.waitForTimeout(30);
    await page.evaluate(() => { const n = document.getElementById('weeklyNext'); if (n) n.click(); });
    await page.waitForTimeout(i === 23 ? 520 : 30);
    answered++;
  }
  return { ok: true, answered };
}
async function readMeta(page) {
  return page.evaluate(k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }, META_KEY);
}
async function waitFor(fn, pred, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < (ms || 8000)) {
    const v = await fn();
    if (pred(v)) return v;
    await new Promise(r => setTimeout(r, 120));
  }
  return await fn();
}

/* ================== P2: 先服务端顺序 —— 未应用候选 SQL 时前端同款上传被拒、零写入 ================== */
{
  await setClock(CLOCK_ISO);
  const r = await directUpload(FAM_C, DEV_C, 'iso-dec20-preunknown-01', null);
  chk('P2 未应用新卷 SQL：新卷合法上传被真实网关/真实 SQL 以 R5_WEEKLY_UNKNOWN_PAPER 拒绝（先服务端后前端）',
    r.status === 200 && r.body.error === 'R5_WEEKLY_UNKNOWN_PAPER', r.body);
  chk('P3 拒绝后零记录写入', (await famRows(FAM_C)).total === 0, await famRows(FAM_C));
}

/* 应用候选 SQL（5 卷） */
await db.exec(CAND_TXT);
const keysAfter = (await q(`SELECT jsonb_object_keys(public.r5_weekly_answer_key_all()) AS k ORDER BY 1`)).map(r => r.k);
chk('P4 应用候选 SQL 后可信题库=5 卷（新增 2026-12-20）',
  JSON.stringify(keysAfter) === JSON.stringify(['2026-11-15', '2026-11-22', '2026-11-29', '2026-12-13', '2026-12-20']), keysAfter);
const key5Db = JSON.parse(JSON.stringify((await one(`SELECT public.r5_weekly_answer_key('2026-12-20') AS k`)).k));
const srvMatchesClient = ['cn', 'ma', 'en', 'sc'].every(code =>
  CLIENT5[code].every((row, i) => {
    const s = key5Db[code][i];
    return s.question === row[0] && JSON.stringify(s.options) === JSON.stringify(row[1]) && s.answer === row[2];
  }));
chk('P5 服务端 2026-12-20 卷 24 题（题干/选项顺序/答案）与前端 WEEK5_QUESTIONS 逐字一致',
  srvMatchesClient && ['cn', 'ma', 'en', 'sc'].every(c => key5Db[c].length === 6), { cn: key5Db.cn.length });

/* ================== Family C：周日未测评的赛车入口状态 ================== */
{
  const e = await directEntry(FAM_C, DEV_C);
  chk('C1 周日未测评：/v1/child/entry 走周测闸门（weekly_gate=true），不放行 WEEKLY_ASSESSMENT_NOT_STARTED',
    e.status === 200 && e.body.weekly_gate === true && e.body.allowed === false && e.body.reason === 'WEEKLY_ASSESSMENT_NOT_STARTED' &&
    e.body.study_passed === false && e.body.weekly && e.body.weekly.state === 'NOT_STARTED' && Array.isArray(e.body.modules) && e.body.modules.length === 4,
    { allowed: e.body.allowed, reason: e.body.reason, wg: e.body.weekly_gate, state: e.body.weekly && e.body.weekly.state });
}

/* ================== Family A：真实前端全对 → 成绩读回 → 重复提交保护 → 达标赛车入口 ================== */
let famA = {};
let blockedExternal = [];
{
  const { ctx, page, errors, external, consoleErr } = await openDay(FAM_A, DEV_A);
  const onExam = await goExam(page);
  chk('A1 真实前端进入 12/27 周测页', onExam === true, String(onExam));
  const intro = await txt(page, '#weeklyIntro');
  chk('A2 入口文案含 12月27日 与 第 6 次', intro.includes('12月27日') && intro.includes('第 6 次'), intro.slice(0, 80));
  await page.evaluate(() => document.getElementById('weeklyStart').click());
  await page.waitForTimeout(400);
  const prog0 = await txt(page, '#weeklyProgress');
  chk('A3 顶部 = 12月27日 · 第 6 次正式周测 · 第 1 / 24 题', prog0.startsWith('12月27日 · 第 6 次正式周测') && prog0.includes('第 1 / 24 题'), prog0);
  const ansRes = await answerAll(page, null);
  chk('A4 真实前端逐题作答 24 题（每道题干均命中服务端可信题库 KEY5）', ansRes.ok && ansRes.answered === 24, ansRes);
  const result = await txt(page, '#weeklyResult');
  chk('A5 结果页 24 / 24（100分）且四科均 6 / 6 · 100%', result.includes('24 / 24') && result.includes('100分') && (result.match(/6 \/ 6 · 100%/g) || []).length === 4, result.slice(0, 180));

  const meta1 = await waitFor(() => readMeta(page), m => m && m.state === 'SYNCED', 10000);
  chk('A6 真实上传请求经本地网关卡完成同步：meta SYNCED / examDate=2026-12-27 / attemptId 非空',
    !!meta1 && meta1.state === 'SYNCED' && meta1.examDate === EXAM_DATE && !!meta1.attemptId, meta1 && { st: meta1.state, d: meta1.examDate, id: meta1.attemptId && meta1.attemptId.slice(0, 10), dup: meta1.duplicate });
  const attemptA = meta1 && meta1.attemptId;
  await page.waitForTimeout(500);
  const syncText1 = await txt(page, '#weeklySync');
  chk('A7 成绩读回（前端）：结果页同步状态显示「云端已确认本周测评通过」',
    syncText1.includes('云端已确认本周测评通过'), syncText1);

  // 真实 DB 读回：服务端判分落库
  const rowA = await one(`SELECT record_data AS d FROM public.growth_learning_records WHERE record_id=$1`, ['weekly-assessment:' + FAM_A + ':' + attemptA]);
  const answersA = await q(`SELECT record_data AS d FROM public.growth_learning_records WHERE record_id LIKE $1 ORDER BY record_id`, ['weekly-answer:' + FAM_A + ':' + attemptA + ':%']);
  const rowAd = rowA && rowA.d;
  chk('A8 成绩读回（DB）：服务端判分落库 24/24、passed=true、accuracy=100、graded_by=server、四科各 6/6',
    !!rowAd && Number(rowAd.correct) === 24 && Number(rowAd.total) === 24 && rowAd.passed === true && Number(rowAd.accuracy_pct) === 100 &&
    rowAd.graded_by === 'server' && rowAd.exam_date === EXAM_DATE && rowAd.paper_week === PAPER_WEEK &&
    rowAd.scores.length === 4 && rowAd.scores.every(s => Number(s.correct) === 6 && s.passed === true),
    rowAd && { c: rowAd.correct, t: rowAd.total, acc: rowAd.accuracy_pct, s: rowAd.scores.map(x => x.correct) });
  chk('A9 存储落库：1 条 weekly-assessment + 24 条 weekly-assessment-answer（逐题服务端重判 correct=true）',
    answersA.length === 24 && answersA.every(r => r.d && r.d.correct === true && r.d.subject_code && r.d.question) &&
    JSON.stringify(await famRows(FAM_A)) === JSON.stringify({ total: 25, weekly: 1, answers: 24 }), await famRows(FAM_A));

  // 网关状态接口读回
  const stA = await directStatus(FAM_A, DEV_A, EXAM_DATE);
  chk('A10 成绩读回（网关状态接口）：state=PASSED、round_count=1、24/24、四科 6/6、overall_accuracy_pct=100',
    stA.status === 200 && stA.body.state === 'PASSED' && stA.body.passed === true && stA.body.round_count === 1 &&
    Number(stA.body.correct) === 24 && Number(stA.body.total) === 24 && Number(stA.body.overall_accuracy_pct) === 100 &&
    stA.body.subjects.length === 4 && stA.body.subjects.every(s => Number(s.correct) === 6 && s.passed === true),
    { state: stA.body.state, rc: stA.body.round_count, c: stA.body.correct, t: stA.body.total });

  // 刷新后本机成绩读回
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(700);
  const onExam2 = await goExam(page);
  const startBtn2 = await txt(page, '#weeklyStart');
  await page.evaluate(() => { const b = document.getElementById('weeklyStart'); if (b) b.click(); });
  await page.waitForTimeout(700);
  const result2 = await txt(page, '#weeklyResult');
  const syncText2 = await txt(page, '#weeklySync');
  chk('A11 刷新页面后成绩读回：入口为「查看本周成绩」、结果仍 24 / 24（100分）、云端状态仍通过',
    onExam2 === true && startBtn2.includes('查看本周成绩') && result2.includes('24 / 24') && result2.includes('100分') && syncText2.includes('云端已确认本周测评通过'),
    { st: startBtn2.trim().slice(0, 30), res: result2.slice(0, 40), sync: syncText2.slice(0, 40) });

  // 重复提交保护 1：前端「↻ 重新同步成绩（可安全重试）」同一 attempt 重放
  const beforeRetry = await famRows(FAM_A);
  const clickedRetry = await page.evaluate(() => {
    const bs = Array.from(document.querySelectorAll('#weeklyResult button'));
    const b = bs.find(x => (x.textContent || '').includes('重新同步成绩'));
    if (!b) return false; b.click(); return true;
  });
  const metaDup = await waitFor(() => readMeta(page), m => m && m.state === 'SYNCED' && m.duplicate === true, 8000);
  await page.waitForTimeout(400);
  const afterRetry = await famRows(FAM_A);
  const stA2 = await directStatus(FAM_A, DEV_A, EXAM_DATE);
  chk('B1 重复提交保护（前端重新同步）：同 attempt_id 重放返回 duplicate=true，无新增记录、round_count 仍 1',
    clickedRetry && !!metaDup && metaDup.duplicate === true && JSON.stringify(afterRetry) === JSON.stringify(beforeRetry) &&
    afterRetry.weekly === 1 && afterRetry.answers === 24 && stA2.body.round_count === 1,
    { clicked: clickedRetry, metaDup: metaDup && metaDup.duplicate, before: beforeRetry, after: afterRetry, rc: stA2.body.round_count });

  // 重复提交保护 2：同 payload 直接经真实网关重放
  const replay = await directUpload(FAM_A, DEV_A, attemptA, null);
  chk('B2 重复提交保护（网关重放同 attempt/同内容）：ok=true、duplicate=true、graded_by=server、状态仍 PASSED、记录数不变',
    replay.status === 200 && replay.body.ok === true && replay.body.duplicate === true && replay.body.graded_by === 'server' &&
    replay.body.status && replay.body.status.state === 'PASSED' && replay.body.status.round_count === 1 &&
    JSON.stringify(await famRows(FAM_A)) === JSON.stringify(afterRetry),
    { dup: replay.body.duplicate, rc: replay.body.status && replay.body.status.round_count });

  // 重复提交保护 3：同 attempt_id 篡改一题选项（总分改变）→ 冲突拒绝
  const tampered = uploadBody(FAM_A, DEV_A, attemptA, null);
  tampered.rounds[0].answers[0].selected = (tampered.rounds[0].answers[0].selected + 1) % 3;
  const conf = await gwFetch('/v1/child/weekly-assessment-upload', 'POST', { 'x-r5-device': DEV_A }, tampered);
  chk('B3 重复提交保护（同 attempt_id 内容冲突）：网关/数据库拒绝（R5_WEEKLY_ATTEMPT_CONFLICT），无任何改写',
    conf.status === 200 && /R5_WEEKLY_ATTEMPT_CONFLICT/.test(String(conf.body.error || '')) &&
    JSON.stringify(await famRows(FAM_A)) === JSON.stringify(afterRetry) &&
    Number((await one(`SELECT record_data->>'correct' AS c FROM public.growth_learning_records WHERE record_id=$1`, ['weekly-assessment:' + FAM_A + ':' + attemptA])).c) === 24,
    conf.body);

  // 达标：赛车入口状态
  const ePass = await directEntry(FAM_A, DEV_A);
  chk('C2 达标（四科全过）赛车入口：allowed=true、reason=WEEKLY_ASSESSMENT_PASSED、study_passed/all_pass=true、4 科模块 completed=true',
    ePass.status === 200 && ePass.body.weekly_gate === true && ePass.body.allowed === true && ePass.body.reason === 'WEEKLY_ASSESSMENT_PASSED' &&
    ePass.body.study_passed === true && ePass.body.all_pass === true && ePass.body.weekly && ePass.body.weekly.state === 'PASSED' &&
    Array.isArray(ePass.body.modules) && ePass.body.modules.length === 4 && ePass.body.modules.every(m => m.completed === true && m.passed === true && m.evidence === 'WEEKLY_ASSESSMENT'),
    { allowed: ePass.body.allowed, reason: ePass.body.reason, modules: (ePass.body.modules || []).map(m => m.subject + ':' + m.completed) });

  chk('A12 无页面脚本错误；非本地请求全部被 Playwright 路由 abort 拦截（未真实发出）',
    errors.length === 0 && external.every(u => /^https?:\/\//.test(u)),
    { errors: errors.join('|'), blocked_external_count: external.length, blocked_external: Array.from(new Set(external)).slice(0, 6), consoleErr: consoleErr.slice(0, 3) });
  famA = { attemptA, beforeRetry, afterRetry };
  blockedExternal = blockedExternal.concat(Array.from(new Set(external)));
  await ctx.close();
}

/* ================== Family B：真实前端未达标 → 未达标入口 → 再挑战 5/6 达标 → 达标入口 ================== */
let famB = {};
{
  const { ctx, page, errors, external } = await openDay(FAM_B, DEV_B);
  await goExam(page);
  await page.evaluate(() => document.getElementById('weeklyStart').click());
  await page.waitForTimeout(400);
  const ans1 = await answerAll(page, { cn: [0, 1] }); // 语文 4/6=66.7%，其余 6/6
  chk('D1 未达标卷真实前端作答：语文错 2 题（4/6），其余全对', ans1.ok, ans1);
  const result1 = await txt(page, '#weeklyResult');
  chk('D2 结果页 22 / 24（92分），语文 4 / 6 · 67%，其余三科 6 / 6 · 100%',
    result1.includes('22 / 24') && result1.includes('92分') && result1.includes('语文：4 / 6 · 67%') &&
    (result1.match(/6 \/ 6 · 100%/g) || []).length === 3, result1.slice(0, 200));
  const metaB1 = await waitFor(() => readMeta(page), m => m && m.state === 'SYNCED', 10000);
  const attemptB1 = metaB1 && metaB1.attemptId;
  await page.waitForTimeout(500);
  const syncB1 = await txt(page, '#weeklySync');
  chk('D3 未达标成绩读回（前端）：同步状态显示「有学科未达到每科 80%」',
    syncB1.includes('有学科未达到每科 80%'), syncB1);
  const rowB1 = (await one(`SELECT record_data AS d FROM public.growth_learning_records WHERE record_id=$1`, ['weekly-assessment:' + FAM_B + ':' + attemptB1]))?.d;
  const cnB1 = rowB1 && rowB1.scores.find(s => s.subject === '语文');
  chk('D4 未达标成绩读回（DB）：服务端判 22/24（语文 4/6 + 其余三科 6/6）、passed=false、语文 4/6=66.7% 不通过、其余三科通过',
    !!rowB1 && Number(rowB1.correct) === 22 && Number(rowB1.total) === 24 && rowB1.passed === false &&
    rowB1.graded_by === 'server' && cnB1 && Number(cnB1.correct) === 4 && Number(cnB1.accuracy_pct) === 66.7 && cnB1.passed === false &&
    rowB1.scores.filter(s => s.subject !== '语文').every(s => Number(s.correct) === 6 && s.passed === true),
    rowB1 && { c: rowB1.correct, pass: rowB1.passed, cn: cnB1 });
  const stB1 = await directStatus(FAM_B, DEV_B, EXAM_DATE);
  chk('D5 未达标状态接口：state=BELOW_THRESHOLD、passed=false、round_count=1',
    stB1.status === 200 && stB1.body.state === 'BELOW_THRESHOLD' && stB1.body.passed === false && stB1.body.round_count === 1,
    { state: stB1.body.state, rc: stB1.body.round_count });
  const eBelow = await directEntry(FAM_B, DEV_B);
  const cnMod = (eBelow.body.modules || []).find(m => m.subject === '语文');
  chk('C3 未达标赛车入口：allowed=false、reason=WEEKLY_ASSESSMENT_BELOW_THRESHOLD、study_passed=false、语文模块 completed=false（其余 3 科 true）',
    eBelow.status === 200 && eBelow.body.weekly_gate === true && eBelow.body.allowed === false && eBelow.body.reason === 'WEEKLY_ASSESSMENT_BELOW_THRESHOLD' &&
    eBelow.body.study_passed === false && eBelow.body.weekly && eBelow.body.weekly.state === 'BELOW_THRESHOLD' &&
    Array.isArray(eBelow.body.modules) && eBelow.body.modules.length === 4 && cnMod && cnMod.completed === false &&
    eBelow.body.modules.filter(m => m.subject !== '语文').every(m => m.completed === true),
    { allowed: eBelow.body.allowed, reason: eBelow.body.reason, modules: (eBelow.body.modules || []).map(m => m.subject + ':' + m.completed) });

  // 再挑战一次：语文只错 1 题（5/6=83.3% ≥ 80%）→ 达标
  const clickedAgain = await page.evaluate(() => { const b = document.getElementById('weeklyRetry'); if (!b) return false; b.click(); return true; });
  await page.waitForTimeout(450);
  const progAgain = await txt(page, '#weeklyProgress');
  const ans2 = await answerAll(page, { cn: [0] });
  const result2 = await txt(page, '#weeklyResult');
  chk('D6 再挑战一次：新答卷进入第 1 / 24 题并完成（23 / 24，语文 5 / 6 · 83%）',
    clickedAgain && progAgain.includes('第 1 / 24 题') && ans2.ok && result2.includes('23 / 24') && result2.includes('语文：5 / 6 · 83%'),
    { again: clickedAgain, prog: progAgain.slice(0, 40), sum: result2.slice(0, 60) });
  const metaB2 = await waitFor(() => readMeta(page), m => m && m.state === 'SYNCED' && m.attemptId !== attemptB1 && m.status && m.status.state === 'PASSED', 10000);
  const attemptB2 = metaB2 && metaB2.attemptId;
  await page.waitForTimeout(400);
  const syncB2 = await txt(page, '#weeklySync');
  const rowsB = await famRows(FAM_B);
  const rowB2 = (await one(`SELECT record_data AS d FROM public.growth_learning_records WHERE record_id=$1`, ['weekly-assessment:' + FAM_B + ':' + attemptB2]))?.d;
  const cnB2 = rowB2 && rowB2.scores.find(s => s.subject === '语文');
  const stB2 = await directStatus(FAM_B, DEV_B, EXAM_DATE);
  chk('D7 再挑战 5/6=83.33% 达标：新 attempt_id 落库、总 2 次挑战 50 条记录（低分旧记录保留）、状态按四科最佳 PASSED',
    !!attemptB2 && attemptB2 !== attemptB1 && !!rowB2 && Number(rowB2.correct) === 23 && rowB2.passed === true &&
    cnB2 && Number(cnB2.correct) === 5 && Number(cnB2.accuracy_pct) === 83.3 && cnB2.passed === true &&
    JSON.stringify(rowsB) === JSON.stringify({ total: 50, weekly: 2, answers: 48 }) &&
    stB2.body.state === 'PASSED' && stB2.body.round_count === 2 && stB2.body.passed === true &&
    Number(stB2.body.subjects.find(s => s.subject === '语文').correct) === 5 && Number(stB2.body.subjects.find(s => s.subject === '语文').accuracy_pct) === 83.3,
    { a2: attemptB2 && attemptB2.slice(0, 10), rows: rowsB, state: stB2.body.state, rc: stB2.body.round_count, cn: cnB2 });
  chk('D8 达标后前端同步状态显示「云端已确认本周测评通过」', syncB2.includes('云端已确认本周测评通过'), syncB2);

  const ePassB = await directEntry(FAM_B, DEV_B);
  chk('C4 达标后赛车入口：allowed=true、reason=WEEKLY_ASSESSMENT_PASSED、4 科模块 completed=true',
    ePassB.status === 200 && ePassB.body.allowed === true && ePassB.body.reason === 'WEEKLY_ASSESSMENT_PASSED' &&
    ePassB.body.study_passed === true && Array.isArray(ePassB.body.modules) && ePassB.body.modules.length === 4 &&
    ePassB.body.modules.every(m => m.completed === true), { allowed: ePassB.body.allowed, reason: ePassB.body.reason });
  chk('D9 Family B 无页面脚本错误；非本地请求全部被 Playwright 路由 abort 拦截（未真实发出）',
    errors.length === 0 && external.every(u => /^https?:\/\//.test(u)),
    { errors: errors.join('|'), blocked_external_count: external.length, blocked_external: Array.from(new Set(external)).slice(0, 6) });
  famB = { attemptB1, attemptB2 };
  blockedExternal = blockedExternal.concat(Array.from(new Set(external)));
  await ctx.close();
}

/* ================== 回滚保护（隔离库内，零生产） ================== */
{
  await setClock(CLOCK_ISO);
  const cntBefore = await famRows(FAM_A);
  await db.exec(RB_TXT);
  const keysRb = (await q(`SELECT jsonb_object_keys(public.r5_weekly_answer_key_all()) AS k ORDER BY 1`)).map(r => r.k);
  const defRb = (await one(`SELECT pg_get_functiondef('public.r5_weekly_answer_key_all()'::regprocedure) AS def`)).def;
  chk('R1 回滚后函数定义与生产 4 卷快照逐字一致、2026-12-20 键消失',
    defRb === defBefore && JSON.stringify(keysRb) === JSON.stringify(['2026-11-15', '2026-11-22', '2026-11-29', '2026-12-13']), keysRb);
  const postRb = await directUpload(FAM_C, DEV_C, 'iso-dec20-postrb-02', null);
  chk('R2 回滚后新 12/27 上传被 R5_WEEKLY_UNKNOWN_PAPER 拒绝、既有多家庭记录保留',
    postRb.status === 200 && postRb.body.error === 'R5_WEEKLY_UNKNOWN_PAPER' &&
    (await famRows(FAM_C)).total === 0 && JSON.stringify(await famRows(FAM_A)) === JSON.stringify(cntBefore),
    { err: postRb.body.error, C: await famRows(FAM_C), A: await famRows(FAM_A) });
  await db.exec(CAND_TXT);
  const keysRe = (await q(`SELECT jsonb_object_keys(public.r5_weekly_answer_key_all()) AS k ORDER BY 1`)).map(r => r.k);
  chk('R3 回滚后可再次前滚恢复 5 卷（幂等）', keysRe.includes('2026-12-20') && keysRe.length === 5, keysRe);
}

await browser.close();
staticServer.close();
gwServer.close();
await db.close();

const bad = CHECKS.filter(c => !c.pass);
const passed = CHECKS.length - bad.length;
const evidence = {
  generated_at: new Date().toISOString(),
  instruction: '7794160220（12/27 卷两道语文题定向修正；前置 7792919173 内容返工 / 7790977464 网关缺口）',
  scope: '12/27 weekly exam gap: real front-end request -> real prod gateway 1.9.3 -> real SQL grading/storage (PGlite isolated)',
  exam_date: EXAM_DATE, paper_week: PAPER_WEEK,
  candidate_sql: CANDIDATE, rollback_sql: ROLLBACK,
  candidate_sql_sha256: sha256(Buffer.from(CAND_TXT, 'utf8')),
  gateway_fixture: GW_FIXTURE, gateway_fixture_sha256: gwSha,
  chain: 'Chromium(390x844) -> local static(v6/) -> local HTTP bridge -> prod gateway exports.main (unmodified 1.9.3, setSqlDriver) -> PGlite (production function snapshots + candidate SQL)',
  isolation_notes: [
    'zero production connections, zero production writes; any non-local browser request was aborted by Playwright route before sending and is listed in blocked_external_urls',
    'pg_catalog.clock_timestamp() overridden only inside isolated PGlite DB to 2026-12-27 Asia/Shanghai',
    'gateway Date.now temporarily set to 2026-12-27 only during gateway.main invocation so /v1/child/entry uses Sunday weekly gate branch; gateway source untouched',
    'r5_gate_status_core is a minimal stub for non-weekly fields; r5_weekly_gate_status / upload / status / answer key are production snapshots',
    'isolated families fam-wk-iso-A/B/C and devices never used in production'
  ],
  blocked_external_urls: Array.from(new Set(blockedExternal)),
  gw_calls: gwLog.map(x => ({ method: x.method, path: x.path, status: x.status })),
  totals: { checks: CHECKS.length, passed, failed: bad.length },
  checks: CHECKS
};
fs.writeFileSync(OUT, JSON.stringify(evidence, null, 2), 'utf8');
console.log('\nRESULT ' + passed + '/' + CHECKS.length + (bad.length ? ' FAILED' : ' ALL_OK'));
console.log('EVIDENCE ' + OUT);
process.exit(bad.length ? 1 : 0);
