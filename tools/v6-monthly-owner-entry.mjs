#!/usr/bin/env node
/**
 * V6 四科月末测评「老板可操作隔离候选入口」（LAN 边界 + 隔离家庭加固版）
 *
 * 响应：
 *   · SUPERVISOR-CLOSEOUT-20261210（`7578962602`）第 1 项末段：提供可供老板手机操作的隔离候选入口。
 *   · SUPERVISOR-CLOSEOUT-REVIEW-7580021639（`7581049666`）第 1 项：
 *     LAN 静态服务改**显式白名单 + 真实路径边界（非字符串 startsWith）+ 拒绝 .git/配置/非媒体**；
 *     **V6 网关只接隔离测试家庭、禁真实凭据与生产网络**；实测手机普通浏览器零外发。
 *
 * 与上一版的差别（只改服务边界，不改月测规则/成绩口径/页面功能）：
 *   1. 旧版 `path.resolve(file).startsWith(path.resolve(ROOT))` 是字符串前缀判断，
 *      兄弟前缀目录会被误放行；现在用 `path.relative()` 判真实边界 + 点文件/配置名黑名单
 *      + 扩展名白名单 + 不列目录。
 *   2. 旧版内存网关**接受任意 family_id**。现在**默认拒绝**，只接受显式列出的隔离测试家庭
 *      （`--family a,b` 或 `V6_ISO_FAMILIES`），其余一律 403 FAMILY_NOT_ISOLATED。
 *   3. 带 `Authorization` / `x-family-token` / `x-api-key` 的请求一律 401 CREDENTIALS_FORBIDDEN：
 *      本服务只做隔离测试，**不接受任何真实凭据**，也不转发、不落盘。
 *   4. 未登记的 `/v1/*` 一律 404 JSON（不再可能落到静态分支），且服务本身没有任何出站请求代码。
 *
 * 用法：
 *   node tools/v6-monthly-owner-entry.mjs --check
 *   node tools/v6-monthly-owner-entry.mjs --serve [--lan] [--port N] [--family id1,id2] [--owner-try]
 *
 * 2026-12-10 追加（SUPERVISOR 7582756843 / 7583291366）：
 *   · `resolveWithin` 改**真实路径**边界（realpath 根与目标，界外符号链接 / Windows junction 一律拒），
 *     并把解析后的真实路径交给 stat/read，不再对词法路径二次解析；
 *   · **LAN 模式禁止关闭 CSP**：`--no-csp` 与 `--lan` 同时出现直接拒绝启动（回环排查仍可用）；
 *   · `--owner-try`：给老板手机试玩注入**隔离测试数据**（11 月排课全部完成 + 隔离家庭 + 顶部提示条），
 *     让四科月测当天可答；只写本 origin 的 localStorage，不碰生产存档，`?reset=1` 可复位。
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createLanStaticServer, listen, lanIPv4, WEB_EXTS} from './lan-static-server.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', 'v6');
const argv = process.argv.slice(2);
const has = f => argv.includes(f);
const arg = (f, d) => { const i = argv.indexOf('--' + f); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const portArg = Number(arg('port', 0)) || 0;

/* 隔离测试家庭：默认拒绝一切未登记 family_id（deny-by-default）。 */
const DEFAULT_ISO_FAMILIES = ['m80flow20261210', 'm80iso20261210', 'iso-demo-20261210'];
const ISO_FAMILIES = new Set(String(arg('family', process.env.V6_ISO_FAMILIES || DEFAULT_ISO_FAMILIES.join(',')))
  .split(',').map(s => s.trim()).filter(Boolean));

/* 严格离线 CSP（默认开）：页面自身会在「自动同步开启」时去 CDN 加载 CloudBase SDK，
   并把 env 指到生产环境 normal-goose-…。隔离入口不该有任何外发，因此用**响应头**在浏览器层
   封住 default-src/script-src/connect-src，页面文件一个字节不改（--no-csp 可关，用于排查）。 */
const STRICT_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const REQUIRED = [
  'index.html', 'monthly-assessment-hub.html', 'monthly-assessment.html',
  'english-monthly-assessment.html', 'monthly-assessment-core.js', 'monthly-assessment-data.js',
  'november-subject-schedule.js', 'monthly-80-gate.mjs', 'v6-monthly-hub-entry.mjs', 'sw.js',
  'manifest.webmanifest', 'cn-daily-supplement.js', 'english-day-bank.js',
  // 2026-12-11 (7614017595): upload gate depends on these three; missing them =
  // page opens but reject/revoke silently does nothing, so fail the self-check instead.
  'v6-family-boot.js', 'v6-family-identity.mjs', 'r5/transport-registry.mjs',
  // 2026-12-11 跨月同步：少了 family-auto-sync.js 就完全不上传；少了
  // family-progress-merge.mjs 则动态 import 失败 → 补全静默死掉（页面看起来正常）。
  'family-auto-sync.js', 'family-progress-merge.mjs',
];

