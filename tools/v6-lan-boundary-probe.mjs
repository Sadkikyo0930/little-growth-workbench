#!/usr/bin/env node
/**
 * V6 LAN 服务边界探针（真实 HTTP + 真实 Chromium 手机视口）
 *
 * 证明三件事：
 *   A. 静态服务边界是真的（非字符串 startsWith）：越界/点文件/配置/非白名单扩展全拒。
 *   B. 网关只接隔离测试家庭：未登记 family_id → 403；任何 Token/Authorization → 401；
 *      未登记 /v1/* → 404 JSON；正常隔离家庭 push/pull 可用。
 *   C. 手机普通浏览器视口 390×844 下，页面真实可用且**零外发**（无第三方/生产域名请求）。
 *
 * 用法：node tools/v6-lan-boundary-probe.mjs [--out evidence]
 */
import {createRequire} from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createLanStaticServer, resolveWithin, WEB_EXTS} from './lan-static-server.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const ROOT = path.join(REPO, 'v6');
const argv = process.argv.slice(2);
const OUT = path.resolve(REPO, (() => { const i = argv.indexOf('--out'); return i >= 0 ? argv[i + 1] : 'evidence'; })());
fs.mkdirSync(OUT, {recursive: true});

const require = createRequire('C:/Users/Administrator/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/');
const CHROME = 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';

const checks = [];
function ok(name, pass, detail) {
  checks.push({name, pass: pass === true, detail: detail === undefined ? null : detail});
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
  return pass === true;
}

const ISO = ['m80flow20261210', 'm80iso20261210', 'iso-demo-20261210'];
const isoAllowed = fid => typeof fid === 'string' && /^[A-Za-z0-9_-]{4,60}$/.test(fid) && (ISO.includes(fid) || /^iso[-_]/i.test(fid));

/* 与 owner-entry 同构：静态模块 + /v1 网关前置 */
const cloud = new Map();
const apiLog = [];
const STRICT_CSP = [
  "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "media-src 'self' data: blob:", "font-src 'self' data:",
  "connect-src 'self'", "worker-src 'self' blob:", "manifest-src 'self'",
  "base-uri 'self'", "form-action 'self'",
].join('; ');
const {handler: staticHandler, log: staticLog, stats} = createLanStaticServer({
  mounts: [{prefix: '/', dir: ROOT, exts: WEB_EXTS}],
  headers: {'content-security-policy': STRICT_CSP},
});
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url || '/', 'http://127.0.0.1');
  const json = (code, obj) => {
    res.writeHead(code, {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'});
    res.end(JSON.stringify(obj));
  };
  if (!u.pathname.startsWith('/v1/')) return staticHandler(req, res);
  apiLog.push({path: u.pathname, method: req.method});
  const auth = req.headers.authorization || req.headers['x-family-token'] || req.headers['x-api-key'];
  if (auth) { apiLog[apiLog.length - 1].verdict = 'CREDENTIALS_FORBIDDEN'; return json(401, {error: 'CREDENTIALS_FORBIDDEN'}); }
  if (u.pathname !== '/v1/monthly/sync/push' && u.pathname !== '/v1/monthly/sync/pull') {
    apiLog[apiLog.length - 1].verdict = 'NOT_FOUND'; return json(404, {error: 'NOT_FOUND'});
  }
  if (req.method !== 'POST') { apiLog[apiLog.length - 1].verdict = 'METHOD_NOT_ALLOWED'; return json(405, {error: 'METHOD_NOT_ALLOWED'}); }
  let body = '';
  for await (const c of req) body += c;
  let j = {};
  try { j = JSON.parse(body || '{}'); } catch { j = {}; }
  const fid = String(j.family_id || '');
  if (!isoAllowed(fid)) {
    apiLog[apiLog.length - 1].verdict = 'FAMILY_NOT_ISOLATED';
    return json(403, {error: 'FAMILY_NOT_ISOLATED', allowed: ISO});
  }
  const key = fid + '|' + String(j.month);
  if (u.pathname.endsWith('/push')) {
    const prior = cloud.get(key) || [];
    for (const r of (j.records || [])) {
      const sig = r && (r.savedAt || r.attemptId);
      if (!prior.some(x => (x.savedAt || x.attemptId) === sig)) prior.push(r);
    }
    cloud.set(key, prior);
    apiLog[apiLog.length - 1].verdict = 'PUSH_OK';
    return json(200, {api: 'v6_monthly_sync_push', family_id: fid, month: j.month, received: (j.records || []).length, stored: prior.length});
  }
  apiLog[apiLog.length - 1].verdict = 'PULL_OK';
  return json(200, {api: 'v6_monthly_sync_pull', family_id: fid, month: j.month, records: cloud.get(key) || []});
});
const port = await new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const BASE = 'http://127.0.0.1:' + port;

function req(pathname, {method = 'GET', headers = {}, body = null} = {}) {
  return new Promise(resolve => {
    // options 形式：避免 URL 规范化先把 `..` 段吃掉，测的才是服务端真实边界。
    const r = http.request({host: '127.0.0.1', port, path: pathname, method, headers}, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8')}));
    });
    r.on('error', e => resolve({status: 0, headers: {}, body: String(e.message)}));
    if (body) r.write(body);
    r.end();
  });
}

