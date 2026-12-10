#!/usr/bin/env node
/**
 * V6 四科月末测评「老板可操作隔离候选入口」
 * 响应 SUPERVISOR-CLOSEOUT-20261210（7578962602）第 1 项末段：
 *   「提供可供老板手机操作的隔离候选入口（仅既有已授权隔离渠道；无渠道就交付可运行精简包并报告）」
 *
 * 只在本机/局域网起静态服务 + 内存隔离网关（与证据脚本同一契约），不连任何生产后端、不写生产数据。
 * 用法：
 *   node tools/v6-monthly-owner-entry.mjs --check           # 自检（文件/模块/网关契约），不启动服务
 *   node tools/v6-monthly-owner-entry.mjs --serve           # 只本机可访问 http://127.0.0.1:<port>/
 *   node tools/v6-monthly-owner-entry.mjs --serve --lan     # 额外打印局域网 URL（同一 Wi-Fi 的手机可访问）
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', 'v6');
const argv = process.argv.slice(2);
const has = f => argv.includes(f);
const portArg = (() => {
  const i = argv.indexOf('--port');
  return i >= 0 && argv[i + 1] ? Number(argv[i + 1]) : 0;
})();

const REQUIRED = [
  'index.html', 'monthly-assessment-hub.html', 'monthly-assessment.html',
  'english-monthly-assessment.html', 'monthly-assessment-core.js', 'monthly-assessment-data.js',
  'november-subject-schedule.js', 'monthly-80-gate.mjs', 'v6-monthly-hub-entry.mjs', 'sw.js',
  'manifest.webmanifest',
];

const MIME = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.webp': 'image/webp'};

function lanIPs() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni && ni.family === 'IPv4' && !ni.internal) out.push(ni.address);
    }
  }
  return out;
}

async function selfCheck() {
  const fails = [];
  for (const f of REQUIRED) {
    if (!fs.existsSync(path.join(ROOT, f))) fails.push('MISSING ' + f);
  }
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const swVersion = (/const VERSION='([^']+)'/.exec(sw) || [])[1] || null;
  for (const f of ['monthly-80-gate.mjs', 'v6-monthly-hub-entry.mjs', 'monthly-assessment-hub.html']) {
    if (!sw.includes("'" + './' + f + "'")) fails.push('SW_NOT_PRECACHED ' + f);
  }
  if (!swVersion || !/^2026\d{4}-/.test(swVersion)) fails.push('SW_VERSION_UNEXPECTED ' + swVersion);
  let gate = null;
  try {
    gate = await import('file://' + path.join(ROOT, 'monthly-80-gate.mjs').replace(/\\/g, '/'));
  } catch (e) {
    fails.push('GATE_IMPORT ' + (e && e.message));
  }
  const rule = gate && gate.MONTHLY_80_RULE;
  if (!rule || rule.paperThreshold !== 0.8) fails.push('RULE_UNEXPECTED ' + JSON.stringify(rule));
  const boundary = gate && gate.paperOutcome({correct: 16, total: 20});
  const belowEdge = gate && gate.paperOutcome({correct: 15, total: 20});
  if (!boundary || boundary.passed !== true) fails.push('BOUNDARY_16_OF_20_SHOULD_PASS');
  if (!belowEdge || belowEdge.passed !== false) fails.push('BOUNDARY_15_OF_20_SHOULD_FAIL');
  const idx = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  if (!/v6-monthly-hub-entry\.mjs\?v=/.test(idx)) fails.push('INDEX_MODULE_NOT_LINKED');
  console.log('SW_VERSION', swVersion);
  console.log('RULE', JSON.stringify({threshold: rule && rule.paperThreshold, source: rule && rule.decision}));
  console.log(fails.length ? 'SELFCHECK FAIL\n  ' + fails.join('\n  ') : 'SELFCHECK PASS ' + REQUIRED.length + ' files');
  return fails.length === 0;
}

function startServer(host, port) {
  const cloud = new Map();
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://' + host);
    const readBody = async () => { let b = ''; for await (const c of req) b += c; return b; };
    if (u.pathname === '/v1/monthly/sync/push' && req.method === 'POST') {
      let j = {};
      try { j = JSON.parse(await readBody() || '{}'); } catch (e) { j = {}; }
      const key = String(j.family_id) + '|' + String(j.month);
      const prior = cloud.get(key) || [];
      for (const r of (j.records || [])) {
        const sig = r && (r.savedAt || r.attemptId);
        if (!prior.some(x => (x.savedAt || x.attemptId) === sig)) prior.push(r);
      }
      cloud.set(key, prior);
      res.writeHead(200, {'content-type': 'application/json'});
      res.end(JSON.stringify({api: 'v6_monthly_sync_push', family_id: j.family_id, month: j.month,
        received: (j.records || []).length, stored: prior.length}));
      return;
    }
    if (u.pathname === '/v1/monthly/sync/pull' && req.method === 'POST') {
      let j = {};
      try { j = JSON.parse(await readBody() || '{}'); } catch (e) { j = {}; }
      const key = String(j.family_id) + '|' + String(j.month);
      res.writeHead(200, {'content-type': 'application/json'});
      res.end(JSON.stringify({api: 'v6_monthly_sync_pull', family_id: j.family_id, month: j.month,
        records: cloud.get(key) || []}));
      return;
    }
    let p = decodeURIComponent(u.pathname);
    if (p === '/' || p === '') p = '/index.html';
    const file = path.join(ROOT, p.replace(/^\/+/, ''));
    if (!path.resolve(file).startsWith(path.resolve(ROOT))) { res.writeHead(403).end('forbidden'); return; }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404, {'content-type': 'text/plain; charset=utf-8'}).end('not found'); return; }
      res.writeHead(200, {'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'cache-control': 'no-store'});
      res.end(buf);
    });
  });
  return new Promise(resolve => server.listen(port, host, () => resolve(server)));
}

const mode = has('--serve') ? 'serve' : (has('--check') ? 'check' : null);
if (!mode) {
  console.log('用法: node tools/v6-monthly-owner-entry.mjs --check | --serve [--lan] [--port N]');
  process.exit(2);
}
const okSelf = await selfCheck();
if (mode === 'check') process.exit(okSelf ? 0 : 1);
if (!okSelf) { console.error('自检未通过，拒绝启动服务'); process.exit(1); }

const lan = has('--lan');
const host = lan ? '0.0.0.0' : '127.0.0.1';
const server = await startServer(host, portArg);
const port = server.address().port;
const urls = [`http://127.0.0.1:${port}/`];
if (lan) for (const ip of lanIPs()) urls.push(`http://${ip}:${port}/`);
console.log('\n=== V6 四科月末测评 · 隔离候选入口 ===');
for (const u of urls) console.log('  ' + u);
console.log('\n3 分钟验收清单：');
console.log('  1) 打开首页 → 底部「成长中心」→ 看到「📝 四科月末测评中心」卡片（不是浮动按钮）');
console.log('  2) 点卡片 → 月测中心：四科状态 + 是否可进下月 + 未达标科目的补测入口');
console.log('  3) 点任一科「进入原卷」→ 答完交卷 → 回月测中心看成绩是否更新');
console.log('  4) 低分重考一次 → 应提示「已保留原成绩」');
console.log('\n边界：本服务只监听本机/局域网，数据只进本进程内存；不连生产后端、不写生产存档。');
if (lan) console.log('注意：手机必须与电脑同一 Wi-Fi；若打不开，多半是系统防火墙拦了端口 ' + port + '（未擅自放开）。');
else console.log('注意：127.0.0.1 仅本机可达，手机扫码/输入该地址打不开，需要 --lan。');