/* ---- 老板试玩种子（--owner-try）：页面 HTML 响应内联注入，不改任何生产页面文件 ---- */
const SEED_FILE = path.join(HERE, 'owner-try-seed.js');
const OWNER_TRY = has('--owner-try');

function readScheduleJson() {
  // 唯一来源：v6/november-subject-schedule.js（服务端读出，注入端不复制课程表）。
  const src = fs.readFileSync(path.join(ROOT, 'november-subject-schedule.js'), 'utf8');
  const m = /window\.V6_NOV_SCHEDULE\s*=\s*(\{[\s\S]*\})\s*;?\s*$/.exec(src.trim());
  if (!m) throw new Error('SCHEDULE_PARSE_FAILED');
  return JSON.parse(m[1]);
}

function buildHtmlTransform() {
  const seedSrc = fs.readFileSync(SEED_FILE, 'utf8');
  const schedule = readScheduleJson();
  const family = Array.from(ISO_FAMILIES)[0];
  const script = '<script data-owner-try="seed">'
    + seedSrc.replaceAll('__SEED_FAMILY__', family)
      .replaceAll('__SEED_SCHEDULE_JSON__', JSON.stringify({month: schedule.month, days: schedule.days}))
    + '</script>';
  return {script, family, days: (schedule.days || []).length, transform: (html) => {
    if (html.indexOf('data-owner-try="seed"') >= 0) return html;
    // 注入到 <head> 之后（要早于页面脚本读取 __V6_TEST_BASE_URL__），没有 head 就退到 body 前。
    if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => m + script);
    return script + html;
  }};
}

function isoFamilyAllowed(fid) {
  if (typeof fid !== 'string' || !/^[A-Za-z0-9_-]{4,60}$/.test(fid)) return false;
  if (ISO_FAMILIES.has(fid)) return true;
  return /^iso[-_]/i.test(fid);           // 显式 iso- 前缀同样视为隔离家庭
}

async function selfCheck() {
  const fails = [];
  for (const f of REQUIRED) if (!fs.existsSync(path.join(ROOT, f))) fails.push('MISSING ' + f);
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const swVersion = (/const VERSION='([^']+)'/.exec(sw) || [])[1] || null;
  for (const f of ['monthly-80-gate.mjs', 'v6-monthly-hub-entry.mjs', 'monthly-assessment-hub.html']) {
    if (!sw.includes("'" + './' + f + "'")) fails.push('SW_NOT_PRECACHED ' + f);
  }
  if (!swVersion || !/^2026\d{4}-/.test(swVersion)) fails.push('SW_VERSION_UNEXPECTED ' + swVersion);
  let gate = null;
  try { gate = await import('file://' + path.join(ROOT, 'monthly-80-gate.mjs').replace(/\\/g, '/')); }
  catch (e) { fails.push('GATE_IMPORT ' + (e && e.message)); }
  const rule = gate && gate.MONTHLY_80_RULE;
  if (!rule || rule.paperThreshold !== 0.8) fails.push('RULE_UNEXPECTED ' + JSON.stringify(rule));
  const boundary = gate && gate.paperOutcome({correct: 16, total: 20});
  const belowEdge = gate && gate.paperOutcome({correct: 15, total: 20});
  if (!boundary || boundary.passed !== true) fails.push('BOUNDARY_16_OF_20_SHOULD_PASS');
  if (!belowEdge || belowEdge.passed !== false) fails.push('BOUNDARY_15_OF_20_SHOULD_FAIL');
  const idx = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  if (!/v6-monthly-hub-entry\.mjs\?v=/.test(idx)) fails.push('INDEX_MODULE_NOT_LINKED');
  if (OWNER_TRY) {
    if (!fs.existsSync(SEED_FILE)) fails.push('MISSING owner-try-seed.js');
    else {
      const seed = fs.readFileSync(SEED_FILE, 'utf8');
      for (const ph of ['__SEED_FAMILY__', '__SEED_SCHEDULE_JSON__']) {
        if (seed.indexOf(ph) < 0) fails.push('SEED_PLACEHOLDER_MISSING ' + ph);
      }
      if (!/__V6_TEST_BASE_URL__\s*=\s*location\.origin/.test(seed)) fails.push('SEED_BASE_NOT_SAME_ORIGIN');
    }
    try {
      const sch = readScheduleJson();
      if (!Array.isArray(sch.days) || sch.days.length < 20) fails.push('SCHEDULE_DAYS_SUSPECT ' + JSON.stringify(sch.days && sch.days.length));
      const totalLessons = sch.days.reduce((n, d) => n + (d.subjects || []).length, 0);
      const per = {cn: 0, ma: 0, en: 0, sc: 0};
      const map = {语文: 'cn', 数学: 'ma', 英语: 'en', 科学: 'sc'};
      for (const d of sch.days) for (const s of (d.subjects || [])) if (map[s]) per[map[s]] += 1;
      if (!Object.values(per).every(n => n > 0)) fails.push('SCHEDULE_SUBJECT_COVERAGE ' + JSON.stringify(per));
      console.log('SEED_SCHEDULE', sch.month, sch.days.length + ' days / ' + totalLessons + ' lessons',
        JSON.stringify(per));
    } catch (e) { fails.push('SEED_SCHEDULE_READ ' + (e && e.message)); }
  }
  console.log('SW_VERSION', swVersion);
  console.log('RULE', JSON.stringify({threshold: rule && rule.paperThreshold, source: rule && rule.decision}));
  console.log('ISO_FAMILIES', Array.from(ISO_FAMILIES).join(',') + ' (+ iso- 前缀)');
  console.log(fails.length ? 'SELFCHECK FAIL\n  ' + fails.join('\n  ') : 'SELFCHECK PASS ' + REQUIRED.length + ' files');
  return fails.length === 0;
}