/* ---------- A. 单元：真实边界 vs startsWith ---------- */
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'v6-lan-boundary-'));
fs.mkdirSync(path.join(sandbox, 'v6'), {recursive: true});
fs.mkdirSync(path.join(sandbox, 'v6_backup'), {recursive: true});
fs.writeFileSync(path.join(sandbox, 'v6', 'ok.html'), 'ok');
fs.writeFileSync(path.join(sandbox, 'v6_backup', 'prod-export.json'), '{"secret":1}');
const root = path.join(sandbox, 'v6');
ok('A1 合法文件在根内可解析', resolveWithin(root, 'ok.html') === path.join(root, 'ok.html'));
ok('A2 上跳段被拒（../v6_backup/prod-export.json）', resolveWithin(root, '../v6_backup/prod-export.json') === null);
ok('A3 兄弟前缀目录不会被误放行',
  resolveWithin(root, '../v6_backup/prod-export.json') === null &&
  path.resolve(path.join(root, '..', 'v6_backup', 'prod-export.json')).startsWith(root) === true,
  {note: '旧 startsWith 判定=通过（真缺陷），新判定=拒绝'});
ok('A4 点文件被拒（.git/config）', resolveWithin(root, '.git/config') === null);
ok('A5 配置文件名被拒（package.json）', resolveWithin(root, 'package.json') === null);
ok('A6 目录本身不返回', resolveWithin(root, '') === null);

/* ---------- B. 静态服务 ---------- */
for (const [p, type] of [['/index.html', 'text/html'], ['/monthly-assessment-hub.html', 'text/html'],
  ['/monthly-assessment.html', 'text/html'], ['/monthly-assessment-core.js', 'text/javascript'],
  ['/monthly-80-gate.mjs', 'text/javascript'], ['/sw.js', 'text/javascript'], ['/manifest.webmanifest', 'application/manifest+json']]) {
  const r = await req(p);
  const ct = String(r.headers['content-type'] || '');
  ok('B 允许 ' + p, r.status === 200 && ct.startsWith(type) && r.body.length > 0,
    {status: r.status, type: ct.split(';')[0], bytes: r.body.length});
}
const root1 = await req('/');
ok('B 根路径返回 index.html', root1.status === 200 && root1.body.includes('<html'), {status: root1.status});

for (const [p, want, why] of [
  ['/../v6_backup/prod-export.json', 403, 'PATH_OUTSIDE_ROOT'],
  ['/%2e%2e%2fv6_backup%2fprod-export.json', 403, 'PATH_OUTSIDE_ROOT'],
  ['/../package.json', 403, 'PATH_OUTSIDE_ROOT'],
  ['/.git/config', 403, 'PATH_OUTSIDE_ROOT'],
  ['/package.json', 403, 'PATH_OUTSIDE_ROOT'],
  ['/../tools/v6-monthly-owner-entry.mjs', 403, 'PATH_OUTSIDE_ROOT'],
  ['/PWA-%E4%BD%BF%E7%94%A8%E8%AF%B4%E6%98%8E.md', 403, 'EXT_NOT_ALLOWED'],  // 真实存在但扩展名不在白名单
  ['/family-member-insert-policy.sql', 403, 'EXT_NOT_ALLOWED'],  // 真实存在的 SQL 不被服务
  ['/notes.md', 404, 'NOT_FOUND'],
  ['/db', 404, 'NOT_FOUND'],
]) {
  const r = await req(p);
  ok('B 拒绝 ' + p, r.status === want && r.body.includes(why), {status: r.status, body: r.body.slice(0, 40)});
}
const cspRes = await req('/index.html');
ok('B 严格离线 CSP 已下发（connect-src self）',
  String(cspRes.headers['content-security-policy'] || '').includes("connect-src 'self'"),
  {csp: String(cspRes.headers['content-security-policy'] || '').slice(0, 120)});
const post = await req('/index.html', {method: 'POST'});
ok('B 拒绝 POST 静态（405）', post.status === 405, {status: post.status});

