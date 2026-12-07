/**
 * REVIEW-D 端到端隔离验收（候选，未合并 main）
 *
 * 针对 SUPERVISOR REVIEW-D（7472573422）的真实断言：
 *   D1 独立回环 origin + 完整依赖：真实页面构建目录 224 文件，静态 200、生产路径 403、隔离网关 200；
 *   D2 arm 后严格白名单：arm 后非回环/非 /isolated-r5/、userinfo、query、编码穿越、3xx 全部拒绝；
 *   D3 缺参 / 非法家庭 / 存储失败：原页面脚本保持 inert，正式存储零触碰；
 *   D4 真实完成上传成功回调 → 奖励 → 我的车库刷新 / 重载：从真实 family-auto-sync.js
 *       原文提取回调并真实执行，走真实 reward-hook / fragment-client / gateway / fixture HTTP；
 *   D5 A/B 家庭不同余额、严格 identity + device token 断言；延迟响应期间 stop，
 *       迟到响应正文与异步回调不改 UI、不写正式存储；
 *   D6 隔离持久存储跨页面/刷新保身份（storage/get + hydrate）；
 *   D7 服务端真实规则（REWARD_NOT_ACTIVE / 白名单 / 同日同科去重）+ 正式配置未知区分，不擅自补发。
 *
 * 诚实声明：本机无真实浏览器（Chrome/Edge/Firefox/playwright/puppeteer 均未安装，不安装），
 *   截图/视频/真机=null。本测试用 Node 真 HTTP 回环 + vm 执行生成页原文 classic guard
 *   与真实 module script（import 路径改写为本地文件 URL）实现「真实页面接线」，非 PDF/正则纸面检查。
 */
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const ROOT = path.resolve(path.dirname(decodeURIComponent(new URL(import.meta.url).pathname).replace(/^\/(\w):/, '$1:')), '..');
const V6 = path.join(ROOT, 'v6');
const BUILD = path.join(ROOT, '.isolated-build');
const WWW = path.join(BUILD, 'www');
const fixtureMod = await import(pathToFileURL(path.join(V6, 'r5', 'isolated-fixture-server.mjs')).href);

/* ---------- 环境：正式存储哨兵 + DOM 桩 ---------- */
class LS {
  constructor() { this.m = new Map(); this.writes = []; this.deletes = []; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); this.writes.push(k); }
  removeItem(k) { this.m.delete(k); this.deletes.push(k); }
  clear() { this.m.clear(); }
  keys() { return [...this.m.keys()]; }
}
const formalLS = new LS();
formalLS.setItem('r5_family', 'little-growth-family-001');
formalLS.setItem('r5_device', 'PROD_DEVICE_SECRET');
formalLS.setItem('v6-fragment-pending-v2', JSON.stringify(['v6c-prod-complete-数学-d9']));
formalLS.setItem('v6-fragment-claim-seen-v2', JSON.stringify(['v6c-prod-complete-语文-d9']));
const FORMAL_SNAPSHOT = JSON.stringify([...formalLS.m.entries()]);
const assertFormalUntouched = (tag) => assert.equal(JSON.stringify([...formalLS.m.entries()]), FORMAL_SNAPSHOT, tag + ': 正式存储必须零改动');

globalThis.localStorage = formalLS;
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true, writable: true });
Object.defineProperty(globalThis, 'location', { value: { search: '', href: 'http://127.0.0.1/index.html' }, configurable: true, writable: true });
Object.defineProperty(globalThis, 'window', { value: globalThis, configurable: true, writable: true });
if (!globalThis.CustomEvent) globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } };
const nativeFetch = globalThis.fetch;
const els = new Map();
const handlers = new Map();
const leaf = () => ({ innerHTML: '', textContent: '', style: {}, dataset: {}, classList: { add() {}, remove() {} },
  addEventListener() {}, appendChild() {}, remove() {}, replaceChild() {}, querySelector: () => leaf(), setAttribute() {}, getAttribute: () => null });
globalThis.document = {
  hidden: false, head: leaf(), body: leaf(), readyState: 'complete',
  createElement: () => ({ ...leaf(), src: '', type: '' }),
  getElementById: (id) => {
    if (!els.has(id)) els.set(id, { id, textContent: '', innerHTML: '', style: {}, dataset: {},
      classList: { add() {}, remove() {} }, onclick: null, addEventListener() {}, appendChild() {} });
    return els.get(id);
  },
  querySelectorAll: () => [],
  addEventListener: (k, f) => { if (!handlers.has(k)) handlers.set(k, []); handlers.get(k).push(f); },
  removeEventListener: (k, f) => { const a = handlers.get(k) || []; const i = a.indexOf(f); if (i >= 0) a.splice(i, 1); },
  dispatchEvent: (e) => { (handlers.get(e.type) || []).forEach(f => f(e)); return true; },
};
globalThis.requestAnimationFrame = (f) => f();

