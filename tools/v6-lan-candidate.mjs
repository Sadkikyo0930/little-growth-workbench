#!/usr/bin/env node
/**
 * tools/v6-lan-candidate.mjs —— 手机可访问的**隔离候选**静态服务（不部署正式站）
 *
 * 响应 SUPERVISOR-0916 `7663481937` 第 1 项：「提供手机可访问的隔离候选（不部署正式站）」。
 *
 * 边界（逐条可核）：
 *   · 只服务候选工作树的 `v6/` 目录，扩展名走 tools/lan-static-server.mjs 的白名单；
 *     仓库根、`.git`、`package.json`、`tools/`、`tests/`、`db/` 都不在挂载范围内；
 *   · 只接受 GET/HEAD；不列目录、不发符号链接目标；
 *   · **不挂隔离 RPC 网关**：`db/isolated/browser-rpc-gateway.mjs` 本身只监听回环并校验 Host，
 *     按设计不给局域网用。因此本服务上手机跑的是**生产默认路径**（本机判分），
 *     服务端判分链路仍在回环 E2E 里验（见 evidence/browser-makeup-rpc、evidence/browser-realflow）；
 *   · 本服务自身不发外网请求、只发同源相对路径。**但页面会**：`v6/r5-bridge.js` 与
 *     `v6/r5/identity.mjs` 在页面载入时按序尝试 static.cloudbase.net（latest → 3.0.1）与
 *     imgcache.qq.com 的 CloudBase SDK，这是产品既有的生产依赖，不是本工具引入的。
 *     手机在纯局域网下这 3 个请求会失败；`db/isolated/run-browser-mobile-acceptance.mjs`
 *     用 route 主动阻断这三个域名后实测补测页仍完整渲染并完成服务端判分（P5b/P5c），
 *     即「没外网也能做完」有证据。此前本条写「不发任何外网请求」是不准确的，已按实测更正。
 *
 * 用法：
 *   node tools/v6-lan-candidate.mjs                 # 默认 0.0.0.0:8088
 *   node tools/v6-lan-candidate.mjs --port 8090
 *   node tools/v6-lan-candidate.mjs --host 0.0.0.0  # 手机要访问就必须监听局域网接口
 *   打印出的 http://<LAN-IP>:<port>/ 即为手机可访问地址（同一 Wi-Fi）。
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createLanStaticServer, listen, lanIPv4, WEB_EXTS } from './lan-static-server.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const V6 = path.join(ROOT, 'v6');

const argOf = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
};
const PORT = Number(argOf('--port', '8088'));
const HOST = argOf('--host', '0.0.0.0');

const git = (...a) => { try { return execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim(); } catch { return null; } };
const SHA = git('rev-parse', 'HEAD');
const BRANCH = git('rev-parse', '--abbrev-ref', 'HEAD');
const SUBJECT = git('log', '-1', '--pretty=%s');

/* 审阅题卷：从注册表产物按 (subject, day) 生成**剥掉答案键**的只读路由。
   页面侧 ?lan=1 会读这些路由；生产没有该路由 → 页面 fail-closed 回落原本地路径。
   只出 q/stem/choices/opt/kind/visual/point/source，绝不带 answer/correct/tip。 */
const REG = JSON.parse(fs.readFileSync(path.join(ROOT, 'evidence/DAY-PAPER-REGISTRY-20261212.json'), 'utf8'));
const PAPER_ROUTES = (REG.papers || []).map((p) => ({
  path: '/__day-paper/2026-11/' + p.subject + '/' + p.day,
  handler: (req, res) => {
    const items = (p.answers || []).map((a) => ({
      q: String(a.stem || ''),
      stem: String(a.stem || ''),
      choices: Array.isArray(a.choices) ? a.choices.map(String) : [],
      opt: Number(a.opt) || (Array.isArray(a.choices) ? a.choices.length : 0),
      kind: a.kind || null,
      visual: a.visual || null,
      point: a.point || null,
      source: a.src || null,
    }));
    const body = {
      paper_id: p.paper_id,
      subject: p.subject,
      day: Number(p.day),
      item_count: items.length,
      source_digest: String(REG.registry_digest || ''),
      review_mode: true,
      note: 'LAN 审阅题卷：不含 answer/correct/tip；仅供题面/朗读/图示核对，不参与判分',
      items,
    };
    const raw = JSON.stringify(body);
    // 出网前再自检一次：绝不能让答案键漏到浏览器
    for (const bad of ['"answer"', '"correct"', '"tip"']) {
      if (raw.includes(bad)) {
        res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'ANSWER_KEY_LEAK_BLOCKED', key: bad }));
        return;
      }
    }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(raw);
  },
}));

const BANNER = {
  candidate_sha: SHA,
  branch: BRANCH,
  subject: SUBJECT,
  mode: 'isolated-static (no production deploy)',
  rpc_gateway: 'NOT mounted (loopback-only by design) — pages run the production default local-grading path',
  pages: [
    '/index.html',
    '/monthly-assessment-hub.html',
    '/monthly-assessment.html',
    '/makeup-assessment.html?day=20&subject=ma',
    '/makeup-assessment.html?day=20&subject=cn',
    '/makeup-assessment.html?day=15&subject=sc',
    '/makeup-assessment.html?day=20&subject=ma&lan=1',
    '/makeup-assessment.html?day=20&subject=cn&lan=1',
    '/makeup-assessment.html?day=15&subject=sc&lan=1',
  ],
};

const built = createLanStaticServer({
  mounts: [{ prefix: '/', dir: V6, exts: WEB_EXTS, index: 'index.html' }],
  routes: [
    ...PAPER_ROUTES,
    { path: '/__candidate', handler: (req, res) => {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(BANNER, null, 2));
    } },
  ],
  headers: {
    // 候选项每次改动都要手机立刻看到，禁止长缓存（缓存问题会伪装成「页面没更新」）
    'cache-control': 'no-store, must-revalidate',
    'x-v6-candidate': 'isolated-lan',
  },
});

const port = await listen(built.server, HOST, PORT);
const ips = lanIPv4(os);
console.log('V6_LAN_CANDIDATE_READY ' + port);
console.log('candidate_sha ' + SHA + '  branch ' + BRANCH);
console.log('mode 本地静态候选（未部署正式站，未接隔离 RPC 网关）');
for (const ip of ips) console.log('LAN  http://' + ip + ':' + port + '/');
if (!ips.length) console.log('LAN  (本机没有非回环 IPv4：手机无法访问，请检查 Wi-Fi / 网络适配器)');
console.log('LOOP http://127.0.0.1:' + port + '/');
console.log('手机操作建议：同一 Wi-Fi → 打开上面 LAN 地址 → 补测页 day=20&subject=ma（数学 18 题）/ cn（语文 10 题）/ day=15&subject=sc（科学 5 题）');

const stop = () => { try { built.server.close(); } catch { /* noop */ } process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