/* ---------- C. 网关隔离家庭 ---------- */
const push = (fid, extraHeaders = {}) => req('/v1/monthly/sync/push', {
  method: 'POST', headers: Object.assign({'content-type': 'application/json'}, extraHeaders),
  body: JSON.stringify({family_id: fid, month: '2026-11', records: [{attemptId: 'a1', savedAt: '2026-11-30T10:00:00Z', familyId: fid, month: '2026-11', subject: '语文'}]}),
});
const good = await push('m80flow20261210');
ok('C1 隔离家庭 push 成功', good.status === 200 && JSON.parse(good.body).stored === 1, {status: good.status, body: good.body.slice(0, 80)});
const dup = await push('m80flow20261210');
ok('C2 同 attemptId 幂等不重复入库', dup.status === 200 && JSON.parse(dup.body).stored === 1, {status: dup.status});
const prefixed = await push('iso-trial-1');
ok('C3 iso- 前缀家庭可用', prefixed.status === 200, {status: prefixed.status});
const realish = await push('family2025real');
ok('C4 未登记家庭被拒（403 FAMILY_NOT_ISOLATED）', realish.status === 403 && realish.body.includes('FAMILY_NOT_ISOLATED'), {status: realish.status});
const withTok = await push('m80flow20261210', {authorization: 'Bearer gho_fake'});
ok('C5 带 Token 一律 401（禁真实凭据）', withTok.status === 401 && withTok.body.includes('CREDENTIALS_FORBIDDEN'), {status: withTok.status});
const withFamTok = await push('m80flow20261210', {'x-family-token': 'abc'});
ok('C6 带家庭 Token 一律 401', withFamTok.status === 401, {status: withFamTok.status});
const unknownApi = await req('/v1/other/api', {method: 'POST', headers: {'content-type': 'application/json'}, body: '{}'});
ok('C7 未登记 /v1 路径 404 JSON（不落静态）', unknownApi.status === 404 && unknownApi.body.includes('NOT_FOUND'), {status: unknownApi.status});
const pull = await req('/v1/monthly/sync/pull', {method: 'POST', headers: {'content-type': 'application/json'},
  body: JSON.stringify({family_id: 'm80flow20261210', month: '2026-11'})});
ok('C8 隔离家庭 pull 返回已入库记录', pull.status === 200 && JSON.parse(pull.body).records.length === 1, {status: pull.status});

/* ---------- D. 真实 Chromium 手机视口 + 零外发 ---------- */
let browserDetail = null;
let shots = [];
try {
  const {chromium} = require('playwright');
  const browser = await chromium.launch({executablePath: CHROME,
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--hide-scrollbars']});
  const ctx = await browser.newContext({viewport: {width: 390, height: 844}, deviceScaleFactor: 1, isMobile: true, hasTouch: true});
  const external = [];
  await ctx.route('**/*', route => {
    const u = route.request().url();
    if (u.startsWith(BASE) || /^(data|blob|about):/.test(u)) return route.continue();
    external.push(u);
    return route.abort();
  });
  const page = await ctx.newPage();
  const errors = [];
  const bad = [];
  page.on('pageerror', e => errors.push(String((e && e.message) || e)));
  page.on('response', r => { if (r.url().startsWith(BASE) && r.status() >= 400) bad.push({url: r.url(), status: r.status()}); });

  await page.goto(BASE + '/index.html', {waitUntil: 'load', timeout: 60000});
  await page.waitForTimeout(2500);
  const hubLink = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('a,button,[data-v6-nav]'));
    return els.filter(e => /月测|测评中心|四科/.test(e.textContent || '')).length;
  });
  shots.push(path.join(OUT, 'V6v3-lan-boundary-index.png'));
  await page.screenshot({path: shots[0]});

  await page.goto(BASE + '/monthly-assessment-hub.html', {waitUntil: 'load', timeout: 60000});
  await page.waitForTimeout(2000);
  const hubText = await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 300));
  const hubSubjectRows = await page.evaluate(() => document.querySelectorAll('[data-subject],[data-v6-subject],li').length);
  shots.push(path.join(OUT, 'V6v3-lan-boundary-hub.png'));
  await page.screenshot({path: shots[1]});

  browserDetail = {externalAttempts: external, errors: errors.slice(0, 5), badResponses: bad.slice(0, 5),
    homeEntryMatches: hubLink, hubText: hubText.slice(0, 160), hubRows: hubSubjectRows};
  ok('D1 首页真实可用且零外发（CSP 下无 CDN/生产请求）',
    errors.length === 0 && external.length === 0 && bad.length === 0 && hubLink > 0, browserDetail);
  ok('D2 月测中心真实渲染', hubText.includes('月') || hubText.includes('测评'), {text: hubText.slice(0, 120)});
  await browser.close();
} catch (e) {
  ok('D1 首页真实可用且零外发', false, {error: String((e && e.message) || e)});
}

server.close();
const passed = checks.filter(c => c.pass).length;
const summary = {
  probe: 'v6-lan-boundary', generatedAt: new Date().toISOString(), base: BASE,
  boundary: 'explicit mount + path.relative + dotfile/deny-name + ext whitelist',
  gateway: {isoFamilies: ISO, denyByDefault: true, credentialsForbidden: true, unknownApi: '404 JSON'},
  staticStats: {served: stats.served, denied: stats.denied, requests: stats.requests},
  apiLog, total: checks.length, passed, failed: checks.length - passed, checks,
  screenshots: shots,
};
const jsonPath = path.join(OUT, 'V6-LAN-BOUNDARY.json');
fs.writeFileSync(jsonPath, JSON.stringify(summary, null, 2));
console.log('\n' + passed + '/' + checks.length + ' PASS');
console.log('证据：' + jsonPath);
fs.rmSync(sandbox, {recursive: true, force: true});
process.exit(passed === checks.length ? 0 : 1);