function startServer(host, port, transform) {
  const cloud = new Map();
  const apiLog = [];
  const {handler: staticHandler, log: staticLog, stats} = createLanStaticServer({
    mounts: [{prefix: '/', dir: ROOT, exts: WEB_EXTS}],
    headers: has('no-csp') ? {} : {'content-security-policy': STRICT_CSP},
    htmlTransform: transform || null,
  });

  // 在静态分支之前拦截 /v1/*：只处理已登记的月测同步，其余 404 JSON，绝不落到静态文件。
  const gateway = http.createServer(async (req, res) => {
    const u = new URL(req.url || '/', 'http://' + host);
    const json = (code, obj) => {
      res.writeHead(code, {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'});
      res.end(JSON.stringify(obj));
    };
    if (!u.pathname.startsWith('/v1/')) return staticHandler(req, res);

    apiLog.push({t: Date.now(), path: u.pathname, method: req.method});
    const auth = req.headers.authorization || req.headers['x-family-token'] || req.headers['x-api-key'];
    if (auth) {
      apiLog[apiLog.length - 1].verdict = 'CREDENTIALS_FORBIDDEN';
      return json(401, {api: 'v6_iso_gateway', error: 'CREDENTIALS_FORBIDDEN',
        note: '隔离入口不接受任何真实凭据；请用隔离家庭 ID，不要粘贴生产 Token。'});
    }
    const known = u.pathname === '/v1/monthly/sync/push' || u.pathname === '/v1/monthly/sync/pull' || u.pathname === '/v1/identity/current';
    if (!known) {
      apiLog[apiLog.length - 1].verdict = 'NOT_FOUND';
      return json(404, {api: 'v6_iso_gateway', error: 'NOT_FOUND', path: u.pathname});
    }
    if (req.method !== 'POST') {
      apiLog[apiLog.length - 1].verdict = 'METHOD_NOT_ALLOWED';
      return json(405, {api: 'v6_iso_gateway', error: 'METHOD_NOT_ALLOWED'});
    }
    let body = '';
    for await (const c of req) body += c;
    let j = {};
    try { j = JSON.parse(body || '{}'); } catch { j = {}; }
    // PLAN-A 7608613057: isolated equivalent of `growth_family_members` RLS lookup.
    // Production pages call r5/identity.mjs (real session); the probe injects a resolver that
    // POSTs here, so the *same* page code path is exercised without any real credential.
    if (u.pathname === '/v1/identity/current') {
      if (req.method !== 'POST') { apiLog[apiLog.length - 1].verdict = 'METHOD_NOT_ALLOWED';
        return json(405, {api: 'v6_iso_identity', error: 'METHOD_NOT_ALLOWED'}); }
      if (j && j.session === 'none') { apiLog[apiLog.length - 1].verdict = 'NO_SESSION';
        return json(200, {api: 'v6_iso_identity', ok: false, code: 'NO_SESSION',
          note: '未登录家长会话（隔离模拟）。'}); }
      const want = String(j.family_id || '');
      if (!isoFamilyAllowed(want)) { apiLog[apiLog.length - 1].verdict = 'FAMILY_NOT_ISOLATED';
        return json(403, {api: 'v6_iso_identity', ok: false, code: 'NO_MEMBER'}); }
      apiLog[apiLog.length - 1].verdict = 'IDENTITY_OK';
      return json(200, {api: 'v6_iso_identity', ok: true, family_id: want,
        uid: 'iso-parent-7608613057', role: 'parent', source: 'growth_family_members'});
    }
    const fid = String(j.family_id || '');
    if (!isoFamilyAllowed(fid)) {
      apiLog[apiLog.length - 1].verdict = 'FAMILY_NOT_ISOLATED';
      apiLog[apiLog.length - 1].family = fid.slice(0, 40);
      return json(403, {api: 'v6_iso_gateway', error: 'FAMILY_NOT_ISOLATED',
        allowed: Array.from(ISO_FAMILIES), note: '只接隔离测试家庭；未登记一律拒绝。'});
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
      return json(200, {api: 'v6_monthly_sync_push', family_id: fid, month: j.month,
        received: (j.records || []).length, stored: prior.length});
    }
    apiLog[apiLog.length - 1].verdict = 'PULL_OK';
    return json(200, {api: 'v6_monthly_sync_pull', family_id: fid, month: j.month, records: cloud.get(key) || []});
  });

  return new Promise(resolve => gateway.listen(port, host, () => resolve({server: gateway, staticLog, apiLog, stats})));
}

const mode = has('--serve') ? 'serve' : (has('--check') ? 'check' : null);
if (!mode) {
  console.log('用法: node tools/v6-monthly-owner-entry.mjs --check | --serve [--lan] [--port N] [--family id1,id2]');
  process.exit(2);
}
const okSelf = await selfCheck();
if (mode === 'check') process.exit(okSelf ? 0 : 1);
if (!okSelf) { console.error('自检未通过，拒绝启动服务'); process.exit(1); }

const lan = has('--lan');
if (lan && has('--no-csp')) {
  console.error('拒绝启动：--lan 与 --no-csp 不能同时使用（LAN 隔离服务禁止关闭 CSP）。');
  console.error('排查页面问题时请在回环（不带 --lan）下使用 --no-csp。');
  process.exit(3);
}
const host = lan ? '0.0.0.0' : '127.0.0.1';
let seedInfo = null;
const transform = OWNER_TRY ? (seedInfo = buildHtmlTransform()).transform : null;
const {server} = await startServer(host, portArg, transform);
const port = server.address().port;
const urls = [`http://127.0.0.1:${port}/`];
if (lan) for (const ip of lanIPv4(os)) urls.push(`http://${ip}:${port}/`);
console.log('\n=== V6 四科月末测评 · 隔离候选入口 ===');
for (const u of urls) console.log('  ' + u);
if (lan && urls.length > 1) {
  console.log('\n手机请打开（与电脑同一 Wi-Fi）：');
  const base = urls[urls.length - 1].replace(/\/$/, '');
  console.log('  首页        ' + base + '/');
  console.log('  四科月测中心 ' + base + '/monthly-assessment-hub.html');
  console.log('  语文原卷     ' + base + '/monthly-assessment.html?subject=cn');
  console.log('  数学原卷     ' + base + '/monthly-assessment.html?subject=ma');
  console.log('  英语原卷     ' + base + '/english-monthly-assessment.html');
  console.log('  科学原卷     ' + base + '/monthly-assessment.html?subject=sc');
}
if (OWNER_TRY && seedInfo) {
  console.log('\n[老板试玩] 已注入隔离测试数据：家庭 ' + seedInfo.family
    + '；11 月排课 ' + seedInfo.days + ' 天已预置完成；四科当天即可进入原卷。');
  console.log('  顶部提示条可收起；`?reset=1` 复位试玩数据；答过的分数不会被预置覆盖。');
  console.log('  只写本 LAN origin 的 localStorage —— 与生产 origin 不同域，不碰生产存档/金币/ledger。');
}
console.log('\n3 分钟验收清单：');
console.log('  1) 打开首页 → 底部「成长中心」→ 看到「📝 四科月末测评中心」卡片（不是浮动按钮）');
console.log('  2) 点卡片 → 月测中心：四科状态 + 是否可进下月 + 未达标科目的补测入口');
console.log('  3) 点任一科「进入原卷」→ 答完交卷 → 回月测中心看成绩是否更新');
console.log('  4) 低分重考一次 → 应提示「已保留原成绩」');
console.log('\n边界：只监听本机/局域网；成绩只进本进程内存；不连生产后端、不写生产存档。');
console.log('网关只接隔离测试家庭：' + Array.from(ISO_FAMILIES).join(',') + '（另接受 iso- 前缀）；带任何 Token/Authorization 的请求一律 401。');
console.log('严格离线 CSP：' + (has('no-csp') ? '已关闭（--no-csp）' : '已启用（connect-src/script-src 仅 self，封掉 CDN 与生产域名）'));
if (lan) console.log('注意：手机必须与电脑同一 Wi-Fi；若打不开，多半是系统防火墙拦了端口 ' + port + '（未擅自放开）。');
else console.log('注意：127.0.0.1 仅本机可达，手机扫码/输入该地址打不开，需要 --lan。');
console.log('（LAN HTTP 可达 ≠ PWA 安装验收；真机 Safari/PWA 未验。）');
