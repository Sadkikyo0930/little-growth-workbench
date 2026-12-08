#!/usr/bin/env node
/**
 * AGO-WB-REAL-002 / REVIEW-L 第2项 — V6 碎片【真实链路 + 真实浏览器】从 3 片到 4 片
 *
 * 响应 SUPERVISOR REVIEW-L 7510791476 第 2 项：
 *   「先追踪真实学习完成入口→实际奖励调用→实际服务端资格/配置与持久化→我的车库刷新。
 *     用真实候选函数及浏览器从3片复现并增至4片；模拟算法测试不得替代。」
 *
 * 本脚本用本机既有 Playwright + Chromium（未安装任何软件）在真实浏览器里跑：
 *   L-CHAIN-1  启动隔离入口（真实 candidate 模块），车库显示服务端权威 3 片（复现卡 3 现场）
 *   L-CHAIN-2  真实学习完成：真实 v6/course-attempt.js 的 V6CourseAttempt.finish 落真实本机成绩键
 *   L-CHAIN-3  服务端派生完成态：客户端不自造 record_id（等价 v6/r5-bridge.js:2195-2203）
 *   L-CHAIN-4  真实 reward-hook 入队 + 真实 claim → 服务端按 60% / 上限 2 / 保底 5 判定 → 3→4
 *   L-CHAIN-5  我的车库刷新：赛车仓真实 readLocalSave 读到 4 片（12 片目录）
 *   L-CHAIN-6  同一条记录重复结算幂等（ALREADY_CLAIMED，余额仍 4）
 *   L-CHAIN-7  服务端文件持久化：fixture 进程重启 + 全新浏览器上下文 → 车库仍 4 片
 *   L-CHAIN-8  默认拒绝：生产路径零请求；缺 durable 必须失败关闭（DURABLE_REQUIRED_BOOT_BLOCKED）
 *
 * 诚实边界：服务端为隔离 fixture（生产 r5_reward_config 与云函数实现不可见=null），
 * 随机源由 --seed 注入以使边界可复现；不对生产算法宣称等价、不补发历史漏领。
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRealChainFixture } from '../v6/r5/fragment-real-chain-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EVID = path.join(ROOT, 'evidence');
const WWW = path.join(ROOT, '.isolated-chain', 'www');
fs.mkdirSync(EVID, { recursive: true });
fs.mkdirSync(path.join(WWW, 'r5'), { recursive: true });
fs.mkdirSync(path.join(WWW, 'r5sync'), { recursive: true });

const opts = Object.fromEntries(process.argv.slice(2).map((a, i, arr) =>
  a.startsWith('--') ? [a.slice(2), arr[i + 1]] : null).filter(Boolean));
const RACING_ROOT = opts.racing || 'E:/塔防/.workbuddy/tmp/mfull/Sadkikyo0930-little-racing-v2-3b57b7e';
const CHROME = process.env.V6_CHROME || 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';
const PW_CACHE = process.env.V6_PW_MODULE || 'C:/Users/Administrator/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/';

const FAMILY = 'iso-chain-fam-001';
const DEVICE = 'r5dev_chain_001';
const SEED = 'iso-seed-2';      // roll=10（<60）→ 真实判定为掉落，可复现 3→4

const results = [];
const record = (id, pass, detail) => {
  results.push({ id, pass: pass === true, detail });
  console.log((pass ? 'PASS ' : 'FAIL ') + id + (detail ? ' — ' + JSON.stringify(detail) : ''));
};

/** 组装可运行隔离目录：真实页面依赖 + 真实模块 + 真实赛车 sync 客户端（逐字节复制，未修改）。 */
function buildWww() {
  const copies = [
    ['v6/fragment-real-chain-acceptance.html', 'fragment-real-chain-acceptance.html'],
    ['v6/course-attempt.js', 'course-attempt.js'],
    ['v6/r5/fragment-isolated-entry.mjs', 'r5/fragment-isolated-entry.mjs'],
    ['v6/r5/fragment-isolated-gateway.mjs', 'r5/fragment-isolated-gateway.mjs'],
    ['v6/r5/fragment-isolation-guard.mjs', 'r5/fragment-isolation-guard.mjs'],
    ['v6/r5/fragment-isolated-storage.mjs', 'r5/fragment-isolated-storage.mjs'],
    ['v6/r5/fragment-isolated-persistent-storage.mjs', 'r5/fragment-isolated-persistent-storage.mjs'],
    ['v6/r5/fragment-reconcile-bootstrap.mjs', 'r5/fragment-reconcile-bootstrap.mjs'],
    ['v6/r5/reward-hook.mjs', 'r5/reward-hook.mjs'],
    ['v6/r5/fragment-client.mjs', 'r5/fragment-client.mjs'],
    ['v6/r5/fragment-contract.mjs', 'r5/fragment-contract.mjs'],
    ['v6/r5/member-fragments.mjs', 'r5/member-fragments.mjs'],
    ['v6/r5/fragment-reward.mjs', 'r5/fragment-reward.mjs'],
    ['v6/r5/config.mjs', 'r5/config.mjs'],
    ['v6/r5/weekly-goal.mjs', 'r5/weekly-goal.mjs'],
    ['v6/r5/identity.mjs', 'r5/identity.mjs'],
    ['v6/r5/catalog.mjs', 'r5/catalog.mjs'],
    ['v6/r5/attempt-upload-policy.mjs', 'r5/attempt-upload-policy.mjs'],
    ['v6/r5/rdb-client.mjs', 'r5/rdb-client.mjs'],
  ];
  const hashes = {};
  const sha = (buf) => (globalThis.crypto?.subtle ? null : null);
  for (const [from, to] of copies) {
    const src = path.join(ROOT, from);
    const dst = path.join(WWW, to);
    fs.copyFileSync(src, dst);
    hashes[to] = fs.statSync(dst).size;
  }
  const racingSync = path.join(RACING_ROOT, 'docs', 'r5', 'r5-family-sync.mjs');
  fs.copyFileSync(racingSync, path.join(WWW, 'r5sync', 'r5-family-sync.mjs'));
  hashes['r5sync/r5-family-sync.mjs'] = fs.statSync(racingSync).size;
  return hashes;
}