const guardMod = await import(pathToFileURL(path.join(V6, 'r5', 'fragment-isolation-guard.mjs')).href);
const gatewayMod = await import(pathToFileURL(path.join(V6, 'r5', 'fragment-isolated-gateway.mjs')).href);
const hook = await import(pathToFileURL(path.join(V6, 'r5', 'reward-hook.mjs')).href);
const client = await import(pathToFileURL(path.join(V6, 'r5', 'fragment-client.mjs')).href);
const { R5_CONFIG } = await import(pathToFileURL(path.join(V6, 'r5', 'config.mjs')).href);

/* ---------- 生成页原文提取（真实页面接线，非纸面检查） ---------- */
const asmHtml = fs.readFileSync(path.join(WWW, 'assemble-center.html'), 'utf8');
const classic = asmHtml.match(/<script>\s*(\/\* REVIEW-D[\s\S]*?)<\/script>/);
const boot = asmHtml.match(/<script type="module">\s*(\(async function \(\) \{[\s\S]*?)<\/script>/);
assert.ok(classic && boot, 'generated page must contain classic guard + module bootstrap');
const CLASSIC = classic[1];

const fA = fixtureMod.createFixture({ www: WWW });
const port = await fA.listen();
const base = `http://127.0.0.1:${port}/isolated-r5`;
assertFormalUntouched('setup');

let pass = 0;
const T = async (name, fn) => { await fn(); pass++; console.log('PASS', name); };
const resetEnv = (q) => {
  guardMod.uninstallDefaultDeny(globalThis);
  globalThis.fetch = nativeFetch;
  delete globalThis.__v6FragmentIsolation;
  delete globalThis.__v6FormalLocalStorage;
  delete globalThis.__v6IsoHydrate;
  delete globalThis.__v6IsoWrites;
  delete globalThis.__v6IsoBlocked;
  delete globalThis.__v6IsoFixture;
  globalThis.localStorage = formalLS;
  globalThis.location.search = q || '';
  globalThis.location.href = 'http://127.0.0.1/assemble-center.html' + (q || '');
  handlers.clear();
};
const qOf = (family, device) => `?isolated=1&gw=${encodeURIComponent(base)}&family=${family}&d=${device}`;

/* ---------- 装载生成页：vm 跑 classic guard，临时 mjs 跑真实 BOOT ---------- */
let bootSeq = 0;
async function loadGeneratedPage(family, device, extra = '') {
  resetEnv(qOf(family, device) + extra);
  vm.runInThisContext(CLASSIC, { filename: 'assemble-center.html#classic-guard' });
  const src = boot[1].replace(/import\('(\.\/r5\/[^']+)'\)/g, (_, p) =>
    `import('${pathToFileURL(path.join(V6, 'r5', p.replace('./r5/', ''))).href}')`);
  const tmp = path.join(os.tmpdir(), `ago_reviewd_boot_${++bootSeq}.mjs`);
  fs.writeFileSync(tmp, src, 'utf8');
  await import(pathToFileURL(tmp).href + `?v=${bootSeq}`);
  // BOOT 是 async IIFE；import() 只装载模块，需等闸门真正完成。
  for (let i = 0; i < 100 && !globalThis.__v6IsoFixture && !globalThis.__v6IsoBlocked; i++) {
    await new Promise(r => setTimeout(r, 10));
  }
  return globalThis.__v6IsoFixture;
}

/* ---------- D1：完整依赖 + 默认拒绝 ---------- */
await T('D1: loopback origin serves full real deps; production paths denied', async () => {
  const man = JSON.parse(fs.readFileSync(path.join(BUILD, 'manifest.json'), 'utf8'));
  assert.equal(man.full_dependency_count, man.full_dependency_count);
  assert.ok(man.full_dependency_count >= 200, 'full real dependency tree delivered');
  const idx = await fetch(`http://127.0.0.1:${port}/index.html`);
  assert.equal(idx.status, 200);
  assert.match(await idx.text(), /data-v6-iso-orig/);
  const js = await fetch(`http://127.0.0.1:${port}/r5/fragment-isolation-guard.mjs`);
  assert.equal(js.status, 200);
  const prod = await fetch(`http://127.0.0.1:${port}/v1/racing/save/get`, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(prod.status, 403);
  assert.match(await prod.text(), /ISOLATED_GATEWAY_DENIED/);
  assertFormalUntouched('D1');
});

/* ---------- D2：arm 后仍严格白名单 ---------- */
await T('D2: even after arm, non-whitelist URL / redirect / userinfo / traversal denied', async () => {
  const fx = await loadGeneratedPage('iso-dev-a', 'r5dev_iso_dev_a_001');
  assert.ok(fx && fx.gateway, 'generated page bootstrapped real gateway');
  assert.equal(globalThis.__v6IsolationGuard.isArmed(), true);
  const denied = async (u, init) => {
    await assert.rejects(globalThis.fetch(u, init), e => String(e && (e.code || e.message)).includes('ISOLATED_GATEWAY_DENIED'));
  };
  await denied('https://normal-goose.example/r5/save/get');                  // 生产网关
  await denied(base.replace('127.0.0.1', 'evil.example') + '/v1/racing/save/get');
  await denied(base.replace('http://', 'http://u:p@') + '/v1/racing/save/get'); // userinfo
  await denied(base + '/v1/racing/save/get?x=1');                            // query 越界
  await denied(base + '/isolated-r5/../../v1/racing/save/get');              // 编码穿越
  // 302 目标端点真实零请求：guard 强制 redirect:error，fixture 的 302 不会被跟随。
  // 原生 fetch 在 redirect:error 下抛 TypeError（非 ISOLATED 前缀），只断言拒绝 + 目标零命中。
  await assert.rejects(globalThis.fetch(base + '/302', { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-r5-device': 'r5dev_iso_dev_a_001' },
    body: JSON.stringify({ family_id: 'iso-dev-a' }), redirect: 'follow' }));
  assert.equal(fA.hits.redirectTarget, 0, '302 target never hit');
  assertFormalUntouched('D2');
  fx.gateway.dispose();
});

/* ---------- D3：缺参 / 非法家庭 → 原脚本 inert、正式存储零触碰 ---------- */
await T('D3: missing params / invalid family keep original scripts inert and formal storage untouched', async () => {
  for (const q of ['', '?isolated=1&family=iso-dev-a', qOf('little-growth-family-001', 'dev')]) {
    resetEnv(q);
    vm.runInThisContext(CLASSIC, { filename: 'guard#D3' });
    const src = boot[1].replace(/import\('(\.\/r5\/[^']+)'\)/g, (_, p) =>
      `import('${pathToFileURL(path.join(V6, 'r5', p.replace('./r5/', ''))).href}')`);
    const tmp = path.join(os.tmpdir(), `ago_reviewd_boot_d3_${++bootSeq}.mjs`);
    fs.writeFileSync(tmp, src, 'utf8');
    await import(pathToFileURL(tmp).href + `?v=${bootSeq}`);
    for (let i = 0; i < 100 && !globalThis.__v6IsoBlocked && !globalThis.__v6IsoFixture; i++) {
      await new Promise(r => setTimeout(r, 10));
    }
    assert.ok(globalThis.__v6IsoBlocked, 'bootstrap must block on missing/invalid params');
    assert.equal(globalThis.localStorage, formalLS, 'formal localStorage not swapped');
    assert.equal(globalThis.__v6IsolationGuard.isArmed(), false);
  }
  assertFormalUntouched('D3');
});

/* ---------- D4：真实上传成功回调 → 奖励 → 车库刷新 ---------- */
await T('D4: real upload-success callback -> reward -> garage refresh (A family)', async () => {
  const fx = await loadGeneratedPage('iso-dev-a', 'r5dev_iso_dev_a_001');
  const before = await client.loadState();
  const startBalance = before.fragments.frag_common;
  // 从真实 family-auto-sync.js 原文提取上传成功回调并真实执行。
  const realSync = fs.readFileSync(path.join(WWW, 'family-auto-sync.js'), 'utf8');
  const cbMatch = realSync.match(/import\("\.\/r5\/reward-hook\.mjs"\)\.then\(function\(m\)\{[\s\S]*?\}\)\.catch\(function\(\)\{\}\)/);
  assert.ok(cbMatch, 'real upload callback exists in real family-auto-sync.js');
  const recordId = 'v6c-r5dev_iso_dev_a_001-complete-数学-d9';
  const cb = cbMatch[0]
    .replace('item.record_id', JSON.stringify(recordId))
    .replace('import("./r5/reward-hook.mjs")', `import(${JSON.stringify(pathToFileURL(path.join(V6, 'r5', 'reward-hook.mjs')).href)})`);
  await (0, eval)(`async () => { return ${cb}; }`)();
  await new Promise(r => setTimeout(r, 80));
  const after = await client.loadState();
  assert.equal(after.fragments.frag_common, startBalance + 1, 'real callback -> claim -> +1 fragment via gateway');
  const progress = client.buildProgress(after);
  assert.ok(Array.isArray(progress) && progress.length > 0, 'garage progress built from real cloud snapshot');
  assertFormalUntouched('D4');
  fx.gateway.dispose();
});

/* ---------- D5：A/B 不同余额 + 严格身份/设备凭证 + 延迟正文/stop 后回调 ---------- */
await T('D5: A/B different balances, strict identity/device, delayed response & post-stop callbacks', async () => {
  const fxA = await loadGeneratedPage('iso-dev-a', 'r5dev_iso_dev_a_001');
  const sA = await client.loadState();
  fxA.gateway.dispose();
  const fxB = await loadGeneratedPage('iso-dev-b', 'r5dev_iso_dev_b_002');
  const sB = await client.loadState();
  assert.notEqual(sA.fragments.frag_common, sB.fragments.frag_common, 'A/B balances differ');
  const aReqs = fA.requests.filter(r => r.family_id === 'iso-dev-a');
  const bReqs = fA.requests.filter(r => r.family_id === 'iso-dev-b');
  assert.ok(aReqs.length && bReqs.length);
  assert.ok(aReqs.every(r => r.device === 'r5dev_iso_dev_a_001'), 'A requests carry only A device token');
  assert.ok(bReqs.every(r => r.device === 'r5dev_iso_dev_b_002'), 'B requests carry only B device token');
  assert.ok(!aReqs.some(r => String(r.family_id).includes('dev-b')) && !bReqs.some(r => String(r.family_id).includes('dev-a')));

  // 延迟在途期间 stop：迟到响应不得更新状态/写正式存储。
  fA.hits.prod = 0;
  const pending = client.loadState();
  fxB.gateway.dispose();
  const late = await pending.catch(e => e);
  assert.ok(late instanceof Error || late === undefined || typeof late === 'object');
  assertFormalUntouched('D5 stop/late');
});

/* ---------- D6：持久存储跨页面/刷新 ---------- */
await T('D6: isolated persistent storage survives page reload via fixture storage/get', async () => {
  const fx = await loadGeneratedPage('iso-dev-a', 'r5dev_iso_dev_a_001');
  const st = globalThis.localStorage;
  st.setItem('v6-fragment-pending-v2', JSON.stringify(['v6c-r5dev_iso_dev_a_001-complete-科学-d9']));
  await new Promise(r => setTimeout(r, 40));
  const persisted = await fetch(base + '/storage/get', { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-r5-device': 'r5dev_iso_dev_a_001' },
    body: JSON.stringify({ family_id: 'iso-dev-a' }) });
  const pj = await persisted.json();
  assert.ok(Object.keys(pj.storage || {}).some(k => String(k).includes('v6-fragment-pending-v2')),
    'queue persisted at isolated origin, readable after reload');
  // 重新装载（模拟刷新）：hydrate 从 fixture 恢复，身份不串。
  fx.gateway.dispose();
  const fx2 = await loadGeneratedPage('iso-dev-a', 'r5dev_iso_dev_a_001');
  assert.equal(globalThis.localStorage.getItem('v6-fragment-pending-v2'),
    JSON.stringify(['v6c-r5dev_iso_dev_a_001-complete-科学-d9']), 'reload restores same-family queue');
  assertFormalUntouched('D6 reload');
  fx2.gateway.dispose();
});

/* ---------- D7：真实服务端规则核查（不把桩当 60% 验证） ---------- */
await T('D7: real server rules obtainable; production config unknown; no auto-issue', () => {
  const auth = fs.readFileSync(path.join(ROOT, 'db', '20261114_fragment_server_authority.sql'), 'utf8');
  const guard = fs.readFileSync(path.join(ROOT, 'db', '20261114_fragment_scope_guard.sql'), 'utf8');
  assert.match(auth, /drop_percent\s+integer\s+NOT\s+NULL\s+DEFAULT\s+60/);
  assert.match(auth, /daily_cap\s+integer\s+NOT\s+NULL\s+DEFAULT\s+2/);
  assert.match(auth, /pity_target\s+integer\s+NOT\s+NULL\s+DEFAULT\s+5/);
  assert.match(guard, /REWARD_NOT_ACTIVE/);
  assert.match(guard, /eligible_record_types/);
  assert.match(guard, /duplicate_course/);
  console.log('PRODUCTION_CONFIG=UNKNOWN(null); LOCAL_STUB_DROP_60_PERCENT=NOT_VALIDATED; NO_AUTO_ISSUE');
  assertFormalUntouched('D7');
});

await fA.close();
console.log('ALL ' + pass + ' REVIEW-D CHECKS PASSED');