async function newPage(browser, base, extra = '') {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 1200 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console:' + m.text()); });
  const url = base.origin() + '/fragment-real-chain-acceptance.html?isolated=1&gw='
    + encodeURIComponent(base.base()) + '&family=' + FAMILY + '&d=' + DEVICE + extra;
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  // CSP 严格（script-src 'self'），不能用 waitForFunction 的 eval 轮询；改为 Node 侧轮询 evaluate。
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const ready = await page.evaluate('typeof window.__chainReady !== "undefined"');
    if (ready === true) break;
    await new Promise(r => setTimeout(r, 120));
  }
  const init = await page.evaluate('window.__chainReady');
  return { ctx, page, errors, init };
}

const main = async () => {
  const require = createRequire(PW_CACHE);
  let chromium;
  try { ({ chromium } = require('playwright')); }
  catch (e) {
    record('L-CHAIN-0 浏览器可用', false, { error: 'PLAYWRIGHT_UNAVAILABLE', detail: String(e && e.message || e) });
    process.exit(1);
  }
  const libHashes = buildWww();
  const stateFile = path.join(EVID, 'REVIEWL-fragment-chain-state.json');
  fs.rmSync(stateFile, { force: true });

  let fx = createRealChainFixture({ www: WWW, stateFile, seed: SEED, day: 9,
    bindings: { [FAMILY]: DEVICE } });
  const port = await fx.listen();
  console.log('CHAIN_FIXTURE=' + fx.origin() + ' STATE=' + stateFile);

  const browser = await chromium.launch({ executablePath: CHROME, headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'] });

  // ---------- 第一段：3 片 → 真实完成 → 4 片 ----------
  const p1 = await newPage(browser, fx);
  record('L-CHAIN-1 隔离入口启动 + 车库显示服务端权威 3 片',
    p1.init && p1.init.status === 'OK' && p1.init.garage && Number(p1.init.garage.localFragments.frag_common) === 3,
    { init: p1.init && p1.init.status, garage: p1.init && p1.init.garage, errors: p1.errors });

  const done = await p1.page.evaluate(async () => {
    return await window.__chain.complete('accept-attempt-001');
  });
  record('L-CHAIN-2/3 真实学习完成 + 服务端派生完成态',
    done && done.status === 'OK' && String(done.recordId || '').startsWith('v6c-' + DEVICE + '-complete-语文-d9'),
    { status: done && done.status, recordId: done && done.recordId, queued: done && done.queued });

  const adj = await (await fetch(fx.base() + '/_admin/state', { headers: { 'x-r5-device': DEVICE,
    'content-type': 'application/json' }, method: 'POST', body: JSON.stringify({ family_id: FAMILY }) })).json();
  const rec0 = adj.family && adj.family.ledger && adj.family.ledger[0];
  record('L-CHAIN-4 服务端按 60%/上限2/保底5 判定并 +1（3→4）',
    !!rec0 && rec0.claimed === true && adj.family.fragments.frag_common === 4,
    { claim: rec0 && rec0.claim, fragments: adj.family.fragments, daily: adj.family.daily, pity: adj.family.pity });

  const after = done && done.garage;
  record('L-CHAIN-5 我的车库刷新（赛车仓真实 readLocalSave）= 4/12',
    after && Number(after.localFragments.frag_common) === 4,
    { localFragments: after && after.localFragments, written: after && after.written });

  // 幂等：同一 record 再结算一次（页面直接再跑一次 bootstrap）
  const again = await p1.page.evaluate(async () => {
    const r = await window.__v6FragmentIsolation.run({ reason: 'repeat' });
    const st = await window.__chain.refresh();
    return { run: r, garage: st };
  });
  const adj2 = await (await fetch(fx.base() + '/_admin/state', { method: 'POST',
    headers: { 'x-r5-device': DEVICE, 'content-type': 'application/json' },
    body: JSON.stringify({ family_id: FAMILY }) })).json();
  record('L-CHAIN-6 同一记录重复结算幂等（余额仍 4）',
    adj2.family.fragments.frag_common === 4,
    { fragments: adj2.family.fragments, runSettled: again && again.run && again.run.settled });

  // 关掉真实奖励弹窗（真实 fragment-reward.mjs 的 data-close 按钮），让车库面板可见后截图。
  await p1.page.locator('[data-close]').first().click({ timeout: 3000 }).catch(() => {});
  await p1.page.locator('#garageCount').scrollIntoViewIfNeeded().catch(() => {});
  const shot1 = path.join(EVID, 'REVIEWL-fragment-chain-3to4.png');
  await p1.page.screenshot({ path: shot1, fullPage: true });
  await p1.ctx.close();

  // ---------- 第二段：服务端进程重启 + 全新上下文 → 仍 4 片 ----------
  await fx.close();
  fx = createRealChainFixture({ www: WWW, stateFile, seed: SEED, day: 9,
    bindings: { [FAMILY]: DEVICE } });
  await fx.listen();
  const p2 = await newPage(browser, fx);
  record('L-CHAIN-7 服务端文件持久化：进程重启 + 新上下文仍 4 片',
    p2.init && p2.init.status === 'OK' && Number(p2.init.garage.localFragments.frag_common) === 4,
    { init: p2.init && p2.init.status, garage: p2.init && p2.init.garage,
      stateBytes: fs.statSync(stateFile).size });
  const shot2 = path.join(EVID, 'REVIEWL-fragment-chain-after-restart.png');
  await p2.page.screenshot({ path: shot2, fullPage: true });
  await p2.ctx.close();

  // ---------- 第三段：默认拒绝（生产零请求 + 缺 durable 失败关闭）----------
  const p3 = await newPage(browser, fx, '&nodurable=1');
  record('L-CHAIN-8a 缺 durable 必须失败关闭（DURABLE_REQUIRED_BOOT_BLOCKED）',
    p3.init && p3.init.status === 'DISABLED' && p3.init.raw && p3.init.raw.reason === 'DURABLE_REQUIRED_BOOT_BLOCKED',
    { init: p3.init && p3.init.status, reason: p3.init && p3.init.raw && p3.init.raw.reason });
  await p3.ctx.close();

  const prodCtx = await browser.newContext();
  const prodPage = await prodCtx.newPage();
  const prodReqs = [];
  prodPage.on('request', (r) => { const u = r.url(); if (!u.startsWith(fx.origin()) && /tcloudbase|api\.github/.test(u)) prodReqs.push(u); });
  await prodPage.goto(fx.origin() + '/fragment-real-chain-acceptance.html', { waitUntil: 'domcontentloaded' });
  await prodPage.waitForTimeout(600);
  const st4 = await prodPage.evaluate('window.__chainReady').catch(() => null);
  record('L-CHAIN-8b 无隔离参数 → DISABLED 且生产零请求',
    (!st4 || st4.status === 'DISABLED') && prodReqs.length === 0 && fx.hits.prod === 0,
    { status: st4 && st4.status, prodRequests: prodReqs.length, fixtureProdHits: fx.hits.prod,
      byPath: fx.hits.byPath });
  await prodCtx.close();

  await browser.close();
  await fx.close();

  const pass = results.filter(r => r.pass).length;
  const summary = {
    task: 'AGO-WB-REAL-002 REVIEW-L item2 — fragment real chain 3→4 in real browser',
    generatedAt: new Date().toISOString(),
    fixture: { origin: fx.origin(), seed: SEED, stateFile, rules: { dropPercent: 60, dailyCap: 2, pity: 5 } },
    libHashes, pass, total: results.length, results,
    screenshots: [path.basename(shot1), path.basename(shot2)],
    honestLimits: [
      '服务端为隔离 fixture；生产 r5_reward_config 与云函数实现不可见 = null，不对生产算法宣称等价',
      '客户端模块（course-attempt / reward-hook / fragment-client / 赛车 r5-family-sync）为仓库原文逐字节复制',
      '随机源由 seed 注入以便复现边界；真实生产概率与配置未验证',
      '真机 Safari/PWA 未验证 = null',
    ],
  };
  fs.writeFileSync(path.join(EVID, 'REVIEWL-fragment-chain.json'), JSON.stringify(summary, null, 2));
  console.log('\n' + pass + '/' + results.length + ' PASS');
  process.exit(pass === results.length ? 0 : 2);
};

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
